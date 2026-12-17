/* ============ 云端协同层：按记录增量同步（多人同时编辑互不覆盖） ============
 * 协议 v2：一条记录 = 云端表里的一行（id = r:集合:记录id）
 *  - 拉取：先做 48 字节元数据探针，确认有变化后才拉取变化行的正文
 *  - 推送：只推送本地真正改动的记录，用 updated_at 做乐观锁避免覆盖别人
 *  - 兼容：仍会低频维护旧版 main 汇总行，老版本客户端不会数据断层
 * ==================================================================== */
(function (global) {
  'use strict';

  var KEY = 'pd_cloud_config_v1';
  var ROWS_KEY = 'pd_cloud_rows_v2';      // 云端行元数据：id -> { u: updated_at, t: 记录时间戳 }
  var LEGACY_KEY = 'pd_cloud_legacy_v2';  // 旧版本 main 行的兼容状态
  var PROTO_KEY = 'pd_cloud_proto_v2';    // 本机是否已完成 v2 明细行迁移

  var BASE_POLL = 15000;        // 基础轮询间隔
  var MAX_POLL = 45000;         // 空闲时最长间隔
  var FULL_CHECK_MS = 120000;   // 每 2 分钟做一次完整行清单核对，防止漏同步
  var LEGACY_PROBE_MS = 120000; // 旧版本 main 行探测间隔
  var LEGACY_WRITE_MS = 900000; // 旧版本快照最短写入间隔
  var LEGACY_ACTIVE_MS = 86400000;  // 检测到旧客户端后继续维护快照 24 小时
  var LEGACY_GRACE_MS = 7 * 86400000; // 升级后 7 天过渡期内维护旧快照
  var PUSH_BATCH = 4;           // 并发推送条数

  var configSource = localStorage.getItem(KEY) ? 'browser' : 'deployed';
  var cfg = load();
  var rowMeta = loadJson(ROWS_KEY, {});
  var legacyMeta = loadJson(LEGACY_KEY, {});

  var timer = null;        // 推送防抖
  var pollTimer = null;    // 轮询
  var syncing = false;
  var pending = false;
  var suspended = false;
  var lastError = '';
  var retryDelay = 800;
  var MAX_RETRY_DELAY = 30000;
  var pollDelay = BASE_POLL;
  var clockOffset = 0;     // 服务端与本机的时间差（毫秒）
  var lastWriteMs = 0;     // 保证写出的 updated_at 单调递增
  var lastFullCheck = 0;
  var lastLegacyProbe = 0;
  var lastLegacyWrite = 0;
  var legacySeenAt = 0;    // 最近一次发现“旧客户端在写 main”的时间
  var legacyUntil = 0;     // 旧快照维护截止时间
  var stats = { pulls: 0, pushes: 0, rows: 0, conflicts: 0 };

  function loadJson(key, def) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return def;
      var o = JSON.parse(raw);
      return (o && typeof o === 'object') ? o : def;
    } catch (e) { return def; }
  }
  function saveJson(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch (e) {}
  }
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
  function enc(v) { return encodeURIComponent(String(v)); }
  function errText(res, text) {
    var t = (text || '').replace(/\s+/g, ' ').trim();
    return t.slice(0, 160) || ('请求失败 HTTP ' + res.status);
  }
  function ready() { return !!(cfg.enabled && cfg.url && cfg.key); }
  function protoReady() {
    try { return localStorage.getItem(PROTO_KEY) === '1'; } catch (e) { return false; }
  }
  function setProtoReady() {
    try { localStorage.setItem(PROTO_KEY, '1'); } catch (e) {}
  }
  function notify(status, changed) {
    try {
      if (global.dispatchEvent && global.CustomEvent) {
        global.dispatchEvent(new global.CustomEvent('cloudsync', { detail: { status: status, changed: !!changed } }));
      }
    } catch (e) {}
  }
  function tsOfEnv(env) {
    if (!env || !env.d) return 0;
    return global.DB && global.DB.tsOf ? global.DB.tsOf(env.d) : (Number(env.d._ts) || 0);
  }

  /* ---------- 时钟对齐：让所有设备写出的 updated_at 处于同一时间轴 ---------- */
  function syncClock(res) {
    try {
      if (!res || !res.headers || !res.headers.get) return;
      var d = res.headers.get('Date');
      if (!d) return;
      var t = Date.parse(d);
      if (!t) return;
      var off = t - Date.now();
      // 只接受合理范围内的偏移，避免异常响应头把本地时钟带偏
      if (Math.abs(off) > 3600000 && Math.abs(off - clockOffset) > 300000) return;
      clockOffset = off;
    } catch (e) {}
  }
  // 写入时间戳带微秒位 + 设备内自增序号，保证同一毫秒内的两次写入也能被区分
  var writeSeq = 0;
  function nowISO() {
    var t = Date.now() + clockOffset;
    if (t <= lastWriteMs) t = lastWriteMs + 1;
    lastWriteMs = t;
    writeSeq = (writeSeq + 1) % 1000;
    var d = new Date(t);
    var ms = String(d.getUTCMilliseconds()).padStart(3, '0');
    return d.toISOString().slice(0, 19) + '.' + ms + String(writeSeq).padStart(3, '0') + 'Z';
  }

  async function req(url, opts) {
    var res = await fetch(url, opts);
    syncClock(res);
    return res;
  }

  /* ---------- 读取：探针 -> 行清单 -> 只有变化的行才拉正文 ---------- */
  async function fetchProbe() {
    var res = await req(base() + '?id=like.r:*&select=updated_at&order=updated_at.desc&limit=1', { headers: head(), cache: 'no-store' });
    if (!res.ok) throw new Error(errText(res, await res.text()));
    var rows = await res.json();
    return (rows && rows.length) ? rows[0].updated_at : '';
  }
  async function fetchMeta() {
    var res = await req(base() + '?id=like.r:*&select=id,updated_at&limit=1000', { headers: head(), cache: 'no-store' });
    if (!res.ok) throw new Error(errText(res, await res.text()));
    var rows = await res.json();
    return Array.isArray(rows) ? rows : [];
  }
  async function fetchRows(ids) {
    if (!ids || !ids.length) return [];
    var list = ids.map(enc).join(',');
    var res = await req(base() + '?id=in.(' + list + ')&select=id,payload,updated_at&limit=1000', { headers: head(), cache: 'no-store' });
    if (!res.ok) throw new Error(errText(res, await res.text()));
    var rows = await res.json();
    return Array.isArray(rows) ? rows : [];
  }
  async function fetchOne(id) {
    var res = await req(base() + '?id=eq.' + enc(id) + '&select=id,payload,updated_at&limit=1', { headers: head(), cache: 'no-store' });
    if (!res.ok) throw new Error(errText(res, await res.text()));
    var rows = await res.json();
    return (rows && rows.length) ? rows[0] : null;
  }
  function knownMax() {
    var max = 0;
    Object.keys(rowMeta).forEach(function (k) {
      var t = Date.parse((rowMeta[k] || {}).u || '');
      if (t && t > max) max = t;
    });
    return max;
  }

  // 增量拉取：绝大多数轮次只花 48 字节探针，有变化时才拉正文
  async function pullRows(force) {
    var full = !!force || (Date.now() - lastFullCheck > FULL_CHECK_MS);
    if (!full) {
      var probe = await fetchProbe();
      var max = knownMax();
      if (!probe) return { changed: false, rows: 0 };
      if (max && Date.parse(probe) <= max) return { changed: false, rows: 0, skipped: true };
    }
    lastFullCheck = Date.now();
    var meta = await fetchMeta();
    stats.rows = meta.length;
    var changedIds = [];
    meta.forEach(function (m) {
      var known = rowMeta[m.id];
      if (!known || known.u !== m.updated_at) changedIds.push(m.id);
    });
    if (!changedIds.length) return { changed: false, rows: 0, metaChanged: false, total: meta.length };
    var rows = await fetchRows(changedIds);
    rows.forEach(function (r) {
      rowMeta[r.id] = { u: r.updated_at, t: tsOfEnv(r.payload) };
    });
    saveJson(ROWS_KEY, rowMeta);
    var res = global.DB && global.DB.mergeRows ? global.DB.mergeRows(rows) : { changed: false };
    stats.pulls++;
    return { changed: !!res.changed, rows: rows.length, metaChanged: true, total: meta.length };
  }

  /* ---------- 推送：只推改动的记录，updated_at 乐观锁防覆盖 ---------- */
  async function pushEntry(e) {
    var env = global.DB.entryEnvelope(e);
    if (!env) return { skipped: true };
    var ts = tsOfEnv(env);
    var rowId = 'r:' + e.c + ':' + e.id;
    var known = rowMeta[rowId];
    var missing = !!(known && known.missing);
    // 远端已经更新（时间戳不低于本地），说明别人改过，本地版本让位
    if (known && !missing && known.t >= ts) return { skipped: true };
    if (!known) {
      var cur = await fetchOne(rowId);
      if (cur) {
        var curTs = tsOfEnv(cur.payload);
        rowMeta[rowId] = { u: cur.updated_at, t: curTs };
        saveJson(ROWS_KEY, rowMeta);
        if (curTs >= ts) return { skipped: true };
        known = rowMeta[rowId];
        missing = false;
      } else {
        missing = true;
      }
    }
    var body = { id: rowId, payload: env, updated_at: nowISO() };
    if (known && !missing) {
      // 带 updated_at 条件的更新：远端被别人改过就返回空数组，不会覆盖
      for (var attempt = 0; attempt < 3; attempt++) {
        var res = await req(base() + '?id=eq.' + enc(rowId) + '&updated_at=eq.' + enc(known.u), {
          method: 'PATCH',
          headers: head({ Prefer: 'return=representation' }),
          body: JSON.stringify(body)
        });
        if (!res.ok) throw new Error(errText(res, await res.text()));
        var affected = await res.json();
        if (affected && affected.length) {
          rowMeta[rowId] = { u: affected[0].updated_at, t: ts };
          saveJson(ROWS_KEY, rowMeta);
          return { ok: true };
        }
        // 冲突：读回远端，按“最后编辑时间”裁决——谁的编辑更晚谁留下
        var fresh = await fetchOne(rowId);
        if (!fresh) { stats.conflicts++; return { conflict: true }; }
        var freshTs = tsOfEnv(fresh.payload);
        rowMeta[rowId] = { u: fresh.updated_at, t: freshTs };
        saveJson(ROWS_KEY, rowMeta);
        if (freshTs >= ts) return { skipped: true };   // 对方改得更晚，本地版本作废
        known = rowMeta[rowId];                         // 本地更晚，用新令牌重写
        body.updated_at = nowISO();
      }
      stats.conflicts++;
      return { conflict: true };
    }
    // 新记录：忽略重复插入，避免并发下覆盖别人刚写的同一行
    var ins = await req(base(), {
      method: 'POST',
      headers: head({ Prefer: 'resolution=ignore-duplicates, return=representation' }),
      body: JSON.stringify([body])
    });
    if (!ins.ok) throw new Error(errText(ins, await ins.text()));
    var inserted = await ins.json();
    if (inserted && inserted.length) {
      rowMeta[rowId] = { u: inserted[0].updated_at, t: ts };
      saveJson(ROWS_KEY, rowMeta);
      return { ok: true };
    }
    // 并发下已被别人插入：重新读一次再用乐观锁更新
    var again = await fetchOne(rowId);
    if (!again) { stats.conflicts++; return { conflict: true }; }
    var againTs = tsOfEnv(again.payload);
    rowMeta[rowId] = { u: again.updated_at, t: againTs };
    saveJson(ROWS_KEY, rowMeta);
    if (againTs >= ts) return { skipped: true };
    var res2 = await req(base() + '?id=eq.' + enc(rowId) + '&updated_at=eq.' + enc(again.updated_at), {
      method: 'PATCH',
      headers: head({ Prefer: 'return=representation' }),
      body: JSON.stringify(body)
    });
    if (!res2.ok) throw new Error(errText(res2, await res2.text()));
    var aff2 = await res2.json();
    if (!aff2 || !aff2.length) { stats.conflicts++; return { conflict: true }; }
    rowMeta[rowId] = { u: aff2[0].updated_at, t: ts };
    saveJson(ROWS_KEY, rowMeta);
    return { ok: true };
  }

  async function pushEntries() {
    if (!global.DB || !global.DB.dirtyEntries) return { pushed: 0, conflicts: 0, skipped: 0 };
    var entries = global.DB.dirtyEntries();
    if (!entries.length) return { pushed: 0, conflicts: 0, skipped: 0 };
    var pushed = 0, conflicts = 0, skipped = 0;
    function ridOf(e) { return 'r:' + e.c + ':' + e.id; }

    // 1) 批量确认“本机还没见过的行”在远端是否存在（首次迁移时一次性搞定）
    var unknown = entries.filter(function (e) { return !rowMeta[ridOf(e)]; });
    if (unknown.length) {
      var found = await fetchRows(unknown.map(ridOf));
      var byId = {};
      found.forEach(function (r) { byId[r.id] = r; });
      unknown.forEach(function (e) {
        var rid = ridOf(e);
        if (byId[rid]) rowMeta[rid] = { u: byId[rid].updated_at, t: tsOfEnv(byId[rid].payload) };
        else rowMeta[rid] = { u: '', t: -1, missing: true };
      });
      saveJson(ROWS_KEY, rowMeta);
    }

    // 2) 新记录批量写入（一次最多 40 行，避免逐条往返）
    var inserts = entries.filter(function (e) { var m = rowMeta[ridOf(e)]; return !!(m && m.missing); });
    for (var i = 0; i < inserts.length; i += 40) {
      var chunk = inserts.slice(i, i + 40);
      var body = [];
      chunk.forEach(function (e) {
        var env = global.DB.entryEnvelope(e);
        if (env) body.push({ id: ridOf(e), payload: env, updated_at: nowISO() });
      });
      if (!body.length) continue;
      var ins = await req(base(), {
        method: 'POST',
        headers: head({ Prefer: 'resolution=ignore-duplicates, return=representation' }),
        body: JSON.stringify(body)
      });
      if (!ins.ok) throw new Error(errText(ins, await ins.text()));
      var inserted = await ins.json();
      var done = {};
      (inserted || []).forEach(function (r) {
        rowMeta[r.id] = { u: r.updated_at, t: tsOfEnv(r.payload) };
        done[r.id] = 1;
        var e = chunk.find(function (x) { return ridOf(x) === r.id; });
        if (e) { pushed++; global.DB.clearDirty([e]); }
      });
      // 并发场景：别人先一步插入了同样的行，这里要把远端真实状态读回来，
      // 否则这一行会被一直当成“本地没有”而重复插入
      var missed = chunk.filter(function (e) { return !done[ridOf(e)]; });
      if (missed.length) {
        var back = await fetchRows(missed.map(ridOf));
        var byId2 = {};
        back.forEach(function (r) { byId2[r.id] = r; });
        missed.forEach(function (e) {
          var rid = ridOf(e);
          if (byId2[rid]) rowMeta[rid] = { u: byId2[rid].updated_at, t: tsOfEnv(byId2[rid].payload) };
          else rowMeta[rid] = { u: '', t: -1, missing: true };
        });
        saveJson(ROWS_KEY, rowMeta);
      }
    }

    // 3) 已存在的行逐条乐观锁更新（冲突即时按“最后编辑时间”裁决）
    var rest = entries.filter(function (e) { var m = rowMeta[ridOf(e)]; return !!(m && !m.missing); });
    for (var j = 0; j < rest.length; j += PUSH_BATCH) {
      var batch = rest.slice(j, j + PUSH_BATCH);
      var results = await Promise.all(batch.map(function (e) {
        return pushEntry(e).catch(function (err) { return { error: err }; });
      }));
      for (var k = 0; k < results.length; k++) {
        var r2 = results[k] || {};
        var e2 = batch[k];
        if (r2.error) throw r2.error;
        if (r2.conflict) { conflicts++; continue; }
        if (r2.skipped) skipped++; else pushed++;
        global.DB.clearDirty([e2]);
      }
    }
    stats.pushes += pushed;
    return { pushed: pushed, conflicts: conflicts, skipped: skipped };
  }

  /* ---------- 旧版本 main 汇总行兼容（过渡期保留，不影响增量主链路） ---------- */
  function legacyShouldWrite() {
    var now = Date.now();
    if (!legacyMeta.until) { legacyMeta.until = now + LEGACY_GRACE_MS; saveJson(LEGACY_KEY, legacyMeta); }
    if (now < legacyMeta.until) return true;
    return !!(legacyMeta.seenAt && (now - legacyMeta.seenAt < LEGACY_ACTIVE_MS));
  }
  async function syncLegacy(force) {
    var now = Date.now();
    if (!force && (now - lastLegacyProbe < LEGACY_PROBE_MS)) return { changed: false, exists: legacyMeta.exists === true };
    lastLegacyProbe = now;
    var res = await req(base() + '?id=eq.main&select=updated_at&limit=1', { headers: head(), cache: 'no-store' });
    if (!res.ok) return { changed: false, exists: false };
    var rows = await res.json();
    var remote = (rows && rows.length) ? rows[0].updated_at : '';
    legacyMeta.exists = !!remote;
    if (!remote || remote === legacyMeta.u) { saveJson(LEGACY_KEY, legacyMeta); return { changed: false, exists: !!remote }; }
    var full = await fetchOne('main');
    if (!full || !full.payload) return { changed: false, exists: !!remote };
    legacyMeta.u = full.updated_at;
    saveJson(LEGACY_KEY, legacyMeta);
    var merged = global.DB && global.DB.mergeJSON ? global.DB.mergeJSON(JSON.stringify(full.payload)) : { changed: false };
    if (merged && merged.changed) {
      // 旧客户端写入的数据也补写成明细行，避免只在 main 里留一份
      if (global.DB.markAllDirty) global.DB.markAllDirty();
      legacyMeta.seenAt = Date.now();
      saveJson(LEGACY_KEY, legacyMeta);
    }
    return { changed: !!(merged && merged.changed), exists: true };
  }
  async function writeLegacy(hadChanges) {
    if (!legacyShouldWrite()) return;
    var now = Date.now();
    if (now - lastLegacyWrite < LEGACY_WRITE_MS) return;
    if (!hadChanges) return;
    if (!global.DB || !global.DB.state) return;
    // 写之前先把 main 读回来合并，避免覆盖旧客户端刚写的内容
    var cur = await fetchOne('main');
    if (cur && cur.payload) {
      var m = global.DB.mergeJSON(JSON.stringify(cur.payload));
      if (m && m.changed && global.DB.markAllDirty) global.DB.markAllDirty();
      legacyMeta.u = cur.updated_at;
      saveJson(LEGACY_KEY, legacyMeta);
    }
    var known = legacyMeta.u;
    var body = { id: 'main', payload: global.DB.state, updated_at: nowISO() };
    var res;
    if (known) {
      res = await req(base() + '?id=eq.main&updated_at=eq.' + enc(known), {
        method: 'PATCH', headers: head({ Prefer: 'return=representation' }), body: JSON.stringify(body)
      });
      if (!res.ok) throw new Error(errText(res, await res.text()));
      var aff = await res.json();
      if (!aff || !aff.length) return;   // 别人刚写过，本轮跳过
      legacyMeta.u = aff[0].updated_at;
    } else {
      res = await req(base(), {
        method: 'POST', headers: head({ Prefer: 'resolution=ignore-duplicates, return=representation' }),
        body: JSON.stringify([body])
      });
      if (!res.ok) throw new Error(errText(res, await res.text()));
      var ins = await res.json();
      if (ins && ins.length) legacyMeta.u = ins[0].updated_at;
    }
    lastLegacyWrite = Date.now();
    saveJson(LEGACY_KEY, legacyMeta);
  }

  /* ---------- 一轮同步：先拉后推，避免用旧数据覆盖别人的新数据 ---------- */
  async function syncOnce(force) {
    if (!ready()) return { ok: false, msg: '云端未启用' };
    if (syncing) { pending = true; return { ok: false, msg: '正在同步中' }; }
    syncing = true;
    notify('syncing', false);
    var changed = false;
    try {
      var first = !protoReady();
      // 先拉取：拿到远端最新，再用本地增量推送，避免用旧数据覆盖别人的新数据
      var pull = await pullRows(force);
      changed = changed || pull.changed;
      // 旧版本 main 行：合并进来（兼容老客户端写入的数据）
      var legacy = await syncLegacy(force);
      changed = changed || legacy.changed;
      // 新设备首次打开：只要已经有真实业务数据，就丢弃本地残留的演示种子
      if (global.DB && global.DB.hasSeedRecords && global.DB.hasSeedRecords() &&
          global.DB.hasRealData && global.DB.hasRealData() && global.DB.dropSeedRecords) {
        global.DB.dropSeedRecords();
      }
      // 本机第一次使用增量协议：把本地数据整体写成分明细行，完成迁移
      if (first && global.DB && global.DB.markAllDirty) global.DB.markAllDirty();
      var push = await pushEntries();
      changed = changed || push.pushed > 0;
      var hadChanges = push.pushed > 0;   // 只有本机确实改了内容才维护旧版快照
      try { await writeLegacy(hadChanges); } catch (e) { /* 兼容链路失败不影响主流程 */ }
      if (first) setProtoReady();
      lastError = '';
      cfg.lastSync = new Date().toISOString();
      save();
      return {
        ok: true, remote: true, changed: changed,
        pushed: push.pushed, conflicts: push.conflicts, rows: pull.rows || 0,
        updatedAt: cfg.lastSync
      };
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

  async function pull(force) { return syncOnce(!!force); }
  async function push(force) {
    if (force && global.DB && global.DB.markAllDirty) global.DB.markAllDirty();
    return syncOnce(!!force);
  }

  async function test() {
    if (!cfg.url || !cfg.key) return { ok: false, msg: '请先填写 Project URL 和 anon key' };
    var res = await fetch(cfg.url.replace(/\/+$/, '') + '/rest/v1/' + cfg.table + '?select=id&limit=1', { headers: head() });
    if (!res.ok) throw new Error(errText(res, await res.text()));
    await res.text();
    return { ok: true, msg: '连接成功，数据表可访问' };
  }

  /* ---------- 自适应轮询：空闲降频、后台暂停、回到前台立即补齐 ---------- */
  function schedulePoll(delay) {
    clearTimeout(pollTimer);
    pollTimer = setTimeout(pollTick, typeof delay === 'number' ? delay : pollDelay);
  }
  async function pollTick() {
    pollTimer = null;
    if (!ready() || suspended) return;
    if (global.document && global.document.hidden) return;         // 页面在后台：不发请求
    if (global.navigator && global.navigator.onLine === false) return; // 断网：不发请求
    var r = null;
    try { r = await syncOnce(false); }
    catch (e) { if (global.console) console.warn('轮询同步失败：', e); }
    if (r && r.ok) {
      if (r.changed) { pollDelay = BASE_POLL; }
      else pollDelay = Math.min(Math.round(pollDelay * 1.4), MAX_POLL);
    } else {
      pollDelay = Math.min(Math.round(pollDelay * 1.5), MAX_POLL);
    }
    schedulePoll();
  }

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
      lastError: lastError,
      protocol: 2, rows: Object.keys(rowMeta).length, pollMs: pollDelay
    };
  }
  function status() {
    if (!ready()) return 'offline';
    if (syncing) return 'syncing';
    if (pending || (global.DB && global.DB.isDirty && global.DB.isDirty())) return 'pending';
    if (lastError) return 'error';
    return 'idle';
  }

  /* ---------- 页面可见性与网络状态 ---------- */
  if (global.document && global.document.addEventListener) {
    global.document.addEventListener('visibilitychange', function () {
      if (global.document.hidden) { clearTimeout(pollTimer); pollTimer = null; return; }
      // 回到前台：立刻补一次，之后恢复正常轮询
      pollDelay = BASE_POLL;
      schedulePoll(300);
    });
  }
  if (global.addEventListener) {
    global.addEventListener('online', function () { pollDelay = BASE_POLL; schedulePoll(500); });
    global.addEventListener('offline', function () { clearTimeout(pollTimer); pollTimer = null; });
  }
  schedulePoll(BASE_POLL);

  global.CloudSync = {
    isEnabled: function () { return cfg.enabled; },
    isPushing: function () { return syncing; },
    isApplying: function () { return false; },
    isSuspended: function () { return suspended; },
    suspend: function () { clearTimeout(timer); clearTimeout(pollTimer); suspended = true; },
    resume: function () { suspended = false; pollDelay = BASE_POLL; schedulePoll(500); schedulePush(); },
    source: function () { return configSource; },
    resetToDeployed: function () {
      clearTimeout(timer);
      localStorage.removeItem(KEY);
      configSource = 'deployed';
      cfg = load();
      schedulePoll(500);
    },
    info: info,
    status: status,
    stats: function () { return stats; },
    configure: configure,
    enable: function () { cfg.enabled = true; save(); schedulePush(); },
    disable: function () { cfg.enabled = false; save(); clearTimeout(timer); },
    pull: pull,
    push: push,
    test: test,
    schedulePush: schedulePush
  };
})(window);
