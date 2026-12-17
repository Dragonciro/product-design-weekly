/* ============ 云端协同层：通过 Supabase REST API 共享同一份数据 ============ */
(function (global) {
  'use strict';

  var KEY = 'pd_cloud_config_v1';
  var configSource = localStorage.getItem(KEY) ? 'browser' : 'deployed';
  var cfg = load();
  var timer = null;
  var pushing = false;
  var applying = false;
  var suspended = false;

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

  async function pull() {
    if (!ready()) return { ok: false, msg: '云端未启用' };
    var res = await fetch(base() + '?id=eq.main&select=payload,updated_at&limit=1', { headers: head(), cache: 'no-store' });
    if (!res.ok) throw new Error(errText(res, await res.text()));
    var rows = await res.json();
    if (rows && rows.length && rows[0].payload) {
      var remoteMigrated = !!(rows[0].payload.settings && rows[0].payload.settings.checkinsMigratedFromReports);
      applying = true;
      try { global.DB.importJSON(JSON.stringify(rows[0].payload)); }
      finally { applying = false; }
      var localMigrated = !!(global.DB.state.settings && global.DB.state.settings.checkinsMigratedFromReports);
      cfg.lastSync = rows[0].updated_at || new Date().toISOString();
      save();
      if (localMigrated && !remoteMigrated) schedulePush();
      return { ok: true, remote: true, updatedAt: cfg.lastSync };
    }
    var created = await push(true);
    return { ok: true, created: true, updatedAt: created.updatedAt };
  }

  async function push(force) {
    if (!ready()) return { ok: false, msg: '云端未启用' };
    if (pushing && !force) return { ok: false, msg: '正在同步中' };
    pushing = true;
    try {
      var body = { id: 'main', payload: global.DB.state, updated_at: new Date().toISOString() };
      var res = await fetch(base(), {
        method: 'POST',
        headers: head({ Prefer: 'resolution=merge-duplicates' }),
        body: JSON.stringify(body)
      });
      if (!res.ok) throw new Error(errText(res, await res.text()));
      cfg.lastSync = body.updated_at;
      save();
      return { ok: true, updatedAt: cfg.lastSync };
    } finally {
      pushing = false;
    }
  }

  async function test() {
    if (!cfg.url || !cfg.key) return { ok: false, msg: '请先填写 Project URL 和 anon key' };
    var res = await fetch(cfg.url.replace(/\/+$/, '') + '/rest/v1/' + cfg.table + '?select=id&limit=1', { headers: head() });
    if (!res.ok) throw new Error(errText(res, await res.text()));
    await res.text();
    return { ok: true, msg: '连接成功，数据表可访问' };
  }

  function schedulePush() {
    if (!ready() || pushing || applying || suspended) return;
    clearTimeout(timer);
    timer = setTimeout(function () {
      push().catch(function (e) { if (global.console) console.warn('云端同步失败：', e); });
    }, 900);
  }

  function configure(patch) { Object.keys(patch).forEach(function (k) { cfg[k] = patch[k]; }); configSource = 'browser'; save(); }
  function info() {
    return {
      enabled: cfg.enabled, url: cfg.url, key: cfg.key,
      table: cfg.table, lastSync: cfg.lastSync,
      hasKey: !!cfg.key
    };
  }

  global.CloudSync = {
    isEnabled: function () { return cfg.enabled; },
    isPushing: function () { return pushing; },
    isApplying: function () { return applying; },
    isSuspended: function () { return suspended; },
    suspend: function () { clearTimeout(timer); suspended = true; },
    resume: function () { suspended = false; },
    source: function () { return configSource; },
    resetToDeployed: function () { localStorage.removeItem(KEY); configSource = 'deployed'; cfg = load(); },
    info: info,
    configure: configure,
    enable: function () { cfg.enabled = true; save(); },
    disable: function () { cfg.enabled = false; save(); },
    pull: pull,
    push: push,
    test: test,
    schedulePush: schedulePush
  };
})(window);
