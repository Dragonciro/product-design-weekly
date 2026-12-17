/* ============ 本地数据层：localStorage 持久化，无需后端即可部署在 GitHub Pages ============ */
(function (global) {
  'use strict';

  var KEY = 'product_design_workbench_v1';
  var DEVICE_KEY = 'product_design_device_v1';
  var lastStamp = 0;
  var freshSeed = false;
  var saveCount = 0;
  var deviceId = loadDeviceId();

  // 记录级脏标记：key = collection + ':' + id，值为该记录最后一次被改动的 _ts
  // 只有这些记录需要推送到云端，实现“修改一条数据只更新对应记录”
  var dirtyRecords = {};
  var dirtyAll = false;

  function loadDeviceId() {
    try {
      var id = localStorage.getItem(DEVICE_KEY);
      if (id) return id;
      id = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
      localStorage.setItem(DEVICE_KEY, id);
      return id;
    } catch (e) {
      return 'dev_temp_' + Math.random().toString(36).slice(2, 8);
    }
  }
  function nextStamp() {
    var t = Date.now();
    lastStamp = Math.max(t, lastStamp + 1);
    return lastStamp;
  }
  function stamp(obj) {
    if (obj && typeof obj === 'object') {
      obj._ts = nextStamp();
      obj._device = deviceId;
    }
    return obj;
  }
  function tsOf(x) {
    if (!x || typeof x !== 'object') return 0;
    if (x._ts !== undefined && x._ts !== null && x._ts !== '') {
      var n = Number(x._ts);
      if (!isNaN(n)) return n;
    }
    var s = x.updatedAt || x.createdAt || '';
    var p = s ? Date.parse(s) : 0;
    return p || 0;
  }
  function deviceOf(x) { return x && typeof x === 'object' ? String(x._device || '') : ''; }
  function wins(a, b) {
    if (!a) return false;
    if (!b) return true;
    var ta = tsOf(a), tb = tsOf(b);
    if (ta !== tb) return ta > tb;
    var da = deviceOf(a), db = deviceOf(b);
    if (da !== db) return da > db;
    return JSON.stringify(a) >= JSON.stringify(b);
  }
  function clone(obj) { return JSON.parse(JSON.stringify(obj)); }
  function stable(obj) {
    if (Array.isArray(obj)) return '[' + obj.map(stable).join(',') + ']';
    if (obj && typeof obj === 'object') {
      return '{' + Object.keys(obj).sort().map(function (k) { return JSON.stringify(k) + ':' + stable(obj[k]); }).join(',') + '}';
    }
    return JSON.stringify(obj);
  }

  function pad(n) { return String(n).padStart(2, '0'); }
  function localISO(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dayOffset(offset) {
    var d = new Date();
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + offset);
    return d;
  }
  function weekKeyOf(date) {
    var d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    var dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    var yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    var week = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return d.getUTCFullYear() + '-W' + pad(week);
  }
  function mondayOf(date) {
    var d = new Date(date);
    var day = d.getDay() || 7;
    d.setDate(d.getDate() - day + 1);
    d.setHours(0, 0, 0, 0);
    return d;
  }
  function weekRange(key) {
    if (!/^\d{4}-W\d{2}$/.test(key || '')) return { start: '', end: '' };
    var year = parseInt(key.slice(0, 4), 10);
    var week = parseInt(key.slice(6), 10);
    var jan4 = new Date(Date.UTC(year, 0, 4));
    var day = jan4.getUTCDay() || 7;
    var monday = new Date(jan4);
    monday.setUTCDate(jan4.getUTCDate() - day + 1 + (week - 1) * 7);
    var sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    return {
      start: monday.getUTCFullYear() + '-' + pad(monday.getUTCMonth() + 1) + '-' + pad(monday.getUTCDate()),
      end: sunday.getUTCFullYear() + '-' + pad(sunday.getUTCMonth() + 1) + '-' + pad(sunday.getUTCDate())
    };
  }
  function weekLabel(key) {
    var r = weekRange(key);
    return r.start ? r.start.replace(/-/g, '/') + ' 当周' : key;
  }
  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  function plainObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  function splitLines(text) {
    return String(text == null ? '' : text).split(/[\n,，]/).map(function (x) { return x.trim(); }).filter(Boolean);
  }
  // 记录 id 会直接进入 HTML 属性，统一收敛为安全字符，避免导入/云端数据造成注入
  function safeId(v) {
    return String(v == null ? '' : v).replace(/["'<>&\s`]/g, '_').slice(0, 120);
  }

  function seed() {
    var employees = [
      { id: 'emp_1', name: '张思远', code: 'PD-001', position: '设计负责人', team: '产品设计组', email: 'zhangsiyuan@company.com', phone: '138****2011', joinDate: '2021-03-15', status: 'active', role: 'manager', skills: ['设计管理', '设计系统', '策略规划'], color: '#7c7cff' },
      { id: 'emp_2', name: '李雨桐', code: 'PD-002', position: '高级UI设计师', team: '视觉设计组', email: 'liyutong@company.com', phone: '139****3376', joinDate: '2022-06-01', status: 'active', role: 'member', skills: ['UI设计', '组件库', '动效'], color: '#f472b6' },
      { id: 'emp_3', name: '王浩然', code: 'PD-003', position: '交互设计师', team: '交互设计组', email: 'wanghaoran@company.com', phone: '137****8842', joinDate: '2022-09-12', status: 'active', role: 'member', skills: ['交互设计', '原型', '可用性测试'], color: '#22d3ee' },
      { id: 'emp_4', name: '陈嘉宁', code: 'PD-004', position: '产品经理', team: '产品策略组', email: 'chenjianing@company.com', phone: '136****0917', joinDate: '2021-11-22', status: 'active', role: 'member', skills: ['需求分析', 'PRD', '数据'], color: '#fbbf24' },
      { id: 'emp_5', name: '赵一鸣', code: 'PD-005', position: '用户研究员', team: '用户研究组', email: 'zhaoyiming@company.com', phone: '135****5520', joinDate: '2023-02-08', status: 'active', role: 'member', skills: ['用户访谈', '问卷', '竞品分析'], color: '#34d399' },
      { id: 'emp_6', name: '刘若曦', code: 'PD-006', position: '视觉设计师', team: '视觉设计组', email: 'liuruoxi@company.com', phone: '188****7264', joinDate: '2023-07-03', status: 'active', role: 'member', skills: ['品牌视觉', '插画', '运营设计'], color: '#a78bfa' },
      { id: 'emp_7', name: '孙泽宇', code: 'PD-007', position: '前端开发工程师', team: '技术协作组', email: 'sunzeyu@company.com', phone: '186****4439', joinDate: '2022-04-18', status: 'active', role: 'member', skills: ['Vue', 'CSS', '设计还原'], color: '#2dd4bf' },
      { id: 'emp_8', name: '周芷涵', code: 'PD-008', position: '产品运营', team: '产品策略组', email: 'zhouzhihan@company.com', phone: '159****6612', joinDate: '2024-01-08', status: 'active', role: 'member', skills: ['内容运营', '活动', '用户增长'], color: '#fb7185' }
    ];

    var doneTexts = [
      '完成首页信息架构重构方案，输出 3 版线框稿并组织内部评审。',
      '交付移动端组件库 v2.1，补齐空状态、加载态等 12 个通用组件。',
      '完成 Q4 核心流程可用性测试，整理 18 条优化建议。',
      '输出新版本需求文档 PRD，完成与研发、测试的需求对齐会。',
      '完成品牌视觉升级提案，更新设计规范与图标系统。',
      '完成数据看板前端还原，联调 6 个核心图表接口。',
      '梳理用户反馈 45 条，归类并输出优先级建议清单。',
      '完成官网活动专题页设计，配合运营完成上线。'
    ];
    var progressTexts = [
      '会员中心改版视觉稿推进中，预计下周三完成首轮交付。',
      '设计系统 Token 迁移进行至 70%，正在处理暗色模式兼容。',
      '新用户引导流程原型迭代中，待完成第二轮走查。',
      '客户满意度问卷分析报告撰写中，已完成数据清洗。'
    ];
    var planTexts = [
      '完成会员中心交互细节优化，输出最终交付稿。',
      '推进设计 token 全量落地，同步更新组件文档。',
      '组织季度设计评审，整理竞品分析报告。',
      '跟进开发还原走查，修复体验细节问题。'
    ];
    var issueTexts = [
      '部分需求边界不够清晰，需要产品侧补充确认。',
      '测试设备机型有限，建议补充真机验证资源。',
      '跨部门评审排期较难协调，可能影响交付节奏。',
      '暂无重大问题，按计划推进。'
    ];
    var projects = ['会员中心改版', '设计系统 2.0', '移动端体验优化', '数据看板', '品牌升级', '官网专题'];
    var categories = ['产品设计', '视觉设计', '交互设计', '用户研究', '研发协作', '会议协作'];

    var reports = [];
    for (var w = 6; w >= 0; w--) {
      var key = weekKeyOf(dayOffset(-w * 7));
      var count = w === 0 ? 6 : 5 + (w % 3);
      for (var i = 0; i < count; i++) {
        var e = employees[i % employees.length];
        reports.push({
          id: uid('rep'),
          employeeId: e.id,
          week: key,
          project: projects[(i + w) % projects.length],
          category: categories[(i + w) % categories.length],
          completed: doneTexts[(i + w * 2) % doneTexts.length],
          progress: progressTexts[(i + w) % progressTexts.length],
          plan: planTexts[(i + w) % planTexts.length],
          issues: issueTexts[(i + w) % issueTexts.length],
          support: '',
          urgency: ['高', '中', '低'][(i + w) % 3],
          importance: ['高', '中', '低'][(i + w + 1) % 3],
          hours: 18 + ((i * 3 + w * 2) % 16),
          status: (w === 0 && i === count - 1) ? 'draft' : 'submitted',
          createdAt: localISO(dayOffset(-w * 7 + i % 5)) + ' 18:30'
        });
      }
    }

    var logs = [];
    for (var d = 13; d >= 0; d--) {
      var n = d % 3 === 0 ? 3 : 2;
      for (var j = 0; j < n; j++) {
        var emp = employees[(d + j * 3) % employees.length];
        logs.push({
          id: uid('log'),
          employeeId: emp.id,
          date: localISO(dayOffset(-d)),
          project: projects[(d + j) % projects.length],
          category: categories[(d + j * 2) % categories.length],
          content: doneTexts[(d + j) % doneTexts.length].replace('。', ''),
          hours: 1 + ((d + j) % 5) * 0.5,
          tags: [projects[(d + j) % projects.length]],
          createdAt: localISO(dayOffset(-d)) + ' 17:20'
        });
      }
    }

    var taskDefs = [
      ['会员中心视觉稿终审', '输出最终视觉稿并同步研发', 2, 'high', 'doing', 3, '高', '高', '会员中心改版', '视觉设计'],
      ['设计系统 Token 文档更新', '补齐颜色、间距、字号说明', 1, 'medium', 'doing', 5, '中', '高', '设计系统 2.0', '产品设计'],
      ['新用户引导流程走查', '完成 8 个关键路径走查', 3, 'medium', 'todo', 7, '中', '中', '移动端体验优化', '交互设计'],
      ['Q4 竞品分析报告', '覆盖 5 个核心竞品', 5, 'low', 'todo', 10, '低', '中', '品牌升级', '用户研究'],
      ['官网首页动效验收', '确认加载动效与性能', 6, 'medium', 'todo', 4, '中', '低', '官网专题', '研发协作'],
      ['可用性测试招募', '招募 8 名目标用户', 5, 'high', 'done', -2, '高', '中', '移动端体验优化', '用户研究'],
      ['运营活动 banner 交付', '双十一专题 3 套尺寸', 6, 'high', 'done', -4, '高', '中', '官网专题', '视觉设计'],
      ['组件库暗色模式适配', '核心 20 个组件适配', 2, 'medium', 'todo', 9, '中', '高', '设计系统 2.0', '产品设计'],
      ['埋点方案评审', '与数据团队确认指标口径', 4, 'low', 'done', -1, '低', '中', '数据看板', '研发协作'],
      ['客户反馈分类整理', '归类近一个月反馈', 7, 'medium', 'doing', 2, '中', '中', '会员中心改版', '会议协作'],
      ['设计规范培训材料', '制作内部分享 PPT', 1, 'low', 'todo', 12, '低', '低', '数据看板', '会议协作'],
      ['移动端基础体验优化', '优化表单与加载体验', 7, 'high', 'done', -6, '高', '高', '移动端体验优化', '产品设计']
    ];
    var statuses = { todo: '待办', doing: '进行中', done: '已完成' };
    var tasks = taskDefs.map(function (t, idx) {
      return {
        id: uid('task'), title: t[0], description: t[1], assigneeId: employees[t[2]].id,
        priority: t[3], status: t[4], dueDate: localISO(dayOffset(t[5])),
        urgency: t[6], importance: t[7], project: t[8], category: t[9],
        createdAt: localISO(dayOffset(-10 + idx)), statusText: statuses[t[4]]
      };
    });

    // 每日任务打卡：自动按周汇总为工作数据
    var checkins = [];
    for (var cd = 13; cd >= 0; cd--) {
      var perDay = cd % 3 === 0 ? 3 : 2;
      for (var ci = 0; ci < perDay; ci++) {
        var tk = tasks[(cd * 2 + ci) % tasks.length];
        checkins.push({
          id: uid('ck'),
          employeeId: tk.assigneeId,
          taskId: tk.id,
          date: localISO(dayOffset(-cd)),
          hours: 1 + ((cd + ci) % 4) * 0.5,
          status: (cd + ci) % 7 === 0 ? 'done' : ((cd + ci) % 5 === 0 ? 'blocked' : 'progress'),
          content: doneTexts[(cd + ci) % doneTexts.length],
          project: tk.project,
          category: tk.category,
          createdAt: localISO(dayOffset(-cd)) + ' ' + (17 + ci) + ':20'
        });
      }
    }

    var announcements = [
      { id: uid('ann'), title: '本周设计评审安排', content: '本周四下午 15:00 在 3 号会议室进行会员中心改版设计评审，请相关同学提前准备好演示材料。', author: '张思远', createdAt: localISO(dayOffset(-1)) + ' 09:20', pinned: true },
      { id: uid('ann'), title: '设计系统 2.0 组件上线', content: '新版组件库已发布，包含 46 个基础组件与暗色模式支持，请大家在后续项目中优先使用新版本。', author: '李雨桐', createdAt: localISO(dayOffset(-4)) + ' 14:05', pinned: false },
      { id: uid('ann'), title: '周报提交提醒', content: '请各位同事于每周五 18:00 前完成本周周报填写，便于部门汇总与下周计划安排。', author: '张思远', createdAt: localISO(dayOffset(-8)) + ' 10:30', pinned: false }
    ];

    var events = [
      { id: uid('evt'), title: '会员中心设计评审', date: localISO(dayOffset(2)), time: '15:00', type: 'meeting', note: '3 号会议室', createdAt: localISO(dayOffset(-2)) },
      { id: uid('evt'), title: '周报提交截止', date: localISO(dayOffset(3)), time: '18:00', type: 'deadline', note: '本周周报', createdAt: localISO(dayOffset(-1)) },
      { id: uid('evt'), title: '设计分享会 · 动效实践', date: localISO(dayOffset(5)), time: '16:30', type: 'share', note: '线上会议', createdAt: localISO(dayOffset(-3)) },
      { id: uid('evt'), title: '月度设计复盘', date: localISO(dayOffset(-3)), time: '14:00', type: 'meeting', note: '已结束', createdAt: localISO(dayOffset(-10)) }
    ];

    var docs = [
      { id: uid('doc'), title: '产品设计部设计规范 v2.1', category: '设计规范', url: '', desc: '颜色、字体、间距、组件使用规范', updatedAt: localISO(dayOffset(-6)), owner: '李雨桐' },
      { id: uid('doc'), title: '会员中心改版 PRD', category: '产品文档', url: '', desc: '需求背景、功能清单与验收标准', updatedAt: localISO(dayOffset(-3)), owner: '陈嘉宁' },
      { id: uid('doc'), title: 'Q4 用户访谈提纲', category: '用研资料', url: '', desc: '半结构化访谈问题与记录模板', updatedAt: localISO(dayOffset(-9)), owner: '赵一鸣' },
      { id: uid('doc'), title: '组件库使用指南', category: '设计规范', url: '', desc: 'Figma 组件库接入与命名说明', updatedAt: localISO(dayOffset(-2)), owner: '刘若曦' },
      { id: uid('doc'), title: '周报填写模板', category: '行政文档', url: '', desc: '周报结构与填写示例', updatedAt: localISO(dayOffset(-15)), owner: '张思远' },
      { id: uid('doc'), title: '竞品分析归档', category: '用研资料', url: '', desc: '历史竞品分析报告合集', updatedAt: localISO(dayOffset(-21)), owner: '周芷涵' }
    ];

    return {
      version: 1,
      settings: { deptName: '产品设计部', adminPassword: '1594597', lastBackupAt: '', updatedAt: localISO(new Date()) },
      employees: employees,
      reports: reports,
      logs: logs,
      checkins: checkins,
      tasks: tasks,
      announcements: announcements,
      events: events,
      docs: docs
    };
  }

  var COLLECTIONS = ['employees', 'reports', 'logs', 'checkins', 'tasks', 'announcements', 'events', 'docs'];
  function migrateReportsToCheckins(obj) {
    if (!obj.settings || typeof obj.settings !== 'object') obj.settings = {};
    if (obj.settings.checkinsMigratedFromReports) return;
    var reports = Array.isArray(obj.reports) ? obj.reports : [];
    var tasks = Array.isArray(obj.tasks) ? obj.tasks : [];
    if (!Array.isArray(obj.checkins) || !obj.checkins.length) {
      obj.checkins = reports.map(function (r) {
        var range = weekRange(r.week);
        var day = String(r.createdAt || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || (range.start && (day < range.start || day > range.end))) {
          day = range.start || localISO(new Date());
        }
        var task = tasks.find(function (t) { return t.project === r.project || t.category === r.category; });
        var text = [r.completed, r.progress].filter(Boolean).join('；');
        return {
          id: uid('ck'),
          employeeId: r.employeeId,
          taskId: task ? task.id : '',
          date: day,
          hours: Number(r.hours) || 0,
          status: r.status === 'submitted' ? 'done' : 'progress',
          content: text || r.project || '历史周报转入',
          project: r.project || (task ? task.project : ''),
          category: r.category || (task ? task.category : ''),
          createdAt: r.createdAt || (day + ' 18:00')
        };
      });
    }
    obj.settings.checkinsMigratedFromReports = true;
  }
  function normalize(obj) {
    if (!plainObj(obj)) obj = {};
    if (!plainObj(obj.settings)) obj.settings = {};
    if (!plainObj(obj.tombstones)) obj.tombstones = {};
    COLLECTIONS.forEach(function (k) {
      if (!Array.isArray(obj[k])) obj[k] = [];
      obj[k] = obj[k]
        .filter(function (x) { return plainObj(x) && x.id !== undefined && x.id !== null && x.id !== ''; })
        .map(function (x) { x.id = safeId(x.id); return x; });
    });
    var tombs = {};
    Object.keys(obj.tombstones).forEach(function (k) {
      var t = obj.tombstones[k];
      if (!plainObj(t) || t.id === undefined || t.id === null || t.id === '') return;
      var coll = String(t.collection || String(k).split(':')[0]);
      t.id = safeId(t.id);
      t.collection = coll;
      tombs[coll + ':' + t.id] = t;
    });
    obj.tombstones = tombs;
    obj.employees.forEach(function (e) {
      if (!Array.isArray(e.skills)) e.skills = e.skills ? splitLines(e.skills) : [];
      if (!e.name) e.name = '未命名成员';
      if (!e.status) e.status = 'active';
      if (!e.color) e.color = '#7c7cff';
    });
    obj.announcements.forEach(function (a) { if (typeof a.createdAt !== 'string') a.createdAt = ''; });
    obj.events.forEach(function (e) { if (typeof e.createdAt !== 'string') e.createdAt = ''; });
    obj.docs.forEach(function (d) { if (typeof d.updatedAt !== 'string') d.updatedAt = ''; });
    ['projects', 'taskTypes'].forEach(function (k) {
      var v = obj.settings[k];
      if (typeof v === 'string') obj.settings[k] = splitLines(v);
      else if (Array.isArray(v)) obj.settings[k] = v.map(function (x) { return String(x); }).filter(Boolean);
      else delete obj.settings[k];
    });
    if (typeof obj.settings.adminPassword !== 'string' || !obj.settings.adminPassword) obj.settings.adminPassword = '1594597';
    migrateReportsToCheckins(obj);
    return obj;
  }
  // 为“本次替换中被移除”的旧记录补墓碑，避免其他设备把旧数据同步回来
  function tombstoneMissing(prev, next, skip) {
    COLLECTIONS.forEach(function (name) {
      if (skip && skip.indexOf(name) >= 0) return;
      var keep = {};
      (next[name] || []).forEach(function (x) { if (x && x.id) keep[x.id] = 1; });
      (prev[name] || []).forEach(function (x) {
        if (!x || !x.id || keep[x.id]) return;
        state.tombstones[name + ':' + x.id] = { id: x.id, collection: name, _ts: nextStamp(), _device: deviceId, _deleted: true };
      });
    });
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.employees && parsed.settings) return normalize(parsed);
      }
    } catch (e) { console.warn('读取本地数据失败，将使用演示数据', e); }
    // 首次使用：生成演示种子并打上 seed 标记，便于与云端真实数据区分
    var fresh = normalize(seed());
    COLLECTIONS.forEach(function (k) {
      fresh[k].forEach(function (x) { x._ts = 0; x._device = 'seed'; });
    });
    fresh.settings._ts = 0;
    fresh.settings._device = 'seed';
    freshSeed = true;
    try { localStorage.setItem(KEY, JSON.stringify(fresh)); } catch (e) {}
    return fresh;
  }

  var state = load();

  function observeRemote(x) {
    var t = tsOf(x);
    if (t > lastStamp) lastStamp = t;
  }
  function markDeleted(name, id) {
    state.tombstones[name + ':' + id] = { id: id, collection: name, _ts: nextStamp(), _device: deviceId, _deleted: true };
  }
  function mergeCollection(local, remote, name) {
    var map = {};
    (local || []).forEach(function (x) { if (x && x.id) map[x.id] = clone(x); });
    (remote || []).forEach(function (x) {
      if (!x || !x.id) return;
      var r = clone(x);
      observeRemote(r);
      var l = map[x.id];
      var tomb = state.tombstones[name + ':' + x.id];
      if (tomb && wins(tomb, r) && !wins(l, tomb)) { delete map[x.id]; dropDirty(name, x.id); return; }
      if (!l || wins(r, l)) { if (l) dropDirty(name, x.id); map[x.id] = r; }
    });
    Object.keys(state.tombstones).forEach(function (key) {
      var d = state.tombstones[key];
      if (d.collection !== name) return;
      if (map[d.id] && wins(d, map[d.id])) { delete map[d.id]; dropDirty(name, d.id); }
    });
    return Object.keys(map).map(function (id) { return map[id]; });
  }
  function mergeTombstones(remote) {
    Object.keys(remote || {}).forEach(function (key) {
      var r = remote[key];
      if (!r) return;
      observeRemote(r);
      var l = state.tombstones[key];
      state.tombstones[key] = wins(r, l) ? clone(r) : l;
    });
  }

  /* ---------- 记录级脏标记：只把真正改动的记录推送到云端 ---------- */
  function markDirty(name, id, ts) {
    if (!name || !id) return;
    var key = name + ':' + id;
    dirtyRecords[key] = { c: name, id: id, ts: typeof ts === 'number' ? ts : 0 };
  }
  function markAllDirty() {
    dirtyAll = true;
    COLLECTIONS.forEach(function (k) {
      (state[k] || []).forEach(function (x) { if (x && x.id) markDirty(k, x.id, tsOf(x)); });
    });
    Object.keys(state.tombstones || {}).forEach(function (key) {
      var t = state.tombstones[key];
      if (t && t.id) markDirty(t.collection || String(key).split(':')[0], t.id, tsOf(t));
    });
    markDirty('settings', 'settings', tsOf(state.settings));
  }
  // 剪掉已失效的脏标记：记录既不在本地、也没有墓碑，说明这条改动已被远端版本
  // 覆盖或是演示种子被丢弃了。留着它们会让 dirtyRecords 永远非空、dirtyAll 永远
  // 无法复位，之后每一轮轮询都会重扫并重推全表。
  function pruneDirty() {
    Object.keys(dirtyRecords).forEach(function (key) {
      var d = dirtyRecords[key];
      if (!d || !d.c || !d.id) { delete dirtyRecords[key]; return; }
      if (d.c === 'settings') return;
      if (state.tombstones[d.c + ':' + d.id]) return;
      var found = false;
      (state[d.c] || []).forEach(function (x) { if (x && x.id === d.id) found = true; });
      if (!found) delete dirtyRecords[key];
    });
  }
  // 远端版本已经覆盖本机版本时，本机那份“待推送”的改动已经作废，
  // 必须连同脏标记一起清掉，否则该标记永远推送不出去也清除不掉。
  function dropDirty(c, id) {
    if (!c || !id) return;
    delete dirtyRecords[c + ':' + id];
    if (dirtyAll && !Object.keys(dirtyRecords).length) dirtyAll = false;
  }
  function indexOfRecord(list, id) {
    for (var i = 0; i < (list || []).length; i++) {
      if (list[i] && list[i].id === id) return i;
    }
    return -1;
  }

  /* ---------- 明细行编解码：一条记录 = 云端表里的一行 ---------- */
  function rowIdOf(coll, id) { return 'r:' + coll + ':' + id; }
  function encodeRow(coll, record) {
    return { c: coll, r: String(record.id || ''), d: clone(record), x: record._deleted ? 1 : 0 };
  }
  function encodeSettingsRow() {
    return { c: 'settings', r: 'settings', d: clone(state.settings), x: 0 };
  }

  var DB = {
    get state() { return state; },
    save: function (opts) {
      try { localStorage.setItem(KEY, JSON.stringify(state)); }
      catch (e) { console.error('保存失败', e); throw e; }
      saveCount++;
      var silent = !!(opts && opts.silent);
      if (!silent && global.CloudSync && global.CloudSync.isEnabled && global.CloudSync.isEnabled() &&
          !global.CloudSync.isApplying() && !global.CloudSync.isPushing() && !global.CloudSync.isSuspended()) {
        global.CloudSync.schedulePush();
      }
    },
    markSynced: function () { dirtyRecords = {}; dirtyAll = false; },
    isDirty: function () {
      if (dirtyAll) return true;
      return Object.keys(dirtyRecords).length > 0;
    },
    // 需要推送的条目：{ c: 集合, id: 记录 id, ts: 最后改动时间, del: 是否墓碑 }
    dirtyEntries: function () {
      var out = [];
      function pushEntry(c, id, ts, del) { out.push({ c: c, id: id, ts: ts || 0, del: !!del }); }
      pruneDirty();
      if (dirtyAll) {
        COLLECTIONS.forEach(function (k) {
          (state[k] || []).forEach(function (x) { if (x && x.id) pushEntry(k, x.id, tsOf(x), false); });
        });
        Object.keys(state.tombstones || {}).forEach(function (key) {
          var t = state.tombstones[key];
          if (t && t.id) pushEntry(t.collection || String(key).split(':')[0], t.id, tsOf(t), true);
        });
        pushEntry('settings', 'settings', tsOf(state.settings), false);
        return out;
      }
      Object.keys(dirtyRecords).forEach(function (key) {
        var d = dirtyRecords[key];
        if (!d || !d.c || !d.id) return;
        if (d.c === 'settings') { pushEntry('settings', 'settings', tsOf(state.settings), false); return; }
        var tomb = state.tombstones[d.c + ':' + d.id];
        if (tomb) { pushEntry(d.c, d.id, tsOf(tomb), true); return; }
        var rec = (state[d.c] || []).filter(function (x) { return x.id === d.id; })[0];
        if (rec) pushEntry(d.c, d.id, tsOf(rec), false);
      });
      return out;
    },
    // 推送成功后清除脏标记；若推送期间又被改过（ts 变化）则保留，等待下一轮
    clearDirty: function (entries) {
      (entries || []).forEach(function (e) {
        var key = e.c + ':' + e.id;
        var cur = dirtyRecords[key];
        if (!cur) return;
        if (e.ts && cur.ts && cur.ts !== e.ts) return;
        delete dirtyRecords[key];
      });
      if (dirtyAll && !Object.keys(dirtyRecords).length) dirtyAll = false;
    },
    markAllDirty: markAllDirty,
    // 生成云端明细行内容（信封结构，集合/记录 id 与业务数据分离）
    entryEnvelope: function (e) {
      if (!e || !e.c) return null;
      if (e.c === 'settings') return encodeSettingsRow();
      if (e.del) {
        var t = state.tombstones[e.c + ':' + e.id];
        if (!t) return null;
        return { c: e.c, r: e.id, d: clone(t), x: 1 };
      }
      var rec = (state[e.c] || []).filter(function (x) { return x.id === e.id; })[0];
      if (!rec) return null;
      return encodeRow(e.c, rec);
    },
    rowIdOf: rowIdOf,
    tsOf: tsOf,
    isFreshSeed: function () { return freshSeed; },
    saveSeq: function () { return saveCount; },
    // 丢弃本地演示种子（未改动过的 seed 记录），避免首次同步把演示数据混进云端
    dropSeedRecords: function () {
      var removed = 0;
      COLLECTIONS.forEach(function (k) {
        var list = state[k] || [];
        var kept = list.filter(function (x) { return deviceOf(x) !== 'seed'; });
        removed += list.length - kept.length;
        state[k] = kept;
      });
      if (deviceOf(state.settings) === 'seed') { state.settings._ts = 0; state.settings._device = ''; }
      freshSeed = false;
      try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
      return removed;
    },
    device: function () { return deviceId; },
    // 本地是否还残留演示种子记录（带 seed 标记）
    hasSeedRecords: function () {
      var found = false;
      COLLECTIONS.forEach(function (k) {
        (state[k] || []).forEach(function (x) { if (x && deviceOf(x) === 'seed') found = true; });
      });
      return found;
    },
    // 是否已经存在真实业务数据（用于判断该不该丢弃演示种子）
    hasRealData: function () {
      var real = false;
      COLLECTIONS.forEach(function (k) {
        (state[k] || []).forEach(function (x) { if (x && deviceOf(x) !== 'seed') real = true; });
      });
      return real;
    },
    deviceLabel: function (id) { return String(id || deviceId).replace(/^dev_/, '').slice(0, 6).toUpperCase(); },
    devices: function () {
      var map = {};
      function add(x) {
        var id = deviceOf(x);
        if (!id || id === 'seed') return;
        var ts = tsOf(x);
        if (!map[id] || ts > map[id].lastTs) {
          map[id] = { id: id, label: DB.deviceLabel(id), lastTs: ts, lastAt: ts ? new Date(ts).toLocaleString('zh-CN') : '' };
        }
      }
      COLLECTIONS.forEach(function (k) { (state[k] || []).forEach(add); });
      Object.keys(state.tombstones || {}).forEach(function (k) { add(state.tombstones[k]); });
      add(state.settings);
      return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return b.lastTs - a.lastTs; });
    },
    list: function (name) { return state[name] || []; },
    find: function (name, id) { return (state[name] || []).find(function (x) { return x.id === id; }); },
    add: function (name, obj) {
      obj.id = obj.id || uid(name.slice(0, 3));
      stamp(obj);
      state[name].unshift(obj);
      markDirty(name, obj.id, obj._ts);
      this.save();
      return obj;
    },
    update: function (name, id, patch) {
      var item = this.find(name, id);
      if (!item) return null;
      Object.assign(item, patch);
      stamp(item);
      markDirty(name, id, item._ts);
      this.save();
      return item;
    },
    remove: function (name, id) {
      markDeleted(name, id);
      state[name] = (state[name] || []).filter(function (x) { return x.id !== id; });
      markDirty(name, id, state.tombstones[name + ':' + id]._ts);
      this.save();
    },
    removeMany: function (name, predicate) {
      var removed = (state[name] || []).filter(predicate);
      removed.forEach(function (x) {
        markDeleted(name, x.id);
        markDirty(name, x.id, state.tombstones[name + ':' + x.id]._ts);
      });
      state[name] = (state[name] || []).filter(function (x) { return !predicate(x); });
      this.save();
    },
    clearCollection: function (name) {
      (state[name] || []).forEach(function (x) {
        markDeleted(name, x.id);
        markDirty(name, x.id, state.tombstones[name + ':' + x.id]._ts);
      });
      state[name] = [];
      this.save();
    },
    reset: function () {
      var prev = clone(state);
      var prevTombstones = clone(state.tombstones || {});
      state = normalize(seed());
      state.tombstones = prevTombstones;
      COLLECTIONS.forEach(function (k) { state[k].forEach(stamp); });
      stamp(state.settings);
      tombstoneMissing(prev, state, ['employees']);
      markAllDirty();
      this.save();
      return state;
    },
    exportJSON: function () { return JSON.stringify(state, null, 2); },
    importJSON: function (text) {
      var obj = JSON.parse(text);
      if (!obj || !Array.isArray(obj.employees) || !obj.settings) throw new Error('数据格式不正确');
      var prev = clone(state);
      var incoming = plainObj(obj.tombstones) ? clone(obj.tombstones) : {};
      var tombs = clone(state.tombstones || {});
      Object.keys(incoming).forEach(function (k) {
        var r = incoming[k];
        if (!r) return;
        var l = tombs[k];
        tombs[k] = wins(r, l) ? clone(r) : l;
      });
      obj.tombstones = tombs;
      state = normalize(obj);
      freshSeed = false;
      tombstoneMissing(prev, state);
      COLLECTIONS.forEach(function (k) { state[k].forEach(stamp); });
      stamp(state.settings);
      markAllDirty();
      this.save();
      return state;
    },
    mergeJSON: function (text) {
      var remote = JSON.parse(text);
      if (!remote || !Array.isArray(remote.employees) || !remote.settings) throw new Error('数据格式不正确');
      remote = normalize(clone(remote));
      freshSeed = false;
      var before = stable(state);
      mergeTombstones(remote.tombstones || {});
      COLLECTIONS.forEach(function (k) { state[k] = mergeCollection(state[k], remote[k], k); });
      observeRemote(remote.settings);
      if (wins(remote.settings, state.settings)) { state.settings = clone(remote.settings); dropDirty('settings', 'settings'); }
      state.version = Math.max(Number(state.version) || 1, Number(remote.version) || 1);
      var changed = stable(state) !== before;
      try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
      return { changed: changed };
    },
    isSameAs: function (obj) {
      try { return stable(state) === stable(normalize(clone(obj))); }
      catch (e) { return false; }
    },
    // 合并云端明细行（一条记录一行）：只处理发生变化的行，不动其他数据
    mergeRows: function (rows) {
      var changed = false;
      (rows || []).forEach(function (row) {
        var env = row && row.payload;
        if (!env || typeof env !== 'object') return;
        var coll = String(env.c || '');
        var rid = String(env.r || '');
        var data = env.d && typeof env.d === 'object' ? env.d : null;
        if (!coll || !rid || !data) return;
        observeRemote(data);
        if (coll === 'settings') {
          if (wins(data, state.settings)) { state.settings = clone(data); changed = true; dropDirty('settings', 'settings'); }
          return;
        }
        if (COLLECTIONS.indexOf(coll) < 0) return;
        var key = coll + ':' + rid;
        var tomb = state.tombstones[key];
        var list = state[coll];
        var idx = indexOfRecord(list, rid);
        if (env.x === 1 || data._deleted) {
          // 墓碑行：删除本地记录并保留墓碑，防止旧设备把数据同步回来
          if (!tomb || wins(data, tomb)) { state.tombstones[key] = clone(data); changed = true; }
          if (idx >= 0 && wins(data, list[idx])) { list.splice(idx, 1); changed = true; dropDirty(coll, rid); }
          return;
        }
        if (idx < 0) {
          if (tomb && wins(tomb, data) && !wins(data, tomb)) return;
          list.unshift(clone(data));
          changed = true;
          return;
        }
        var local = list[idx];
        if (tomb && wins(tomb, local) && !wins(data, tomb)) { list.splice(idx, 1); changed = true; dropDirty(coll, rid); return; }
        if (wins(data, local)) { list[idx] = clone(data); changed = true; dropDirty(coll, rid); }
      });
      if (changed) {
        state.version = Math.max(Number(state.version) || 1, 2);
        try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
      }
      return { changed: changed };
    },
    touchSettings: function () {
      stamp(state.settings);
      markDirty('settings', 'settings', state.settings._ts);
      this.save();
    },
    observeTs: observeRemote,
    uid: uid,
    today: function () { return localISO(new Date()); },
    currentWeek: function () { return weekKeyOf(new Date()); },
    weekKeyOf: weekKeyOf,
    weekRange: weekRange,
    weekLabel: weekLabel,
    mondayOf: mondayOf,
    dayOffset: dayOffset,
    localISO: localISO
  };

  global.DB = DB;
})(window);
