/* ============ 应用主逻辑：视图渲染、交互、弹窗、图表 ============ */
(function () {
  'use strict';

  var VIEW_META = {
    dashboard: ['数据看板', '部门工作全景概览'],
    checkins: ['任务打卡', '每日任务进度与工时记录'],
    summary: ['工作汇总', '按周自动汇总的团队工作数据'],
    tasks: ['任务看板', '团队任务协作与进度跟踪'],
    calendar: ['日程日历', '会议、截止日与团队安排'],
    employees: ['员工档案', '部门成员信息维护'],
    announcements: ['公告通知', '部门信息发布与同步'],
    docs: ['资料库', '规范、文档与资料归档'],
    settings: ['数据与设置', '备份导入、管理员设置']
  };

  var state = { view: 'dashboard', modal: null, confirmCb: null, calMonth: null, batchSel: {}, taskEmp: '', visWeek: '', panelEmp: '', ckRange: 'week', taskRange: 'undone', ckTaskRange: 'week', ckTaskKw: '', taskDoneOpen: false };
  var maskArmed = false;
  var PRIO_LEVELS = ['高', '中', '低'];
  var CHECKIN_STATUS = { progress: '推进中', done: '已完成', blocked: '受阻' };
  var BIZ_KEYS = ['reports', 'logs', 'checkins', 'tasks', 'announcements', 'events', 'docs'];
  var charts = {};
  var $ = function (sel) { return document.querySelector(sel); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var THEME_KEY = 'product_design_theme_v1';
  function getTheme() {
    try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; }
    catch (e) { return 'dark'; }
  }
  function applyTheme(theme) {
    var t = theme === 'light' ? 'light' : 'dark';
    try { document.documentElement.setAttribute('data-theme', t); } catch (e) {}
    var btn = $('#themeToggle');
    if (btn) {
      btn.innerHTML = '<i class="fa-solid ' + (t === 'light' ? 'fa-moon' : 'fa-sun') + '"></i>';
      btn.title = t === 'light' ? '切换到深色科技主题' : '切换到简约明亮主题';
      btn.setAttribute('aria-label', btn.title);
    }
  }
  function setTheme(theme, silent) {
    var t = theme === 'light' ? 'light' : 'dark';
    try { localStorage.setItem(THEME_KEY, t); } catch (e) {}
    applyTheme(t);
    if (!silent) toast(t === 'light' ? '已切换到简约明亮主题' : '已切换到深色科技主题', 'info');
  }
  var isAdmin = function () { return sessionStorage.getItem('pd_admin') === '1'; };
  var activeEmps = function () { return DB.list('employees').filter(function (e) { return e.status === 'active'; }); };
  var empById = function (id) { return DB.find('employees', id); };
  function empName(id) { var e = empById(id); return e ? e.name : '未知成员'; }
  function safeColor(c) {
    var s = String(c == null ? '' : c).trim();
    return /^#[0-9a-fA-F]{3,8}$/.test(s) ? s : '#7c7cff';
  }
  function safeUrl(u) {
    var s = String(u == null ? '' : u).trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s) || /^\/\//.test(s)) return s;
    return '';
  }
  function avatar(id, size) {
    var e = empById(id);
    var name = e ? String(e.name || '?') : '?';
    var color = e ? safeColor(e.color) : '#94a3b8';
    return '<span class="avatar ' + (size || '') + '" style="background:' + esc(color) + '">' + esc(name.slice(-2)) + '</span>';
  }
  function fmtDate(s) { return s ? String(s).slice(0, 10).replace(/-/g, '/') : '—'; }
  function prioBadge(level) {
    var cls = level === '高' ? 'red' : level === '中' ? 'amber' : 'green';
    return '<span class="badge ' + cls + '">' + esc(level || '中') + '</span>';
  }
  function batchBox(type, id) {
    var sel = state.batchSel[type] || [];
    return '<input type="checkbox" class="batch-check" data-batch="' + type + '" data-id="' + id + '"' +
      (sel.indexOf(id) >= 0 ? ' checked' : '') + '>';
  }
  function batchAllBox(type, ids) {
    var sel = state.batchSel[type] || [];
    var all = ids.length > 0 && ids.every(function (id) { return sel.indexOf(id) >= 0; });
    return '<input type="checkbox" class="batch-all" data-batch-all="' + type + '"' + (all ? ' checked' : '') + '>';
  }
  function batchBar(type) {
    var n = (state.batchSel[type] || []).length;
    if (!n) return '';
    return '<div class="batch-bar"><span><i class="fa-solid fa-circle-check"></i> 已选择 ' + n + ' 项</span>' +
      '<button class="btn btn-danger btn-sm" data-action="batch-delete" data-type="' + type + '"><i class="fa-solid fa-trash"></i>批量删除</button>' +
      '<button class="btn btn-outline btn-sm" data-action="batch-clear" data-type="' + type + '">取消选择</button></div>';
  }
  function nowStamp() {
    var d = new Date();
    return DB.today() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function editTip(rec) {
    if (!rec) return '';
    var dev = rec._device ? DB.deviceLabel(rec._device) : '旧数据';
    var ts = rec._ts ? new Date(rec._ts).toLocaleString('zh-CN') : (rec.updatedAt || rec.createdAt || '');
    return '最后编辑：' + dev + (ts ? ' · ' + ts : '');
  }
  function toast(msg, type) {
    var root = $('#toastRoot');
    var el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    var icon = type === 'error' ? 'fa-circle-xmark' : (type === 'info' ? 'fa-circle-info' : 'fa-circle-check');
    el.innerHTML = '<i class="fa-solid ' + icon + '"></i><span>' + esc(msg) + '</span>';
    root.appendChild(el);
    setTimeout(function () { el.style.opacity = '0'; el.style.transform = 'translateX(16px)'; }, 2600);
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 3000);
  }
  function requireAdmin() {
    if (isAdmin()) return true;
    openLogin();
    toast('该操作需要管理员权限，请先登录', 'info');
    return false;
  }

  /* ---------- 弹窗 ---------- */
  function destroyModalCharts() {
    Object.keys(charts).forEach(function (id) {
      if (id.indexOf('empPanel_') === 0) { try { charts[id].destroy(); } catch (e) {} delete charts[id]; }
    });
  }
  function openModal(html, cls) {
    if (draft) cancelDraft();   // 弹窗被替换时，先回滚自动保存的内容
    state.modal = true;
    maskArmed = false;
    destroyModalCharts();
    $('#modalRoot').innerHTML =
      '<div class="modal-mask" data-action="mask-click">' +
      '<div class="modal ' + (cls || '') + '">' + html + '</div></div>';
    document.body.style.overflow = 'hidden';
  }
  function closeModal() {
    if (draft) cancelDraft();
    state.modal = null;
    state.confirmCb = null;
    state.editingId = null;
    destroyModalCharts();
    $('#modalRoot').innerHTML = '';
    document.body.style.overflow = '';
    maskArmed = false;
  }
  function modalHead(title, sub) {
    return '<div class="modal-head"><div><h3>' + esc(title) + '</h3>' +
      (sub ? '<p>' + esc(sub) + '</p>' : '') +
      '</div><button class="close-x" data-action="close-modal" aria-label="关闭"><i class="fa-solid fa-xmark"></i></button></div>';
  }
  function modalFoot(okText, form) {
    return '<div class="modal-foot"><button class="btn btn-outline" data-action="close-modal">取消</button>' +
      '<button class="btn btn-primary" type="submit" ' + (form ? 'form="' + form + '"' : '') + '>' + esc(okText) + '</button></div>';
  }
  function confirmAction(msg, cb) {
    state.confirmCb = cb;
    openModal(
      modalHead('请确认') +
      '<div class="modal-body" style="font-size:13px;line-height:1.8">' + esc(msg) + '</div>' +
      '<div class="modal-foot"><button class="btn btn-outline" data-action="close-modal">取消</button>' +
      '<button class="btn btn-danger" data-action="confirm-yes">确认执行</button></div>', 'narrow');
  }
  function openLogin() {
    openModal(
      modalHead('管理员登录', '管理员可维护员工档案、任务选项、数据与系统设置') +
      '<form id="loginForm">' +
      '<div class="modal-body"><div class="form-group"><label class="form-label">管理员密码<span class="req">*</span></label>' +
      '<input class="form-input" type="password" id="adminPwd" name="adminPwd" placeholder="请输入管理员密码" autocomplete="off" required autofocus></div>' +
      '<p class="form-hint">演示环境默认密码：1594597（可在“数据与设置”中修改）</p></div>' +
      modalFoot('登录', 'loginForm') + '</form>', 'narrow');
    setTimeout(function () { var el = $('#adminPwd'); if (el) el.focus(); }, 50);
  }

  /* ---------- 表单草稿：本地暂存 + 停止输入 1.2 秒后自动保存 ---------- */
  var DRAFT_KEY = 'pd_form_drafts_v1';
  var DRAFT_DELAY = 1200;
  var draft = null;

  function loadDrafts() {
    try {
      var o = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}');
      return (o && typeof o === 'object') ? o : {};
    } catch (e) { return {}; }
  }
  function draftKey(form, id) { return form + ':' + (id || 'new'); }
  function getDraft(form, id) { return loadDrafts()[draftKey(form, id)] || null; }
  function putDraft(form, id, data) {
    var all = loadDrafts();
    all[draftKey(form, id)] = data;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(all)); } catch (e) {}
  }
  function dropDraft(form, id) {
    var all = loadDrafts();
    delete all[draftKey(form, id)];
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(all)); } catch (e) {}
  }
  // 打开表单时恢复上次未提交的内容
  function restoreDraft(form, id, f) {
    var d = getDraft(form, id);
    if (!d || !d.fields) return null;
    Object.keys(d.fields).forEach(function (k) {
      if (f[k] === undefined || f[k] === '') f[k] = d.fields[k];
    });
    return d;
  }
  function draftHint(text) {
    var el = document.getElementById('draftHint');
    if (!el) return;
    el.textContent = text;
    el.style.display = 'inline-block';
  }
  function startDraft(form, coll, id, required) {
    var base = null;
    if (id) {
      var rec = DB.find(coll, id);
      if (rec) base = JSON.parse(JSON.stringify(rec));
    }
    draft = {
      form: form, coll: coll, id: id || null, fields: {}, base: base,
      applied: null, appliedTs: 0, timer: null, required: required || []
    };
    // 在弹窗底部挂一个状态位，提示“已暂存 / 已自动保存”
    var modal = document.querySelector('#modalRoot .modal');
    if (modal && !document.getElementById('draftHint')) {
      var hint = document.createElement('div');
      hint.id = 'draftHint';
      hint.className = 'draft-hint';
      hint.style.display = 'none';
      var foot = modal.querySelector('.modal-foot');
      if (foot) foot.insertBefore(hint, foot);
      else modal.appendChild(hint);
    }
  }
  function stageDraft(el) {
    if (!draft || !el || !el.name) return;
    draft.fields[el.name] = el.value;
    clearTimeout(draft.timer);
    draft.timer = setTimeout(draftIdle, DRAFT_DELAY);
    draftHint('正在输入…');
  }
  // 停止输入 1.2 秒：本地暂存草稿；编辑已有记录时自动写入该条记录
  function draftIdle() {
    if (!draft) return;
    putDraft(draft.form, draft.id, { fields: draft.fields, at: Date.now() });
    if (!draft.id || !draft.base) { draftHint('草稿已暂存到本机'); return; }
    var rec = DB.find(draft.coll, draft.id);
    if (!rec) { dropDraft(draft.form, draft.id); draft = null; return; }
    var patch = {}, skip = false;
    Object.keys(draft.fields).forEach(function (k) {
      var v = draft.fields[k];
      if (draft.required.indexOf(k) >= 0 && !String(v == null ? '' : v).trim()) { skip = true; return; }
      patch[k] = v;
    });
    if (skip || !Object.keys(patch).length) { draftHint('必填项未完成，暂未自动保存'); return; }
    var same = Object.keys(patch).every(function (k) {
      return String(rec[k] == null ? '' : rec[k]) === String(patch[k] == null ? '' : patch[k]);
    });
    if (same) { draftHint('已自动保存'); return; }
    var updated = DB.update(draft.coll, draft.id, patch);
    if (!updated) return;
    draft.applied = patch;
    draft.appliedTs = updated._ts || 0;
    draftHint('已自动保存于 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false }));
  }
  // 关闭/取消表单：回滚自动保存的内容（若期间没有别人改动过），并清掉草稿
  function cancelDraft() {
    if (!draft) return;
    clearTimeout(draft.timer);
    var d = draft;
    draft = null;
    dropDraft(d.form, d.id);
    if (!d.applied || !d.id || !d.base) return;
    var rec = DB.find(d.coll, d.id);
    if (!rec) return;
    if (d.appliedTs && rec._ts && rec._ts !== d.appliedTs) return;
    var patch = {};
    Object.keys(d.applied).forEach(function (k) { patch[k] = d.base[k]; });
    DB.update(d.coll, d.id, patch);
  }

  /* ---------- 下拉选项 ---------- */
  function empOptions(selected, includeAll) {
    var html = includeAll ? '<option value="">全部成员</option>' : '<option value="">请选择员工</option>';
    var list = activeEmps().slice();
    // 已离职但仍持有历史记录的成员要保留在选项里，否则保存时会丢失归属
    if (selected) {
      var cur = empById(selected);
      if (cur && !list.some(function (e) { return e.id === selected; })) list.unshift(cur);
    }
    list.forEach(function (e) {
      html += '<option value="' + esc(e.id) + '"' + (e.id === selected ? ' selected' : '') + '>' +
        esc(e.name) + ' · ' + esc(e.position || '') + (e.status === 'active' ? '' : '（已离职）') + '</option>';
    });
    return html;
  }
  function recentWeeks(n) {
    var arr = [];
    for (var i = 0; i < (n || 8); i++) arr.push(DB.weekKeyOf(DB.dayOffset(-i * 7)));
    return arr;
  }

  /* ---------- 周次口径：所有可视化默认按“当周”统计 ---------- */
  function visWeek() { return state.visWeek || DB.currentWeek(); }
  function isCurrentWeek(w) { return (w || visWeek()) === DB.currentWeek(); }
  function weekText(w) { return isCurrentWeek(w) ? '本周' : '所选周'; }
  function weekRangeText(w) {
    var r = DB.weekRange(w || visWeek());
    return r.start ? r.start.replace(/-/g, '/') + ' 至 ' + r.end.replace(/-/g, '/') : String(w || '');
  }
  function prevWeekKey(w) {
    var r = DB.weekRange(w || visWeek());
    if (!r.start) return DB.currentWeek();
    var d = new Date(r.start + 'T12:00:00');
    d.setDate(d.getDate() - 7);
    return DB.weekKeyOf(d);
  }
  function checkinsOfWeek(w) {
    var r = DB.weekRange(w || visWeek());
    if (!r.start) return [];
    return DB.list('checkins').filter(function (c) { return c.date >= r.start && c.date <= r.end; });
  }
  function tasksOfWeek(w) {
    var r = DB.weekRange(w || visWeek());
    if (!r.start) return [];
    return DB.list('tasks').filter(function (t) { return !!t.dueDate && t.dueDate >= r.start && t.dueDate <= r.end; });
  }
  function weekOptionsHtml(selected, count) {
    var weeks = recentWeeks(count || 12);
    if (selected && weeks.indexOf(selected) < 0) weeks.unshift(selected);
    return weeks.map(function (w) {
      var r = DB.weekRange(w);
      return '<option value="' + esc(w) + '"' + (w === selected ? ' selected' : '') + '>' +
        esc((r.start ? r.start.replace(/-/g, '/') + ' 至 ' + r.end.replace(/-/g, '/') : w) + ' · ' + w) + '</option>';
    }).join('');
  }
  function weekFilterBar(id, hint) {
    var w = visWeek();
    return '<div class="card" style="margin-bottom:14px"><div class="toolbar" style="align-items:center">' +
      '<span class="small muted"><i class="fa-regular fa-calendar"></i> 统计周次</span>' +
      '<select class="form-select" id="' + id + '">' + weekOptionsHtml(w) + '</select>' +
      '<span class="small muted">' + esc(hint || ('默认显示当周数据（' + weekRangeText(w) + '），趋势图保留近 8 周对比')) + '</span>' +
      '</div></div>';
  }
  function weekOptions(selected, includeAll) {
    var html = includeAll ? '<option value="">全部周次</option>' : '';
    recentWeeks(12).forEach(function (w) {
      html += '<option value="' + w + '"' + (w === selected ? ' selected' : '') + '>' +
        esc(w) + '（' + DB.weekRange(w).start + ' 起）</option>';
    });
    return html;
  }
  var CATEGORIES = ['产品设计', '视觉设计', '交互设计', '用户研究', '研发协作', '会议协作', '其他'];
  var PROJECTS = ['会员中心改版', '设计系统 2.0', '移动端体验优化', '数据看板', '品牌升级', '官网专题'];
  function parseOptionLines(text, fallback) {
    var list = String(text == null ? '' : text).split(/[\n,，]/).map(function (x) { return x.trim(); }).filter(Boolean);
    var seen = {}, out = [];
    list.forEach(function (x) { if (!seen[x]) { seen[x] = 1; out.push(x); } });
    return out.length ? out : fallback.slice();
  }
  function taskTypes() {
    var s = (DB.state && DB.state.settings) || {};
    return parseOptionLines(s.taskTypes, CATEGORIES);
  }
  function projectList() {
    var s = (DB.state && DB.state.settings) || {};
    return parseOptionLines(s.projects, PROJECTS);
  }
  function options(list, selected) {
    return list.map(function (x) {
      return '<option value="' + esc(x) + '"' + (x === selected ? ' selected' : '') + '>' + esc(x) + '</option>';
    }).join('');
  }

  /* ---------- 路由 ---------- */
  function navigate(view) {
    if (!VIEW_META[view]) view = 'dashboard';
    if (location.hash !== '#' + view) { location.hash = view; return; }
    render();
  }
  function updateCloudChip() {
    var el = $('#cloudChip'), txt = $('#cloudChipText');
    if (!el || !txt) return;
    var on = !!(window.CloudSync && CloudSync.isEnabled());
    el.classList.toggle('online', on);
    if (!on) { txt.textContent = '本地模式'; el.title = ''; return; }
    var st = CloudSync.status ? CloudSync.status() : 'idle';
    txt.textContent = st === 'syncing' ? '同步中…' : st === 'pending' ? '待同步' : st === 'error' ? '同步异常' : '云端协同';
    var ci = CloudSync.info();
    el.title = '当前设备：' + DB.deviceLabel() + '（' + DB.device() + '）' + (ci.lastSync ? '\n上次同步：' + ci.lastSync : '') +
      (ci.protocol ? '\n增量协议 v' + ci.protocol + ' · 云端明细 ' + (ci.rows || 0) + ' 条 · 轮询 ' + Math.round((ci.pollMs || 15000) / 1000) + ' 秒' : '');
  }
  function render(keepScroll) {
    var scrollTop = keepScroll ? (window.scrollY || (document.documentElement && document.documentElement.scrollTop) || 0) : 0;
    applyTheme(getTheme());
    var hash = (location.hash || '').replace('#', '');
    if (hash === 'reports') hash = 'summary';
    if (hash === 'logs') hash = 'checkins';
    state.view = VIEW_META[hash] ? hash : 'dashboard';
    $('#pageTitle').textContent = VIEW_META[state.view][0];
    $('#pageSubtitle').textContent = VIEW_META[state.view][1];
    document.querySelectorAll('.nav-item').forEach(function (a) {
      a.classList.toggle('active', a.dataset.view === state.view);
    });
    $('#adminBtn').classList.toggle('is-admin', isAdmin());
    $('#adminBtnText').textContent = isAdmin() ? '管理员已登录' : '管理员登录';
    $('#sideMode').textContent = isAdmin() ? '管理员模式' : '访客模式';
    $('#sideModeDesc').textContent = isAdmin() ? '可维护员工、选项与数据' : '任务打卡全员可用';
    $('#todayText').textContent = DB.today().replace(/-/g, '/');
    updateCloudChip();
    Object.keys(charts).forEach(function (id) { try { charts[id].destroy(); } catch (e) {} delete charts[id]; });
    var fn = {
      dashboard: viewDashboard, employees: viewEmployees, summary: viewSummary,
      checkins: viewCheckins, tasks: viewTasks, calendar: viewCalendar,
      announcements: viewAnnouncements, docs: viewDocs, settings: viewSettings
    }[state.view];
    $('#view').innerHTML = fn();
    if (state.view === 'dashboard') renderCharts();
    window.scrollTo({ top: scrollTop, behavior: 'instant' });
  }

  /* ---------- 首页 BI 看板 ---------- */
  function stats(week) {
    var w = week || visWeek();
    var checkins = DB.list('checkins');
    var today = DB.today();
    var weekCheckins = checkinsOfWeek(w);
    var prevCheckins = checkinsOfWeek(prevWeekKey(w));
    var hours = weekCheckins.reduce(function (sum, c) { return sum + (Number(c.hours) || 0); }, 0);
    var activeIds = {};
    weekCheckins.forEach(function (c) { activeIds[c.employeeId] = 1; });
    var weekTasks = tasksOfWeek(w);
    return {
      curWeek: w,
      weekLabel: weekText(w),
      weekRange: weekRangeText(w),
      todayCount: checkins.filter(function (c) { return c.date === today; }).length,
      weekCount: weekCheckins.length,
      prevCount: prevCheckins.length,
      activePeople: Object.keys(activeIds).length,
      hours: Math.round(hours * 10) / 10,
      weekCheckins: weekCheckins,
      weekTasks: weekTasks,
      pendingTasks: weekTasks.filter(function (t) { return t.status !== 'done'; }).length,
      doneTasks: weekTasks.filter(function (t) { return t.status === 'done'; }).length
    };
  }
  function kpiCard(opts) {
    return '<div class="kpi-card" style="--kpi-bg:' + opts.bg + ';--kpi-color:' + opts.color + '">' +
      '<div class="kpi-top"><div class="kpi-icon"><i class="fa-solid ' + opts.icon + '"></i></div>' +
      '<span class="kpi-trend ' + (opts.warn ? 'warn' : '') + '">' + esc(opts.trend) + '</span></div>' +
      '<div class="kpi-value">' + esc(opts.value) + '</div>' +
      '<div class="kpi-label">' + esc(opts.label) + '</div>' +
      '<div class="kpi-foot">' + esc(opts.foot) + '</div></div>';
  }
  function viewDashboard() {
    var w = visWeek();
    var s = stats(w);
    var delta = s.weekCount - s.prevCount;
    var anns = DB.list('announcements').slice().sort(function (a, b) { return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0); }).slice(0, 3);
    var latest = s.weekCheckins.slice().sort(function (a, b) { return (b.date + b.createdAt).localeCompare(a.date + a.createdAt); }).slice(0, 5);
    var upcoming = DB.list('events').filter(function (e) { return e.date >= DB.today(); })
      .sort(function (a, b) { return (a.date + a.time).localeCompare(b.date + b.time); }).slice(0, 3);

    var html = '<div class="page-head"><div><h2>部门运营概览</h2><p>欢迎回来，数据来自每日任务打卡 · ' + esc(s.weekLabel) + '（' + esc(s.weekRange) + '）</p></div>' +
      '<div class="head-actions">' +
      '<button class="btn btn-outline" data-action="open-checkin-form"><i class="fa-solid fa-circle-check"></i>任务打卡</button>' +
      '<button class="btn btn-outline" data-action="open-task-form"><i class="fa-solid fa-list-check"></i>建任务</button>' +
      '<button class="btn btn-primary" data-view="summary"><i class="fa-solid fa-chart-simple"></i>工作汇总</button>' +
      '</div></div>';

    html += weekFilterBar('visWeek');
    html += '<div class="grid kpi-grid">' +
      kpiCard({ icon: 'fa-circle-check', bg: 'rgba(124,124,255,.16)', color: '#a5b4fc', trend: '今日 ' + s.todayCount + ' 次', value: s.weekCount, label: s.weekLabel + '打卡次数', foot: '每日记录任务进展' }) +
      kpiCard({ icon: 'fa-clock', bg: 'rgba(52,211,153,.14)', color: '#6ee7b7', trend: (delta >= 0 ? '+' : '') + delta + ' 次', warn: delta < 0, value: s.hours, label: s.weekLabel + '投入工时', foot: '由打卡记录自动汇总' }) +
      kpiCard({ icon: 'fa-users', bg: 'rgba(251,191,36,.14)', color: '#fcd34d', trend: '共 ' + activeEmps().length + ' 人', value: s.activePeople, label: s.weekLabel + '活跃成员', foot: '有打卡记录的成员数' }) +
      kpiCard({ icon: 'fa-list-check', bg: 'rgba(167,139,250,.16)', color: '#c4b5fd', trend: '完成 ' + s.doneTasks, value: s.pendingTasks, label: s.weekLabel + '待完成任务', foot: '按任务截止日期统计' }) +
      '</div>';

    html += '<div class="grid chart-grid">' +
      '<div class="card chart-card span-8"><div class="card-head"><div><h3>打卡与工时趋势</h3><p>近 8 周打卡次数与投入工时 · 高亮柱为' + esc(s.weekLabel) + ' · 点击柱子查看该周任务明细</p></div><div style="display:flex;gap:6px;align-items:center"><button class="btn btn-light btn-sm" data-action="open-week-detail" data-week="' + esc(s.curWeek) + '">' + esc(s.weekLabel) + '明细</button><span class="badge blue">近 8 周</span></div></div>' +
      '<div class="card-body"><div class="chart-box"><canvas id="chartTrend"></canvas></div></div></div>' +
      '<div class="card chart-card span-4"><div class="card-head"><div><h3>工作类型分布</h3><p>' + esc(s.weekLabel) + '打卡工时占比</p></div></div>' +
      '<div class="card-body"><div class="chart-box"><canvas id="chartCategory"></canvas></div></div></div>' +
      '<div class="card chart-card span-8"><div class="card-head"><div><h3>成员工作量排行</h3><p>' + esc(s.weekLabel) + '各成员打卡工时（小时）</p></div></div>' +
      '<div class="card-body"><div class="chart-box"><canvas id="chartWorkload"></canvas></div></div></div>' +
      '<div class="card chart-card span-4"><div class="card-head"><div><h3>任务状态</h3><p>' + esc(s.weekLabel) + '到期任务完成情况</p></div></div>' +
      (s.weekTasks.length
        ? '<div class="card-body"><div class="chart-box"><canvas id="chartTasks"></canvas></div></div></div>'
        : '<div class="card-body"><div class="empty-state"><i class="fa-regular fa-calendar-check"></i><strong>该周暂无到期任务</strong><p>可在任务看板新建任务并设置截止日期</p></div></div></div>') +
      '</div>';

    html += '<div class="grid dash-bottom">' +
      '<div class="card"><div class="card-head"><div><h3>最新打卡</h3><p>' + esc(s.weekLabel) + '任务进展</p></div><button class="btn btn-light btn-sm" data-view="checkins">查看全部</button></div>' +
      '<div class="card-body"><ul class="list">' + (latest.length ? latest.map(function (c) {
        var t = DB.find('tasks', c.taskId);
        return '<li class="list-row">' + avatar(c.employeeId) + '<div class="list-row-main">' +
          '<div class="list-row-title">' + esc(empName(c.employeeId)) + ' · ' + esc(t ? t.title : '任务已删除') + '</div>' +
          '<div class="list-row-sub">' + fmtDate(c.date) + ' · ' + esc(String(c.content || '').slice(0, 36)) + '</div></div>' +
          '<span class="badge ' + (c.status === 'done' ? 'green' : c.status === 'blocked' ? 'red' : 'blue') + '">' + esc(CHECKIN_STATUS[c.status] || '推进中') + '</span>' +
          '<span class="badge gray">' + esc(c.hours) + 'h</span></li>';
      }).join('') : '<li class="muted small">' + esc(s.weekLabel) + '暂无打卡记录</li>') + '</ul></div></div>' +
      '<div>' +
      '<div class="card" style="margin-bottom:18px"><div class="card-head"><div><h3>部门公告</h3><p>重要信息及时同步</p></div><button class="btn btn-light btn-sm" data-view="announcements">全部</button></div>' +
      '<div class="card-body"><ul class="list">' + (anns.length ? anns.map(function (a) {
        return '<li class="list-row"><div class="list-row-main"><div class="list-row-title">' +
          (a.pinned ? '<span class="badge red" style="margin-right:6px">置顶</span>' : '') + esc(a.title) + '</div>' +
          '<div class="list-row-sub">' + esc(a.author) + ' · ' + fmtDate(a.createdAt) + '</div></div></li>';
      }).join('') : '<li class="muted small">暂无公告</li>') + '</ul></div></div>' +
      '<div class="card"><div class="card-head"><div><h3>近期日程</h3><p>会议与截止提醒</p></div><button class="btn btn-light btn-sm" data-view="calendar">日历</button></div>' +
      '<div class="card-body"><ul class="list">' + (upcoming.length ? upcoming.map(function (e) {
        return '<li class="list-row"><div class="kpi-icon" style="width:30px;height:30px;background:rgba(167,139,250,.14);color:#c4b5fd;font-size:12px"><i class="fa-solid ' + eventIcon(e.type) + '"></i></div>' +
          '<div class="list-row-main"><div class="list-row-title">' + esc(e.title) + '</div><div class="list-row-sub">' + fmtDate(e.date) + ' ' + esc(e.time || '') + '</div></div></li>';
      }).join('') : '<li class="muted small">近期没有安排</li>') + '</ul></div></div>' +
      '</div></div>';
    return html;
  }
  function createChart(id, config) {
    var el = document.getElementById(id);
    if (!el) return;
    if (charts[id]) { try { charts[id].destroy(); } catch (e) {} delete charts[id]; }
    if (!window.Chart) {
      el.parentNode.innerHTML = '<div class="chart-fallback">图表组件未加载<br>请联网后刷新页面</div>';
      return;
    }
    charts[id] = new Chart(el.getContext('2d'), config);
  }
  function renderCharts() {
    if (!window.Chart) return;
    Chart.defaults.font.family = '"Inter","JetBrains Mono","PingFang SC","Microsoft YaHei",sans-serif';
    var light = getTheme() === 'light';
    Chart.defaults.color = light ? '#475569' : '#8fa3c8';
    var gridColor = light ? 'rgba(15,23,42,.08)' : 'rgba(148,163,184,.12)';
    var weeks = recentWeeks(8).slice().reverse();
    var selWeek = visWeek();
    var weekLabels = weeks.map(function (w) {
      var r = DB.weekRange(w);
      return r.start ? r.start.slice(5).replace('-', '/') + ' 周' : w.slice(5);
    });
    createChart('chartTrend', {
      type: 'bar',
      data: {
        labels: weekLabels,
        datasets: [
          { type: 'bar', label: '打卡次数', data: weeks.map(function (w) { return checkinsOfWeek(w).length; }), backgroundColor: weeks.map(function (w) { return w === selWeek ? '#a5b4fc' : '#7c7cff'; }), borderRadius: 6, maxBarThickness: 24, yAxisID: 'y' },
          { type: 'line', label: '投入工时', data: weeks.map(function (w) { return Math.round(checkinsOfWeek(w).reduce(function (a, c) { return a + Number(c.hours || 0); }, 0)); }), borderColor: '#22d3ee', backgroundColor: 'rgba(34,211,238,.15)', tension: .35, yAxisID: 'y1', pointRadius: 3 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        onClick: function (evt, elements) {
          if (elements && elements.length && weeks[elements[0].index]) viewWeekDetail(weeks[elements[0].index]);
        },
        plugins: {
          legend: { position: 'top', labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true } },
          tooltip: { callbacks: { title: function (items) {
            var w = weeks[items[0].dataIndex];
            var r = DB.weekRange(w);
            return w + ' · ' + r.start + ' 至 ' + r.end;
          } } }
        },
        scales: {
          y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: gridColor } },
          y1: { position: 'right', beginAtZero: true, grid: { display: false } },
          x: { grid: { display: false } }
        }
      }
    });

    var s = stats(selWeek);
    var catMap = {};
    s.weekCheckins.forEach(function (c) { catMap[c.category || '其他'] = (catMap[c.category || '其他'] || 0) + (Number(c.hours) || 0); });
    var catKeys = Object.keys(catMap);
    var palette = ['#7c7cff', '#22d3ee', '#fbbf24', '#34d399', '#a78bfa', '#fb7185', '#64748b'];
    createChart('chartCategory', {
      type: 'doughnut',
      data: { labels: catKeys, datasets: [{ data: catKeys.map(function (k) { return Math.round(catMap[k] * 10) / 10; }), backgroundColor: palette, borderWidth: 0, hoverOffset: 6 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '66%', plugins: { legend: { position: 'right', labels: { boxWidth: 9, boxHeight: 9, usePointStyle: true, font: { size: 10 } } } } }
    });

    var workMap = {};
    s.weekCheckins.forEach(function (c) { workMap[c.employeeId] = (workMap[c.employeeId] || 0) + (Number(c.hours) || 0); });
    var ranked = Object.keys(workMap).map(function (id) { return { id: id, hours: workMap[id] }; }).sort(function (a, b) { return b.hours - a.hours; }).slice(0, 6).reverse();
    createChart('chartWorkload', {
      type: 'bar',
      data: {
        labels: ranked.map(function (r) { return empName(r.id); }),
        datasets: [{ label: '工时', data: ranked.map(function (r) { return Math.round(r.hours * 10) / 10; }), backgroundColor: ranked.map(function (r) { var e = empById(r.id); return e ? e.color : '#7c7cff'; }), borderRadius: 6, maxBarThickness: 18 }]
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, grid: { color: 'rgba(148,163,184,.12)' } }, y: { grid: { display: false } } } }
    });

    var tasks = s.weekTasks;
    var statusCount = { todo: 0, doing: 0, done: 0 };
    tasks.forEach(function (t) { statusCount[t.status] = (statusCount[t.status] || 0) + 1; });
    createChart('chartTasks', {
      type: 'doughnut',
      data: { labels: ['待办', '进行中', '已完成'], datasets: [{ data: [statusCount.todo, statusCount.doing, statusCount.done], backgroundColor: ['#fbbf24', '#7c7cff', '#34d399'], borderWidth: 0, hoverOffset: 6 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '66%', plugins: { legend: { position: 'right', labels: { boxWidth: 9, boxHeight: 9, usePointStyle: true, font: { size: 10 } } } } }
    });
  }

  /* ---------- 员工档案 ---------- */
  function viewEmployees() {
    var emps = DB.list('employees');
    var tasks = DB.list('tasks');
    var wkText = weekText(visWeek());
    var weekCheckins = checkinsOfWeek(visWeek());
    var html = '<div class="page-head"><div><h2>员工档案</h2><p>共 ' + emps.length + ' 位成员，其中在岗 ' + activeEmps().length + ' 人</p></div>' +
      '<div class="head-actions">' + (isAdmin() ? '<button class="btn btn-primary" data-action="open-emp-form"><i class="fa-solid fa-user-plus"></i>新增员工</button>' : '<button class="btn btn-outline" data-action="admin-required"><i class="fa-solid fa-lock"></i>管理员可编辑</button>') + '</div></div>';
    html += weekFilterBar('visWeek', '卡片统计与个人面板按所选周（' + esc(weekRangeText(visWeek())) + '）计算，默认当周');
    html += '<div class="emp-grid">' + emps.map(function (e) {
      var rc = weekCheckins.filter(function (c) { return c.employeeId === e.id; }).length;
      var h = weekCheckins.filter(function (c) { return c.employeeId === e.id; }).reduce(function (a, b) { return a + Number(b.hours || 0); }, 0);
      var tc = tasks.filter(function (t) { return t.assigneeId === e.id && t.status !== 'done'; }).length;
      return '<div class="card emp-card">' +
        (isAdmin() ? '<div class="emp-card-actions"><button class="icon-btn" data-action="edit-emp" data-id="' + e.id + '" title="编辑员工信息"><i class="fa-solid fa-pen"></i></button>' +
          '<button class="icon-btn danger" data-action="delete-emp" data-id="' + e.id + '" title="删除员工（清理业务数据不会删除档案）"><i class="fa-solid fa-trash"></i></button></div>' : '') +
        '<div class="emp-top">' + avatar(e.id, 'lg') + '<div><h4>' + esc(e.name) + ' <span class="badge ' + (e.status === 'active' ? 'green' : 'gray') + '">' + (e.status === 'active' ? '在岗' : '离职') + '</span></h4>' +
        '<p>' + esc(e.position) + ' · ' + esc(e.team) + '</p><p class="small muted">' + esc(e.code) + '</p></div></div>' +
        '<div style="margin-top:14px">' + (e.skills || []).map(function (sk) { return '<span class="tag">' + esc(sk) + '</span>'; }).join('') + '</div>' +
        '<div class="emp-stats"><div class="emp-stat"><strong>' + rc + '</strong><small>' + esc(wkText) + '打卡</small></div>' +
        '<div class="emp-stat"><strong>' + Math.round(h) + 'h</strong><small>' + esc(wkText) + '工时</small></div>' +
        '<div class="emp-stat"><strong>' + tc + '</strong><small>待办任务</small></div></div>' +
        '<div class="divider" style="margin:13px 0"></div>' +
        '<button class="btn btn-light btn-sm" data-action="open-employee-panel" data-id="' + e.id + '" style="width:100%;margin-bottom:10px"><i class="fa-solid fa-chart-pie"></i> 个人可视化面板</button>' +
        '<div class="small muted"><i class="fa-regular fa-envelope"></i> ' + esc(e.email) + '</div>' +
        '<div class="small muted"><i class="fa-regular fa-calendar"></i> 入职 ' + fmtDate(e.joinDate) + '</div>' +
        '</div>';
    }).join('') + '</div>';
    return html;
  }
  function viewEmployeePanel(empId) {
    var e = empById(empId);
    if (!e) return;
    state.panelEmp = empId;
    var w = visWeek();
    var wkText = weekText(w);
    var allTasks = DB.list('tasks').filter(function (t) { return t.assigneeId === empId; });
    var tasks = tasksOfWeek(w).filter(function (t) { return t.assigneeId === empId; });
    var checkins = checkinsOfWeek(w).filter(function (c) { return c.employeeId === empId; })
      .sort(function (a, b) { return (b.date + (b.createdAt || '')).localeCompare(a.date + (a.createdAt || '')); });
    var totalHours = checkins.reduce(function (a, c) { return a + (Number(c.hours) || 0); }, 0);
    var statusCount = { todo: 0, doing: 0, done: 0 };
    tasks.forEach(function (t) { statusCount[t.status] = (statusCount[t.status] || 0) + 1; });

    var html = modalHead(e.name + ' · 个人工作面板', (e.position || '团队成员') + ' · 任务与打卡自动汇总') + '<div class="modal-body">';
    html += '<div style="display:flex;align-items:center;gap:12px;margin-bottom:16px">' + avatar(e.id, 'lg') +
      '<div><div class="strong" style="font-size:15px">' + esc(e.name) + ' <span class="badge ' + (e.status === 'active' ? 'green' : 'gray') + '">' + (e.status === 'active' ? '在岗' : '离职') + '</span></div>' +
      '<div class="small muted">' + esc(e.code || '') + ' · ' + esc(e.team || '未分组') + '</div></div>' +
      '<div style="display:flex;gap:7px;flex-wrap:wrap;margin-left:auto">' +
      '<span class="badge blue">' + esc(wkText) + '任务 ' + tasks.length + '</span><span class="badge green">完成 ' + statusCount.done + '</span>' +
      '<span class="badge amber">进行中 ' + statusCount.doing + '</span><span class="badge gray">' + esc(wkText) + '工时 ' + Math.round(totalHours * 10) / 10 + 'h</span></div></div>';

    html += '<div class="card" style="margin-bottom:16px"><div class="toolbar" style="align-items:center">' +
      '<span class="small muted"><i class="fa-regular fa-calendar"></i> 统计周次</span>' +
      '<select class="form-select" id="empWeek">' + weekOptionsHtml(w) + '</select>' +
      '<span class="small muted">默认当周（' + esc(weekRangeText(w)) + '）· 该成员累计任务 ' + allTasks.length + ' 项</span></div></div>';

    html += '<div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;margin-bottom:16px">' +
      '<div class="card"><div class="card-head"><div><h3>近 8 周打卡趋势</h3><p>次数与投入工时 · 高亮为' + esc(wkText) + '</p></div></div><div class="card-body"><div class="chart-box" style="height:180px"><canvas id="empPanel_trend"></canvas></div></div></div>' +
      '<div class="card"><div class="card-head"><div><h3>任务状态</h3><p>' + esc(wkText) + '到期任务</p></div></div><div class="card-body"><div class="chart-box" style="height:180px"><canvas id="empPanel_status"></canvas></div></div></div>' +
      '<div class="card"><div class="card-head"><div><h3>工作类型</h3><p>' + esc(wkText) + '打卡工时</p></div></div><div class="card-body"><div class="chart-box" style="height:180px"><canvas id="empPanel_category"></canvas></div></div></div>' +
      '</div>';

    html += '<h4 style="margin:0 0 8px;font-size:13px">' + esc(wkText) + '负责的任务</h4><div class="table-wrap"><table class="data-table"><thead><tr><th>任务</th><th>项目 / 类型</th><th>状态</th><th>打卡</th><th>工时</th><th>截止</th></tr></thead><tbody>';
    if (!tasks.length) {
      html += '<tr><td colspan="6"><div class="empty-state"><strong>该周暂无到期任务</strong><p>可在任务看板查看该成员的全部任务</p></div></td></tr>';
    } else {
      tasks.slice().sort(function (a, b) { return String(a.status).localeCompare(String(b.status)) || String(a.dueDate || '').localeCompare(String(b.dueDate || '')); }).forEach(function (t) {
        var tc = checkins.filter(function (c) { return c.taskId === t.id; });
        var th = tc.reduce(function (a, c) { return a + (Number(c.hours) || 0); }, 0);
        html += '<tr><td><strong class="small">' + esc(t.title) + '</strong></td>' +
          '<td><span class="small muted">' + esc(t.project || '—') + '</span><br><span class="badge gray">' + esc(t.category || '未分类') + '</span></td>' +
          '<td><span class="badge ' + (t.status === 'done' ? 'green' : t.status === 'doing' ? 'blue' : 'amber') + '">' + esc(TASK_STATUS[t.status] || '待办') + '</span></td>' +
          '<td>' + tc.length + ' 次</td><td>' + Math.round(th * 10) / 10 + ' h</td><td class="nowrap">' + fmtDate(t.dueDate) + '</td></tr>';
      });
    }
    html += '</tbody></table></div>';

    html += '<h4 style="margin:18px 0 8px;font-size:13px">' + esc(wkText) + '打卡记录</h4><div class="list">';
    if (!checkins.length) {
      html += '<div class="empty-state"><strong>该周暂无打卡记录</strong></div>';
    } else {
      checkins.slice(0, 20).forEach(function (c) {
        var t = DB.find('tasks', c.taskId);
        html += '<div class="list-row"><div class="list-row-main"><div class="list-row-title">' + fmtDate(c.date) + ' · ' + esc(t ? t.title : '任务已删除') + '</div>' +
          '<div class="list-row-sub">' + esc(String(c.content || '').slice(0, 56)) + '</div></div>' +
          '<span class="badge ' + (c.status === 'done' ? 'green' : c.status === 'blocked' ? 'red' : 'blue') + '">' + esc(CHECKIN_STATUS[c.status] || '推进中') + '</span>' +
          '<span class="badge gray">' + esc(c.hours) + ' h</span></div>';
      });
      if (checkins.length > 20) html += '<p class="form-hint">仅显示最近 20 条，完整数据请到工作汇总查看。</p>';
    }
    html += '</div></div><div class="modal-foot"><button class="btn btn-outline" data-action="close-modal">关闭</button>' +
      '<button class="btn btn-outline" data-action="panel-goto-summary" data-id="' + e.id + '"><i class="fa-solid fa-chart-simple"></i>查看汇总</button>' +
      '<button class="btn btn-primary" data-action="filter-task-emp" data-id="' + e.id + '"><i class="fa-solid fa-list-check"></i>只看他的任务</button></div>';
    openModal(html, 'wide');
    renderEmployeeCharts(empId);
  }
  function renderEmployeeCharts(empId) {
    if (!window.Chart) return;
    Chart.defaults.font.family = '"Inter","JetBrains Mono","PingFang SC","Microsoft YaHei",sans-serif';
    var light = getTheme() === 'light';
    Chart.defaults.color = light ? '#475569' : '#8fa3c8';
    var gridColor = light ? 'rgba(15,23,42,.08)' : 'rgba(148,163,184,.12)';
    var selWeek = visWeek();
    var checkins = DB.list('checkins').filter(function (c) { return c.employeeId === empId; });
    var weeks = recentWeeks(8).slice().reverse();
    function rowsOf(w) {
      var r = DB.weekRange(w);
      return checkins.filter(function (c) { return c.date >= r.start && c.date <= r.end; });
    }
    createChart('empPanel_trend', {
      type: 'bar',
      data: {
        labels: weeks.map(function (w) { var r = DB.weekRange(w); return r.start ? r.start.slice(5).replace('-', '/') + ' 周' : w.slice(5); }),
        datasets: [
          { type: 'bar', label: '打卡', data: weeks.map(function (w) { return rowsOf(w).length; }), backgroundColor: weeks.map(function (w) { return w === selWeek ? '#a5b4fc' : '#7c7cff'; }), borderRadius: 5, maxBarThickness: 18 },
          { type: 'line', label: '工时', data: weeks.map(function (w) { return Math.round(rowsOf(w).reduce(function (a, c) { return a + (Number(c.hours) || 0); }, 0)); }), borderColor: '#22d3ee', tension: .35, pointRadius: 2 }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'top', labels: { boxWidth: 9, boxHeight: 9, usePointStyle: true, font: { size: 9 } } } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: gridColor } }, x: { grid: { display: false } } } }
    });
    var tasks = tasksOfWeek(selWeek).filter(function (t) { return t.assigneeId === empId; });
    var st = { todo: 0, doing: 0, done: 0 };
    tasks.forEach(function (t) { st[t.status] = (st[t.status] || 0) + 1; });
    createChart('empPanel_status', {
      type: 'doughnut',
      data: { labels: ['待办', '进行中', '已完成'], datasets: [{ data: [st.todo, st.doing, st.done], backgroundColor: ['#fbbf24', '#7c7cff', '#34d399'], borderWidth: 0, hoverOffset: 6 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '64%', plugins: { legend: { position: 'right', labels: { boxWidth: 9, boxHeight: 9, usePointStyle: true, font: { size: 9 } } } } }
    });
    var catMap = {};
    checkinsOfWeek(selWeek).filter(function (c) { return c.employeeId === empId; })
      .forEach(function (c) { var k = c.category || '其他'; catMap[k] = (catMap[k] || 0) + (Number(c.hours) || 0); });
    var catKeys = Object.keys(catMap);
    createChart('empPanel_category', {
      type: 'bar',
      data: { labels: catKeys, datasets: [{ label: '工时', data: catKeys.map(function (k) { return Math.round(catMap[k] * 10) / 10; }), backgroundColor: '#22d3ee', borderRadius: 5, maxBarThickness: 16 }] },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, grid: { color: gridColor } }, y: { grid: { display: false } } } }
    });
  }
  function openEmpForm(id) {
    if (!requireAdmin()) return;
    state.editingId = id || null;
    var e = id ? empById(id) : null;
    var f = e ? JSON.parse(JSON.stringify(e)) : { name: '', code: 'PD-' + String(DB.list('employees').length + 1).padStart(3, '0'), position: '', team: '', email: '', phone: '', joinDate: DB.today(), status: 'active', role: 'member', skills: [], color: '#7c7cff' };
    var restored = restoreDraft('empForm', id, f);
    var colors = ['#7c7cff', '#f472b6', '#22d3ee', '#fbbf24', '#34d399', '#a78bfa', '#2dd4bf', '#fb7185'];
    openModal(modalHead(e ? '编辑员工信息' : '新增员工', '带 * 的为必填项') +
      '<form id="empForm"><div class="modal-body">' +
      '<div class="form-row"><div class="form-group"><label class="form-label">姓名<span class="req">*</span></label><input class="form-input" name="name" value="' + esc(f.name) + '" required></div>' +
      '<div class="form-group"><label class="form-label">工号</label><input class="form-input" name="code" value="' + esc(f.code) + '"></div></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">岗位<span class="req">*</span></label><input class="form-input" name="position" value="' + esc(f.position) + '" placeholder="如：UI设计师" required></div>' +
      '<div class="form-group"><label class="form-label">所属小组</label><input class="form-input" name="team" value="' + esc(f.team) + '" placeholder="如：视觉设计组"></div></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">邮箱</label><input class="form-input" type="email" name="email" value="' + esc(f.email) + '"></div>' +
      '<div class="form-group"><label class="form-label">联系电话</label><input class="form-input" name="phone" value="' + esc(f.phone) + '"></div></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">入职日期</label><input class="form-input" type="date" name="joinDate" value="' + esc(f.joinDate) + '"></div>' +
      '<div class="form-group"><label class="form-label">状态</label><select class="form-select" name="status" style="width:100%">' +
      '<option value="active"' + (f.status === 'active' ? ' selected' : '') + '>在岗</option><option value="inactive"' + (f.status === 'inactive' ? ' selected' : '') + '>离职</option></select></div></div>' +
      '<div class="form-group"><label class="form-label">技能标签</label><input class="form-input" name="skills" value="' + esc((f.skills || []).join('、')) + '" placeholder="多个标签用顿号分隔"></div>' +
      '<div class="form-group"><label class="form-label">标识颜色</label><div style="display:flex;gap:8px;flex-wrap:wrap">' +
      colors.map(function (c) { return '<label style="cursor:pointer"><input type="radio" name="color" value="' + c + '"' + (f.color === c ? ' checked' : '') + ' hidden><span style="display:block;width:26px;height:26px;border-radius:8px;background:' + c + ';outline:' + (f.color === c ? '2px solid var(--primary);outline-offset:2px' : 'none') + '"></span></label>'; }).join('') +
      '</div></div></div>' + modalFoot(e ? '保存修改' : '创建员工', 'empForm') + '</form>');
    startDraft('empForm', 'employees', id, ['name', 'position']);
    if (restored) draftHint('已恢复上次未保存的内容');
  }

  /* ---------- 周报 ---------- */
  function viewReports() {
    var reports = DB.list('reports');
    var cur = DB.currentWeek();
    var html = '<div class="page-head"><div><h2>周报管理</h2><p>本周已提交 ' + reports.filter(function (r) { return r.week === cur && r.status === 'submitted'; }).length + ' 份，累计 ' + reports.length + ' 份周报</p></div>' +
      '<div class="head-actions"><button class="btn btn-primary" data-action="open-report-form"><i class="fa-solid fa-pen"></i>填写周报</button></div></div>';
    html += '<div class="card"><div class="toolbar">' +
      '<div class="search-box"><i class="fa-solid fa-magnifying-glass"></i><input id="repSearch" placeholder="搜索姓名 / 项目 / 内容" value="' + esc(state.repSearch || '') + '"></div>' +
      '<select class="form-select" id="repEmp"><option value="">全部成员</option>' + activeEmps().map(function (e) { return '<option value="' + e.id + '"' + (state.repEmp === e.id ? ' selected' : '') + '>' + esc(e.name) + '</option>'; }).join('') + '</select>' +
      '<select class="form-select" id="repWeek"><option value="">全部周次</option>' + recentWeeks(12).map(function (w) { return '<option value="' + w + '"' + (state.repWeek === w ? ' selected' : '') + '>' + esc(w) + '</option>'; }).join('') + '</select>' +
      '<select class="form-select" id="repUrgency"><option value="">全部紧急度</option>' + PRIO_LEVELS.map(function (v) { return '<option' + (state.repUrgency === v ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select>' +
      '<select class="form-select" id="repImportance"><option value="">全部重要度</option>' + PRIO_LEVELS.map(function (v) { return '<option' + (state.repImportance === v ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('') + '</select>' +
      '<button class="btn btn-outline btn-sm" data-action="clear-report-filter">重置</button></div>' + batchBar('reports');
    var kw = (state.repSearch || '').toLowerCase();
    var rows = reports.filter(function (r) {
      if (state.repEmp && r.employeeId !== state.repEmp) return false;
      if (state.repWeek && r.week !== state.repWeek) return false;
      if (state.repUrgency && r.urgency !== state.repUrgency) return false;
      if (state.repImportance && r.importance !== state.repImportance) return false;
      if (kw) {
        var text = (empName(r.employeeId) + r.project + r.completed + r.plan + r.category).toLowerCase();
        if (text.indexOf(kw) < 0) return false;
      }
      return true;
    }).sort(function (a, b) { return (b.week + b.createdAt).localeCompare(a.week + a.createdAt); });
    html += '<div class="table-wrap"><table class="data-table"><thead><tr><th>' + batchAllBox('reports', rows.map(function (r) { return r.id; })) + '</th><th>成员</th><th>周次</th><th>项目 / 类型</th><th>本周工作摘要</th><th>工时</th><th>紧急 / 重要</th><th>状态</th><th class="text-right">操作</th></tr></thead><tbody>';
    if (!rows.length) {
      html += '<tr><td colspan="9"><div class="empty-state"><i class="fa-regular fa-folder-open"></i><strong>没有匹配的周报</strong><p>调整筛选条件或新增一份周报</p></div></td></tr>';
    } else {
      rows.forEach(function (r) {
        html += '<tr><td>' + batchBox('reports', r.id) + '</td><td><div class="cell-person">' + avatar(r.employeeId, 'sm') + '<div><strong>' + esc(empName(r.employeeId)) + '</strong><small>' + esc((empById(r.employeeId) || {}).position || '') + '</small></div></div></td>' +
          '<td class="nowrap">' + esc(r.week) + '</td><td><strong class="small">' + esc(r.project || '—') + '</strong><br><span class="badge gray">' + esc(r.category) + '</span></td>' +
          '<td style="max-width:320px"><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(String(r.completed || '').slice(0, 48)) + '</div></td>' +
          '<td class="nowrap">' + esc(r.hours) + ' h</td>' +
          '<td class="nowrap">' + prioBadge(r.urgency || '中') + ' ' + prioBadge(r.importance || '中') + '</td>' +
          '<td><span class="badge ' + (r.status === 'submitted' ? 'green' : 'amber') + '">' + (r.status === 'submitted' ? '已提交' : '草稿') + '</span></td>' +
          '<td><div class="row-actions"><button class="icon-btn" data-action="view-report" data-id="' + r.id + '" title="查看详情"><i class="fa-regular fa-eye"></i></button>' +
          (isAdmin() ? '<button class="icon-btn" data-action="edit-report" data-id="' + r.id + '" title="编辑"><i class="fa-solid fa-pen"></i></button><button class="icon-btn danger" data-action="delete-report" data-id="' + r.id + '" title="删除"><i class="fa-solid fa-trash"></i></button>' : '') +
          '</div></td></tr>';
      });
    }
    html += '</tbody></table></div></div>';
    return html;
  }
  function openReportForm(id) {
    if (id && !requireAdmin()) return;
    state.editingId = id || null;
    var r = id ? DB.find('reports', id) : null;
    if (!activeEmps().length) { toast('请先添加员工档案', 'error'); return; }
    var f = r ? JSON.parse(JSON.stringify(r)) : { employeeId: activeEmps()[0].id, week: DB.currentWeek(), project: projectList()[0], category: taskTypes()[0], hours: 40, completed: '', progress: '', plan: '', issues: '', support: '', urgency: '中', importance: '中', status: 'submitted' };
    var restored = restoreDraft('reportForm', id, f);
    openModal(modalHead(r ? '编辑周报' : '填写工作周报', r ? '管理员编辑模式' : '请选择自己的信息，填写本周工作内容') +
      '<form id="reportForm"><div class="modal-body">' +
      '<div class="form-row"><div class="form-group"><label class="form-label">填写人<span class="req">*</span></label><select class="form-select" name="employeeId" style="width:100%" required>' + empOptions(f.employeeId) + '</select></div>' +
      '<div class="form-group"><label class="form-label">周次<span class="req">*</span></label><input class="form-input" type="week" name="week" value="' + esc(f.week) + '" required></div></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">所属项目</label><select class="form-select" name="project" style="width:100%">' + options(projectList(), f.project) + '</select></div>' +
      '<div class="form-group"><label class="form-label">工作类型</label><select class="form-select" name="category" style="width:100%">' + options(taskTypes(), f.category) + '</select></div></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">紧急程度</label><select class="form-select" name="urgency" style="width:100%">' + options(PRIO_LEVELS, f.urgency || '中') + '</select></div>' +
      '<div class="form-group"><label class="form-label">重要程度</label><select class="form-select" name="importance" style="width:100%">' + options(PRIO_LEVELS, f.importance || '中') + '</select></div></div>' +
      '<div class="form-group"><label class="form-label">本周工作时间（小时）</label><input class="form-input" type="number" name="hours" min="0" max="80" step="0.5" value="' + esc(f.hours) + '"></div>' +
      '<div class="form-group"><label class="form-label">本周完成工作<span class="req">*</span></label><textarea class="form-textarea" name="completed" placeholder="请描述本周已完成的主要工作与成果" required>' + esc(f.completed) + '</textarea></div>' +
      '<div class="form-group"><label class="form-label">进行中的工作</label><textarea class="form-textarea" name="progress" placeholder="当前推进中的事项与进度">' + esc(f.progress) + '</textarea></div>' +
      '<div class="form-group"><label class="form-label">下周工作计划</label><textarea class="form-textarea" name="plan" placeholder="下周计划完成的工作">' + esc(f.plan) + '</textarea></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">遇到的问题</label><textarea class="form-textarea" name="issues">' + esc(f.issues) + '</textarea></div>' +
      '<div class="form-group"><label class="form-label">需要的支持</label><textarea class="form-textarea" name="support">' + esc(f.support) + '</textarea></div></div>' +
      (r ? '<div class="form-group"><label class="form-label">状态</label><select class="form-select" name="status" style="width:100%"><option value="submitted"' + (f.status === 'submitted' ? ' selected' : '') + '>已提交</option><option value="draft"' + (f.status === 'draft' ? ' selected' : '') + '>草稿</option></select></div>' : '') +
      '</div>' + modalFoot(r ? '保存修改' : '提交周报', 'reportForm') + '</form>', 'wide');
    startDraft('reportForm', 'reports', id, ['employeeId', 'week', 'completed']);
    if (restored) draftHint('已恢复上次未保存的内容');
  }
  function viewReport(id) {
    var r = DB.find('reports', id);
    if (!r) return;
    var emp = empById(r.employeeId) || {};
    function block(label, text) {
      return '<div style="margin-bottom:14px"><div class="form-label" style="color:#7f93b8">' + label + '</div><div style="font-size:12.5px;white-space:pre-wrap">' + esc(text || '—') + '</div></div>';
    }
    openModal(modalHead('周报详情', r.week + ' · ' + DB.weekRange(r.week).start + ' 至 ' + DB.weekRange(r.week).end) +
      '<div class="modal-body"><div style="display:flex;align-items:center;gap:12px;margin-bottom:18px">' + avatar(r.employeeId, 'lg') +
      '<div><div class="strong" style="font-size:15px">' + esc(emp.name) + '</div><div class="small muted">' + esc(emp.position || '') + ' · ' + esc(r.project || '') + ' · ' + esc(r.hours) + ' 小时 · 紧急 ' + esc(r.urgency || '中') + ' · 重要 ' + esc(r.importance || '中') + '</div></div>' +
      '<span class="badge ' + (r.status === 'submitted' ? 'green' : 'amber') + '" style="margin-left:auto">' + (r.status === 'submitted' ? '已提交' : '草稿') + '</span></div>' +
      block('本周完成工作', r.completed) + block('进行中的工作', r.progress) + block('下周工作计划', r.plan) +
      block('遇到的问题', r.issues) + block('需要的支持', r.support) +
      '<div class="small muted">提交时间：' + esc(r.createdAt || '—') + '</div></div>' +
      '<div class="modal-foot"><button class="btn btn-outline" data-action="close-modal">关闭</button>' +
      (isAdmin() ? '<button class="btn btn-primary" data-action="edit-report" data-id="' + r.id + '">编辑周报</button>' : '') + '</div>', 'wide');
  }

  /* ---------- 工作记录 ---------- */
  function viewLogs() {
    var logs = DB.list('logs');
    var monday = DB.localISO(DB.mondayOf(new Date()));
    var weekLogs = logs.filter(function (l) { return l.date >= monday; });
    var html = '<div class="page-head"><div><h2>工作记录</h2><p>本周记录 ' + weekLogs.length + ' 条，累计工时 ' + Math.round(weekLogs.reduce(function (s, l) { return s + Number(l.hours || 0); }, 0) * 10) / 10 + ' 小时</p></div>' +
      '<div class="head-actions"><button class="btn btn-primary" data-action="open-log-form"><i class="fa-solid fa-plus"></i>记一条工作</button></div></div>';
    html += '<div class="card"><div class="toolbar">' +
      '<div class="search-box"><i class="fa-solid fa-magnifying-glass"></i><input id="logSearch" placeholder="搜索工作内容 / 项目" value="' + esc(state.logSearch || '') + '"></div>' +
      '<select class="form-select" id="logEmp"><option value="">全部成员</option>' + activeEmps().map(function (e) { return '<option value="' + e.id + '"' + (state.logEmp === e.id ? ' selected' : '') + '>' + esc(e.name) + '</option>'; }).join('') + '</select>' +
      '<select class="form-select" id="logCat"><option value="">全部类型</option>' + taskTypes().map(function (c) { return '<option' + (state.logCat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<button class="btn btn-outline btn-sm" data-action="clear-log-filter">重置</button></div>' + batchBar('logs');
    var kw = (state.logSearch || '').toLowerCase();
    var rows = logs.filter(function (l) {
      if (state.logEmp && l.employeeId !== state.logEmp) return false;
      if (state.logCat && l.category !== state.logCat) return false;
      if (kw && (l.content + l.project + empName(l.employeeId)).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    }).sort(function (a, b) { return (b.date + b.createdAt).localeCompare(a.date + a.createdAt); }).slice(0, 80);
    html += '<div class="table-wrap"><table class="data-table"><thead><tr><th>' + batchAllBox('logs', rows.map(function (l) { return l.id; })) + '</th><th>日期</th><th>成员</th><th>项目 / 类型</th><th>工作内容</th><th>工时</th>' + (isAdmin() ? '<th class="text-right">操作</th>' : '') + '</tr></thead><tbody>';
    if (!rows.length) html += '<tr><td colspan="7"><div class="empty-state"><i class="fa-regular fa-clock"></i><strong>暂无工作记录</strong><p>记录每天的工作内容，便于统计与复盘</p></div></td></tr>';
    rows.forEach(function (l) {
      html += '<tr><td>' + batchBox('logs', l.id) + '</td><td class="nowrap">' + fmtDate(l.date) + '</td><td><div class="cell-person">' + avatar(l.employeeId, 'sm') + '<div><strong>' + esc(empName(l.employeeId)) + '</strong></div></div></td>' +
        '<td><strong class="small">' + esc(l.project || '—') + '</strong><br><span class="badge gray">' + esc(l.category) + '</span></td>' +
        '<td style="max-width:420px">' + esc(l.content) + '</td><td class="nowrap">' + esc(l.hours) + ' h</td>' +
        (isAdmin() ? '<td><div class="row-actions"><button class="icon-btn danger" data-action="delete-log" data-id="' + l.id + '" title="删除"><i class="fa-solid fa-trash"></i></button></div></td>' : '') + '</tr>';
    });
    html += '</tbody></table></div></div>';
    return html;
  }
  function openLogForm() {
    if (!activeEmps().length) { toast('请先添加员工档案', 'error'); return; }
    var f = { employeeId: activeEmps()[0].id, date: DB.today(), project: projectList()[0], category: taskTypes()[0], content: '', hours: 2 };
    var restored = restoreDraft('logForm', null, f);
    openModal(modalHead('记录工作内容', '记录一条工作，自动汇入工时统计') +
      '<form id="logForm"><div class="modal-body">' +
      '<div class="form-row"><div class="form-group"><label class="form-label">成员<span class="req">*</span></label><select class="form-select" name="employeeId" style="width:100%" required>' + empOptions(f.employeeId) + '</select></div>' +
      '<div class="form-group"><label class="form-label">日期<span class="req">*</span></label><input class="form-input" type="date" name="date" value="' + esc(f.date) + '" required></div></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">项目</label><select class="form-select" name="project" style="width:100%">' + options(projectList(), f.project) + '</select></div>' +
      '<div class="form-group"><label class="form-label">工作类型</label><select class="form-select" name="category" style="width:100%">' + options(taskTypes(), f.category) + '</select></div></div>' +
      '<div class="form-group"><label class="form-label">工作内容<span class="req">*</span></label><textarea class="form-textarea" name="content" placeholder="简要描述今天完成的工作" required>' + esc(f.content) + '</textarea></div>' +
      '<div class="form-group"><label class="form-label">耗时（小时）</label><input class="form-input" type="number" name="hours" min="0" max="24" step="0.5" value="' + esc(f.hours) + '"></div>' +
      '</div>' + modalFoot('保存记录', 'logForm') + '</form>');
    startDraft('logForm', 'logs', null, ['employeeId', 'date', 'content']);
    if (restored) draftHint('已恢复上次未保存的内容');
  }

  /* ---------- 任务打卡 ---------- */
  /* 任务范围：打卡只关联未完成任务；任务变多后按周期/关键词收敛，避免下拉越堆越长 */
  var TASK_RANGE = {
    week: '本周未完成',
    month: '本月未完成',
    undone: '全部未完成',
    all: '全部任务'
  };
  // 取出任务在某个范围口径下的子集
  function tasksInRange(range, kw) {
    var undone = DB.list('tasks').filter(function (t) { return t.status !== 'done'; });
    var list = undone;
    if (range === 'week' || range === 'month') {
      var r = range === 'week'
        ? DB.weekRange(DB.currentWeek())
        : { start: DB.localISO(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), end: DB.localISO(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0)) };
      list = undone.filter(function (t) {
        if (!t.dueDate) return false;
        return t.dueDate >= r.start && t.dueDate <= r.end;
      });
    } else if (range === 'all') {
      list = DB.list('tasks');
    }
    var q = (kw || '').trim().toLowerCase();
    if (q) {
      list = list.filter(function (t) {
        return (t.title + ' ' + (t.description || '') + ' ' + empName(t.assigneeId)).toLowerCase().indexOf(q) >= 0;
      });
    }
    // 逾期的排前面，其余按截止日期、标题排序
    var today = DB.today();
    return list.slice().sort(function (a, b) {
      var ao = a.status !== 'done' && a.dueDate && a.dueDate < today ? 0 : 1;
      var bo = b.status !== 'done' && b.dueDate && b.dueDate < today ? 0 : 1;
      if (ao !== bo) return ao - bo;
      var ad = a.dueDate || '9999-12-31', bd = b.dueDate || '9999-12-31';
      if (ad !== bd) return ad < bd ? -1 : 1;
      return String(a.title || '').localeCompare(String(b.title || ''));
    });
  }
  // 任务选择器：范围下拉 + 搜索框 + 卡片列表（原生 select 装不下几十上百个任务）
  function taskPickerHtml(selected) {
    var range = state.ckTaskRange || 'week';
    var kw = state.ckTaskKw || '';
    var html = '<div class="task-picker">';
    html += '<div class="task-picker-bar">';
    html += '<select class="form-select" id="ckTaskRange" style="width:auto">' +
      Object.keys(TASK_RANGE).map(function (k) {
        return '<option value="' + k + '"' + (k === range ? ' selected' : '') + '>' + TASK_RANGE[k] + '</option>';
      }).join('') + '</select>';
    html += '<div class="search-box" style="max-width:none"><i class="fa-solid fa-magnifying-glass"></i>' +
      '<input id="ckTaskKw" placeholder="搜索任务名称 / 负责人" value="' + esc(kw) + '" autocomplete="off"></div>';
    html += '</div>';
    html += '<div class="task-picker-list" id="ckTaskList">' + taskListHtml(selected) + '</div>';
    html += '<input type="hidden" name="taskId" id="ckTaskId" value="' + esc(selected || '') + '">';
    html += '<p class="form-hint">默认显示本周未完成的任务；已完成任务不再出现在打卡选项里。</p>';
    html += '</div>';
    return html;
  }
  // 任务列表内容（只重绘这一块，不动搜索框，避免连续输入被打断）
  function taskListHtml(selected) {
    var range = state.ckTaskRange || 'week';
    var list = tasksInRange(range, state.ckTaskKw || '');
    var sel = selected || '';
    // 当前已选任务始终留在列表里：编辑历史打卡、或切换范围后不至于“选丢了”
    if (sel) {
      var cur = DB.find('tasks', sel);
      if (cur && !list.some(function (t) { return t.id === sel; })) {
        list = [cur].concat(list);
      }
    }
    if (!list.length) {
      return '<div class="small muted" style="padding:14px;text-align:center">没有符合条件的任务，可切换范围或清空搜索词</div>';
    }
    var html = '';
    list.slice(0, 200).forEach(function (t) {
      var done = t.status === 'done';
      var overdue = !done && t.dueDate && t.dueDate < DB.today();
      html += '<button type="button" class="task-pick-item' + (t.id === sel ? ' active' : '') + '" data-task="' + esc(t.id) + '">' +
        '<span class="task-pick-main"><span class="task-pick-title">' + esc(t.title) + '</span>' +
        '<span class="small muted">' + esc(empName(t.assigneeId)) + (t.dueDate ? ' · 截止 ' + esc(fmtDate(t.dueDate)) : '') + '</span></span>' +
        '<span class="task-pick-tags">' +
        (done ? '<span class="badge gray">已完成</span>' : '<span class="badge ' + (t.status === 'doing' ? 'blue' : 'amber') + '">' + (t.status === 'doing' ? '进行中' : '待办') + '</span>') +
        (overdue ? '<span class="badge red">已逾期</span>' : '') +
        (t.id === sel ? '<span class="badge green"><i class="fa-solid fa-check"></i> 已选</span>' : '') +
        '</span></button>';
    });
    if (list.length > 200) html += '<div class="small muted" style="padding:10px;text-align:center">共 ' + list.length + ' 项，仅显示前 200 项，请缩小范围或搜索</div>';
    return html;
  }
  // 刷新任务列表（切换范围 / 输入搜索词 / 选中任务时）
  function refreshTaskPicker() {
    var listEl = document.getElementById('ckTaskList');
    if (!listEl) return;
    var sel = (document.getElementById('ckTaskId') || {}).value || '';
    listEl.innerHTML = taskListHtml(sel);
  }
  function openCheckinForm(id, taskId) {
    state.editingId = id || null;
    var c = id ? DB.find('checkins', id) : null;
    if (!activeEmps().length) { toast('请先添加员工档案', 'error'); return; }
    if (!DB.list('tasks').length) { toast('请先在任务看板创建任务', 'error'); return; }
    var task = taskId ? DB.find('tasks', taskId) : null;
    // 新建时默认选本周第一个未完成任务；本轮没有就退回全部未完成
    if (!c && !task) {
      var weekList = tasksInRange('week', '');
      if (!weekList.length) weekList = tasksInRange('undone', '');
      if (weekList.length) task = weekList[0];
    }
    var f = c ? JSON.parse(JSON.stringify(c)) : {
      employeeId: task ? task.assigneeId : activeEmps()[0].id,
      taskId: task ? task.id : '',
      date: DB.today(), hours: 2, status: 'progress', content: ''
    };
    // 草稿里可能存着上次的任务，若该任务已不在未完成列表里，允许恢复
    var restored = restoreDraft('checkinForm', id, f);
    openModal(modalHead(c ? '编辑打卡' : '任务打卡', c ? '修改本次任务进展，汇总会自动更新' : '只列未完成的任务，默认本周') +
      '<form id="checkinForm"><div class="modal-body">' +
      '<div class="form-group"><label class="form-label">打卡人<span class="req">*</span></label><select class="form-select" name="employeeId" style="width:100%" required>' + empOptions(f.employeeId) + '</select></div>' +
      '<div class="form-group"><label class="form-label">关联任务<span class="req">*</span></label>' + taskPickerHtml(f.taskId) + '</div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">日期<span class="req">*</span></label><input class="form-input" type="date" name="date" value="' + esc(f.date) + '" required></div>' +
      '<div class="form-group"><label class="form-label">投入工时</label><input class="form-input" type="number" name="hours" min="0" max="24" step="0.5" value="' + esc(f.hours) + '"></div></div>' +
      '<div class="form-group"><label class="form-label">进展状态</label><select class="form-select" name="status" style="width:100%">' +
      Object.keys(CHECKIN_STATUS).map(function (k) { return '<option value="' + k + '"' + (f.status === k ? ' selected' : '') + '>' + CHECKIN_STATUS[k] + '</option>'; }).join('') +
      '</select><p class="form-hint">选择“已完成”会自动把关联任务标记为已完成。</p></div>' +
      '<div class="form-group"><label class="form-label">本次工作内容<span class="req">*</span></label><textarea class="form-textarea" name="content" placeholder="简要描述本次推进了什么、产出是什么" required>' + esc(f.content) + '</textarea></div>' +
      '</div>' + modalFoot(c ? '保存修改' : '提交打卡', 'checkinForm') + '</form>', 'wide');
    startDraft('checkinForm', 'checkins', id, ['employeeId', 'taskId', 'date', 'content']);
    if (restored) draftHint('已恢复上次未保存的内容');
  }
  function viewCheckins() {
    var list = DB.list('checkins');
    var kw = (state.ckSearch || '').toLowerCase();
    // 时间范围：打卡记录会越积越多，默认只看本周
    var ckRange = state.ckRange == null ? 'week' : state.ckRange;
    var rStart = '', rEnd = '';
    if (ckRange === 'week') { var rw = DB.weekRange(DB.currentWeek()); rStart = rw.start; rEnd = rw.end; }
    else if (ckRange === 'month') {
      var now = new Date();
      rStart = DB.localISO(new Date(now.getFullYear(), now.getMonth(), 1));
      rEnd = DB.localISO(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    }
    var rows = list.filter(function (c) {
      if (state.ckEmp && c.employeeId !== state.ckEmp) return false;
      if (state.ckTask && c.taskId !== state.ckTask) return false;
      if (state.ckStatus && c.status !== state.ckStatus) return false;
      if (rStart && (c.date < rStart || c.date > rEnd)) return false;
      if (kw && (c.content + empName(c.employeeId) + (DB.find('tasks', c.taskId) || {}).title).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    }).sort(function (a, b) { return (b.date + b.createdAt).localeCompare(a.date + a.createdAt); }).slice(0, 120);
    // 任务下拉只列真正有打卡记录的任务，任务再多也不会把这里撑长
    var usedTaskIds = {};
    list.forEach(function (c) { if (c.taskId) usedTaskIds[c.taskId] = 1; });
    var usedTasks = DB.list('tasks').filter(function (t) { return usedTaskIds[t.id]; })
      .sort(function (a, b) {
        var la = list.filter(function (c) { return c.taskId === a.id; }).length;
        var lb = list.filter(function (c) { return c.taskId === b.id; }).length;
        return lb - la;
      });
    var todayCount = list.filter(function (c) { return c.date === DB.today(); }).length;
    var html = '<div class="page-head"><div><h2>任务打卡</h2><p>今日已打卡 ' + todayCount + ' 次 · 累计 ' + list.length + ' 条任务进展</p></div>' +
      '<div class="head-actions"><button class="btn btn-primary" data-action="open-checkin-form"><i class="fa-solid fa-circle-check"></i>立即打卡</button></div></div>';
    html += '<div class="card"><div class="toolbar">' +
      '<div class="search-box"><i class="fa-solid fa-magnifying-glass"></i><input id="ckSearch" placeholder="搜索员工 / 任务 / 内容" value="' + esc(state.ckSearch || '') + '"></div>' +
      '<select class="form-select" id="ckRange"><option value="">全部时间</option>' +
      '<option value="week"' + (ckRange === 'week' ? ' selected' : '') + '>本周</option>' +
      '<option value="month"' + (ckRange === 'month' ? ' selected' : '') + '>本月</option></select>' +
      '<select class="form-select" id="ckEmp"><option value="">全部成员</option>' + activeEmps().map(function (e) { return '<option value="' + e.id + '"' + (state.ckEmp === e.id ? ' selected' : '') + '>' + esc(e.name) + '</option>'; }).join('') + '</select>' +
      '<select class="form-select" id="ckTask"><option value="">全部任务</option>' + usedTasks.map(function (t) { return '<option value="' + t.id + '"' + (state.ckTask === t.id ? ' selected' : '') + '>' + esc(t.title) + '</option>'; }).join('') + '</select>' +
      '<select class="form-select" id="ckStatus"><option value="">全部状态</option>' + Object.keys(CHECKIN_STATUS).map(function (k) { return '<option value="' + k + '"' + (state.ckStatus === k ? ' selected' : '') + '>' + CHECKIN_STATUS[k] + '</option>'; }).join('') + '</select>' +
      '<button class="btn btn-outline btn-sm" data-action="clear-checkin-filter">重置</button></div>' + batchBar('checkins');
    html += '<div class="table-wrap"><table class="data-table"><thead><tr><th>' + batchAllBox('checkins', rows.map(function (c) { return c.id; })) + '</th><th>日期</th><th>打卡人</th><th>关联任务</th><th>工作内容</th><th>状态</th><th>工时</th><th class="text-right">操作</th></tr></thead><tbody>';
    if (!rows.length) html += '<tr><td colspan="8"><div class="empty-state"><i class="fa-regular fa-circle-check"></i><strong>暂无打卡记录</strong><p>到任务看板选择任务，随时记录进展</p></div></td></tr>';
    rows.forEach(function (c) {
      var t = DB.find('tasks', c.taskId);
      html += '<tr><td>' + batchBox('checkins', c.id) + '</td><td class="nowrap">' + fmtDate(c.date) + '</td>' +
        '<td><div class="cell-person">' + avatar(c.employeeId, 'sm') + '<div><strong>' + esc(empName(c.employeeId)) + '</strong></div></div></td>' +
        '<td><strong class="small">' + esc(t ? t.title : '任务已删除') + '</strong></td>' +
        '<td style="max-width:360px" title="' + esc(editTip(c)) + '">' + esc(c.content) + '</td>' +
        '<td><span class="badge ' + (c.status === 'done' ? 'green' : c.status === 'blocked' ? 'red' : 'blue') + '">' + esc(CHECKIN_STATUS[c.status] || '推进中') + '</span></td>' +
        '<td class="nowrap">' + esc(c.hours) + ' h</td>' +
        '<td><div class="row-actions"><button class="icon-btn" data-action="edit-checkin" data-id="' + c.id + '" title="编辑"><i class="fa-solid fa-pen"></i></button><button class="icon-btn danger" data-action="delete-checkin" data-id="' + c.id + '" title="删除"><i class="fa-solid fa-trash"></i></button></div></td>' + '</tr>';
    });
    html += '</tbody></table></div></div>';
    return html;
  }
  function viewSummaryDetail(empId, week) {
    var range = DB.weekRange(week);
    var rows = DB.list('checkins').filter(function (c) { return c.employeeId === empId && c.date >= range.start && c.date <= range.end; })
      .sort(function (a, b) { return a.date.localeCompare(b.date); });
    var html = modalHead(empName(empId) + ' · ' + week + ' 工作明细', range.start + ' 至 ' + range.end) + '<div class="modal-body">';
    rows.forEach(function (c) {
      var t = DB.find('tasks', c.taskId);
      html += '<div class="list-row">' + '<div class="list-row-main"><div class="list-row-title">' + fmtDate(c.date) + ' · ' + esc(t ? t.title : '任务已删除') + '</div>' +
        '<div class="list-row-sub">' + esc(c.content) + '</div></div><span class="badge ' + (c.status === 'done' ? 'green' : 'blue') + '">' + esc(CHECKIN_STATUS[c.status] || '推进中') + '</span><span class="badge gray">' + esc(c.hours) + 'h</span></div>';
    });
    if (!rows.length) html += '<div class="empty-state"><strong>本周暂无打卡</strong></div>';
    html += '</div><div class="modal-foot"><button class="btn btn-outline" data-action="close-modal">关闭</button></div>';
    openModal(html, 'wide');
  }
  function viewWeekDetail(week) {
    var range = DB.weekRange(week);
    var checkins = DB.list('checkins').filter(function (c) { return c.date >= range.start && c.date <= range.end; })
      .sort(function (a, b) { return (b.date + (b.createdAt || '')).localeCompare(a.date + (a.createdAt || '')); });
    var tasks = DB.list('tasks');
    var taskMap = {};
    checkins.forEach(function (c) {
      if (!taskMap[c.taskId]) taskMap[c.taskId] = { id: c.taskId, count: 0, hours: 0, emp: {} };
      taskMap[c.taskId].count++;
      taskMap[c.taskId].hours += Number(c.hours) || 0;
      taskMap[c.taskId].emp[c.employeeId] = 1;
    });
    tasks.forEach(function (t) {
      if (t.dueDate >= range.start && t.dueDate <= range.end && !taskMap[t.id]) {
        taskMap[t.id] = { id: t.id, count: 0, hours: 0, emp: {}, dueOnly: true };
      }
    });
    var totalHours = checkins.reduce(function (a, c) { return a + (Number(c.hours) || 0); }, 0);
    var empIds = {};
    checkins.forEach(function (c) { empIds[c.employeeId] = 1; });

    var html = modalHead(week + ' 周工作明细', range.start + ' 至 ' + range.end + ' · 按任务与打卡拆分') + '<div class="modal-body">';
    html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">' +
      '<span class="badge blue">打卡 ' + checkins.length + ' 次</span>' +
      '<span class="badge green">工时 ' + Math.round(totalHours * 10) / 10 + ' h</span>' +
      '<span class="badge amber">参与 ' + Object.keys(empIds).length + ' 人</span>' +
      '<span class="badge gray">任务 ' + Object.keys(taskMap).length + ' 项</span></div>';

    html += '<h4 style="margin:0 0 8px;font-size:13px">本周任务</h4><div class="table-wrap"><table class="data-table"><thead><tr><th>任务</th><th>负责人</th><th>状态</th><th>打卡</th><th>工时</th><th>截止</th></tr></thead><tbody>';
    var taskIds = Object.keys(taskMap);
    if (!taskIds.length) {
      html += '<tr><td colspan="6"><div class="empty-state"><strong>本周暂无任务进展</strong></div></td></tr>';
    } else {
      taskIds.forEach(function (id) {
        var t = DB.find('tasks', id);
        var m = taskMap[id];
        html += '<tr><td><strong class="small">' + esc(t ? t.title : '任务已删除') + '</strong>' +
          (t && t.project ? '<br><span class="badge gray">' + esc(t.project) + '</span>' : '') + '</td>' +
          '<td>' + (t ? '<button class="btn btn-light btn-sm" data-action="filter-task-emp" data-id="' + t.assigneeId + '">' + esc(empName(t.assigneeId)) + '</button>' : '—') + '</td>' +
          '<td>' + (t ? '<span class="badge ' + (t.status === 'done' ? 'green' : t.status === 'doing' ? 'blue' : 'amber') + '">' + esc(TASK_STATUS[t.status] || '待办') + '</span>' : '<span class="badge gray">已删除</span>') + '</td>' +
          '<td>' + (m.dueOnly ? '<span class="badge amber">本周截止</span>' : m.count + ' 次') + '</td>' +
          '<td>' + Math.round(m.hours * 10) / 10 + ' h</td>' +
          '<td class="nowrap">' + (t && t.dueDate ? fmtDate(t.dueDate) : '—') + '</td></tr>';
      });
    }
    html += '</tbody></table></div>';

    html += '<h4 style="margin:18px 0 8px;font-size:13px">本周打卡</h4><div class="list">';
    if (!checkins.length) {
      html += '<div class="empty-state"><strong>本周暂无打卡</strong></div>';
    } else {
      checkins.slice(0, 60).forEach(function (c) {
        var t = DB.find('tasks', c.taskId);
        html += '<div class="list-row">' + avatar(c.employeeId, 'sm') + '<div class="list-row-main">' +
          '<div class="list-row-title">' + fmtDate(c.date) + ' · ' + esc(empName(c.employeeId)) + ' · ' + esc(t ? t.title : '任务已删除') + '</div>' +
          '<div class="list-row-sub">' + esc(String(c.content || '').slice(0, 56)) + '</div></div>' +
          '<span class="badge ' + (c.status === 'done' ? 'green' : c.status === 'blocked' ? 'red' : 'blue') + '">' + esc(CHECKIN_STATUS[c.status] || '推进中') + '</span>' +
          '<span class="badge gray">' + esc(c.hours) + ' h</span></div>';
      });
      if (checkins.length > 60) html += '<p class="form-hint">仅显示最近 60 条，完整数据请到“工作汇总”导出 CSV。</p>';
    }
    html += '</div></div><div class="modal-foot"><button class="btn btn-outline" data-action="close-modal">关闭</button>' +
      '<button class="btn btn-primary" data-action="week-goto-summary" data-week="' + esc(week) + '"><i class="fa-solid fa-chart-simple"></i>在工作汇总查看</button></div>';
    openModal(html, 'wide');
  }
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function exportSummaryCSV(week, empId) {
    var range = DB.weekRange(week);
    var rows = DB.list('checkins').filter(function (c) { return c.date >= range.start && c.date <= range.end && (!empId || c.employeeId === empId); });
    var lines = [['日期', '员工', '关联任务', '状态', '工时', '内容'].map(csvCell).join(',')];
    rows.forEach(function (c) {
      var t = DB.find('tasks', c.taskId);
      lines.push([c.date, empName(c.employeeId), t ? t.title : '任务已删除', CHECKIN_STATUS[c.status] || '推进中', c.hours, c.content].map(csvCell).join(','));
    });
    var url = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    var a = document.createElement('a'); a.href = url; a.download = '工作汇总_' + week + '.csv';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('汇总 CSV 已下载');
  }
  function viewSummary() {
    var week = state.sumWeek || visWeek();
    var range = DB.weekRange(week);
    var emp = state.sumEmp || '';
    var rows = DB.list('checkins').filter(function (c) { return c.date >= range.start && c.date <= range.end && (!emp || c.employeeId === emp); });
    var totalHours = rows.reduce(function (a, c) { return a + Number(c.hours || 0); }, 0);
    var doneCount = rows.filter(function (c) { return c.status === 'done'; }).length;
    var ids = {}; rows.forEach(function (c) { ids[c.employeeId] = 1; });
    var groups = {};
    rows.forEach(function (c) {
      if (!groups[c.employeeId]) groups[c.employeeId] = { count: 0, hours: 0, tasks: {}, done: 0, days: {} };
      var g = groups[c.employeeId];
      g.count++; g.hours += Number(c.hours || 0); g.tasks[c.taskId] = 1;
      if (c.status === 'done') g.done++;
      g.days[c.date] = (g.days[c.date] || 0) + Number(c.hours || 0);
    });
    var days = [];
    for (var i = 0; i < 7; i++) { var d = new Date(range.start + 'T12:00:00'); d.setDate(d.getDate() + i); days.push(DB.localISO(d)); }
    var html = '<div class="page-head"><div><h2>工作汇总</h2><p>' + range.start + ' 至 ' + range.end + ' · 按每日任务打卡自动汇总，无需手动填写周报</p></div>' +
      '<div class="head-actions"><button class="btn btn-outline" data-action="open-week-detail" data-week="' + esc(week) + '"><i class="fa-solid fa-chart-column"></i>' + esc(weekText(week)) + '任务明细</button>' +
      '<button class="btn btn-outline" data-action="export-summary"><i class="fa-solid fa-file-csv"></i>导出 CSV</button>' +
      '<button class="btn btn-primary" data-action="open-checkin-form"><i class="fa-solid fa-circle-check"></i>任务打卡</button></div></div>';
    var empOpts = activeEmps().slice();
    if (emp && !empOpts.some(function (e) { return e.id === emp; })) {
      var curEmp = empById(emp);
      if (curEmp) empOpts.unshift(curEmp);
    }
    html += '<div class="card"><div class="toolbar"><select class="form-select" id="sumWeek">' + weekOptionsHtml(week, 12) + '</select>' +
      '<select class="form-select" id="sumEmp"><option value="">全部成员</option>' + empOpts.map(function (e) { return '<option value="' + esc(e.id) + '"' + (emp === e.id ? ' selected' : '') + '>' + esc(e.name) + (e.status !== 'active' ? '（已离职）' : '') + '</option>'; }).join('') + '</select></div>';
    html += '<div class="card-body"><div class="grid kpi-grid" style="margin-bottom:4px">' +
      kpiCard({ icon: 'fa-circle-check', bg: 'rgba(124,124,255,.16)', color: '#a5b4fc', trend: DB.weekLabel(week), value: rows.length, label: '打卡次数', foot: '本周累计任务进展' }) +
      kpiCard({ icon: 'fa-clock', bg: 'rgba(52,211,153,.14)', color: '#6ee7b7', trend: '共 ' + Object.keys(ids).length + ' 人', value: Math.round(totalHours * 10) / 10, label: '投入工时', foot: '按打卡工时自动相加' }) +
      kpiCard({ icon: 'fa-list-check', bg: 'rgba(251,191,36,.14)', color: '#fcd34d', trend: '完成 ' + doneCount, value: Object.keys(ids).length, label: '参与成员', foot: '有打卡记录的成员' }) +
      kpiCard({ icon: 'fa-chart-line', bg: 'rgba(167,139,250,.16)', color: '#c4b5fd', trend: '自动汇总', value: rows.length ? Math.round(doneCount / rows.length * 100) + '%' : '0%', label: '完成占比', foot: '完成状态打卡 / 全部打卡' }) +
      '</div></div>';
    html += '<div class="table-wrap"><table class="data-table"><thead><tr><th>成员</th><th>打卡次数</th><th>关联任务</th><th>总工时</th><th>完成率</th><th>每日分布</th><th class="text-right">操作</th></tr></thead><tbody>';
    var gids = Object.keys(groups);
    if (!gids.length) html += '<tr><td colspan="7"><div class="empty-state"><i class="fa-regular fa-calendar-check"></i><strong>本周暂无打卡数据</strong><p>成员打卡后这里会自动汇总</p></div></td></tr>';
    gids.forEach(function (id) {
      var g = groups[id];
      var max = Math.max.apply(null, days.map(function (d) { return g.days[d] || 0; }).concat([1]));
      var bars = days.map(function (d) { return '<span class="mini-bar" style="height:' + Math.max(3, Math.round((g.days[d] || 0) / max * 22)) + 'px" title="' + d + ' ' + (g.days[d] || 0) + 'h"></span>'; }).join('');
      html += '<tr><td><div class="cell-person">' + avatar(id, 'sm') + '<div><strong>' + esc(empName(id)) + '</strong><small>' + esc((empById(id) || {}).position || '') + '</small></div></div></td>' +
        '<td><strong>' + g.count + '</strong> 次</td><td>' + Object.keys(g.tasks).length + ' 项</td><td><strong>' + Math.round(g.hours * 10) / 10 + '</strong> h</td>' +
        '<td>' + Math.round(g.done / g.count * 100) + '%</td><td><div class="mini-bars">' + bars + '</div></td>' +
        '<td><div class="row-actions"><button class="icon-btn" data-action="view-summary-detail" data-id="' + id + '" title="查看明细"><i class="fa-regular fa-eye"></i></button></div></td></tr>';
    });
    html += '</tbody></table></div></div>';
    return html;
  }

  /* ---------- 任务看板 ---------- */
  var TASK_STATUS = { todo: '待办', doing: '进行中', done: '已完成' };
  var PRIO = { high: '高', medium: '中', low: '低' };
  var PRIO_COLOR = { high: '#fb7185', medium: '#fbbf24', low: '#34d399' };
  function viewTasks() {
    var allTasks = DB.list('tasks'), checkins = DB.list('checkins');
    var tasks = state.taskEmp ? allTasks.filter(function (t) { return t.assigneeId === state.taskEmp; }) : allTasks;
    var filterEmp = state.taskEmp ? empById(state.taskEmp) : null;
    // 范围筛选：任务越积越多，默认只看未完成，避免看板被历史任务淹没
    var taskRange = state.taskRange == null ? 'undone' : state.taskRange;
    var today = DB.today();
    if (taskRange === 'undone') tasks = tasks.filter(function (t) { return t.status !== 'done'; });
    else if (taskRange === 'week' || taskRange === 'month') {
      var rr = taskRange === 'week'
        ? DB.weekRange(DB.currentWeek())
        : { start: DB.localISO(new Date(new Date().getFullYear(), new Date().getMonth(), 1)), end: DB.localISO(new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0)) };
      tasks = tasks.filter(function (t) {
        if (!t.dueDate || t.dueDate < rr.start || t.dueDate > rr.end) return false;
        return taskRange === 'month' || t.status !== 'done';
      });
    } else if (taskRange === 'doing') tasks = tasks.filter(function (t) { return t.status === 'doing'; });
    else if (taskRange === 'overdue') tasks = tasks.filter(function (t) { return t.status !== 'done' && t.dueDate && t.dueDate < today; });
    var undoneCount = tasks.filter(function (t) { return t.status !== 'done'; }).length;
    var html = '<div class="page-head"><div><h2>任务看板</h2><p>当前显示 ' + tasks.length + ' 项任务，' + undoneCount + ' 项待处理 · 打卡会自动更新任务状态' + (filterEmp ? ' · 当前只看 ' + esc(filterEmp.name) : '') + '</p></div>' +
      '<div class="head-actions"><button class="btn btn-primary" data-action="open-task-form"><i class="fa-solid fa-plus"></i>发布任务</button></div></div>';
    html += '<div class="card"><div class="toolbar"><select class="form-select" id="taskRange"><option value="">全部任务</option>' +
      '<option value="undone"' + (taskRange === 'undone' ? ' selected' : '') + '>未完成</option>' +
      '<option value="doing"' + (taskRange === 'doing' ? ' selected' : '') + '>进行中</option>' +
      '<option value="week"' + (taskRange === 'week' ? ' selected' : '') + '>本周到期</option>' +
      '<option value="month"' + (taskRange === 'month' ? ' selected' : '') + '>本月到期</option>' +
      '<option value="overdue"' + (taskRange === 'overdue' ? ' selected' : '') + '>已逾期</option></select>' +
      '<select class="form-select" id="taskEmp"><option value="">全部成员</option>' +
      DB.list('employees').map(function (e) { return '<option value="' + esc(e.id) + '"' + (state.taskEmp === e.id ? ' selected' : '') + '>' + esc(e.name) + (e.status !== 'active' ? '（已离职）' : '') + '</option>'; }).join('') +
      '</select><button class="btn btn-outline btn-sm" data-action="clear-task-filter"><i class="fa-solid fa-rotate-left"></i>重置筛选</button>' +
      '<span class="small muted">默认只看待处理任务；需要看历史任务可切到“全部任务”</span></div></div>';
    html += batchBar('tasks') + '<div class="kanban">';
    ['todo', 'doing', 'done'].forEach(function (st) {
      var list = tasks.filter(function (t) { return (['todo', 'doing', 'done'].indexOf(t.status) >= 0 ? t.status : 'todo') === st; });
      // 该范围下若没有已完成任务，就不渲染这一列，避免空壳列占位
      if (st === 'done' && !list.length) return;
      // 已完成列默认收起，任务堆积时不至于拉得很长
      var collapsed = st === 'done' && !state.taskDoneOpen;
      html += '<div class="kanban-col' + (collapsed ? ' collapsed' : '') + '"><div class="kanban-col-head">' +
        '<button type="button" class="kanban-col-toggle' + (collapsed ? '' : ' open') + '" data-action="toggle-task-col" data-col="' + st + '">' +
        '<i class="fa-solid fa-chevron-right"></i>' +
        '<span><i class="fa-solid ' + (st === 'todo' ? 'fa-inbox' : st === 'doing' ? 'fa-spinner' : 'fa-circle-check') + '" style="margin-right:7px;color:' + (st === 'todo' ? '#fbbf24' : st === 'doing' ? '#8b8bff' : '#34d399') + '"></i>' + TASK_STATUS[st] + '</span></button>' +
        '<span>' + list.length + ' 项</span></div>';
      if (!collapsed) {
        list.forEach(function (t) {
          var overdue = t.status !== 'done' && t.dueDate && t.dueDate < today;
          var tc = checkins.filter(function (c) { return c.taskId === t.id; });
          var th = tc.reduce(function (a, c) { return a + Number(c.hours || 0); }, 0);
          html += '<div class="kanban-card"><div style="display:flex;gap:8px;align-items:flex-start"><label style="margin-top:3px">' + batchBox('tasks', t.id) + '</label><h4 style="flex:1" title="' + esc(editTip(t)) + '">' + esc(t.title) + '</h4></div>' +
            (t.description ? '<p>' + esc(t.description) + '</p>' : '') +
            '<div class="kanban-meta"><span class="badge ' + (PRIO[t.priority] === '高' ? 'red' : PRIO[t.priority] === '中' ? 'amber' : 'green') + '"><i class="prio-dot" style="background:' + PRIO_COLOR[t.priority] + '"></i>' + PRIO[t.priority] + '优先级</span>' +
            '<span class="badge gray">' + esc(t.urgency || '中') + '急 / ' + esc(t.importance || '中') + '重</span></div>' +
            '<div class="kanban-meta" style="margin-top:7px"><span class="small muted"><i class="fa-solid fa-circle-check"></i> ' + tc.length + ' 次打卡 · ' + Math.round(th * 10) / 10 + 'h</span>' +
            '<span class="small ' + (overdue ? 'text-danger' : 'muted') + '" style="' + (overdue ? 'color:#ef4444' : '') + '"><i class="fa-regular fa-calendar"></i> ' + fmtDate(t.dueDate) + '</span></div>' +
            '<div class="kanban-meta" style="margin-top:9px">' + avatar(t.assigneeId, 'sm') + '<span class="small muted">' + esc(empName(t.assigneeId)) + '</span></div>' +
            '<div class="kanban-actions">' +
            (t.status !== 'done' ? '<button data-action="open-checkin-form" data-task="' + t.id + '"><i class="fa-solid fa-circle-check"></i> 打卡</button>' : '') +
            (t.status !== 'todo' ? '<button data-action="task-move" data-id="' + t.id + '" data-dir="-1"><i class="fa-solid fa-arrow-left"></i> 退回</button>' : '') +
            (t.status !== 'done' ? '<button data-action="task-move" data-id="' + t.id + '" data-dir="1"><i class="fa-solid fa-arrow-right"></i> 推进</button>' : '') +
            '<button data-action="edit-task" data-id="' + t.id + '"><i class="fa-solid fa-pen"></i> 编辑</button><button data-action="delete-task" data-id="' + t.id + '"><i class="fa-solid fa-trash"></i> 删除</button>' +
            '</div></div>';
        });
        if (!list.length) html += '<div class="small muted" style="text-align:center;padding:28px 0">暂无任务</div>';
      } else {
        html += '<div class="small muted" style="text-align:center;padding:6px 0 4px">已收起 ' + list.length + ' 项，点上方标题展开</div>';
      }
      html += '</div>';
    });
    html += '</div>';
    return html;
  }
  function openTaskForm(id) {
    state.editingId = id || null;
    var t = id ? DB.find('tasks', id) : null;
    var f = t ? JSON.parse(JSON.stringify(t)) : { title: '', description: '', assigneeId: (activeEmps()[0] || {}).id, priority: 'medium', status: 'todo', dueDate: DB.localISO(DB.dayOffset(5)), urgency: '中', importance: '中', project: projectList()[0], category: taskTypes()[0] };
    var restored = restoreDraft('taskForm', id, f);
    openModal(modalHead(t ? '编辑任务' : '新建任务', '任务将展示在团队看板中') +
      '<form id="taskForm"><div class="modal-body">' +
      '<div class="form-group"><label class="form-label">任务名称<span class="req">*</span></label><input class="form-input" name="title" value="' + esc(f.title) + '" required></div>' +
      '<div class="form-group"><label class="form-label">任务描述</label><textarea class="form-textarea" name="description">' + esc(f.description) + '</textarea></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">负责人</label><select class="form-select" name="assigneeId" style="width:100%">' + empOptions(f.assigneeId) + '</select></div>' +
      '<div class="form-group"><label class="form-label">截止日期</label><input class="form-input" type="date" name="dueDate" value="' + esc(f.dueDate) + '"></div></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">优先级</label><select class="form-select" name="priority" style="width:100%">' + Object.keys(PRIO).map(function (k) { return '<option value="' + k + '"' + (f.priority === k ? ' selected' : '') + '>' + PRIO[k] + '</option>'; }).join('') + '</select></div>' +
      '<div class="form-group"><label class="form-label">状态</label><select class="form-select" name="status" style="width:100%">' + Object.keys(TASK_STATUS).map(function (k) { return '<option value="' + k + '"' + (f.status === k ? ' selected' : '') + '>' + TASK_STATUS[k] + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">紧急程度</label><select class="form-select" name="urgency" style="width:100%">' + options(PRIO_LEVELS, f.urgency || '中') + '</select></div>' +
      '<div class="form-group"><label class="form-label">重要程度</label><select class="form-select" name="importance" style="width:100%">' + options(PRIO_LEVELS, f.importance || '中') + '</select></div></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">所属项目</label><select class="form-select" name="project" style="width:100%">' + options(projectList(), f.project || projectList()[0]) + '</select></div>' +
      '<div class="form-group"><label class="form-label">工作类型</label><select class="form-select" name="category" style="width:100%">' + options(taskTypes(), f.category || taskTypes()[0]) + '</select></div></div>' +
      '</div>' + modalFoot(t ? '保存修改' : '发布任务', 'taskForm') + '</form>');
    startDraft('taskForm', 'tasks', id, ['title']);
    if (restored) draftHint('已恢复上次未保存的内容');
  }

  /* ---------- 日程日历 ---------- */
  function eventIcon(type) { return type === 'meeting' ? 'fa-users' : type === 'deadline' ? 'fa-flag' : type === 'share' ? 'fa-chalkboard-user' : 'fa-calendar-day'; }
  var EVENT_TYPES = { meeting: '会议', deadline: '截止', share: '分享', other: '其他' };
  function viewCalendar() {
    var month = state.calMonth || DB.today().slice(0, 7);
    var y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7));
    var first = new Date(y, m - 1, 1);
    var start = new Date(first);
    start.setDate(1 - ((first.getDay() || 7) - 1));
    var html = '<div class="page-head"><div><h2>日程日历</h2><p>点击日期可快速添加会议或提醒</p></div>' +
      '<div class="head-actions"><button class="btn btn-outline btn-sm" data-action="cal-prev"><i class="fa-solid fa-chevron-left"></i></button>' +
      '<button class="btn btn-outline btn-sm" data-action="cal-today">今天</button>' +
      '<button class="btn btn-outline btn-sm" data-action="cal-next"><i class="fa-solid fa-arrow-right"></i></button>' +
      '<button class="btn btn-primary" data-action="open-event-form"><i class="fa-solid fa-plus"></i>新建日程</button></div></div>';
    html += '<div class="card"><div class="card-head" style="padding-bottom:15px"><h3>' + y + ' 年 ' + m + ' 月</h3><span class="small muted">点击日期即可添加日程</span></div><div class="card-body">';
    html += '<div class="calendar-grid">' + ['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map(function (d) { return '<div class="cal-weekday">' + d + '</div>'; }).join('');
    var events = DB.list('events'), tasks = DB.list('tasks'), checkins = DB.list('checkins');
    for (var i = 0; i < 42; i++) {
      var d = new Date(start); d.setDate(start.getDate() + i);
      var ds = DB.localISO(d);
      var other = d.getMonth() + 1 !== m;
      var dayEvents = events.filter(function (e) { return e.date === ds; });
      var dayTasks = tasks.filter(function (t) { return t.dueDate === ds && t.status !== 'done'; });
      var dayCheckins = checkins.filter(function (c) { return c.date === ds; });
      html += '<div class="cal-cell ' + (other ? 'other' : '') + (ds === DB.today() ? ' today' : '') + '" data-action="add-event" data-date="' + ds + '">' +
        '<div class="cal-date"><span class="' + (ds === DB.today() ? 'cal-today-dot' : '') + '">' + d.getDate() + '</span>' + (isAdmin() ? '<i class="fa-solid fa-plus muted small" style="font-size:10px"></i>' : '') + '</div>';
      dayEvents.forEach(function (e) {
        var color = e.type === 'meeting' ? 'rgba(124,124,255,.20);color:#a5b4fc' : e.type === 'deadline' ? 'rgba(251,113,133,.18);color:#fda4af' : 'rgba(167,139,250,.20);color:#c4b5fd';
        html += '<div class="cal-event" style="background:' + color + '" data-action="edit-event" data-id="' + e.id + '">' + esc(e.title) + '</div>';
      });
      dayTasks.forEach(function (t) {
        html += '<div class="cal-event" style="background:rgba(251,191,36,.16);color:#fcd34d" title="任务截止：' + esc(t.title) + '"><i class="fa-solid fa-list-check"></i> ' + esc(t.title) + '</div>';
      });
      dayCheckins.slice(0, 3).forEach(function (c) {
        var ct = DB.find('tasks', c.taskId);
        html += '<div class="cal-event" style="background:rgba(34,211,238,.14);color:#67e8f9" title="任务打卡：' + esc(c.content) + '"><i class="fa-solid fa-circle-check"></i> ' + esc(empName(c.employeeId)) + ' · ' + esc(ct ? ct.title : '任务').slice(0, 8) + '</div>';
      });
      if (dayCheckins.length > 3) html += '<div class="small muted" style="font-size:9px;padding-left:4px">另有 ' + (dayCheckins.length - 3) + ' 条打卡</div>';
      html += '</div>';
    }
    html += '</div></div>';

    var evRows = events.slice().sort(function (a, b) { return (a.date + a.time).localeCompare(b.date + b.time); });
    html += '<div class="card" style="margin-top:18px"><div class="card-head"><div><h3>日程列表</h3><p>本月日程集中管理，支持批量删除</p></div></div>' +
      batchBar('events') + '<div class="table-wrap"><table class="data-table"><thead><tr><th>' + batchAllBox('events', evRows.map(function (e) { return e.id; })) + '</th><th>日期</th><th>时间</th><th>日程</th><th>类型</th><th>备注</th><th class="text-right">操作</th></tr></thead><tbody>';
    if (!evRows.length) html += '<tr><td colspan="7"><div class="empty-state"><i class="fa-regular fa-calendar"></i><strong>暂无日程</strong></div></td></tr>';
    evRows.forEach(function (e) {
      html += '<tr><td>' + batchBox('events', e.id) + '</td><td class="nowrap">' + fmtDate(e.date) + '</td><td class="nowrap">' + esc(e.time || '') + '</td>' +
        '<td><strong>' + esc(e.title) + '</strong></td><td><span class="badge purple">' + esc(EVENT_TYPES[e.type] || '其他') + '</span></td><td class="small muted">' + esc(e.note || '') + '</td>' +
        '<td><div class="row-actions">' + (isAdmin() ? '<button class="icon-btn" data-action="edit-event" data-id="' + e.id + '" title="编辑"><i class="fa-solid fa-pen"></i></button><button class="icon-btn danger" data-action="delete-event" data-id="' + e.id + '" title="删除"><i class="fa-solid fa-trash"></i></button>' : '') + '</div></td></tr>';
    });
    html += '</tbody></table></div></div>';
    return html;
  }
  function openEventForm(date, id) {
    if (id && !requireAdmin()) return;
    state.editingId = id || null;
    var e = id ? DB.find('events', id) : null;
    var f = e ? JSON.parse(JSON.stringify(e)) : { title: '', date: date || DB.today(), time: '09:00', type: 'meeting', note: '' };
    var restored = restoreDraft('eventForm', id, f);
    var types = { meeting: '会议', deadline: '截止日', share: '分享会', other: '其他' };
    openModal(modalHead(e ? '编辑日程' : '新增日程', '会议、截止日期与团队安排') +
      '<form id="eventForm"><div class="modal-body">' +
      '<div class="form-group"><label class="form-label">日程名称<span class="req">*</span></label><input class="form-input" name="title" value="' + esc(f.title) + '" required></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">日期</label><input class="form-input" type="date" name="date" value="' + esc(f.date) + '" required></div>' +
      '<div class="form-group"><label class="form-label">时间</label><input class="form-input" type="time" name="time" value="' + esc(f.time || '') + '"></div></div>' +
      '<div class="form-group"><label class="form-label">类型</label><select class="form-select" name="type" style="width:100%">' + Object.keys(types).map(function (k) { return '<option value="' + k + '"' + (f.type === k ? ' selected' : '') + '>' + types[k] + '</option>'; }).join('') + '</select></div>' +
      '<div class="form-group"><label class="form-label">备注</label><input class="form-input" name="note" value="' + esc(f.note || '') + '" placeholder="地点 / 说明"></div>' +
      '</div><div class="modal-foot"><button class="btn btn-outline" data-action="close-modal">取消</button>' +
      (isAdmin() && e ? '<button class="btn btn-danger" data-action="delete-event" data-id="' + e.id + '">删除日程</button>' : '') +
      '<button class="btn btn-primary" type="submit" form="eventForm">' + (e ? '保存修改' : '添加') + '</button></div></form>');
    startDraft('eventForm', 'events', id, ['title', 'date']);
    if (restored) draftHint('已恢复上次未保存的内容');
  }

  /* ---------- 公告 ---------- */
  function viewAnnouncements() {
    var anns = DB.list('announcements').slice().sort(function (a, b) { return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.createdAt.localeCompare(a.createdAt); });
    var html = '<div class="page-head"><div><h2>公告通知</h2><p>部门信息发布与重要事项同步</p></div>' +
      '<div class="head-actions">' + (isAdmin() ? '<button class="btn btn-primary" data-action="open-ann-form"><i class="fa-solid fa-plus"></i>发布公告</button>' : '') + '</div></div>';
    html += batchBar('announcements') + '<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(320px,1fr))">';
    anns.forEach(function (a) {
      html += '<div class="card" style="padding:20px">' +
        '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">' + batchBox('announcements', a.id) + (a.pinned ? '<span class="badge red"><i class="fa-solid fa-thumbtack"></i>置顶</span>' : '') + '<span class="small muted">' + fmtDate(a.createdAt) + '</span>' +
        (isAdmin() ? '<span style="margin-left:auto;display:flex;gap:5px"><button class="icon-btn" data-action="edit-ann" data-id="' + a.id + '"><i class="fa-solid fa-pen"></i></button><button class="icon-btn danger" data-action="delete-ann" data-id="' + a.id + '"><i class="fa-solid fa-trash"></i></button></span>' : '') + '</div>' +
        '<h3 style="margin:0 0 8px;font-size:15px">' + esc(a.title) + '</h3>' +
        '<div style="font-size:12.5px;color:var(--text);white-space:pre-wrap">' + esc(a.content) + '</div>' +
        '<div class="divider" style="margin:14px 0 10px"></div><div class="small muted"><i class="fa-regular fa-user"></i> ' + esc(a.author) + '</div></div>';
    });
    if (!anns.length) html += '<div class="card empty-state"><i class="fa-regular fa-bell"></i><strong>暂无公告</strong></div>';
    html += '</div>';
    return html;
  }
  function openAnnForm(id) {
    if (!requireAdmin()) return;
    state.editingId = id || null;
    var a = id ? DB.find('announcements', id) : null;
    var f = a ? JSON.parse(JSON.stringify(a)) : { title: '', content: '', author: (activeEmps()[0] || {}).name || '管理员', pinned: false };
    var restored = restoreDraft('annForm', id, f);
    openModal(modalHead(a ? '编辑公告' : '发布公告', '公告将展示在首页与公告板块') +
      '<form id="annForm"><div class="modal-body">' +
      '<div class="form-group"><label class="form-label">标题<span class="req">*</span></label><input class="form-input" name="title" value="' + esc(f.title) + '" required></div>' +
      '<div class="form-group"><label class="form-label">内容<span class="req">*</span></label><textarea class="form-textarea" name="content" style="min-height:130px" required>' + esc(f.content) + '</textarea></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">发布人</label><input class="form-input" name="author" value="' + esc(f.author) + '"></div>' +
      '<div class="form-group"><label class="form-label">展示</label><label style="display:flex;align-items:center;gap:8px;margin-top:8px"><input type="checkbox" name="pinned"' + (f.pinned ? ' checked' : '') + '> 置顶显示</label></div></div>' +
      '</div>' + modalFoot(a ? '保存修改' : '发布', 'annForm') + '</form>');
    startDraft('annForm', 'announcements', id, ['title', 'content']);
    if (restored) draftHint('已恢复上次未保存的内容');
  }

  /* ---------- 资料库 ---------- */
  function viewDocs() {
    var docs = DB.list('docs');
    var cats = ['全部'].concat(Array.from(new Set(docs.map(function (d) { return d.category; }))));
    var html = '<div class="page-head"><div><h2>资料库</h2><p>共归档 ' + docs.length + ' 份文档与资料</p></div>' +
      '<div class="head-actions">' + (isAdmin() ? '<button class="btn btn-primary" data-action="open-doc-form"><i class="fa-solid fa-plus"></i>添加资料</button>' : '') + '</div></div>';
    html += '<div class="card"><div class="toolbar"><div class="search-box"><i class="fa-solid fa-magnifying-glass"></i><input id="docSearch" placeholder="搜索资料名称 / 描述" value="' + esc(state.docSearch || '') + '"></div>' +
      '<select class="form-select" id="docCat">' + cats.map(function (c) { return '<option' + (state.docCat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div>' + batchBar('docs');
    var kw = (state.docSearch || '').toLowerCase();
    var rows = docs.filter(function (d) {
      if (state.docCat && state.docCat !== '全部' && d.category !== state.docCat) return false;
      if (kw && (d.title + d.desc + d.owner).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    });
    html += '<div class="table-wrap"><table class="data-table"><thead><tr><th>' + batchAllBox('docs', rows.map(function (d) { return d.id; })) + '</th><th>资料名称</th><th>分类</th><th>说明</th><th>维护人</th><th>更新日期</th>' + (isAdmin() ? '<th class="text-right">操作</th>' : '') + '</tr></thead><tbody>';
    rows.forEach(function (d) {
      var docUrl = safeUrl(d.url);
      html += '<tr><td>' + batchBox('docs', d.id) + '</td><td><strong>' + (docUrl ? '<a href="' + esc(docUrl) + '" target="_blank" rel="noopener noreferrer">' : '') + esc(d.title) + (docUrl ? ' <i class="fa-solid fa-arrow-up-right-from-square small"></i></a>' : '') + '</strong></td>' +
        '<td><span class="badge blue">' + esc(d.category) + '</span></td><td class="small muted">' + esc(d.desc) + '</td><td class="nowrap">' + esc(d.owner) + '</td><td class="nowrap small muted">' + fmtDate(d.updatedAt) + '</td>' +
        (isAdmin() ? '<td><div class="row-actions"><button class="icon-btn" data-action="edit-doc" data-id="' + d.id + '"><i class="fa-solid fa-pen"></i></button><button class="icon-btn danger" data-action="delete-doc" data-id="' + d.id + '"><i class="fa-solid fa-trash"></i></button></div></td>' : '') + '</tr>';
    });
    if (!rows.length) html += '<tr><td colspan="7"><div class="empty-state"><i class="fa-regular fa-folder-open"></i><strong>暂无资料</strong></div></td></tr>';
    html += '</tbody></table></div></div>';
    return html;
  }
  function openDocForm(id) {
    if (!requireAdmin()) return;
    state.editingId = id || null;
    var d = id ? DB.find('docs', id) : null;
    var f = d ? JSON.parse(JSON.stringify(d)) : { title: '', category: '设计规范', url: '', desc: '', owner: '', updatedAt: DB.today() };
    var restored = restoreDraft('docForm', id, f);
    openModal(modalHead(d ? '编辑资料' : '添加资料', '可填写在线文档链接') +
      '<form id="docForm"><div class="modal-body">' +
      '<div class="form-group"><label class="form-label">资料名称<span class="req">*</span></label><input class="form-input" name="title" value="' + esc(f.title) + '" required></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">分类</label><input class="form-input" name="category" value="' + esc(f.category) + '"></div>' +
      '<div class="form-group"><label class="form-label">维护人</label><input class="form-input" name="owner" value="' + esc(f.owner) + '"></div></div>' +
      '<div class="form-group"><label class="form-label">链接地址</label><input class="form-input" name="url" value="' + esc(f.url) + '" placeholder="https://..."></div>' +
      '<div class="form-group"><label class="form-label">说明</label><textarea class="form-textarea" name="desc">' + esc(f.desc) + '</textarea></div>' +
      '<div class="form-group"><label class="form-label">更新日期</label><input class="form-input" type="date" name="updatedAt" value="' + esc(f.updatedAt) + '"></div>' +
      '</div>' + modalFoot(d ? '保存修改' : '添加', 'docForm') + '</form>');
    startDraft('docForm', 'docs', id, ['title']);
    if (restored) draftHint('已恢复上次未保存的内容');
  }

  /* ---------- 设置 ---------- */
  function storageBytes() {
    var text = JSON.stringify(DB.state);
    try { return new Blob([text]).size; } catch (e) { return text.length; }
  }
  function fmtKB(bytes) { return (bytes / 1024).toFixed(1) + ' KB'; }
  function downloadBackup(compact) {
    var text = compact ? JSON.stringify(DB.state) : DB.exportJSON();
    var url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    var a = document.createElement('a');
    a.href = url;
    a.download = '产品设计部数据备份_' + DB.today() + (compact ? '_紧凑' : '') + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    DB.state.settings.lastBackupAt = nowStamp();
    DB.touchSettings();
  }
  // 只清空业务数据，员工档案与系统设置永久保留；mode=cloud 时同步清空云端
  function clearBusiness(mode) {
    var on = !!(window.CloudSync && CloudSync.isEnabled());
    if (on) CloudSync.suspend();
    BIZ_KEYS.forEach(function (k) { DB.clearCollection(k); });
    Object.keys(state.batchSel).forEach(function (k) { state.batchSel[k] = []; });
    DB.save();
    if (!on) return Promise.resolve();
    CloudSync.resume();
    return mode === 'cloud' ? CloudSync.push(true) : CloudSync.pull();
  }
  function resetBusinessDemo() {
    var emps = JSON.parse(JSON.stringify(DB.list('employees')));
    var settings = JSON.parse(JSON.stringify(DB.state.settings));
    DB.reset();
    DB.state.employees = emps;
    DB.state.settings = settings;
    DB.save();
  }
  function viewSettings() {
    if (!isAdmin()) {
      return '<div class="card empty-state"><i class="fa-solid fa-lock"></i><strong>需要管理员权限</strong><p>数据与系统设置仅管理员可访问</p><button class="btn btn-primary" data-action="admin-required"><i class="fa-solid fa-user-shield"></i>管理员登录</button></div>';
    }
    var s = DB.state.settings;
    var theme = getTheme();
    var colls = [
      ['employees', '员工档案', 'fa-users'], ['reports', '工作周报', 'fa-file-lines'],
      ['logs', '工作记录', 'fa-clock'], ['tasks', '团队任务', 'fa-list-check'],
      ['announcements', '公告通知', 'fa-bullhorn'], ['events', '日程安排', 'fa-calendar'], ['docs', '资料文档', 'fa-folder']
    ];
    var html = '<div class="page-head"><div><h2>数据与设置</h2><p>数据保存在当前浏览器本地存储中，可导出备份</p></div></div>';
    html += '<div class="grid" style="grid-template-columns:1.1fr 1fr">' +
      '<div class="card"><div class="card-head"><div><h3>系统设置</h3><p>部门名称、管理员密码与任务选项</p></div></div><div class="card-body">' +
      '<form id="settingsForm"><div class="form-group"><label class="form-label">部门名称</label><input class="form-input" name="deptName" value="' + esc(s.deptName) + '"></div>' +
      '<div class="form-group"><label class="form-label">管理员密码</label><input class="form-input" type="password" name="adminPassword" value="' + esc(s.adminPassword) + '"><p class="form-hint">密码不明文显示，修改后请使用新密码登录管理员模式</p></div>' +
      '<div class="form-group"><label class="form-label">项目选项</label><textarea class="form-textarea" name="projects" rows="4">' + esc((s.projects && s.projects.length ? s.projects : PROJECTS).join('\n')) + '</textarea><p class="form-hint">每行一个项目，保存后所有人发布/编辑任务时可选择。</p></div>' +
      '<div class="form-group"><label class="form-label">任务类型选项</label><textarea class="form-textarea" name="taskTypes" rows="4">' + esc((s.taskTypes && s.taskTypes.length ? s.taskTypes : CATEGORIES).join('\n')) + '</textarea><p class="form-hint">每行一个类型，保存后成为任务表单中的“工作类型”。</p></div>' +
      '<button class="btn btn-primary" type="submit"><i class="fa-solid fa-floppy-disk"></i>保存设置</button></form></div></div>' +
      '<div class="card"><div class="card-head"><div><h3>数据概览</h3><p>当前本地存储中的记录数量</p></div></div><div class="card-body"><ul class="list">' +
      colls.map(function (c) { return '<li class="list-row"><i class="fa-solid ' + c[2] + '" style="width:20px;color:#8b8bff"></i><div class="list-row-main"><div class="list-row-title">' + c[1] + '</div></div><strong>' + DB.list(c[0]).length + ' 条</strong></li>'; }).join('') +
      '</ul></div></div></div>';

    var cloud = window.CloudSync ? CloudSync.info() : { enabled: false, url: '', key: '', table: 'workbench_data', lastSync: '' };
    var src = window.CloudSync ? CloudSync.source() : 'browser';
    html += '<div class="card" style="margin-top:18px"><div class="card-head"><div><h3>云端协同（多人共享）</h3><p>配置来源：' + (src === 'deployed' ? '部署文件（成员无需设置）' : '本浏览器手动设置') + ' · 所有人访问同一网址即可共同编写</p></div>' +
      '<span class="badge ' + (cloud.enabled ? 'green' : 'gray') + '">' + (cloud.enabled ? '已启用' : '未启用') + '</span></div><div class="card-body">' +
      '<form id="cloudForm"><div class="form-group"><label class="form-label">Supabase Project URL</label><input class="form-input" name="url" value="' + esc(cloud.url) + '" placeholder="https://xxxx.supabase.co"></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">anon key</label><input class="form-input" type="password" name="key" value="' + esc(cloud.key) + '" placeholder="eyJhbGciOi..."></div>' +
      '<div class="form-group"><label class="form-label">数据表名</label><input class="form-input" name="table" value="' + esc(cloud.table || 'workbench_data') + '"></div></div>' +
      '<div style="display:flex;gap:9px;flex-wrap:wrap;margin-bottom:12px">' +
      '<button class="btn btn-primary" type="submit"><i class="fa-solid fa-floppy-disk"></i>保存配置</button>' +
      '<button class="btn btn-outline" type="button" data-action="cloud-test"><i class="fa-solid fa-plug"></i>测试连接</button>' +
      '<button class="btn ' + (cloud.enabled ? 'danger' : 'success') + '" type="button" data-action="cloud-toggle"><i class="fa-solid ' + (cloud.enabled ? 'fa-cloud-slash' : 'fa-cloud-arrow-up') + '"></i>' + (cloud.enabled ? '停用云端' : '启用云端') + '</button>' +
      '<button class="btn btn-outline" type="button" data-action="cloud-push"><i class="fa-solid fa-arrow-up"></i>上传当前数据</button>' +
      '<button class="btn btn-outline" type="button" data-action="cloud-pull"><i class="fa-solid fa-arrow-down"></i>从云端刷新</button>' +
      '<button class="btn btn-light" type="button" data-action="cloud-reset-config"><i class="fa-solid fa-rotate-left"></i>恢复部署配置</button>' +
      '</div><p class="form-hint">上次同步：' + esc(cloud.lastSync || '尚未同步') + '。部署时在 `js/cloud-config.js` 填好 URL 和 key 后，成员打开网址会自动联网，无需任何设置。同步采用按记录增量：改一条只写一条，其他人改的记录不会覆盖你。anon key 为公开键，适合内部可信团队。</p></form></div></div>';

    var dirtyCount = (window.DB && DB.dirtyEntries) ? DB.dirtyEntries().length : 0;
    var stats = (window.CloudSync && CloudSync.stats) ? CloudSync.stats() : { rows: 0, pulls: 0, pushes: 0 };
    html += '<div class="card" style="margin-top:18px"><div class="card-head"><div><h3>同步体检</h3><p>增量同步运行状态，用于排查多设备数据不一致</p></div></div><div class="card-body">' +
      '<ul class="list">' +
      '<li class="list-row"><i class="fa-solid fa-diagram-project" style="width:20px;color:#8b8bff"></i><div class="list-row-main"><div class="list-row-title">同步协议</div></div><strong>v' + esc(cloud.protocol || 2) + ' · 按记录增量</strong></li>' +
      '<li class="list-row"><i class="fa-solid fa-layer-group" style="width:20px;color:#8b8bff"></i><div class="list-row-main"><div class="list-row-title">云端明细行</div></div><strong>' + esc(stats.rows || 0) + ' 条</strong></li>' +
      '<li class="list-row"><i class="fa-solid fa-upload" style="width:20px;color:#8b8bff"></i><div class="list-row-main"><div class="list-row-title">本机待推送</div></div><strong>' + dirtyCount + ' 条</strong></li>' +
      '<li class="list-row"><i class="fa-solid fa-clock-rotate-left" style="width:20px;color:#8b8bff"></i><div class="list-row-main"><div class="list-row-title">轮询间隔</div></div><strong>' + Math.round((cloud.pollMs || 15000) / 1000) + ' 秒</strong></li>' +
      '</ul><div style="display:flex;gap:9px;flex-wrap:wrap;margin-top:12px">' +
      '<button class="btn btn-outline" type="button" data-action="cloud-resync"><i class="fa-solid fa-arrows-rotate"></i>重新校准行清单</button>' +
      '</div><p class="form-hint">空闲时轮询会自动降频（最长 45 秒），页面切到后台会暂停请求，回到前台立即补齐一次。</p></div></div>';

    html += '<div class="card" style="margin-top:18px"><div class="card-head"><div><h3>界面设置</h3><p>主题只保存在当前设备，不影响共享业务数据</p></div></div><div class="card-body">' +
      '<div style="display:flex;gap:9px;flex-wrap:wrap">' +
      '<button class="btn ' + (theme === 'dark' ? 'btn-primary' : 'btn-outline') + '" data-action="set-theme" data-theme="dark"><i class="fa-solid fa-moon"></i>深色科技</button>' +
      '<button class="btn ' + (theme === 'light' ? 'btn-primary' : 'btn-outline') + '" data-action="set-theme" data-theme="light"><i class="fa-solid fa-sun"></i>简约明亮</button>' +
      '</div><p class="form-hint">也可以直接点击顶栏的日/月图标切换。</p></div></div>';

    var devs = DB.devices();
    html += '<div class="card" style="margin-top:18px"><div class="card-head"><div><h3>协同设备</h3><p>当前浏览器标识与最近编辑设备</p></div><span class="badge gray">' + esc(DB.deviceLabel()) + '</span></div><div class="card-body">' +
      '<p class="form-hint">当前设备 ID：' + esc(DB.device()) + '。每条任务与打卡会记录最后编辑设备和时间；多人同时修改同一条时，以最新记录为准，不同记录会全部保留。</p>' +
      '<ul class="list">' + (devs.length ? devs.map(function (d) { return '<li class="list-row"><i class="fa-solid fa-laptop" style="width:20px;color:#8b8bff"></i><div class="list-row-main"><div class="list-row-title">设备 ' + esc(d.label) + '</div><div class="list-row-sub">' + esc(d.id) + '</div></div><span class="small muted">' + esc(d.lastAt || '旧数据') + '</span></li>'; }).join('') : '<li class="list-row"><span class="muted">暂无设备记录</span></li>') + '</ul></div></div>';

    var bytes = storageBytes();
    var lastBackup = s.lastBackupAt || '尚未备份';
    html += '<div class="card" style="margin-top:18px"><div class="card-head"><div><h3>存储与缓存管理</h3><p>当前本地数据占用 ' + fmtKB(bytes) + ' · 上次备份：' + esc(lastBackup) + '</p></div>' +
      '<span class="badge ' + (bytes > 500 * 1024 ? 'amber' : 'green') + '">' + (bytes > 500 * 1024 ? '占用较高' : '占用正常') + '</span></div><div class="card-body">' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap">' +
      '<button class="btn btn-primary" data-action="export-data"><i class="fa-solid fa-download"></i>导出完整备份</button>' +
      '<button class="btn btn-outline" data-action="export-compact"><i class="fa-solid fa-file-zipper"></i>导出紧凑备份</button>' +
      '<button class="btn btn-outline" data-action="import-data"><i class="fa-solid fa-upload"></i>导入备份文件</button>' +
      '<button class="btn btn-success" data-action="export-clear"><i class="fa-solid fa-broom"></i>导出并清空业务数据</button>' +
      '<button class="btn btn-outline" data-action="reset-data"><i class="fa-solid fa-rotate"></i>恢复演示业务数据</button>' +
      '<button class="btn btn-danger" data-action="clear-data"><i class="fa-solid fa-trash"></i>清空全部业务数据</button>' +
      '</div><div class="divider"></div>' +
      '<p class="form-hint">说明：业务数据包括任务打卡、任务、公告、日程、资料（旧周报数据也会一并清理）；“清空全部业务数据”会同时清空云端共享数据，历史记录不会残留，但 <strong>不会删除员工档案和系统设置</strong>。如需删除员工，请到“员工档案”中手动删除。云端已启用时不要指望通过刷新恢复业务数据，请先导出备份。</p>' +
      '<input type="file" id="importFile" accept="application/json,.json" style="display:none"></div></div>';
    return html;
  }

  /* ---------- 事件处理 ---------- */
  document.addEventListener('mousedown', function (e) {
    var mask = e.target.closest && e.target.closest('.modal-mask');
    maskArmed = !!(mask && e.target === mask);
  }, true);
  document.addEventListener('mouseup', function (e) {
    if (!maskArmed) return;
    var mask = e.target.closest && e.target.closest('.modal-mask');
    maskArmed = !!(mask && e.target === mask);
  }, true);
  document.addEventListener('click', function (e) {
    // 打卡表单的任务选择卡片
    var pick = e.target.closest && e.target.closest('.task-pick-item');
    if (pick) {
      var hidden = document.getElementById('ckTaskId');
      if (hidden) {
        hidden.value = pick.dataset.task;
        refreshTaskPicker();
        // 触发草稿暂存，保证选中的任务也能自动保存
        if (inDraftForm(hidden)) stageDraft(hidden);
      }
      return;
    }
    var nav = e.target.closest('[data-view]');
    if (nav) { navigate(nav.dataset.view); closeSidebar(); return; }
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var action = el.dataset.action, id = el.dataset.id;

    if (action === 'mask-click') {
      var selection = global.getSelection ? String(global.getSelection() || '') : '';
      if (e.target === el && maskArmed && !selection.trim()) closeModal();
      maskArmed = false;
      return;
    }
    if (action === 'close-modal') { closeModal(); return; }
    if (action === 'confirm-yes') {
      var cb = state.confirmCb; closeModal(); if (cb) cb(); return;
    }
    if (action === 'toggle-theme') { setTheme(getTheme() === 'light' ? 'dark' : 'light'); return; }
    if (action === 'set-theme') { setTheme(el.dataset.theme); render(); return; }
    if (action === 'admin-required') { openLogin(); return; }
    if (action === 'admin-toggle') {
      if (isAdmin()) { sessionStorage.removeItem('pd_admin'); render(); toast('已退出管理员模式', 'info'); }
      else openLogin();
      return;
    }
    if (action === 'open-report-form') { openCheckinForm(); return; }
    if (action === 'open-log-form') { openCheckinForm(); return; }
    if (action === 'open-checkin-form') { openCheckinForm(null, el.dataset.task); return; }
    if (action === 'edit-checkin') { openCheckinForm(id); return; }
    if (action === 'delete-checkin') {
      confirmAction('确定删除这条打卡记录吗？周汇总会自动重新计算。', function () { DB.remove('checkins', id); render(); toast('打卡已删除'); });
      return;
    }
    if (action === 'view-summary-detail') { viewSummaryDetail(id, state.sumWeek || DB.currentWeek()); return; }
    if (action === 'open-week-detail') { viewWeekDetail(el.dataset.week || state.sumWeek || DB.currentWeek()); return; }
    if (action === 'week-goto-summary') { state.sumWeek = el.dataset.week || DB.currentWeek(); state.visWeek = state.sumWeek; closeModal(); navigate('summary'); return; }
    if (action === 'open-employee-panel') { viewEmployeePanel(id); return; }
    if (action === 'panel-goto-summary') { state.sumEmp = el.dataset.id; closeModal(); navigate('summary'); return; }
    if (action === 'filter-task-emp') { state.taskEmp = el.dataset.id; closeModal(); navigate('tasks'); return; }
    if (action === 'export-summary') { exportSummaryCSV(state.sumWeek || DB.currentWeek(), state.sumEmp || ''); return; }
    if (action === 'clear-checkin-filter') { state.ckSearch = ''; state.ckEmp = ''; state.ckTask = ''; state.ckStatus = ''; state.ckRange = 'week'; state.batchSel.checkins = []; render(); return; }
    if (action === 'clear-task-filter') { state.taskEmp = ''; state.taskRange = 'undone'; state.batchSel.tasks = []; render(); return; }
    if (action === 'toggle-task-col') {
      if (el.dataset.col === 'done') state.taskDoneOpen = !state.taskDoneOpen;
      render();
      return;
    }
    if (action === 'open-task-form') { openTaskForm(); return; }
    if (action === 'open-emp-form') { openEmpForm(); return; }
    if (action === 'open-ann-form') { openAnnForm(); return; }
    if (action === 'open-doc-form') { openDocForm(); return; }

    if (action === 'edit-emp') { openEmpForm(id); return; }
    if (action === 'delete-emp') {
      if (!requireAdmin()) return;
      var emp = empById(id);
      confirmAction('确定删除员工「' + (emp ? emp.name : '') + '」吗？其历史周报、工作记录和任务会保留但显示为“未知成员”。注意：清理业务数据不会删除员工档案。', function () {
        DB.remove('employees', id); render(); toast('员工已删除');
      });
      return;
    }
    if (action === 'view-report') { viewReport(id); return; }
    if (action === 'edit-report') { openReportForm(id); return; }
    if (action === 'delete-report') {
      if (!requireAdmin()) return;
      confirmAction('确定删除这份周报吗？此操作不可撤销。', function () { DB.remove('reports', id); render(); toast('周报已删除'); });
      return;
    }
    if (action === 'clear-report-filter') { state.repEmp = ''; state.repWeek = ''; state.repUrgency = ''; state.repImportance = ''; state.repSearch = ''; render(); return; }
    if (action === 'clear-log-filter') { state.logEmp = ''; state.logCat = ''; state.logSearch = ''; render(); return; }
    if (action === 'delete-log') {
      if (!requireAdmin()) return;
      confirmAction('确定删除这条工作记录吗？', function () { DB.remove('logs', id); render(); toast('记录已删除'); });
      return;
    }
    if (action === 'task-move') {
      var t = DB.find('tasks', id);
      if (!t) return;
      var order = ['todo', 'doing', 'done'];
      var next = order[order.indexOf(t.status) + Number(el.dataset.dir)];
      if (next) { DB.update('tasks', id, { status: next }); render(); toast('任务已更新为「' + TASK_STATUS[next] + '」'); }
      return;
    }
    if (action === 'edit-task') { openTaskForm(id); return; }
    if (action === 'delete-task') {
      confirmAction('确定删除该任务吗？', function () { DB.remove('tasks', id); render(); toast('任务已删除'); });
      return;
    }
    if (action === 'open-event-form') { openEventForm(); return; }
    if (action === 'add-event') { openEventForm(el.dataset.date); return; }
    if (action === 'edit-event') { openEventForm(null, id); return; }
    if (action === 'cal-prev' || action === 'cal-next') {
      var cur = state.calMonth || DB.today().slice(0, 7);
      var mv = new Date(Number(cur.slice(0, 4)), Number(cur.slice(5, 7)) - 1 + (action === 'cal-next' ? 1 : -1), 1);
      state.calMonth = DB.localISO(mv).slice(0, 7); render(); return;
    }
    if (action === 'cal-today') { state.calMonth = DB.today().slice(0, 7); render(); return; }
    if (action === 'delete-event') {
      if (!requireAdmin()) return;
      closeModal();
      confirmAction('确定删除这个日程吗？此操作不可撤销。', function () { DB.remove('events', id); render(); toast('日程已删除'); });
      return;
    }
    if (action === 'edit-ann') { openAnnForm(id); return; }
    if (action === 'delete-ann') {
      if (!requireAdmin()) return;
      confirmAction('确定删除这条公告吗？', function () { DB.remove('announcements', id); render(); toast('公告已删除'); });
      return;
    }
    if (action === 'edit-doc') { openDocForm(id); return; }
    if (action === 'delete-doc') {
      if (!requireAdmin()) return;
      confirmAction('确定删除这份资料吗？', function () { DB.remove('docs', id); render(); toast('资料已删除'); });
      return;
    }
    if (action === 'cloud-reset-config') {
      if (!requireAdmin() || !window.CloudSync) return;
      confirmAction('将清除本浏览器保存的云端配置，改用部署文件 `js/cloud-config.js` 中的配置。确定继续？', function () {
        CloudSync.resetToDeployed(); render(); toast('已恢复部署文件中的云端配置', 'info');
      });
      return;
    }
    if (action === 'cloud-test') {
      if (!requireAdmin() || !window.CloudSync) return;
      CloudSync.test().then(function (r) { toast(r.msg); }).catch(function (e) { toast('连接失败：' + e.message, 'error'); });
      return;
    }
    if (action === 'cloud-toggle') {
      if (!requireAdmin() || !window.CloudSync) return;
      if (CloudSync.isEnabled()) {
        CloudSync.disable(); render(); toast('已停用云端协同，切换为本地模式', 'info');
      } else {
        var ci = CloudSync.info();
        if (!ci.url || !ci.key) { toast('请先填写并保存 URL 与 anon key', 'error'); return; }
        CloudSync.enable(); render();
        CloudSync.pull().then(function (r) {
          render();
          if (!r || !r.ok) { toast('连接失败：' + ((r && r.msg) || '同步未完成'), 'error'); return; }
          toast(r.created ? '云端已初始化，本地数据已上传' : '已连接云端并同步最新数据');
        }).catch(function (e) { toast('连接失败：' + e.message, 'error'); });
      }
      return;
    }
    if (action === 'cloud-push') {
      if (!requireAdmin() || !window.CloudSync) return;
      CloudSync.push(true).then(function (r) {
        render();
        if (!r || !r.ok) { toast('上传失败：' + ((r && r.msg) || '同步未完成'), 'error'); return; }
        toast('已上传到云端');
      }).catch(function (e) { toast('上传失败：' + e.message, 'error'); });
      return;
    }
    if (action === 'cloud-pull') {
      if (!requireAdmin() || !window.CloudSync) return;
      CloudSync.pull().then(function (r) {
        render(); toast(r.ok ? (r.remote ? '已从云端刷新' : '云端暂无数据，已上传本地数据') : r.msg, 'info');
      }).catch(function (e) { toast('刷新失败：' + e.message, 'error'); });
      return;
    }
    if (action === 'cloud-resync') {
      if (!requireAdmin() || !window.CloudSync) return;
      toast('正在重新校准云端行清单…', 'info');
      CloudSync.pull(true).then(function (r) {
        render();
        if (!r || !r.ok) { toast('校准失败：' + ((r && r.msg) || '同步未完成'), 'error'); return; }
        toast('行清单已校准（拉取 ' + (r.rows || 0) + ' 条变化记录）', 'info');
      }).catch(function (e) { toast('校准失败：' + e.message, 'error'); });
      return;
    }
    if (action === 'export-data') { downloadBackup(false); toast('完整备份已下载到本机'); render(); return; }
    if (action === 'export-compact') { downloadBackup(true); toast('紧凑备份已下载到本机'); render(); return; }
    if (action === 'export-clear') {
      if (!requireAdmin()) return;
      confirmAction('将先把当前数据下载为紧凑备份文件，再清空全部业务数据（周报、记录、任务、公告、日程、资料）并同步清空云端。员工档案与系统设置会保留。确定继续？', function () {
        downloadBackup(true);
        clearBusiness('cloud').then(function (r) {
          render();
          if (!r || !r.ok) { toast('本地已清空，云端同步失败：' + ((r && r.msg) || '未知错误'), 'error'); return; }
          toast('备份已导出，业务数据已彻底清空', 'info');
        }).catch(function (e) { render(); toast('本地已清空，云端同步失败：' + e.message, 'error'); });
      });
      return;
    }
    if (action === 'import-data') { if (!requireAdmin()) return; $('#importFile').click(); return; }
    if (action === 'reset-data') {
      if (!requireAdmin()) return;
      var cloudOn2 = !!(window.CloudSync && CloudSync.isEnabled());
      confirmAction('将把业务数据恢复为演示数据，保留现有员工档案与系统设置。' +
        (cloudOn2 ? ' 注意：云端共享数据也会被覆盖！' : '') + ' 确定继续？', function () {
        resetBusinessDemo();
        if (window.CloudSync && CloudSync.isEnabled()) {
          CloudSync.push(true).then(function (r) {
            render();
            if (!r || !r.ok) { toast('已恢复，云端同步失败：' + ((r && r.msg) || '未知错误'), 'error'); return; }
            toast('演示业务数据已恢复并同步云端');
          }).catch(function (e) { render(); toast('已恢复，云端同步失败：' + e.message, 'error'); });
        } else { render(); toast('演示业务数据已恢复'); }
      });
      return;
    }
    if (action === 'clear-data') {
      if (!requireAdmin()) return;
      confirmAction('将清空全部业务数据（周报、记录、任务、公告、日程、资料）并同步清空云端，历史记录不会残留。员工档案与系统设置会保留。确定继续？', function () {
        clearBusiness('cloud').then(function (r) {
          render();
          if (!r || !r.ok) { toast('本地已清空，云端同步失败：' + ((r && r.msg) || '未知错误'), 'error'); return; }
          toast('全部业务数据已清空', 'info');
        }).catch(function (e) { render(); toast('本地已清空，云端同步失败：' + e.message, 'error'); });
      }); return;
    }
    if (action === 'batch-clear') { state.batchSel[el.dataset.type] = []; render(); return; }
    if (action === 'batch-delete') {
      var bt = el.dataset.type;
      if (bt !== 'checkins' && bt !== 'tasks' && !requireAdmin()) return;
      var ids2 = state.batchSel[bt] || [];
      if (!ids2.length) return;
      confirmAction('确定删除选中的 ' + ids2.length + ' 条记录吗？此操作不可撤销。', function () {
        ids2.forEach(function (bid) { DB.remove(bt, bid); });
        state.batchSel[bt] = [];
        render(); toast('已删除 ' + ids2.length + ' 条记录');
      });
      return;
    }
  });

  // 统一处理“编辑”提交：记录可能已被其他成员删除，此时明确提示而不是静默失败
  function applyEdit(name, id, data, okMsg) {
    var updated = DB.update(name, id, data);
    if (!updated) {
      toast('该记录不存在或已被其他成员删除，请刷新后重试', 'error');
      state.editingId = null;
      closeModal();
      render();
      return false;
    }
    toast(okMsg);
    return true;
  }

  document.addEventListener('submit', function (e) {
    var form = e.target;
    var name = form.id;
    if (!name) return;
    e.preventDefault();
    var d = Object.fromEntries(new FormData(form).entries());

    if (name === 'loginForm') {
      if (d.adminPwd !== DB.state.settings.adminPassword) { toast('密码错误，请重试', 'error'); return; }
      sessionStorage.setItem('pd_admin', '1'); closeModal(); render(); toast('管理员登录成功');
      return;
    }
    if (name === 'empForm') {
      var empData = {
        name: d.name.trim(), code: d.code.trim(), position: d.position.trim(), team: d.team.trim(),
        email: d.email.trim(), phone: d.phone.trim(), joinDate: d.joinDate, status: d.status,
        role: 'member', color: d.color || '#7c7cff',
        skills: d.skills ? d.skills.split(/[、,，]/).map(function (x) { return x.trim(); }).filter(Boolean) : []
      };
      if (state.editingId) { if (!applyEdit('employees', state.editingId, empData, '员工信息已更新')) return; }
      else { DB.add('employees', empData); toast('员工已添加'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'reportForm') {
      var repData = {
        employeeId: d.employeeId, week: d.week, project: d.project, category: d.category,
        hours: Number(d.hours) || 0, completed: d.completed.trim(), progress: d.progress.trim(),
        plan: d.plan.trim(), issues: d.issues.trim(), support: d.support.trim(),
        urgency: d.urgency || '中', importance: d.importance || '中',
        status: d.status || 'submitted'
      };
      if (state.editingId) { if (!applyEdit('reports', state.editingId, repData, '周报已更新')) return; }
      else { repData.createdAt = nowStamp(); DB.add('reports', repData); toast('周报提交成功'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'logForm') {
      DB.add('logs', { employeeId: d.employeeId, date: d.date, project: d.project, category: d.category, content: d.content.trim(), hours: Number(d.hours) || 0, tags: [], createdAt: nowStamp() });
      closeModal(); render(); toast('工作记录已保存'); return;
    }
    if (name === 'checkinForm') {
      if (!d.taskId) { toast('请先选择一个关联任务', 'error'); return; }
      var ck = {
        employeeId: d.employeeId, taskId: d.taskId, date: d.date,
        hours: Number(d.hours) || 0, status: d.status || 'progress', content: d.content.trim()
      };
      var t = DB.find('tasks', ck.taskId);
      if (!t) { toast('关联的任务已不存在，请重新选择', 'error'); return; }
      // 新打卡只能关联未完成的任务；编辑历史打卡时允许保留它原本关联的任务
      var editingCk = state.editingId ? DB.find('checkins', state.editingId) : null;
      var keepsOwn = !!(editingCk && editingCk.taskId === t.id);
      if (t.status === 'done' && !keepsOwn) { toast('该任务已完成，请选择未完成的任务', 'error'); return; }
      if (ck.status === 'done') DB.update('tasks', t.id, { status: 'done' });
      else if (t.status === 'todo') DB.update('tasks', t.id, { status: 'doing' });
      if (state.editingId) { if (!applyEdit('checkins', state.editingId, ck, '打卡已更新')) return; }
      else { ck.createdAt = nowStamp(); DB.add('checkins', ck); toast('打卡成功，已计入周汇总'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'taskForm') {
      var taskData = { title: d.title.trim(), description: d.description.trim(), assigneeId: d.assigneeId, priority: d.priority, status: d.status, dueDate: d.dueDate, urgency: d.urgency || '中', importance: d.importance || '中', project: d.project || projectList()[0], category: d.category || taskTypes()[0] };
      if (state.editingId) { if (!applyEdit('tasks', state.editingId, taskData, '任务已更新')) return; }
      else { taskData.createdAt = nowStamp(); DB.add('tasks', taskData); toast('任务已创建'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'eventForm') {
      var evData = { title: d.title.trim(), date: d.date, time: d.time, type: d.type, note: d.note.trim() };
      if (state.editingId) { if (!applyEdit('events', state.editingId, evData, '日程已更新')) return; }
      else { evData.createdAt = nowStamp(); DB.add('events', evData); toast('日程已添加'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'annForm') {
      var annData = { title: d.title.trim(), content: d.content.trim(), author: d.author.trim(), pinned: !!d.pinned };
      if (state.editingId) { if (!applyEdit('announcements', state.editingId, annData, '公告已更新')) return; }
      else { annData.createdAt = nowStamp(); DB.add('announcements', annData); toast('公告已发布'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'docForm') {
      var docData = { title: d.title.trim(), category: d.category.trim(), owner: d.owner.trim(), url: d.url.trim(), desc: d.desc.trim(), updatedAt: d.updatedAt };
      if (state.editingId) { if (!applyEdit('docs', state.editingId, docData, '资料已更新')) return; }
      else { DB.add('docs', docData); toast('资料已添加'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'settingsForm') {
      var newPwd = String(d.adminPassword == null ? '' : d.adminPassword).trim();
      if (!newPwd || newPwd.length < 4) { toast('管理员密码至少 4 位且不能为空，否则无法再登录', 'error'); return; }
      DB.state.settings.deptName = d.deptName.trim();
      DB.state.settings.adminPassword = newPwd;
      DB.state.settings.projects = parseOptionLines(d.projects, PROJECTS);
      DB.state.settings.taskTypes = parseOptionLines(d.taskTypes, CATEGORIES);
      DB.state.settings.updatedAt = DB.today();
      DB.touchSettings(); toast('设置已保存，任务选项已更新'); render(); return;
    }
    if (name === 'cloudForm') {
      if (!requireAdmin() || !window.CloudSync) return;
      CloudSync.configure({
        url: d.url.trim(), key: d.key.trim(), table: (d.table || 'workbench_data').trim()
      });
      toast('云端配置已保存，请点“测试连接”验证'); render(); return;
    }
  });

  // 中文输入法组合期间不重绘，否则拼音输入会被打断
  var composing = false;
  function inDraftForm(el) {
    if (!draft || !el || !el.closest) return false;
    var f = el.closest('form');
    return !!(f && f.id === draft.form);
  }
  document.addEventListener('compositionstart', function () { composing = true; });
  document.addEventListener('compositionend', function (e) {
    composing = false;
    if (inDraftForm(e.target)) stageDraft(e.target);
    var cid = e.target && e.target.id;
    if (!cid) return;
    if (cid === 'repSearch') { state.repSearch = e.target.value; refreshRowsOnly('reports'); }
    if (cid === 'ckSearch') { state.ckSearch = e.target.value; refreshRowsOnly('checkins'); }
    if (cid === 'docSearch') { state.docSearch = e.target.value; refreshRowsOnly('docs'); }
  });
  document.addEventListener('input', function (e) {
    if (composing) return;
    if (inDraftForm(e.target)) stageDraft(e.target);
    var id = e.target.id;
    if (!id) return;
    if (id === 'repSearch') { state.repSearch = e.target.value; refreshRowsOnly('reports'); }
    if (id === 'ckSearch') { state.ckSearch = e.target.value; refreshRowsOnly('checkins'); }
    if (id === 'docSearch') { state.docSearch = e.target.value; refreshRowsOnly('docs'); }
    if (id === 'ckTaskKw') { state.ckTaskKw = e.target.value; refreshTaskPicker(); }
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (inDraftForm(t)) stageDraft(t);
    if (t.classList && t.classList.contains('batch-check')) {
      var bt = t.dataset.batch, bid = t.dataset.id;
      var sel = (state.batchSel[bt] || []).slice();
      if (t.checked && sel.indexOf(bid) < 0) sel.push(bid);
      if (!t.checked) sel = sel.filter(function (x) { return x !== bid; });
      state.batchSel[bt] = sel; render(true); return;
    }
    if (t.classList && t.classList.contains('batch-all')) {
      var bt2 = t.dataset.batchAll;
      var nodes = document.querySelectorAll('.batch-check[data-batch="' + bt2 + '"]');
      var ids = Array.prototype.map.call(nodes, function (x) { return x.dataset.id; });
      state.batchSel[bt2] = t.checked ? ids : [];
      render(true); return;
    }
    var id = e.target.id;
    if (id === 'ckTaskRange') { state.ckTaskRange = e.target.value; refreshTaskPicker(); return; }
    if (id === 'repEmp') { state.repEmp = e.target.value; render(); }
    if (id === 'repWeek') { state.repWeek = e.target.value; render(); }
    if (id === 'repUrgency') { state.repUrgency = e.target.value; render(); }
    if (id === 'repImportance') { state.repImportance = e.target.value; render(); }
    if (id === 'ckRange') { state.ckRange = e.target.value; state.batchSel.checkins = []; render(); }
    if (id === 'ckEmp') { state.ckEmp = e.target.value; state.batchSel.checkins = []; render(); }
    if (id === 'ckTask') { state.ckTask = e.target.value; state.batchSel.checkins = []; render(); }
    if (id === 'ckStatus') { state.ckStatus = e.target.value; state.batchSel.checkins = []; render(); }
    if (id === 'taskRange') { state.taskRange = e.target.value; state.batchSel.tasks = []; render(); }
    if (id === 'taskEmp') { state.taskEmp = e.target.value; state.batchSel.tasks = []; render(); }
    if (id === 'sumWeek') { state.sumWeek = e.target.value; state.visWeek = e.target.value; render(); }
    if (id === 'visWeek') { state.visWeek = e.target.value; state.sumWeek = e.target.value; render(); }
    if (id === 'empWeek') {
      state.visWeek = e.target.value;
      state.sumWeek = e.target.value;
      render();
      if (state.panelEmp) viewEmployeePanel(state.panelEmp);
      return;
    }
    if (id === 'sumEmp') { state.sumEmp = e.target.value; render(); }
    if (id === 'docCat') { state.docCat = e.target.value; state.batchSel.docs = []; render(); }
    if (id === 'importFile') {
      if (!isAdmin()) { toast('导入备份需要管理员权限', 'error'); e.target.value = ''; return; }
      var file = e.target.files && e.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try { DB.importJSON(reader.result); sessionStorage.removeItem('pd_admin'); render(); toast('数据导入成功，请重新登录管理员'); }
        catch (err) { toast('导入失败：' + err.message, 'error'); }
      };
      reader.readAsText(file);
      e.target.value = '';
    }
  });
  function refreshRowsOnly(view) {
    // 搜索输入时仅刷新表格区域，避免输入框失焦
    var tmp = document.createElement('div');
    tmp.innerHTML = view === 'reports' ? viewReports() : view === 'checkins' ? viewCheckins() : viewDocs();
    var keep = document.activeElement && document.activeElement.id;
    var focusPos = document.activeElement && document.activeElement.selectionStart;
    $('#view').innerHTML = tmp.innerHTML;
    if (keep) { var el = document.getElementById(keep); if (el) { el.focus(); try { el.setSelectionRange(focusPos, focusPos); } catch (er) {} } }
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && state.modal) closeModal(); });
  function closeSidebar() { $('#sidebar').classList.remove('open'); $('#sidebarMask').classList.remove('show'); }
  $('#menuBtn').addEventListener('click', function () { $('#sidebar').classList.toggle('open'); $('#sidebarMask').classList.toggle('show'); });
  $('#sidebarMask').addEventListener('click', closeSidebar);
  window.addEventListener('hashchange', render);

  var lastFocusPull = 0;
  window.addEventListener('focus', function () {
    if (!window.CloudSync || !CloudSync.isEnabled() || CloudSync.isPushing()) return;
    var now = Date.now();
    if (now - lastFocusPull < 8000) return;
    lastFocusPull = now;
    CloudSync.pull().then(function (r) {
      if (!r || !r.ok) return;
      if (r.changed && !state.modal) { render(); toast('已同步其他成员的最新修改', 'info'); }
    }).catch(function () {});
  });
  window.addEventListener('cloudsync', function (e) {
    updateCloudChip();
    if (e.detail && e.detail.changed && !state.modal) render();
  });
  setInterval(updateCloudChip, 2000);

  function boot() {
    if (!location.hash) location.replace('#dashboard');
    if (window.CloudSync && CloudSync.isEnabled()) {
      CloudSync.pull().then(function (r) {
        render();
        if (!r || !r.ok) { toast('云端加载失败，已使用本地数据：' + ((r && r.msg) || '同步未完成'), 'error'); return; }
        if (r.remote) toast('已加载云端共享数据', 'info');
        else if (r.created) toast('云端已就绪，本地数据已上传', 'info');
      }).catch(function (e) {
        render(); toast('云端加载失败，已使用本地数据：' + e.message, 'error');
      });
    } else {
      render();
    }
  }
  boot();
})();
