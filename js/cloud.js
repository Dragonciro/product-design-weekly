/* ============ 云端协同层：合并式同步，避免多人同时编辑互相覆盖 ============ */
(function (global) {
  'use strict';

  var KEY = 'pd_cloud_config_v1';
  var configSource = localStorage.getItem(KEY) ? 'browser' : 'deployed';
  var cfg = load();
  var timer = null;
  var syncing = false;
  var pending = false;
  var suspended = false;
  var lastError = '';

  function deployed() {
    var b = global.CLOUD_CONFIG || {};
    return {
      url: b.url || '',
      key: b.key || '',
      table: b.table || 'workbench_data',
      enabled: b.enabled === true && !!(b.url && b.key),
      lastSync: ''
    };
  }
  function load() {
    var d = deployed();
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var o = JSON.parse(raw);
        return {
          url: o.url || '', key: o.key || '',
          table: o.table || d.table, enabled: !!o.enabled, lastSync: o.lastSync || ''
        };
      }
    } catch (e) {}
    return d;
  }
  function save() { localStorage.setItem(KEY, JSON.stringify(cfg)); }
  function base() { return cfg.url.replace(/\/+$/, '') + '/rest/v1/' + cfg.table; }
  function head(extra) {
    var h = { apikey: cfg.key, Authorization: 'Bearer ' + cfg.key, 'Content-Type': 'application/json' };
    if (extra) { Object.keys(extra).forEach(function (k) { h[k] = extra[k]; }); }
    return h;
  }
  function errText(res, text) {
    var t = (text || '').replace(/\s+/g, ' ').trim();
    return t.slice(0, 160) || ('请求失败 HTTP ' + res.status);
  }
  function ready() { return !!(cfg.enabled && cfg.url && cfg.key); }
  function notify(status, changed) {
    try {
      if (global.dispatchEvent && global.CustomEvent) {
        global.dispatchEvent(new global.CustomEvent('cloudsync', { detail: { status: status, changed: !!changed } }));
      }
    } catch (e) {}
  }

  async function fetchRemote() {
    var res = await fetch(base() + '?id=eq.main&select=payload,updated_at&limit=1', { headers: head(), cache: 'no-store' });
    if (!res.ok) throw new Error(errText(res, await res.text()));
    var rows = await res.json();
    return rows && rows.length ? rows[0] : null;
  }

  async function postState(expectedUpdatedAt) {
    var seqBefore = global.DB && global.DB.saveSeq ? global.DB.saveSeq() : 0;
    var body = { id: 'main', payload: global.DB.state, updated_at: new Date().toISOString() };
    var res, text;
    if (expectedUpdatedAt) {
      res = await fetch(base() + '?id=eq.main&updated_at=eq.' + encodeURIComponent(expectedUpdatedAt), {
        method: 'PATCH',
        headers: head({ Prefer: 'return=representation' }),
        body: JSON.stringify(body)
      });
      if (!res.ok) throw new Error(errText(res, await res.text()));
      text = await res.text();
      if (text) {
        var affected = null;
        try { affected = JSON.parse(text); } catch (e) {}
        if (Array.isArray(affected) && affected.length === 0) return { conflict: true };
      }
    } else {
      res = await fetch(base(), {
        method: 'POST',
        headers: head({ Prefer: 'resolution=merge-duplicates' }),
        body: JSON.stringify(body)
      });
      if (!res.ok) throw new Error(errText(res, await res.text()));
    }
    cfg.lastSync = body.updated_at;
    save();
    // 推送期间本地若又产生新改动，保持 dirty，等待下一轮推送，避免改动被误清
    if (global.DB && global.DB.markSynced && global.DB.saveSeq && global.DB.saveSeq() === seqBefore) global.DB.markSynced();
    lastError = '';
    return { ok: true, updatedAt: cfg.lastSync };
  }

  async function syncOnce(force) {
    if (!ready()) return { ok: false, msg: '云端未启用' };
    if (syncing) { pending = true; return { ok: false, msg: '正在同步中' }; }
    syncing = true;
    notify('syncing', false);
    var changed = false;
    try {
      for (var attempt = 0; attempt < 4; attempt++) {
        var remote = await fetchRemote();
        if (!remote || !remote.payload) {
          var created = await postState(null);
          return { ok: true, created: true, updatedAt: created.updatedAt };
        }
        // 新设备首次打开时本地只有演示种子：丢弃种子数据，改以云端真实数据为准，
        // 避免把演示数据混进共享数据（其他设备同理，不会被覆盖）
        if (global.DB && global.DB.isFreshSeed && global.DB.isFreshSeed() && global.DB.dropSeedRecords) {
          global.DB.dropSeedRecords();
        }

        var mergeResult = global.DB.mergeJSON(JSON.stringify(remote.payload));
        changed = changed || !!mergeResult.changed;
        var dirty = !!(global.DB.isDirty && global.DB.isDirty());
        var differs = !(global.DB.isSameAs && global.DB.isSameAs(remote.payload));
        var needsPush = !!force || dirty || differs;
        var updatedAt = remote.updated_at || new Date().toISOString();

        if (!needsPush) {
          cfg.lastSync = updatedAt;
          save();
          lastError = '';
          return { ok: true, remote: true, changed: changed, pushed: false, updatedAt: updatedAt };
        }

        var pushed = await postState(remote.updated_at);
        if (pushed.conflict) continue;
        lastError = '';
        return { ok: true, remote: true, changed: changed, pushed: true, updatedAt: pushed.updatedAt, attempts: attempt + 1 };
      }
      throw new Error('同步冲突，已重试 4 次，请稍后再试');
    } catch (e) {
      lastError = e && e.message ? e.message : String(e);
      return { ok: false, msg: lastError };
    } finally {
      syncing = false;
      notify('idle', changed);
      if (pending) {
        pending = false;
        if (global.DB && global.DB.isDirty && global.DB.isDirty()) schedulePush();
      }
    }
  }

  async function pull() { return syncOnce(false); }
  async function push(force) { return syncOnce(!!force); }

  async function test() {
    if (!cfg.url || !cfg.key) return { ok: false, msg: '请先填写 Project URL 和 anon key' };
    var res = await fetch(cfg.url.replace(/\/+$/, '') + '/rest/v1/' + cfg.table + '?select=id&limit=1', { headers: head() });
    if (!res.ok) throw new Error(errText(res, await res.text()));
    await res.text();
    return { ok: true, msg: '连接成功，数据表可访问' };
  }

  var retryDelay = 800;
  var MAX_RETRY_DELAY = 30000;
  function schedulePush(delay) {
    if (!ready() || suspended) return;
    clearTimeout(timer);
    pending = true;
    var wait = typeof delay === 'number' ? delay : retryDelay;
    timer = setTimeout(function () {
      timer = null;
      pending = false;
      syncOnce(false).then(function (r) {
        if (r && r.ok) { retryDelay = 800; return; }
        if (global.DB && global.DB.isDirty && global.DB.isDirty()) {
          retryDelay = Math.min(retryDelay * 2, MAX_RETRY_DELAY);
          schedulePush(retryDelay);
        }
      }).catch(function (e) { if (global.console) console.warn('云端同步失败：', e); });
    }, wait);
  }

  function configure(patch) { Object.keys(patch).forEach(function (k) { cfg[k] = patch[k]; }); configSource = 'browser'; save(); }
  function info() {
    return {
      enabled: cfg.enabled, url: cfg.url, key: cfg.key,
      table: cfg.table, lastSync: cfg.lastSync, hasKey: !!cfg.key,
      lastError: lastError
    };
  }
  function status() {
    if (!ready()) return 'offline';
    if (syncing) return 'syncing';
    if (pending || (global.DB && global.DB.isDirty && global.DB.isDirty())) return 'pending';
    if (lastError) return 'error';
    return 'idle';
  }

  var pollTimer = setInterval(function () {
    if (!ready() || suspended) return;
    if (global.document && global.document.hidden) return;
    syncOnce(false).catch(function () {});
  }, 5000);

  global.CloudSync = {
    isEnabled: function () { return cfg.enabled; },
    isPushing: function () { return syncing; },
    isApplying: function () { return false; },
    isSuspended: function () { return suspended; },
    suspend: function () { clearTimeout(timer); suspended = true; },
    resume: function () { suspended = false; schedulePush(); },
    source: function () { return configSource; },
    resetToDeployed: function () {
      clearTimeout(timer);
      localStorage.removeItem(KEY);
      configSource = 'deployed';
      cfg = load();
      schedulePush();
    },
    info: info,
    status: status,
    configure: configure,
    enable: function () { cfg.enabled = true; save(); schedulePush(); },
    disable: function () { cfg.enabled = false; save(); clearTimeout(timer); },
    pull: pull,
    push: push,
    test: test,
    schedulePush: schedulePush
  };
})(window);
