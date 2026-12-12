/* ============ 应用主逻辑：视图渲染、交互、弹窗、图表 ============ */
(function () {
  'use strict';

  var VIEW_META = {
    dashboard: ['数据看板', '部门工作全景概览'],
    logs: ['工作记录', '每日工作内容与工时沉淀'],
    tasks: ['任务看板', '团队任务协作与进度跟踪'],
    calendar: ['日程日历', '会议、截止日与团队安排'],
    employees: ['员工档案', '部门成员信息维护'],
    reports: ['周报管理', '周报填写、查阅与汇总'],
    announcements: ['公告通知', '部门信息发布与同步'],
    docs: ['资料库', '规范、文档与资料归档'],
    settings: ['数据与设置', '备份导入、管理员设置']
  };

  var state = { view: 'dashboard', modal: null, confirmCb: null, calMonth: null };
  var charts = {};
  var $ = function (sel) { return document.querySelector(sel); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var isAdmin = function () { return sessionStorage.getItem('pd_admin') === '1'; };
  var activeEmps = function () { return DB.list('employees').filter(function (e) { return e.status === 'active'; }); };
  var empById = function (id) { return DB.find('employees', id); };
  function empName(id) { var e = empById(id); return e ? e.name : '未知成员'; }
  function avatar(id, size) {
    var e = empById(id);
    var name = e ? e.name : '?';
    var color = e ? e.color : '#94a3b8';
    return '<span class="avatar ' + (size || '') + '" style="background:' + esc(color) + '">' + esc(name.slice(-2)) + '</span>';
  }
  function fmtDate(s) { return s ? String(s).slice(0, 10).replace(/-/g, '/') : '—'; }
  function nowStamp() {
    var d = new Date();
    return DB.today() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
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
  function openModal(html, cls) {
    state.modal = true;
    $('#modalRoot').innerHTML =
      '<div class="modal-mask" data-action="mask-click">' +
      '<div class="modal ' + (cls || '') + '">' + html + '</div></div>';
    document.body.style.overflow = 'hidden';
  }
  function closeModal() {
    state.modal = null;
    state.confirmCb = null;
    state.editingId = null;
    $('#modalRoot').innerHTML = '';
    document.body.style.overflow = '';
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
      modalHead('管理员登录', '管理员可维护员工信息、周报与系统设置') +
      '<form id="loginForm">' +
      '<div class="modal-body"><div class="form-group"><label class="form-label">管理员密码<span class="req">*</span></label>' +
      '<input class="form-input" type="password" id="adminPwd" name="adminPwd" placeholder="请输入管理员密码" autocomplete="off" required autofocus></div>' +
      '<p class="form-hint">演示环境默认密码：1594597（可在“数据与设置”中修改）</p></div>' +
      modalFoot('登录', 'loginForm') + '</form>', 'narrow');
    setTimeout(function () { var el = $('#adminPwd'); if (el) el.focus(); }, 50);
  }

  /* ---------- 下拉选项 ---------- */
  function empOptions(selected, includeAll) {
    var html = includeAll ? '<option value="">全部成员</option>' : '<option value="">请选择员工</option>';
    activeEmps().forEach(function (e) {
      html += '<option value="' + e.id + '"' + (e.id === selected ? ' selected' : '') + '>' +
        esc(e.name) + ' · ' + esc(e.position) + '</option>';
    });
    return html;
  }
  function recentWeeks(n) {
    var arr = [];
    for (var i = 0; i < (n || 8); i++) arr.push(DB.weekKeyOf(DB.dayOffset(-i * 7)));
    return arr;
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
  function render() {
    var hash = (location.hash || '').replace('#', '');
    state.view = VIEW_META[hash] ? hash : 'dashboard';
    $('#pageTitle').textContent = VIEW_META[state.view][0];
    $('#pageSubtitle').textContent = VIEW_META[state.view][1];
    document.querySelectorAll('.nav-item').forEach(function (a) {
      a.classList.toggle('active', a.dataset.view === state.view);
    });
    $('#adminBtn').classList.toggle('is-admin', isAdmin());
    $('#adminBtnText').textContent = isAdmin() ? '管理员已登录' : '管理员登录';
    $('#sideMode').textContent = isAdmin() ? '管理员模式' : '访客模式';
    $('#sideModeDesc').textContent = isAdmin() ? '可编辑全部门资料' : '登录管理员可编辑资料';
    $('#todayText').textContent = DB.today().replace(/-/g, '/');
    var cloudOn = !!(window.CloudSync && CloudSync.isEnabled());
    $('#cloudChip').classList.toggle('online', cloudOn);
    $('#cloudChipText').textContent = cloudOn ? '云端协同' : '本地模式';
    Object.keys(charts).forEach(function (id) { try { charts[id].destroy(); } catch (e) {} delete charts[id]; });
    var fn = {
      dashboard: viewDashboard, employees: viewEmployees, reports: viewReports,
      logs: viewLogs, tasks: viewTasks, calendar: viewCalendar,
      announcements: viewAnnouncements, docs: viewDocs, settings: viewSettings
    }[state.view];
    $('#view').innerHTML = fn();
    if (state.view === 'dashboard') renderCharts();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  /* ---------- 首页 BI 看板 ---------- */
  function stats() {
    var curWeek = DB.currentWeek();
    var prevWeek = DB.weekKeyOf(DB.dayOffset(-7));
    var monday = DB.localISO(DB.mondayOf(new Date()));
    var reports = DB.list('reports');
    var logs = DB.list('logs');
    var activeCount = activeEmps().length;
    var curReports = reports.filter(function (r) { return r.week === curWeek && r.status === 'submitted'; }).length;
    var prevReports = reports.filter(function (r) { return r.week === prevWeek && r.status === 'submitted'; }).length;
    var weekLogs = logs.filter(function (l) { return l.date >= monday; });
    var hours = weekLogs.reduce(function (s, l) { return s + (Number(l.hours) || 0); }, 0);
    var tasks = DB.list('tasks');
    return {
      activeCount: activeCount, curWeek: curWeek, curReports: curReports, prevReports: prevReports,
      rate: activeCount ? Math.round(curReports / activeCount * 100) : 0,
      hours: Math.round(hours * 10) / 10, logCount: weekLogs.length,
      weekLogs: weekLogs, pendingTasks: tasks.filter(function (t) { return t.status !== 'done'; }).length,
      doneTasks: tasks.filter(function (t) { return t.status === 'done'; }).length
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
    var s = stats();
    var delta = s.curReports - s.prevReports;
    var anns = DB.list('announcements').slice().sort(function (a, b) { return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0); }).slice(0, 3);
    var latest = DB.list('reports').filter(function (r) { return r.status === 'submitted'; })
      .sort(function (a, b) { return (b.createdAt || '').localeCompare(a.createdAt || ''); }).slice(0, 5);
    var upcoming = DB.list('events').filter(function (e) { return e.date >= DB.today(); })
      .sort(function (a, b) { return (a.date + a.time).localeCompare(b.date + b.time); }).slice(0, 3);

    var html = '<div class="page-head"><div><h2>部门运营概览</h2><p>欢迎回来，以下是 ' + esc(DB.weekLabel(s.curWeek)) + ' 的工作数据</p></div>' +
      '<div class="head-actions">' +
      '<button class="btn btn-outline" data-action="open-log-form"><i class="fa-solid fa-plus"></i>记工作</button>' +
      '<button class="btn btn-outline" data-action="open-task-form"><i class="fa-solid fa-list-check"></i>建任务</button>' +
      '<button class="btn btn-primary" data-action="open-report-form"><i class="fa-solid fa-pen"></i>写周报</button>' +
      '</div></div>';

    html += '<div class="grid kpi-grid">' +
      kpiCard({ icon: 'fa-users', bg: 'rgba(124,124,255,.16)', color: '#a5b4fc', trend: '在岗', value: s.activeCount, label: '部门成员', foot: '共 ' + DB.list('employees').length + ' 份员工档案' }) +
      kpiCard({ icon: 'fa-file-circle-check', bg: 'rgba(52,211,153,.14)', color: '#6ee7b7', trend: (delta >= 0 ? '+' : '') + delta + ' 篇', warn: delta < 0, value: s.curReports, label: '本周提交周报', foot: '提交率约 ' + s.rate + '%' }) +
      kpiCard({ icon: 'fa-clock', bg: 'rgba(251,191,36,.14)', color: '#fcd34d', trend: s.logCount + ' 条', value: s.hours, label: '本周记录工时', foot: '来自工作记录自动汇总' }) +
      kpiCard({ icon: 'fa-list-check', bg: 'rgba(167,139,250,.16)', color: '#c4b5fd', trend: '完成 ' + s.doneTasks, value: s.pendingTasks, label: '进行中任务', foot: '待处理事项需及时跟进' }) +
      '</div>';

    html += '<div class="grid chart-grid">' +
      '<div class="card chart-card span-8"><div class="card-head"><div><h3>周报提交趋势</h3><p>近 8 周提交数量与团队人数对比</p></div><span class="badge blue">近 8 周</span></div>' +
      '<div class="card-body"><div class="chart-box"><canvas id="chartTrend"></canvas></div></div></div>' +
      '<div class="card chart-card span-4"><div class="card-head"><div><h3>工作类型分布</h3><p>本周工作记录占比</p></div></div>' +
      '<div class="card-body"><div class="chart-box"><canvas id="chartCategory"></canvas></div></div></div>' +
      '<div class="card chart-card span-8"><div class="card-head"><div><h3>成员工作量排行</h3><p>本周各成员记录工时（小时）</p></div></div>' +
      '<div class="card-body"><div class="chart-box"><canvas id="chartWorkload"></canvas></div></div></div>' +
      '<div class="card chart-card span-4"><div class="card-head"><div><h3>任务状态</h3><p>团队任务完成情况</p></div></div>' +
      '<div class="card-body"><div class="chart-box"><canvas id="chartTasks"></canvas></div></div></div>' +
      '</div>';

    html += '<div class="grid dash-bottom">' +
      '<div class="card"><div class="card-head"><div><h3>最新周报</h3><p>团队近期提交的工作总结</p></div><button class="btn btn-light btn-sm" data-view="reports">查看全部</button></div>' +
      '<div class="card-body"><ul class="list">' + (latest.length ? latest.map(function (r) {
        return '<li class="list-row">' + avatar(r.employeeId) + '<div class="list-row-main">' +
          '<div class="list-row-title">' + esc(r.project || '工作周报') + ' · ' + esc(empName(r.employeeId)) + '</div>' +
          '<div class="list-row-sub">' + esc(r.week) + ' · ' + esc(String(r.completed || '').slice(0, 42)) + '…</div></div>' +
          '<span class="badge gray">' + esc(r.hours) + 'h</span></li>';
      }).join('') : '<li class="muted small">暂无周报</li>') + '</ul></div></div>' +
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
    if (!window.Chart) {
      el.parentNode.innerHTML = '<div class="chart-fallback">图表组件未加载<br>请联网后刷新页面</div>';
      return;
    }
    charts[id] = new Chart(el.getContext('2d'), config);
  }
  function renderCharts() {
    if (!window.Chart) return;
    Chart.defaults.font.family = '"Inter","JetBrains Mono","PingFang SC","Microsoft YaHei",sans-serif';
    Chart.defaults.color = '#8fa3c8';
    var weeks = recentWeeks(8).reverse();
    var reports = DB.list('reports');
    createChart('chartTrend', {
      type: 'bar',
      data: {
        labels: weeks.map(function (w) { return w.slice(5); }),
        datasets: [
          { label: '已提交', data: weeks.map(function (w) { return reports.filter(function (r) { return r.week === w && r.status === 'submitted'; }).length; }), backgroundColor: '#7c7cff', borderRadius: 6, maxBarThickness: 26 },
          { label: '草稿', data: weeks.map(function (w) { return reports.filter(function (r) { return r.week === w && r.status === 'draft'; }).length; }), backgroundColor: 'rgba(124,124,255,.35)', borderRadius: 6, maxBarThickness: 26 }
        ]
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'top', labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true } } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: 'rgba(148,163,184,.12)' } }, x: { grid: { display: false } } } }
    });

    var s = stats();
    var catMap = {};
    s.weekLogs.forEach(function (l) { catMap[l.category] = (catMap[l.category] || 0) + (Number(l.hours) || 0); });
    var catKeys = Object.keys(catMap);
    var palette = ['#7c7cff', '#22d3ee', '#fbbf24', '#34d399', '#a78bfa', '#fb7185', '#64748b'];
    createChart('chartCategory', {
      type: 'doughnut',
      data: { labels: catKeys, datasets: [{ data: catKeys.map(function (k) { return Math.round(catMap[k] * 10) / 10; }), backgroundColor: palette, borderWidth: 0, hoverOffset: 6 }] },
      options: { responsive: true, maintainAspectRatio: false, cutout: '66%', plugins: { legend: { position: 'right', labels: { boxWidth: 9, boxHeight: 9, usePointStyle: true, font: { size: 10 } } } } }
    });

    var workMap = {};
    s.weekLogs.forEach(function (l) { workMap[l.employeeId] = (workMap[l.employeeId] || 0) + (Number(l.hours) || 0); });
    var ranked = Object.keys(workMap).map(function (id) { return { id: id, hours: workMap[id] }; }).sort(function (a, b) { return b.hours - a.hours; }).slice(0, 6).reverse();
    createChart('chartWorkload', {
      type: 'bar',
      data: {
        labels: ranked.map(function (r) { return empName(r.id); }),
        datasets: [{ label: '工时', data: ranked.map(function (r) { return Math.round(r.hours * 10) / 10; }), backgroundColor: ranked.map(function (r) { var e = empById(r.id); return e ? e.color : '#7c7cff'; }), borderRadius: 6, maxBarThickness: 18 }]
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, grid: { color: 'rgba(148,163,184,.12)' } }, y: { grid: { display: false } } } }
    });

    var tasks = DB.list('tasks');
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
    var reports = DB.list('reports'), logs = DB.list('logs'), tasks = DB.list('tasks');
    var html = '<div class="page-head"><div><h2>员工档案</h2><p>共 ' + emps.length + ' 位成员，其中在岗 ' + activeEmps().length + ' 人</p></div>' +
      '<div class="head-actions">' + (isAdmin() ? '<button class="btn btn-primary" data-action="open-emp-form"><i class="fa-solid fa-user-plus"></i>新增员工</button>' : '<button class="btn btn-outline" data-action="admin-required"><i class="fa-solid fa-lock"></i>管理员可编辑</button>') + '</div></div>';
    html += '<div class="emp-grid">' + emps.map(function (e) {
      var rc = reports.filter(function (r) { return r.employeeId === e.id; }).length;
      var h = logs.filter(function (l) { return l.employeeId === e.id; }).reduce(function (a, b) { return a + Number(b.hours || 0); }, 0);
      var tc = tasks.filter(function (t) { return t.assigneeId === e.id && t.status !== 'done'; }).length;
      return '<div class="card emp-card">' +
        (isAdmin() ? '<div class="emp-card-actions"><button class="icon-btn" data-action="edit-emp" data-id="' + e.id + '" title="编辑"><i class="fa-solid fa-pen"></i></button>' +
          '<button class="icon-btn danger" data-action="delete-emp" data-id="' + e.id + '" title="删除"><i class="fa-solid fa-trash"></i></button></div>' : '') +
        '<div class="emp-top">' + avatar(e.id, 'lg') + '<div><h4>' + esc(e.name) + ' <span class="badge ' + (e.status === 'active' ? 'green' : 'gray') + '">' + (e.status === 'active' ? '在岗' : '离职') + '</span></h4>' +
        '<p>' + esc(e.position) + ' · ' + esc(e.team) + '</p><p class="small muted">' + esc(e.code) + '</p></div></div>' +
        '<div style="margin-top:14px">' + (e.skills || []).map(function (sk) { return '<span class="tag">' + esc(sk) + '</span>'; }).join('') + '</div>' +
        '<div class="emp-stats"><div class="emp-stat"><strong>' + rc + '</strong><small>周报数</small></div>' +
        '<div class="emp-stat"><strong>' + Math.round(h) + 'h</strong><small>累计工时</small></div>' +
        '<div class="emp-stat"><strong>' + tc + '</strong><small>待办任务</small></div></div>' +
        '<div class="divider" style="margin:13px 0"></div><div class="small muted"><i class="fa-regular fa-envelope"></i> ' + esc(e.email) + '</div>' +
        '<div class="small muted"><i class="fa-regular fa-calendar"></i> 入职 ' + fmtDate(e.joinDate) + '</div>' +
        '</div>';
    }).join('') + '</div>';
    return html;
  }
  function openEmpForm(id) {
    if (!requireAdmin()) return;
    var e = id ? empById(id) : null;
    var f = e || { name: '', code: 'PD-' + String(DB.list('employees').length + 1).padStart(3, '0'), position: '', team: '', email: '', phone: '', joinDate: DB.today(), status: 'active', role: 'member', skills: [], color: '#7c7cff' };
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
      colors.map(function (c) { return '<label style="cursor:pointer"><input type="radio" name="color" value="' + c + '"' + (f.color === c ? ' checked' : '') + ' hidden><span style="display:block;width:26px;height:26px;border-radius:8px;background:' + c + ';outline:' + (f.color === c ? '2px solid #0f172a;outline-offset:2px' : 'none') + '"></span></label>'; }).join('') +
      '</div></div></div>' + modalFoot(e ? '保存修改' : '创建员工', 'empForm') + '</form>');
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
      '<button class="btn btn-outline btn-sm" data-action="clear-report-filter">重置</button></div>';
    var kw = (state.repSearch || '').toLowerCase();
    var rows = reports.filter(function (r) {
      if (state.repEmp && r.employeeId !== state.repEmp) return false;
      if (state.repWeek && r.week !== state.repWeek) return false;
      if (kw) {
        var text = (empName(r.employeeId) + r.project + r.completed + r.plan + r.category).toLowerCase();
        if (text.indexOf(kw) < 0) return false;
      }
      return true;
    }).sort(function (a, b) { return (b.week + b.createdAt).localeCompare(a.week + a.createdAt); });
    html += '<div class="table-wrap"><table class="data-table"><thead><tr><th>成员</th><th>周次</th><th>项目 / 类型</th><th>本周工作摘要</th><th>工时</th><th>状态</th><th class="text-right">操作</th></tr></thead><tbody>';
    if (!rows.length) {
      html += '<tr><td colspan="7"><div class="empty-state"><i class="fa-regular fa-folder-open"></i><strong>没有匹配的周报</strong><p>调整筛选条件或新增一份周报</p></div></td></tr>';
    } else {
      rows.forEach(function (r) {
        html += '<tr><td><div class="cell-person">' + avatar(r.employeeId, 'sm') + '<div><strong>' + esc(empName(r.employeeId)) + '</strong><small>' + esc((empById(r.employeeId) || {}).position || '') + '</small></div></div></td>' +
          '<td class="nowrap">' + esc(r.week) + '</td><td><strong class="small">' + esc(r.project || '—') + '</strong><br><span class="badge gray">' + esc(r.category) + '</span></td>' +
          '<td style="max-width:320px"><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + esc(String(r.completed || '').slice(0, 48)) + '</div></td>' +
          '<td class="nowrap">' + esc(r.hours) + ' h</td>' +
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
    var r = id ? DB.find('reports', id) : null;
    if (id && !requireAdmin()) return;
    if (!activeEmps().length) { toast('请先添加员工档案', 'error'); return; }
    var f = r || { employeeId: activeEmps()[0].id, week: DB.currentWeek(), project: PROJECTS[0], category: CATEGORIES[0], hours: 40, completed: '', progress: '', plan: '', issues: '', support: '', status: 'submitted' };
    openModal(modalHead(r ? '编辑周报' : '填写工作周报', r ? '管理员编辑模式' : '请选择自己的信息，填写本周工作内容') +
      '<form id="reportForm"><div class="modal-body">' +
      '<div class="form-row"><div class="form-group"><label class="form-label">填写人<span class="req">*</span></label><select class="form-select" name="employeeId" style="width:100%" required>' + empOptions(f.employeeId) + '</select></div>' +
      '<div class="form-group"><label class="form-label">周次<span class="req">*</span></label><input class="form-input" type="week" name="week" value="' + esc(f.week) + '" required></div></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">所属项目</label><select class="form-select" name="project" style="width:100%">' + options(PROJECTS, f.project) + '</select></div>' +
      '<div class="form-group"><label class="form-label">工作类型</label><select class="form-select" name="category" style="width:100%">' + options(CATEGORIES, f.category) + '</select></div></div>' +
      '<div class="form-group"><label class="form-label">本周工作时间（小时）</label><input class="form-input" type="number" name="hours" min="0" max="80" step="0.5" value="' + esc(f.hours) + '"></div>' +
      '<div class="form-group"><label class="form-label">本周完成工作<span class="req">*</span></label><textarea class="form-textarea" name="completed" placeholder="请描述本周已完成的主要工作与成果" required>' + esc(f.completed) + '</textarea></div>' +
      '<div class="form-group"><label class="form-label">进行中的工作</label><textarea class="form-textarea" name="progress" placeholder="当前推进中的事项与进度">' + esc(f.progress) + '</textarea></div>' +
      '<div class="form-group"><label class="form-label">下周工作计划</label><textarea class="form-textarea" name="plan" placeholder="下周计划完成的工作">' + esc(f.plan) + '</textarea></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">遇到的问题</label><textarea class="form-textarea" name="issues">' + esc(f.issues) + '</textarea></div>' +
      '<div class="form-group"><label class="form-label">需要的支持</label><textarea class="form-textarea" name="support">' + esc(f.support) + '</textarea></div></div>' +
      (r ? '<div class="form-group"><label class="form-label">状态</label><select class="form-select" name="status" style="width:100%"><option value="submitted"' + (f.status === 'submitted' ? ' selected' : '') + '>已提交</option><option value="draft"' + (f.status === 'draft' ? ' selected' : '') + '>草稿</option></select></div>' : '') +
      '</div>' + modalFoot(r ? '保存修改' : '提交周报', 'reportForm') + '</form>', 'wide');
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
      '<div><div class="strong" style="font-size:15px">' + esc(emp.name) + '</div><div class="small muted">' + esc(emp.position || '') + ' · ' + esc(r.project || '') + ' · ' + esc(r.hours) + ' 小时</div></div>' +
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
      '<select class="form-select" id="logCat"><option value="">全部类型</option>' + CATEGORIES.map(function (c) { return '<option' + (state.logCat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<button class="btn btn-outline btn-sm" data-action="clear-log-filter">重置</button></div>';
    var kw = (state.logSearch || '').toLowerCase();
    var rows = logs.filter(function (l) {
      if (state.logEmp && l.employeeId !== state.logEmp) return false;
      if (state.logCat && l.category !== state.logCat) return false;
      if (kw && (l.content + l.project + empName(l.employeeId)).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    }).sort(function (a, b) { return (b.date + b.createdAt).localeCompare(a.date + a.createdAt); }).slice(0, 80);
    html += '<div class="table-wrap"><table class="data-table"><thead><tr><th>日期</th><th>成员</th><th>项目 / 类型</th><th>工作内容</th><th>工时</th>' + (isAdmin() ? '<th class="text-right">操作</th>' : '') + '</tr></thead><tbody>';
    if (!rows.length) html += '<tr><td colspan="6"><div class="empty-state"><i class="fa-regular fa-clock"></i><strong>暂无工作记录</strong><p>记录每天的工作内容，便于统计与复盘</p></div></td></tr>';
    rows.forEach(function (l) {
      html += '<tr><td class="nowrap">' + fmtDate(l.date) + '</td><td><div class="cell-person">' + avatar(l.employeeId, 'sm') + '<div><strong>' + esc(empName(l.employeeId)) + '</strong></div></div></td>' +
        '<td><strong class="small">' + esc(l.project || '—') + '</strong><br><span class="badge gray">' + esc(l.category) + '</span></td>' +
        '<td style="max-width:420px">' + esc(l.content) + '</td><td class="nowrap">' + esc(l.hours) + ' h</td>' +
        (isAdmin() ? '<td><div class="row-actions"><button class="icon-btn danger" data-action="delete-log" data-id="' + l.id + '" title="删除"><i class="fa-solid fa-trash"></i></button></div></td>' : '') + '</tr>';
    });
    html += '</tbody></table></div></div>';
    return html;
  }
  function openLogForm() {
    if (!activeEmps().length) { toast('请先添加员工档案', 'error'); return; }
    openModal(modalHead('记录工作内容', '记录一条工作，自动汇入工时统计') +
      '<form id="logForm"><div class="modal-body">' +
      '<div class="form-row"><div class="form-group"><label class="form-label">成员<span class="req">*</span></label><select class="form-select" name="employeeId" style="width:100%" required>' + empOptions(activeEmps()[0].id) + '</select></div>' +
      '<div class="form-group"><label class="form-label">日期<span class="req">*</span></label><input class="form-input" type="date" name="date" value="' + DB.today() + '" required></div></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">项目</label><select class="form-select" name="project" style="width:100%">' + options(PROJECTS) + '</select></div>' +
      '<div class="form-group"><label class="form-label">工作类型</label><select class="form-select" name="category" style="width:100%">' + options(CATEGORIES) + '</select></div></div>' +
      '<div class="form-group"><label class="form-label">工作内容<span class="req">*</span></label><textarea class="form-textarea" name="content" placeholder="简要描述今天完成的工作" required></textarea></div>' +
      '<div class="form-group"><label class="form-label">耗时（小时）</label><input class="form-input" type="number" name="hours" min="0" max="24" step="0.5" value="2"></div>' +
      '</div>' + modalFoot('保存记录', 'logForm') + '</form>');
  }

  /* ---------- 任务看板 ---------- */
  var TASK_STATUS = { todo: '待办', doing: '进行中', done: '已完成' };
  var PRIO = { high: '高', medium: '中', low: '低' };
  var PRIO_COLOR = { high: '#fb7185', medium: '#fbbf24', low: '#34d399' };
  function viewTasks() {
    var tasks = DB.list('tasks');
    var html = '<div class="page-head"><div><h2>任务看板</h2><p>共 ' + tasks.length + ' 项任务，' + tasks.filter(function (t) { return t.status !== 'done'; }).length + ' 项待处理</p></div>' +
      '<div class="head-actions">' + (isAdmin() ? '<button class="btn btn-primary" data-action="open-task-form"><i class="fa-solid fa-plus"></i>新建任务</button>' : '') + '</div></div>';
    html += '<div class="kanban">';
    ['todo', 'doing', 'done'].forEach(function (st) {
      var list = tasks.filter(function (t) { return t.status === st; });
      html += '<div class="kanban-col"><div class="kanban-col-head"><span><i class="fa-solid ' + (st === 'todo' ? 'fa-inbox' : st === 'doing' ? 'fa-spinner' : 'fa-circle-check') + '" style="margin-right:7px;color:' + (st === 'todo' ? '#fbbf24' : st === 'doing' ? '#8b8bff' : '#34d399') + '"></i>' + TASK_STATUS[st] + '</span><span>' + list.length + ' 项</span></div>';
      list.forEach(function (t) {
        var overdue = t.status !== 'done' && t.dueDate && t.dueDate < DB.today();
        html += '<div class="kanban-card"><h4>' + esc(t.title) + '</h4>' +
          (t.description ? '<p>' + esc(t.description) + '</p>' : '') +
          '<div class="kanban-meta"><span class="badge ' + (PRIO[t.priority] === '高' ? 'red' : PRIO[t.priority] === '中' ? 'amber' : 'green') + '"><i class="prio-dot" style="background:' + PRIO_COLOR[t.priority] + '"></i>' + PRIO[t.priority] + '优先级</span>' +
          '<span class="small ' + (overdue ? 'text-danger' : 'muted') + '" style="' + (overdue ? 'color:#ef4444' : '') + '"><i class="fa-regular fa-calendar"></i> ' + fmtDate(t.dueDate) + '</span></div>' +
          '<div class="kanban-meta" style="margin-top:9px">' + avatar(t.assigneeId, 'sm') + '<span class="small muted">' + esc(empName(t.assigneeId)) + '</span></div>' +
          '<div class="kanban-actions">' +
          (t.status !== 'todo' ? '<button data-action="task-move" data-id="' + t.id + '" data-dir="-1"><i class="fa-solid fa-arrow-left"></i> 退回</button>' : '') +
          (t.status !== 'done' ? '<button data-action="task-move" data-id="' + t.id + '" data-dir="1"><i class="fa-solid fa-arrow-right"></i> 推进</button>' : '') +
          (isAdmin() ? '<button data-action="edit-task" data-id="' + t.id + '"><i class="fa-solid fa-pen"></i> 编辑</button><button data-action="delete-task" data-id="' + t.id + '"><i class="fa-solid fa-trash"></i> 删除</button>' : '') +
          '</div></div>';
      });
      if (!list.length) html += '<div class="small muted" style="text-align:center;padding:28px 0">暂无任务</div>';
      html += '</div>';
    });
    html += '</div>';
    return html;
  }
  function openTaskForm(id) {
    if (!requireAdmin()) return;
    var t = id ? DB.find('tasks', id) : null;
    var f = t || { title: '', description: '', assigneeId: (activeEmps()[0] || {}).id, priority: 'medium', status: 'todo', dueDate: DB.localISO(DB.dayOffset(5)) };
    openModal(modalHead(t ? '编辑任务' : '新建任务', '任务将展示在团队看板中') +
      '<form id="taskForm"><div class="modal-body">' +
      '<div class="form-group"><label class="form-label">任务名称<span class="req">*</span></label><input class="form-input" name="title" value="' + esc(f.title) + '" required></div>' +
      '<div class="form-group"><label class="form-label">任务描述</label><textarea class="form-textarea" name="description">' + esc(f.description) + '</textarea></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">负责人</label><select class="form-select" name="assigneeId" style="width:100%">' + empOptions(f.assigneeId) + '</select></div>' +
      '<div class="form-group"><label class="form-label">截止日期</label><input class="form-input" type="date" name="dueDate" value="' + esc(f.dueDate) + '"></div></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">优先级</label><select class="form-select" name="priority" style="width:100%">' + Object.keys(PRIO).map(function (k) { return '<option value="' + k + '"' + (f.priority === k ? ' selected' : '') + '>' + PRIO[k] + '</option>'; }).join('') + '</select></div>' +
      '<div class="form-group"><label class="form-label">状态</label><select class="form-select" name="status" style="width:100%">' + Object.keys(TASK_STATUS).map(function (k) { return '<option value="' + k + '"' + (f.status === k ? ' selected' : '') + '>' + TASK_STATUS[k] + '</option>'; }).join('') + '</select></div></div>' +
      '</div>' + modalFoot(t ? '保存修改' : '创建任务', 'taskForm') + '</form>');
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
    var events = DB.list('events'), tasks = DB.list('tasks');
    for (var i = 0; i < 42; i++) {
      var d = new Date(start); d.setDate(start.getDate() + i);
      var ds = DB.localISO(d);
      var other = d.getMonth() + 1 !== m;
      var dayEvents = events.filter(function (e) { return e.date === ds; });
      var dayTasks = tasks.filter(function (t) { return t.dueDate === ds && t.status !== 'done'; });
      html += '<div class="cal-cell ' + (other ? 'other' : '') + (ds === DB.today() ? ' today' : '') + '" data-action="add-event" data-date="' + ds + '">' +
        '<div class="cal-date"><span class="' + (ds === DB.today() ? 'cal-today-dot' : '') + '">' + d.getDate() + '</span>' + (isAdmin() ? '<i class="fa-solid fa-plus muted small" style="font-size:10px"></i>' : '') + '</div>';
      dayEvents.forEach(function (e) {
        var color = e.type === 'meeting' ? 'rgba(124,124,255,.20);color:#a5b4fc' : e.type === 'deadline' ? 'rgba(251,113,133,.18);color:#fda4af' : 'rgba(167,139,250,.20);color:#c4b5fd';
        html += '<div class="cal-event" style="background:' + color + '" data-action="edit-event" data-id="' + e.id + '">' + esc(e.title) + '</div>';
      });
      dayTasks.forEach(function (t) {
        html += '<div class="cal-event" style="background:rgba(251,191,36,.16);color:#fcd34d" title="任务截止：' + esc(t.title) + '"><i class="fa-solid fa-list-check"></i> ' + esc(t.title) + '</div>';
      });
      html += '</div>';
    }
    html += '</div></div>';
    return html;
  }
  function openEventForm(date, id) {
    var e = id ? DB.find('events', id) : null;
    if (id && !requireAdmin()) return;
    var f = e || { title: '', date: date || DB.today(), time: '09:00', type: 'meeting', note: '' };
    var types = { meeting: '会议', deadline: '截止日', share: '分享会', other: '其他' };
    openModal(modalHead(e ? '编辑日程' : '新增日程', '会议、截止日期与团队安排') +
      '<form id="eventForm"><div class="modal-body">' +
      '<div class="form-group"><label class="form-label">日程名称<span class="req">*</span></label><input class="form-input" name="title" value="' + esc(f.title) + '" required></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">日期</label><input class="form-input" type="date" name="date" value="' + esc(f.date) + '" required></div>' +
      '<div class="form-group"><label class="form-label">时间</label><input class="form-input" type="time" name="time" value="' + esc(f.time || '') + '"></div></div>' +
      '<div class="form-group"><label class="form-label">类型</label><select class="form-select" name="type" style="width:100%">' + Object.keys(types).map(function (k) { return '<option value="' + k + '"' + (f.type === k ? ' selected' : '') + '>' + types[k] + '</option>'; }).join('') + '</select></div>' +
      '<div class="form-group"><label class="form-label">备注</label><input class="form-input" name="note" value="' + esc(f.note || '') + '" placeholder="地点 / 说明"></div>' +
      '</div>' + modalFoot(e ? '保存修改' : '添加', 'eventForm') + '</form>');
  }

  /* ---------- 公告 ---------- */
  function viewAnnouncements() {
    var anns = DB.list('announcements').slice().sort(function (a, b) { return (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.createdAt.localeCompare(a.createdAt); });
    var html = '<div class="page-head"><div><h2>公告通知</h2><p>部门信息发布与重要事项同步</p></div>' +
      '<div class="head-actions">' + (isAdmin() ? '<button class="btn btn-primary" data-action="open-ann-form"><i class="fa-solid fa-plus"></i>发布公告</button>' : '') + '</div></div>';
    html += '<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(320px,1fr))">';
    anns.forEach(function (a) {
      html += '<div class="card" style="padding:20px">' +
        '<div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">' + (a.pinned ? '<span class="badge red"><i class="fa-solid fa-thumbtack"></i>置顶</span>' : '') + '<span class="small muted">' + fmtDate(a.createdAt) + '</span>' +
        (isAdmin() ? '<span style="margin-left:auto;display:flex;gap:5px"><button class="icon-btn" data-action="edit-ann" data-id="' + a.id + '"><i class="fa-solid fa-pen"></i></button><button class="icon-btn danger" data-action="delete-ann" data-id="' + a.id + '"><i class="fa-solid fa-trash"></i></button></span>' : '') + '</div>' +
        '<h3 style="margin:0 0 8px;font-size:15px">' + esc(a.title) + '</h3>' +
        '<div style="font-size:12.5px;color:#475569;white-space:pre-wrap">' + esc(a.content) + '</div>' +
        '<div class="divider" style="margin:14px 0 10px"></div><div class="small muted"><i class="fa-regular fa-user"></i> ' + esc(a.author) + '</div></div>';
    });
    if (!anns.length) html += '<div class="card empty-state"><i class="fa-regular fa-bell"></i><strong>暂无公告</strong></div>';
    html += '</div>';
    return html;
  }
  function openAnnForm(id) {
    if (!requireAdmin()) return;
    var a = id ? DB.find('announcements', id) : null;
    var f = a || { title: '', content: '', author: (activeEmps()[0] || {}).name || '管理员', pinned: false };
    openModal(modalHead(a ? '编辑公告' : '发布公告', '公告将展示在首页与公告板块') +
      '<form id="annForm"><div class="modal-body">' +
      '<div class="form-group"><label class="form-label">标题<span class="req">*</span></label><input class="form-input" name="title" value="' + esc(f.title) + '" required></div>' +
      '<div class="form-group"><label class="form-label">内容<span class="req">*</span></label><textarea class="form-textarea" name="content" style="min-height:130px" required>' + esc(f.content) + '</textarea></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">发布人</label><input class="form-input" name="author" value="' + esc(f.author) + '"></div>' +
      '<div class="form-group"><label class="form-label">展示</label><label style="display:flex;align-items:center;gap:8px;margin-top:8px"><input type="checkbox" name="pinned"' + (f.pinned ? ' checked' : '') + '> 置顶显示</label></div></div>' +
      '</div>' + modalFoot(a ? '保存修改' : '发布', 'annForm') + '</form>');
  }

  /* ---------- 资料库 ---------- */
  function viewDocs() {
    var docs = DB.list('docs');
    var cats = ['全部'].concat(Array.from(new Set(docs.map(function (d) { return d.category; }))));
    var html = '<div class="page-head"><div><h2>资料库</h2><p>共归档 ' + docs.length + ' 份文档与资料</p></div>' +
      '<div class="head-actions">' + (isAdmin() ? '<button class="btn btn-primary" data-action="open-doc-form"><i class="fa-solid fa-plus"></i>添加资料</button>' : '') + '</div></div>';
    html += '<div class="card"><div class="toolbar"><div class="search-box"><i class="fa-solid fa-magnifying-glass"></i><input id="docSearch" placeholder="搜索资料名称 / 描述" value="' + esc(state.docSearch || '') + '"></div>' +
      '<select class="form-select" id="docCat">' + cats.map(function (c) { return '<option' + (state.docCat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div>';
    var kw = (state.docSearch || '').toLowerCase();
    var rows = docs.filter(function (d) {
      if (state.docCat && state.docCat !== '全部' && d.category !== state.docCat) return false;
      if (kw && (d.title + d.desc + d.owner).toLowerCase().indexOf(kw) < 0) return false;
      return true;
    });
    html += '<div class="table-wrap"><table class="data-table"><thead><tr><th>资料名称</th><th>分类</th><th>说明</th><th>维护人</th><th>更新日期</th>' + (isAdmin() ? '<th class="text-right">操作</th>' : '') + '</tr></thead><tbody>';
    rows.forEach(function (d) {
      html += '<tr><td><strong>' + (d.url ? '<a href="' + esc(d.url) + '" target="_blank" rel="noopener">' : '') + esc(d.title) + (d.url ? ' <i class="fa-solid fa-arrow-up-right-from-square small"></i></a>' : '') + '</strong></td>' +
        '<td><span class="badge blue">' + esc(d.category) + '</span></td><td class="small muted">' + esc(d.desc) + '</td><td class="nowrap">' + esc(d.owner) + '</td><td class="nowrap small muted">' + fmtDate(d.updatedAt) + '</td>' +
        (isAdmin() ? '<td><div class="row-actions"><button class="icon-btn" data-action="edit-doc" data-id="' + d.id + '"><i class="fa-solid fa-pen"></i></button><button class="icon-btn danger" data-action="delete-doc" data-id="' + d.id + '"><i class="fa-solid fa-trash"></i></button></div></td>' : '') + '</tr>';
    });
    if (!rows.length) html += '<tr><td colspan="6"><div class="empty-state"><i class="fa-regular fa-folder-open"></i><strong>暂无资料</strong></div></td></tr>';
    html += '</tbody></table></div></div>';
    return html;
  }
  function openDocForm(id) {
    if (!requireAdmin()) return;
    var d = id ? DB.find('docs', id) : null;
    var f = d || { title: '', category: '设计规范', url: '', desc: '', owner: '', updatedAt: DB.today() };
    openModal(modalHead(d ? '编辑资料' : '添加资料', '可填写在线文档链接') +
      '<form id="docForm"><div class="modal-body">' +
      '<div class="form-group"><label class="form-label">资料名称<span class="req">*</span></label><input class="form-input" name="title" value="' + esc(f.title) + '" required></div>' +
      '<div class="form-row"><div class="form-group"><label class="form-label">分类</label><input class="form-input" name="category" value="' + esc(f.category) + '"></div>' +
      '<div class="form-group"><label class="form-label">维护人</label><input class="form-input" name="owner" value="' + esc(f.owner) + '"></div></div>' +
      '<div class="form-group"><label class="form-label">链接地址</label><input class="form-input" name="url" value="' + esc(f.url) + '" placeholder="https://..."></div>' +
      '<div class="form-group"><label class="form-label">说明</label><textarea class="form-textarea" name="desc">' + esc(f.desc) + '</textarea></div>' +
      '<div class="form-group"><label class="form-label">更新日期</label><input class="form-input" type="date" name="updatedAt" value="' + esc(f.updatedAt) + '"></div>' +
      '</div>' + modalFoot(d ? '保存修改' : '添加', 'docForm') + '</form>');
  }

  /* ---------- 设置 ---------- */
  var CACHE_KEYS = ['employees', 'reports', 'logs', 'tasks', 'announcements', 'events', 'docs'];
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
    DB.save();
  }
  function clearCacheData() {
    CACHE_KEYS.forEach(function (k) { DB.state[k] = []; });
    DB.save();
  }
  function viewSettings() {
    if (!isAdmin()) {
      return '<div class="card empty-state"><i class="fa-solid fa-lock"></i><strong>需要管理员权限</strong><p>数据与系统设置仅管理员可访问</p><button class="btn btn-primary" data-action="admin-required"><i class="fa-solid fa-user-shield"></i>管理员登录</button></div>';
    }
    var s = DB.state.settings;
    var colls = [
      ['employees', '员工档案', 'fa-users'], ['reports', '工作周报', 'fa-file-lines'],
      ['logs', '工作记录', 'fa-clock'], ['tasks', '团队任务', 'fa-list-check'],
      ['announcements', '公告通知', 'fa-bullhorn'], ['events', '日程安排', 'fa-calendar'], ['docs', '资料文档', 'fa-folder']
    ];
    var html = '<div class="page-head"><div><h2>数据与设置</h2><p>数据保存在当前浏览器本地存储中，可导出备份</p></div></div>';
    html += '<div class="grid" style="grid-template-columns:1.1fr 1fr">' +
      '<div class="card"><div class="card-head"><div><h3>系统设置</h3><p>部门名称与管理员密码</p></div></div><div class="card-body">' +
      '<form id="settingsForm"><div class="form-group"><label class="form-label">部门名称</label><input class="form-input" name="deptName" value="' + esc(s.deptName) + '"></div>' +
      '<div class="form-group"><label class="form-label">管理员密码</label><input class="form-input" name="adminPassword" value="' + esc(s.adminPassword) + '"><p class="form-hint">修改后请使用新密码登录管理员模式</p></div>' +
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
      '</div><p class="form-hint">上次同步：' + esc(cloud.lastSync || '尚未同步') + '。部署时在 `js/cloud-config.js` 填好 URL 和 key 后，成员打开网址会自动联网，无需任何设置。修改后约 1 秒自动上传。anon key 为公开键，适合内部可信团队。</p></form></div></div>';

    var bytes = storageBytes();
    var lastBackup = s.lastBackupAt || '尚未备份';
    html += '<div class="card" style="margin-top:18px"><div class="card-head"><div><h3>存储与缓存管理</h3><p>当前本地数据占用 ' + fmtKB(bytes) + ' · 上次备份：' + esc(lastBackup) + '</p></div>' +
      '<span class="badge ' + (bytes > 500 * 1024 ? 'amber' : 'green') + '">' + (bytes > 500 * 1024 ? '占用较高' : '占用正常') + '</span></div><div class="card-body">' +
      '<div style="display:flex;gap:10px;flex-wrap:wrap">' +
      '<button class="btn btn-primary" data-action="export-data"><i class="fa-solid fa-download"></i>导出完整备份</button>' +
      '<button class="btn btn-outline" data-action="export-compact"><i class="fa-solid fa-file-zipper"></i>导出紧凑备份</button>' +
      '<button class="btn btn-outline" data-action="import-data"><i class="fa-solid fa-upload"></i>导入备份文件</button>' +
      '<button class="btn btn-success" data-action="export-clear"><i class="fa-solid fa-broom"></i>导出并清理缓存</button>' +
      '<button class="btn btn-outline" data-action="reset-data"><i class="fa-solid fa-rotate"></i>恢复演示数据</button>' +
      '<button class="btn btn-danger" data-action="clear-data"><i class="fa-solid fa-trash"></i>仅清理缓存</button>' +
      '</div><div class="divider"></div>' +
      '<p class="form-hint">说明：GitHub Pages 只托管本程序的静态页面，不保存任何业务数据，也不会占用你的仓库存储。这里的“缓存”指当前浏览器 localStorage 中的记录：点“导出并清理缓存”会先把数据下载到本机，再清空浏览器内的业务数据；云端已启用时会自动从云端恢复共享数据，否则可用“导入备份文件”恢复。</p>' +
      '<input type="file" id="importFile" accept="application/json,.json" style="display:none"></div></div>';
    return html;
  }

  /* ---------- 事件处理 ---------- */
  document.addEventListener('click', function (e) {
    var nav = e.target.closest('[data-view]');
    if (nav) { navigate(nav.dataset.view); closeSidebar(); return; }
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var action = el.dataset.action, id = el.dataset.id;

    if (action === 'mask-click') { if (e.target === el) closeModal(); return; }
    if (action === 'close-modal') { closeModal(); return; }
    if (action === 'confirm-yes') {
      var cb = state.confirmCb; closeModal(); if (cb) cb(); return;
    }
    if (action === 'admin-required') { openLogin(); return; }
    if (action === 'admin-toggle') {
      if (isAdmin()) { sessionStorage.removeItem('pd_admin'); render(); toast('已退出管理员模式', 'info'); }
      else openLogin();
      return;
    }
    if (action === 'open-report-form') { openReportForm(); return; }
    if (action === 'open-log-form') { openLogForm(); return; }
    if (action === 'open-task-form') { openTaskForm(); return; }
    if (action === 'open-emp-form') { openEmpForm(); return; }
    if (action === 'open-ann-form') { openAnnForm(); return; }
    if (action === 'open-doc-form') { openDocForm(); return; }

    if (action === 'edit-emp') { openEmpForm(id); return; }
    if (action === 'delete-emp') {
      if (!requireAdmin()) return;
      confirmAction('删除员工将同时保留其历史周报与记录（显示为未知成员），确定继续？', function () {
        DB.remove('employees', id); render(); toast('员工已删除');
      }); return;
    }
    if (action === 'view-report') { viewReport(id); return; }
    if (action === 'edit-report') { openReportForm(id); return; }
    if (action === 'delete-report') {
      if (!requireAdmin()) return;
      confirmAction('确定删除这份周报吗？此操作不可撤销。', function () { DB.remove('reports', id); render(); toast('周报已删除'); });
      return;
    }
    if (action === 'clear-report-filter') { state.repEmp = ''; state.repWeek = ''; state.repSearch = ''; render(); return; }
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
      if (!requireAdmin()) return;
      confirmAction('确定删除该任务吗？', function () { DB.remove('tasks', id); render(); toast('任务已删除'); });
      return;
    }
    if (action === 'open-event-form') { openEventForm(); return; }
    if (action === 'cal-prev' || action === 'cal-next') {
      var cur = state.calMonth || DB.today().slice(0, 7);
      var mv = new Date(Number(cur.slice(0, 4)), Number(cur.slice(5, 7)) - 1 + (action === 'cal-next' ? 1 : -1), 1);
      state.calMonth = DB.localISO(mv).slice(0, 7); render(); return;
    }
    if (action === 'cal-today') { state.calMonth = DB.today().slice(0, 7); render(); return; }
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
          render(); toast(r.created ? '云端已初始化，本地数据已上传' : '已连接云端并同步最新数据');
        }).catch(function (e) { toast('连接失败：' + e.message, 'error'); });
      }
      return;
    }
    if (action === 'cloud-push') {
      if (!requireAdmin() || !window.CloudSync) return;
      CloudSync.push(true).then(function () { render(); toast('已上传到云端'); }).catch(function (e) { toast('上传失败：' + e.message, 'error'); });
      return;
    }
    if (action === 'cloud-pull') {
      if (!requireAdmin() || !window.CloudSync) return;
      CloudSync.pull().then(function (r) {
        render(); toast(r.ok ? (r.remote ? '已从云端刷新' : '云端暂无数据，已上传本地数据') : r.msg, 'info');
      }).catch(function (e) { toast('刷新失败：' + e.message, 'error'); });
      return;
    }
    if (action === 'export-data') { downloadBackup(false); toast('完整备份已下载到本机'); render(); return; }
    if (action === 'export-compact') { downloadBackup(true); toast('紧凑备份已下载到本机'); render(); return; }
    if (action === 'export-clear') {
      var cloudOn1 = !!(window.CloudSync && CloudSync.isEnabled());
      confirmAction('将先把全部数据下载为紧凑备份文件，再清空浏览器中的业务数据（保留部门设置与备份时间）。' +
        (cloudOn1 ? '云端已启用，清理后会自动从云端恢复共享数据。' : '') + ' 确定继续？', function () {
        downloadBackup(true);
        if (cloudOn1) {
          CloudSync.suspend(); clearCacheData(); CloudSync.resume();
          CloudSync.pull().then(function () { render(); toast('备份已导出，本地缓存已清理并从云端恢复', 'info'); })
            .catch(function (e) { render(); toast('缓存已清理，云端恢复失败：' + e.message, 'error'); });
        } else {
          clearCacheData(); render(); toast('备份已导出，本地缓存已清理', 'info');
        }
      });
      return;
    }
    if (action === 'import-data') { $('#importFile').click(); return; }
    if (action === 'reset-data') {
      var cloudOn2 = !!(window.CloudSync && CloudSync.isEnabled());
      confirmAction('将清除当前所有数据并恢复为演示数据。' +
        (cloudOn2 ? ' 注意：云端协同已启用，此操作会覆盖云端共享数据！' : '') + ' 确定继续？', function () {
        DB.reset(); render(); toast('已恢复演示数据');
      });
      return;
    }
    if (action === 'clear-data') {
      var cloudOn3 = !!(window.CloudSync && CloudSync.isEnabled());
      confirmAction('将直接清空浏览器中全部业务数据（不导出备份、保留设置）' +
        (cloudOn3 ? '，随后自动从云端恢复共享数据' : '') + '，确定继续？', function () {
        if (cloudOn3) {
          CloudSync.suspend(); clearCacheData(); CloudSync.resume();
          CloudSync.pull().then(function () { render(); toast('本地缓存已清理并从云端恢复', 'info'); })
            .catch(function (e) { render(); toast('缓存已清理，云端恢复失败：' + e.message, 'error'); });
        } else {
          clearCacheData(); render(); toast('本地缓存已清理', 'info');
        }
      }); return;
    }
  });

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
      if (state.editingId) { DB.update('employees', state.editingId, empData); toast('员工信息已更新'); }
      else { DB.add('employees', empData); toast('员工已添加'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'reportForm') {
      var repData = {
        employeeId: d.employeeId, week: d.week, project: d.project, category: d.category,
        hours: Number(d.hours) || 0, completed: d.completed.trim(), progress: d.progress.trim(),
        plan: d.plan.trim(), issues: d.issues.trim(), support: d.support.trim(),
        status: d.status || 'submitted'
      };
      if (state.editingId) { DB.update('reports', state.editingId, repData); toast('周报已更新'); }
      else { repData.createdAt = nowStamp(); DB.add('reports', repData); toast('周报提交成功'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'logForm') {
      DB.add('logs', { employeeId: d.employeeId, date: d.date, project: d.project, category: d.category, content: d.content.trim(), hours: Number(d.hours) || 0, tags: [], createdAt: nowStamp() });
      closeModal(); render(); toast('工作记录已保存'); return;
    }
    if (name === 'taskForm') {
      var taskData = { title: d.title.trim(), description: d.description.trim(), assigneeId: d.assigneeId, priority: d.priority, status: d.status, dueDate: d.dueDate };
      if (state.editingId) { DB.update('tasks', state.editingId, taskData); toast('任务已更新'); }
      else { taskData.createdAt = nowStamp(); DB.add('tasks', taskData); toast('任务已创建'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'eventForm') {
      var evData = { title: d.title.trim(), date: d.date, time: d.time, type: d.type, note: d.note.trim() };
      if (state.editingId) { DB.update('events', state.editingId, evData); toast('日程已更新'); }
      else { evData.createdAt = nowStamp(); DB.add('events', evData); toast('日程已添加'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'annForm') {
      var annData = { title: d.title.trim(), content: d.content.trim(), author: d.author.trim(), pinned: !!d.pinned };
      if (state.editingId) { DB.update('announcements', state.editingId, annData); toast('公告已更新'); }
      else { annData.createdAt = nowStamp(); DB.add('announcements', annData); toast('公告已发布'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'docForm') {
      var docData = { title: d.title.trim(), category: d.category.trim(), owner: d.owner.trim(), url: d.url.trim(), desc: d.desc.trim(), updatedAt: d.updatedAt };
      if (state.editingId) { DB.update('docs', state.editingId, docData); toast('资料已更新'); }
      else { DB.add('docs', docData); toast('资料已添加'); }
      state.editingId = null; closeModal(); render(); return;
    }
    if (name === 'settingsForm') {
      DB.state.settings.deptName = d.deptName.trim();
      DB.state.settings.adminPassword = d.adminPassword.trim();
      DB.state.settings.updatedAt = DB.today();
      DB.save(); toast('设置已保存'); render(); return;
    }
    if (name === 'cloudForm') {
      if (!requireAdmin() || !window.CloudSync) return;
      CloudSync.configure({
        url: d.url.trim(), key: d.key.trim(), table: (d.table || 'workbench_data').trim()
      });
      toast('云端配置已保存，请点“测试连接”验证'); render(); return;
    }
  });

  // 编辑类弹窗：将目标 id 带入提交状态
  document.addEventListener('click', function (e) {
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var a = el.dataset.action;
    if (['edit-emp', 'edit-report', 'edit-task', 'edit-ann', 'edit-doc'].indexOf(a) >= 0 ||
        (a === 'edit-event')) state.editingId = el.dataset.id;
  }, true);

  document.addEventListener('input', function (e) {
    var id = e.target.id;
    if (!id) return;
    if (id === 'repSearch') { state.repSearch = e.target.value; refreshRowsOnly('reports'); }
    if (id === 'logSearch') { state.logSearch = e.target.value; refreshRowsOnly('logs'); }
    if (id === 'docSearch') { state.docSearch = e.target.value; refreshRowsOnly('docs'); }
  });
  document.addEventListener('change', function (e) {
    var id = e.target.id;
    if (id === 'repEmp') { state.repEmp = e.target.value; render(); }
    if (id === 'repWeek') { state.repWeek = e.target.value; render(); }
    if (id === 'logEmp') { state.logEmp = e.target.value; render(); }
    if (id === 'logCat') { state.logCat = e.target.value; render(); }
    if (id === 'docCat') { state.docCat = e.target.value; render(); }
    if (id === 'importFile') {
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
    tmp.innerHTML = view === 'reports' ? viewReports() : view === 'logs' ? viewLogs() : viewDocs();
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
    if (now - lastFocusPull < 15000) return;
    lastFocusPull = now;
    CloudSync.pull().then(function (r) {
      if (r.remote) { render(); toast('已同步其他成员的最新修改', 'info'); }
    }).catch(function () {});
  });

  function boot() {
    if (!location.hash) location.replace('#dashboard');
    if (window.CloudSync && CloudSync.isEnabled()) {
      CloudSync.pull().then(function (r) {
        render();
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
