'use strict';
const { db } = require('../db');
const { alertInfo, isDone, beijingDayKey } = require('./alerts');
const projectplan = require('./projectplan');

const DONE_STATUS = {
  requirements: ['已交付', '关闭'],
  transactions: ['关闭'],
  issues: ['关闭'],
  improvements: ['关闭'],
  trainings: ['完成'],
};

const SUSPENDED = { requirements: [], transactions: ['挂起'], issues: ['挂起'], improvements: ['挂起'], trainings: [] };

function countBy(rows, key) {
  const map = new Map();
  for (const r of rows) map.set(r[key], (map.get(r[key]) || 0) + 1);
  return [...map.entries()].map(([k, v]) => ({ name: k, value: v }));
}

function pct(a, b) {
  if (!b) return 0;
  return Math.round((a / b) * 1000) / 10;
}

function moduleMetrics(module, rows) {
  const done = DONE_STATUS[module] || [];
  const doneRows = rows.filter((r) => done.includes(r.status));
  const suspended = (SUSPENDED[module] || []).length ? rows.filter((r) => SUSPENDED[module].includes(r.status)) : [];
  return {
    total: rows.length,
    done: doneRows.length,
    unfinished: rows.length - doneRows.length,
    completion: pct(doneRows.length, rows.length),
    suspended: suspended.length,
  };
}

function startOfWeek(date) {
  const d = new Date(date);
  const day = d.getUTCDay();
  const diff = (day + 6) % 7;
  d.setUTCDate(d.getUTCDate() - diff);
  d.setUTCHours(0, 0, 0, 0);
  return d;
}

function trendWeeks(projectId, weeks = 8) {
  const now = new Date();
  const current = startOfWeek(new Date(now.getTime() + 8 * 3600 * 1000));
  const points = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const start = new Date(current.getTime() - i * 7 * 86400000);
    const end = new Date(start.getTime() + 7 * 86400000);
    const label = `${String(start.getUTCMonth() + 1).padStart(2, '0')}-${String(start.getUTCDate()).padStart(2, '0')}`;
    points.push({ start, end, label });
  }
  const countTable = (table, start, end) => db.prepare(`SELECT COUNT(*) c FROM ${table}
    WHERE project_id = ? AND deleted_at IS NULL AND created_at >= ? AND created_at < ?`).get(projectId, start.toISOString(), end.toISOString()).c;
  const countStatus = (module, doneStatuses, start, end) => {
    const ph = doneStatuses.map(() => '?').join(',');
    return db.prepare(`SELECT COUNT(DISTINCT record_id) c FROM business_histories
      WHERE project_id = ? AND module = ? AND field = 'status' AND new_value IN (${ph}) AND created_at >= ? AND created_at < ?`)
      .get(projectId, module, ...doneStatuses, start.toISOString(), end.toISOString()).c;
  };
  return points.map((p) => ({
    week: p.label,
    newReq: countTable('requirements', p.start, p.end),
    doneReq: countStatus('requirements', DONE_STATUS.requirements, p.start, p.end),
    newTxn: countTable('transactions', p.start, p.end),
    doneTxn: countStatus('transactions', DONE_STATUS.transactions, p.start, p.end),
    newIssue: countTable('issues', p.start, p.end),
    doneIssue: countStatus('issues', DONE_STATUS.issues, p.start, p.end),
    doneImp: countStatus('improvements', DONE_STATUS.improvements, p.start, p.end),
  }));
}

function dashboard(projectId) {
  const settings = db.prepare('SELECT soon_days FROM project_settings WHERE project_id = ?').get(projectId);
  const soonDays = settings?.soon_days ?? 7;
  const now = new Date();
  const tables = {
    requirements: 'requirements', transactions: 'transactions', issues: 'issues',
    improvements: 'improvements', trainings: 'trainings',
  };
  const data = {};
  for (const [module, table] of Object.entries(tables)) {
    const rows = db.prepare(`SELECT * FROM ${table} WHERE project_id = ? AND deleted_at IS NULL`).all(projectId);
    data[module] = rows;
  }

  const reqMetric = moduleMetrics('requirements', data.requirements);
  reqMetric.delivered = data.requirements.filter((r) => r.status === '已交付').length;
  reqMetric.closed = data.requirements.filter((r) => r.status === '关闭').length;
  reqMetric.p0p1 = data.requirements.filter((r) => ['P0', 'P1'].includes(r.priority) && !DONE_STATUS.requirements.includes(r.status)).length;

  const txnMetric = moduleMetrics('transactions', data.transactions);
  txnMetric.overdue = data.transactions.filter((r) => alertInfo('transactions', r, soonDays, now).level === 'overdue').length;

  const issueMetric = moduleMetrics('issues', data.issues);
  issueMetric.highRisk = data.issues.filter((r) => r.risk === '高' && r.status !== '关闭').length;
  issueMetric.overdue = data.issues.filter((r) => alertInfo('issues', r, soonDays, now).level === 'overdue').length;

  const impMetric = moduleMetrics('improvements', data.improvements);
  impMetric.overdue = data.improvements.filter((r) => alertInfo('improvements', r, soonDays, now).level === 'overdue').length;

  const trnMetric = moduleMetrics('trainings', data.trainings);
  trnMetric.planned = data.trainings.filter((r) => r.status === '待开始').length;

  let soon = 0; let overdue = 0; let suspended = 0;
  for (const module of Object.keys(tables)) {
    for (const r of data[module]) {
      const info = alertInfo(module, r, soonDays, now);
      if (info.level === 'soon') soon += 1;
      if (info.level === 'overdue') overdue += 1;
      if ((SUSPENDED[module] || []).includes(r.status)) suspended += 1;
    }
  }

  const statusDist = {
    requirements: countBy(data.requirements, 'status'),
    transactions: countBy(data.transactions, 'status'),
    issues: countBy(data.issues, 'status'),
    improvements: countBy(data.improvements, 'status'),
    trainings: countBy(data.trainings, 'status'),
  };
  const priorityDist = countBy([...data.requirements, ...data.transactions], 'priority');
  const riskDist = countBy(data.issues, 'risk');

  const workload = workloadRows(projectId, 'primary');
  const workloadTop = workload.rows.slice(0, 8).map((r) => ({
    name: r.name, total: r.total, done: r.done, overdue: r.overdue, rate: r.rate,
  }));

  const recent = db.prepare(`SELECT h.*, COALESCE(r.title, t.title, i.title, m.title, tr.title) AS record_title
    FROM business_histories h
    LEFT JOIN requirements r ON h.module='requirements' AND r.id=h.record_id
    LEFT JOIN transactions t ON h.module='transactions' AND t.id=h.record_id
    LEFT JOIN issues i ON h.module='issues' AND i.id=h.record_id
    LEFT JOIN improvements m ON h.module='improvements' AND m.id=h.record_id
    LEFT JOIN trainings tr ON h.module='trainings' AND tr.id=h.record_id
    WHERE h.project_id = ? ORDER BY h.created_at DESC, h.rowid DESC LIMIT 12`).all(projectId);

  return {
    metrics: {
      requirements: reqMetric, transactions: txnMetric, issues: issueMetric,
      improvements: impMetric, trainings: trnMetric,
    },
    alerts: { soon, overdue, highRisk: issueMetric.highRisk, suspended },
    statusDist,
    statusChart: statusChartOf(statusDist),
    priorityDist,
    riskDist,
    trend: trendWeeks(projectId),
    workloadTop,
    memberMatrix: memberMatrix(projectId, projectplan.listRoles(projectId)),
    recent,
    soonDays,
    generatedAt: new Date().toISOString(),
  };
}

const ROLE_DEF = {
  requirements: [
    { field: 'owner', name: '当前责任人', primary: true },
    { field: 'se', name: '需求分析SE', primary: false },
  ],
  transactions: [
    { field: 'lab', name: '实验室责任人', primary: true },
    { field: 'site', name: '现场跟踪人', primary: false },
  ],
  issues: [{ field: 'owner', name: '责任人', primary: true }],
  improvements: [{ field: 'owner', name: '责任人', primary: true }],
  trainings: [{ field: 'trainer', name: '培训人', primary: true }],
};

const PERSON_COL = {
  requirements: { owner: ['owner_emp_no', 'owner_name'], se: ['se_emp_no', 'se_name'] },
  transactions: { lab: ['lab_owner_emp_no', 'lab_owner_name'], site: ['site_tracker_emp_no', 'site_tracker_name'] },
  issues: { owner: ['owner_emp_no', 'owner_name'] },
  improvements: { owner: ['owner_emp_no', 'owner_name'] },
  trainings: { trainer: ['trainer_emp_no', 'trainer_name'] },
};

function weekBounds() {
  const nowBj = new Date(Date.now() + 8 * 3600 * 1000);
  const monday = startOfWeek(nowBj);
  return { start: monday.toISOString(), end: new Date(monday.getTime() + 7 * 86400000).toISOString() };
}

function workloadRows(projectId, scope = 'primary', filters = {}) {
  const settings = db.prepare('SELECT soon_days FROM project_settings WHERE project_id = ?').get(projectId);
  const soonDays = settings?.soon_days ?? 7;
  const now = new Date();
  const { start: weekStart, end: weekEnd } = weekBounds();
  const people = new Map();
  const ensure = (emp, name) => {
    if (!emp) return null;
    if (!people.has(emp)) {
      const user = db.prepare('SELECT id, department FROM users WHERE emp_no = ?').get(emp);
      people.set(emp, {
        emp_no: emp, name, department: user?.department || '—', user_id: user?.id || null,
        modules: {}, total: 0, done: 0, unfinished: 0, overdue: 0, suspended: 0,
        weekNew: 0, weekDone: 0,
      });
    }
    return people.get(emp);
  };

  for (const [module, roles] of Object.entries(ROLE_DEF)) {
    const records = db.prepare(`SELECT * FROM ${module} WHERE project_id = ? AND deleted_at IS NULL`).all(projectId);
    for (const rec of records) {
      const seenRoles = new Set();
      for (const role of roles) {
        if (scope === 'primary' && !role.primary) continue;
        const cols = PERSON_COL[module][role.field];
        const emp = rec[cols[0]];
        if (!emp) continue;
        if (filters.emp && emp !== filters.emp) continue;
        const key = `${module}:${role.field}`;
        if (seenRoles.has(key)) continue; // avoid double count same record same role
        seenRoles.add(key);
        const p = ensure(emp, rec[cols[1]]);
        if (!p) continue;
        if (!p.modules[module]) p.modules[module] = { total: 0, done: 0, unfinished: 0, overdue: 0 };
        const done = isDone(module, rec.status);
        const info = alertInfo(module, rec, soonDays, now);
        const suspended = (SUSPENDED[module] || []).includes(rec.status);
        p.modules[module].total += 1;
        p.total += 1;
        if (done) { p.done += 1; p.modules[module].done += 1; } else { p.unfinished += 1; p.modules[module].unfinished += 1; }
        if (info.level === 'overdue') { p.overdue += 1; p.modules[module].overdue += 1; }
        if (suspended) p.suspended += 1;
        if (rec.created_at >= weekStart && rec.created_at < weekEnd) p.weekNew += 1;
        if (done && rec.updated_at >= weekStart && rec.updated_at < weekEnd) p.weekDone += 1;
      }
    }
  }
  let rows = [...people.values()].map((p) => ({ ...p, rate: pct(p.done, p.total) }));
  if (filters.department) rows = rows.filter((r) => r.department === filters.department);
  rows.sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'zh'));
  return {
    rows,
    scope,
    summary: {
      people: rows.length,
      total: rows.reduce((s, r) => s + r.total, 0),
      done: rows.reduce((s, r) => s + r.done, 0),
      overdue: rows.reduce((s, r) => s + r.overdue, 0),
      avgRate: rows.length ? pct(rows.reduce((s, r) => s + r.done, 0), rows.reduce((s, r) => s + r.total, 0)) : 0,
    },
  };
}

function beijingRange(startDate, endDate) {
  const start = new Date(`${startDate}T00:00:00+08:00`);
  const end = new Date(`${endDate}T00:00:00+08:00`);
  end.setDate(end.getDate() + 1);
  return { startISO: start.toISOString(), endISO: end.toISOString() };
}

/**
 * 项目人员矩阵：行=项目人员名册（project_people），「角色」只占一列。
 *
 * 口径以名册为准，而不是系统成员：名册里的人可以没有系统账号（例如只做分工登记的
 * 现场同事），系统成员也不必都进名册。名册为空的项目（老项目、还没维护过名册）
 * 回落到原系统成员口径，避免大盘突然变成空表。
 *
 * 附带的在办 / 超期数量只在大盘使用，周报矩阵不呈现工作量。
 */
function memberMatrix(projectId, roles) {
  const people = db.prepare(`SELECT p.id AS person_id, p.user_id, p.name, p.emp_no, p.role_label,
      p.sort_order, u.department, u.role
    FROM project_people p LEFT JOIN users u ON u.id = p.user_id
    WHERE p.project_id=? ORDER BY p.sort_order ASC, p.name ASC`).all(projectId);

  const useRoster = people.length > 0;
  const roster = useRoster
    ? people.map((p) => ({
      source: 'person', person_id: p.person_id, member_id: null,
      user_id: p.user_id, name: p.name, emp_no: p.emp_no,
      department: p.department || '', role_label: p.role_label || '', role_in_project: 'member',
    }))
    : db.prepare(`SELECT m.id AS member_id, m.user_id, m.role_label, m.role_in_project,
        u.name, u.emp_no, u.department, u.role
      FROM project_members m JOIN users u ON u.id=m.user_id
      WHERE m.project_id=? ORDER BY m.role_in_project DESC, u.name`).all(projectId)
      .map((m) => ({
        source: 'member', person_id: null, member_id: m.member_id,
        user_id: m.user_id, name: m.name, emp_no: m.emp_no,
        department: m.department || '', role_label: m.role_label || '', role_in_project: m.role_in_project,
      }));

  const ownerName = db.prepare('SELECT owner_name FROM projects WHERE id=?').get(projectId)?.owner_name || '';
  const settings = db.prepare('SELECT soon_days FROM project_settings WHERE project_id=?').get(projectId);
  const soonDays = settings?.soon_days ?? 7;
  const now = new Date();

  // 每个人当前未完成 / 超期的记录数，供大盘矩阵展示
  const personLoad = new Map();
  const add = (emp, overdue) => {
    if (!emp) return;
    if (!personLoad.has(emp)) personLoad.set(emp, { total: 0, overdue: 0 });
    const p = personLoad.get(emp);
    p.total += 1;
    if (overdue) p.overdue += 1;
  };
  const reqs = db.prepare('SELECT * FROM requirements WHERE project_id=? AND deleted_at IS NULL').all(projectId);
  for (const r of reqs) if (!isDone('requirements', r.status)) add(r.owner_emp_no, alertInfo('requirements', r, soonDays, now).level === 'overdue');
  const txns = db.prepare('SELECT * FROM transactions WHERE project_id=? AND deleted_at IS NULL').all(projectId);
  for (const r of txns) if (!isDone('transactions', r.status)) add(r.lab_owner_emp_no || r.site_tracker_emp_no, alertInfo('transactions', r, soonDays, now).level === 'overdue');
  const isss = db.prepare('SELECT * FROM issues WHERE project_id=? AND deleted_at IS NULL').all(projectId);
  for (const r of isss) if (!isDone('issues', r.status)) add(r.owner_emp_no, alertInfo('issues', r, soonDays, now).level === 'overdue');
  const imps = db.prepare('SELECT * FROM improvements WHERE project_id=? AND deleted_at IS NULL').all(projectId);
  for (const r of imps) if (!isDone('improvements', r.status)) add(r.owner_emp_no, alertInfo('improvements', r, soonDays, now).level === 'overdue');

  const rows = roster.map((m) => {
    const p = personLoad.get(m.emp_no) || { total: 0, overdue: 0 };
    return {
      source: m.source,
      person_id: m.person_id,
      member_id: m.member_id,
      user_id: m.user_id,
      name: m.name,
      emp_no: m.emp_no,
      department: m.department || '',
      role_label: m.role_label || '',
      role_in_project: m.role_in_project,
      is_lead: m.role_in_project === 'admin' || (!!ownerName && m.name === ownerName),
      unfinished: p.total,
      overdue: p.overdue,
    };
  });
  return {
    roles: (roles || []).map((r) => r.name),
    source: useRoster ? 'roster' : 'members',
    rosterEmpty: !useRoster,
    rows,
    assigned: rows.filter((r) => r.role_label).length,
    total: rows.length,
  };
}

/**
 * 业务状态分布的展示口径（大盘与周报共用，保证两处一致）：
 * 关键需求的「需求澄清 / 方案分析 / 待提交JDC / 待RAT评审 / RAT已接纳 / 关闭」
 * 统一并入「需求分析与版本接纳」，只把真正在开发和已交付的单独拆出来；
 * 其余业务保持自身状态，图例按业务各占一行，避免十几条图例糊在一起。
 */
const STATUS_MODULES = [
  { key: 'requirements', label: '关键需求' },
  { key: 'transactions', label: '事务跟踪' },
  { key: 'issues', label: '问题' },
  { key: 'improvements', label: '回溯改进' },
  { key: 'trainings', label: '培训' },
];
const REQ_MERGED = '需求分析与版本接纳';
const REQ_KEEP = ['开发中', '已交付'];
const STATUS_ORDER = {
  requirements: [REQ_MERGED, '开发中', '已交付'],
  transactions: ['开启', '挂起', '关闭'],
  issues: ['开启', '挂起', '关闭'],
  improvements: ['开启', '挂起', '关闭'],
  trainings: ['待开始', '完成'],
};
const STATUS_COLOR = {
  [REQ_MERGED]: '#7c3aed',
  开发中: '#1d4ed8',
  已交付: '#0f8f68',
  开启: '#0ea5e9',
  挂起: '#d97706',
  关闭: '#94a3b8',
  待开始: '#93a9c8',
  完成: '#0d9488',
};
const STATUS_COLOR_FALLBACK = ['#1d4ed8', '#0d9488', '#d97706', '#7c3aed', '#be185d', '#0ea5e9', '#64748b', '#0f8f68'];

function statusChartOf(statusDist = {}) {
  const groups = STATUS_MODULES.map(({ key, label }) => {
    const rows = statusDist[key] || [];
    let items;
    if (key === 'requirements') {
      const merged = rows.filter((x) => !REQ_KEEP.includes(x.name)).reduce((a, x) => a + (x.value || 0), 0);
      items = [
        { name: REQ_MERGED, value: merged },
        { name: '开发中', value: rows.find((x) => x.name === '开发中')?.value || 0 },
        { name: '已交付', value: rows.find((x) => x.name === '已交付')?.value || 0 },
      ];
    } else {
      const order = STATUS_ORDER[key] || [];
      const rank = (n) => { const i = order.indexOf(n); return i < 0 ? 99 : i; };
      items = rows.map((x) => ({ name: x.name, value: x.value || 0 }))
        .sort((a, b) => rank(a.name) - rank(b.name) || b.value - a.value);
    }
    return { key, label, items: items.filter((i) => i.value > 0), total: items.reduce((a, i) => a + i.value, 0) };
  }).filter((g) => g.total > 0);

  const names = [...new Set(groups.flatMap((g) => g.items.map((i) => i.name)))];
  let fi = 0;
  const colorOf = {};
  names.forEach((n) => { colorOf[n] = STATUS_COLOR[n] || STATUS_COLOR_FALLBACK[fi++ % STATUS_COLOR_FALLBACK.length]; });
  groups.forEach((g) => g.items.forEach((i) => { i.color = colorOf[i.name]; }));

  return {
    categories: groups.map((g) => g.label),
    groups,
    series: names.map((n) => ({ name: n, color: colorOf[n], values: groups.map((g) => g.items.find((i) => i.name === n)?.value || 0) })),
  };
}

/** 周报图表：与项目大盘同源（模块卡 / 告警卡 / 状态分布 / 优先级 / 风险），不含人员工作量 */
function reportCharts(report) {
  const s = report.snapshot || {};
  const m = s.metrics || {};
  const mod = (key, label, subs) => ({
    key,
    label,
    total: m[key]?.total || 0,
    completion: m[key]?.completion || 0,
    subs,
  });
  const modules = [
    mod('requirements', '关键需求', [
      ['已交付', m.requirements?.delivered || 0],
      ['关闭', m.requirements?.closed || 0],
      ['P0/P1', m.requirements?.p0p1 || 0],
    ]),
    mod('transactions', '事务跟踪', [
      ['关闭', m.transactions?.done || 0],
      ['挂起', m.transactions?.suspended || 0],
      ['超期', m.transactions?.overdue || 0],
    ]),
    mod('issues', '问题列表', [
      ['关闭', m.issues?.done || 0],
      ['高风险', m.issues?.highRisk || 0],
      ['超期', m.issues?.overdue || 0],
    ]),
    mod('improvements', '回溯改进', [
      ['完成', m.improvements?.done || 0],
      ['未完成', m.improvements?.unfinished || 0],
      ['超期', m.improvements?.overdue || 0],
    ]),
  ];

  const statusChart = statusChartOf(s.statusDist || {});

  return {
    modules,
    alerts: s.alerts || { soon: 0, overdue: 0, highRisk: 0, suspended: 0 },
    soonDays: s.soonDays ?? 7,
    statusChart,
    priority: (s.priorityDist || []).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    riskDist: ['高', '中', '低']
      .map((n) => ({ name: n, value: (s.riskDist || []).find((x) => x.name === n)?.value || 0 }))
      .filter((x) => x.value > 0),
  };
}

/**
 * 周报板块清单：前端编辑页、PDF、Excel 共用同一份顺序与标题，
 * 保证「改一次顺序 / 隐藏一个板块」在三处呈现里完全一致。
 */
const REPORT_SECTIONS = [
  { key: 'goal', title: '项目目标' },
  { key: 'summary', title: '一句话进展' },
  { key: 'timeline', title: '关键事件' },
  { key: 'charts', title: '数据图表' },
  { key: 'risks', title: '关键风险' },
  { key: 'details', title: '其他详细事项' },
  { key: 'next', title: '下周工作安排' },
  { key: 'matrix', title: '项目人员矩阵' },
];
const REPORT_SECTION_KEYS = REPORT_SECTIONS.map((s) => s.key);
const REPORT_SECTION_TITLE = Object.fromEntries(REPORT_SECTIONS.map((s) => [s.key, s.title]));

/** 可编辑的文字段落（其余板块为统计结果，只读） */
const REPORT_TEXT_KEYS = ['goal', 'summary', 'riskLine', 'risks', 'next'];

function defaultLayout(report) {
  return {
    order: REPORT_SECTION_KEYS.slice(),
    hidden: [],
    texts: {
      goal: report.goal || '',
      summary: report.manual?.summary || '',
      riskLine: report.riskSentence || '',
      risks: report.manual?.risks || '',
      next: report.manual?.next || '',
    },
  };
}

/** 兼容旧周报（无 layout_json）与前端脏数据：只接受已知板块，缺失的按默认顺序补回 */
function normalizeLayout(raw, report) {
  const base = defaultLayout(report);
  if (!raw || typeof raw !== 'object') return base;
  const order = Array.isArray(raw.order) ? raw.order.filter((k) => REPORT_SECTION_KEYS.includes(k)) : [];
  for (const k of REPORT_SECTION_KEYS) if (!order.includes(k)) order.push(k);
  const hidden = Array.isArray(raw.hidden) ? raw.hidden.filter((k) => REPORT_SECTION_KEYS.includes(k)) : [];
  const texts = {};
  for (const k of REPORT_TEXT_KEYS) {
    const v = raw.texts && raw.texts[k];
    texts[k] = typeof v === 'string' ? v.slice(0, 4000) : base.texts[k];
  }
  return { order, hidden, texts };
}

/** 把版式里的文字回写到周报对象，导出与预览都只读 report.manual / report.goal */
function applyLayout(report, raw) {
  const layout = normalizeLayout(raw, report);
  report.layout = layout;
  report.goal = layout.texts.goal;
  report.manual = {
    ...(report.manual || {}),
    summary: layout.texts.summary,
    risks: layout.texts.risks,
    next: layout.texts.next,
  };
  // 一句话风险允许单独编辑；留空时按最新的风险说明重新生成
  report.riskSentence = String(layout.texts.riskLine || '').trim() || riskSentence(report);
  return report;
}

/** 生成「一句话风险」：人工填写优先取首句，否则用统计口径拼一句 */
function riskSentence(report) {
  const manual = String(report.manual?.risks || '').trim();
  if (manual) return manual.split(/[\n。；]/).map((x) => x.trim()).filter(Boolean)[0] || manual;
  const { overdueTotal, highRisk, items } = report.risks;
  const suspended = report.issues?.suspended || 0;
  const delayed = (report.timeline?.tracks || [])
    .flatMap((t) => t.items || [])
    .filter((m) => m.status === 'delay').length;
  if (!overdueTotal && !highRisk && !suspended && !delayed) return '本期无超期事项与未闭环高风险问题，整体风险可控。';
  const mods = [...new Set(items.map((i) => i.module))];
  const parts = [];
  if (delayed) parts.push(`${delayed} 个关键节点延期`);
  if (overdueTotal) parts.push(`${overdueTotal} 项超期事项`);
  if (highRisk) parts.push(`${highRisk} 项未关闭高风险问题`);
  if (suspended) parts.push(`${suspended} 项挂起事项`);
  return `当前存在${parts.join('、')}${mods.length ? `，主要集中在${mods.slice(0, 3).join('、')}` : ''}。`;
}

/**
 * 关键风险概述：按「是否真的影响交付」挑出关键项，最多 5 条，不凑数。
 * 排序：时间轴节点延期 / 高风险 > 超期事项（P0/P1 与超期天数加权）> 未闭环高风险问题。
 * 即先讲「什么在拖进度」，再讲「哪些问题还悬着」；完整清单仍保留在 risks.items，
 * 周报「其他详细事项」开头会展开明细表。
 */
function riskSummary(report, limit = 5) {
  const todayStr = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const daysOf = (iso) => {
    const d = String(iso || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return 0;
    return Math.max(0, Math.round((Date.parse(todayStr) - Date.parse(d)) / 86400000));
  };
  const seen = new Set();
  const rows = [];
  const push = (item) => {
    const title = String(item.title || '').trim();
    if (!title || seen.has(title)) return;
    seen.add(title);
    rows.push(item);
  };

  // 1) 时间轴上的延期 / 高风险节点：直接影响交付节点，排在最前
  const nodes = [];
  for (const t of report.timeline?.tracks || []) {
    for (const m of t.items || []) {
      if (m.status !== 'delay' && m.status !== 'risk') continue;
      nodes.push({ ...m, track: t.track });
    }
  }
  nodes.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'delay' ? -1 : 1;
    if (!!b.is_key !== !!a.is_key) return b.is_key ? 1 : -1;
    return daysOf(b.happen_date) - daysOf(a.happen_date);
  });
  for (const n of nodes) {
    const days = Math.max(1, daysOf(n.happen_date));
    const track = n.track ? ` · ${n.track}` : '';
    push({
      level: n.status === 'risk' ? 'risk' : 'delay',
      module: '关键节点',
      title: n.title,
      owner: String(n.owner_name || '').trim(),
      days,
      note: n.status === 'risk' ? `高风险节点${track}` : `已延期 ${days} 天${track}`,
      text: n.status === 'risk' ? `节点「${n.title}」存在高风险${track ? `（${n.track}）` : ''}` : `节点「${n.title}」已延期 ${days} 天${track ? `（${n.track}）` : ''}`,
      rank: 100 + (n.is_key ? 30 : 0) + Math.min(days, 30),
    });
  }

  // 2) 未闭环高风险问题
  for (const i of report.issues?.highRisk || []) {
    const owner = String(i.owner_name || i.owner || '').trim();
    const days = daysOf(i.plan_date);
    push({
      level: 'high',
      module: '问题',
      title: i.title,
      owner,
      days,
      note: `高风险未闭环${owner ? ` · ${owner}` : ''}`,
      text: `「${i.title}」高风险未闭环${owner ? `（${owner}）` : ''}`,
      rank: 45 + Math.min(days, 20),
    });
  }

  // 3) 其他超期事项：P0/P1 与超期越久越靠前
  for (const i of report.risks?.items || []) {
    const owner = String(i.owner || '').trim();
    const days = daysOf(i.plan_date);
    const urgent = i.priority === 'P0' ? 12 : i.priority === 'P1' ? 7 : 0;
    push({
      level: 'overdue',
      module: i.module || '事项',
      title: i.title,
      owner,
      days,
      note: `超期 ${days} 天 · ${i.module || '事项'}${owner ? ` · ${owner}` : ''}`,
      text: `「${i.title}」超期 ${days} 天（${i.module || '事项'}${owner ? ` · ${owner}` : ''}）`,
      rank: 60 + urgent + Math.min(days, 30),
    });
  }

  rows.sort((a, b) => b.rank - a.rank);
  const shown = rows.slice(0, limit);
  return { items: shown, total: rows.length, rest: Math.max(0, rows.length - shown.length) };
}

function inRange(iso, startISO, endISO) {
  return !!iso && iso >= startISO && iso < endISO;
}

function buildWeeklyReport(projectId, startDate, endDate, manual = {}) {
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
  const { startISO, endISO } = beijingRange(startDate, endDate);
  const settings = db.prepare('SELECT soon_days FROM project_settings WHERE project_id = ?').get(projectId);
  const soonDays = settings?.soon_days ?? 7;
  const now = new Date();
  const tbl = (m) => db.prepare(`SELECT * FROM ${m} WHERE project_id = ? AND deleted_at IS NULL`).all(projectId);
  const requirements = tbl('requirements');
  const transactions = tbl('transactions');
  const issues = tbl('issues');
  const improvements = tbl('improvements');
  const trainings = tbl('trainings');

  const statusChanged = (module, statuses) => {
    const ph = statuses.map(() => '?').join(',');
    return db.prepare(`SELECT DISTINCT record_id FROM business_histories WHERE project_id=? AND module=?
      AND field='status' AND new_value IN (${ph}) AND created_at>=? AND created_at<?`)
      .all(projectId, module, ...statuses, startISO, endISO).map((r) => r.record_id);
  };
  const doneReqIds = new Set(statusChanged('requirements', DONE_STATUS.requirements));
  const doneTxnIds = new Set(statusChanged('transactions', ['关闭']));
  const doneIssueIds = new Set(statusChanged('issues', ['关闭']));
  const doneImpIds = new Set(statusChanged('improvements', ['关闭']));

  const newReq = requirements.filter((r) => inRange(r.created_at, startISO, endISO));
  const newTxn = transactions.filter((r) => inRange(r.created_at, startISO, endISO));
  const newIssue = issues.filter((r) => inRange(r.created_at, startISO, endISO));
  const newImp = improvements.filter((r) => inRange(r.created_at, startISO, endISO));
  const changedReqIds = new Set(requirements.filter((r) => statusChanged('requirements', ['需求澄清', '方案分析', '待提交JDC', '待RAT评审', 'RAT已接纳', '开发中', '已交付', '关闭']).includes(r.id)).map((r) => r.id));

  const progressCount = db.prepare(`SELECT COUNT(*) c FROM requirement_progress WHERE project_id=? AND created_at>=? AND created_at<?`)
    .get(projectId, startISO, endISO).c;
  const txnProgressCount = db.prepare(`SELECT COUNT(*) c FROM transaction_progress WHERE project_id=? AND created_at>=? AND created_at<?`)
    .get(projectId, startISO, endISO).c;

  const overdueOf = (module, rows) => rows.filter((r) => alertInfo(module, r, soonDays, now).level === 'overdue');
  const unfinishedOf = (module, rows) => rows.filter((r) => !isDone(module, r.status));

  const nextWeekStart = new Date(`${endDate}T00:00:00+08:00`);
  nextWeekStart.setDate(nextWeekStart.getDate() + 1);
  const nextWeekEnd = new Date(nextWeekStart.getTime() + 7 * 86400000);
  const nwStartISO = nextWeekStart.toISOString();
  const nwEndISO = nextWeekEnd.toISOString();
  const planNextWeek = (rows, field = 'plan_date') => rows.filter((r) => r[field] && r[field] >= nwStartISO && r[field] < nwEndISO);

  const workload = workloadRows(projectId, 'primary');
  void workload; // 周报不再呈现人员工作量，此处保留调用仅为兼容旧报表 JSON 结构

  const projectPlan = projectplan.projectPlan(projectId);
  // 图表区直接复用大盘口径，保证周报里的图与项目总览看到的是同一份数据
  const board = dashboard(projectId);

  const report = {
    project: { id: project.id, name: project.name, code: project.code, owner_name: project.owner_name },
    period: { start: startDate, end: endDate },
    generatedAt: new Date().toISOString(),
    manual,
    goal: projectPlan.goal,
    goal_updated_at: projectPlan.goal_updated_at,
    milestones: projectPlan.milestones,
    timeline: projectPlan.timeline,
    memberMatrix: memberMatrix(projectId, projectPlan.roles),
    snapshot: {
      metrics: board.metrics,
      alerts: board.alerts,
      statusDist: board.statusDist,
      priorityDist: board.priorityDist,
      riskDist: board.riskDist,
      soonDays: board.soonDays,
    },
    overall: {
      newReq: newReq.length,
      doneReq: requirements.filter((r) => doneReqIds.has(r.id)).length,
      unfinishedReq: unfinishedOf('requirements', requirements).length,
      newTxn: newTxn.length,
      closedTxn: transactions.filter((r) => doneTxnIds.has(r.id)).length,
      newIssue: newIssue.length,
      closedIssue: issues.filter((r) => doneIssueIds.has(r.id)).length,
      doneImp: improvements.filter((r) => doneImpIds.has(r.id)).length,
      newImp: newImp.length,
    },
    requirements: {
      newList: newReq.map((r) => ({ title: r.title, priority: r.priority, status: r.status, owner_name: r.owner_name, plan_date: r.plan_date, actual_date: r.actual_date, landing_version: r.landing_version })),
      changedCount: changedReqIds.size,
      progressCount,
      delivered: requirements.filter((r) => doneReqIds.has(r.id)).map((r) => ({ title: r.title, owner_name: r.owner_name, plan_date: r.plan_date })),
      overdue: overdueOf('requirements', requirements).map((r) => ({ title: r.title, owner_name: r.owner_name, plan_date: r.plan_date, status: r.status })),
    },
    transactions: {
      newList: newTxn.map((r) => ({ title: r.title, priority: r.priority, owner_name: r.lab_owner_name || r.site_tracker_name, plan_date: r.plan_date })),
      progressCount: txnProgressCount,
      closed: transactions.filter((r) => doneTxnIds.has(r.id)).map((r) => ({ title: r.title, owner_name: r.lab_owner_name })),
      overdue: overdueOf('transactions', transactions).map((r) => ({ title: r.title, owner_name: r.lab_owner_name || r.site_tracker_name, plan_date: r.plan_date })),
    },
    issues: {
      newField: newIssue.filter((r) => r.category === 'field').length,
      newLab: newIssue.filter((r) => r.category === 'lab').length,
      closed: issues.filter((r) => doneIssueIds.has(r.id)).length,
      highRisk: issues.filter((r) => r.risk === '高' && r.status !== '关闭').map((r) => ({ title: r.title, owner_name: r.owner_name, customer: r.customer, plan_date: r.plan_date })),
      suspended: issues.filter((r) => r.status === '挂起').length,
      overdue: overdueOf('issues', issues).map((r) => ({ title: r.title, owner_name: r.owner_name, plan_date: r.plan_date, risk: r.risk })),
    },
    improvements: {
      newCount: newImp.length,
      doneCount: improvements.filter((r) => doneImpIds.has(r.id)).length,
      unfinished: unfinishedOf('improvements', improvements).length,
      unfinishedList: unfinishedOf('improvements', improvements).map((r) => ({ title: r.title, owner_name: r.owner_name, plan_date: r.plan_date })),
      overdue: overdueOf('improvements', improvements).map((r) => ({ title: r.title, owner_name: r.owner_name, plan_date: r.plan_date })),
    },
    trainings: {
      planned: trainings.filter((r) => inRange(r.train_time, startISO, endISO)).map((r) => ({ title: r.title, trainer_name: r.trainer_name, train_time: r.train_time, status: r.status })),
      completed: trainings.filter((r) => r.status === '完成' && inRange(r.updated_at, startISO, endISO)).map((r) => ({ title: r.title, trainer_name: r.trainer_name, train_time: r.train_time, material_url: r.material_url, video_url: r.video_url })),
    },
    risks: {
      overdueTotal: overdueOf('requirements', requirements).length + overdueOf('transactions', transactions).length
        + overdueOf('issues', issues).length + overdueOf('improvements', improvements).length,
      highRisk: issues.filter((r) => r.risk === '高' && r.status !== '关闭').length,
      items: [
        ...overdueOf('requirements', requirements).map((r) => ({ module: '关键需求', title: r.title, owner: r.owner_name, plan_date: r.plan_date, priority: r.priority })),
        ...overdueOf('transactions', transactions).map((r) => ({ module: '事务跟踪', title: r.title, owner: r.lab_owner_name || r.site_tracker_name, plan_date: r.plan_date, priority: r.priority })),
        ...overdueOf('issues', issues).map((r) => ({ module: '问题', title: r.title, owner: r.owner_name, plan_date: r.plan_date, priority: 'P1' })),
        ...overdueOf('improvements', improvements).map((r) => ({ module: '回溯改进', title: r.title, owner: r.owner_name, plan_date: r.plan_date, priority: 'P2' })),
      ],
    },
    workload: workload.rows.map((r) => ({ name: r.name, weekNew: r.weekNew, weekDone: r.weekDone, unfinished: r.unfinished, overdue: r.overdue })),
    nextWeek: {
      requirements: planNextWeek(requirements).map((r) => ({ title: r.title, owner_name: r.owner_name, plan_date: r.plan_date })),
      transactions: planNextWeek(transactions).map((r) => ({ title: r.title, owner_name: r.lab_owner_name || r.site_tracker_name, plan_date: r.plan_date })),
      improvements: planNextWeek(improvements).map((r) => ({ title: r.title, owner_name: r.owner_name, plan_date: r.plan_date })),
    },
  };
  report.riskSentence = riskSentence(report);
  report.risks.summary = riskSummary(report);
  report.charts = reportCharts(report);
  report.layout = defaultLayout(report);
  return report;
}

module.exports = {
  dashboard, workloadRows, buildWeeklyReport, trendWeeks, DONE_STATUS, pct, beijingRange, memberMatrix,
  reportCharts, statusChartOf, riskSentence, riskSummary, REPORT_SECTIONS, REPORT_SECTION_KEYS, REPORT_SECTION_TITLE,
  defaultLayout, normalizeLayout, applyLayout,
};
