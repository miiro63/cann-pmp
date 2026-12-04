'use strict';
/**
 * 项目「目标 / 关键事件（时间轴） / 项目角色」三块轻量配置的读写。
 * 数据量小、结构简单，集中在这里便于大盘、周报、导出复用到同一份口径。
 */
const { db, nowISO, uid } = require('../db');

const DEFAULT_ROLES = [
  { name: '项目经理', is_lead: 1 },
  { name: '技术负责人', is_lead: 1 },
  { name: '需求分析', is_lead: 0 },
  { name: '开发', is_lead: 0 },
  { name: '测试', is_lead: 0 },
];

// 节点状态：plan 计划中 / doing 进行中 / done 已完成 / risk 高风险 / delay 已延期（日期已过未完成时自动降级）
const MILESTONE_STATUS = ['planned', 'doing', 'done', 'risk', 'delay'];
const STATUS_LABEL = { planned: '计划中', doing: '进行中', done: '已完成', risk: '高风险', delay: '已延期' };
/** 未指定子项目时归入这条默认轨道，保证时间轴永远有唯一主线 */
const DEFAULT_TRACK = '项目主线';

function today() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function getGoal(projectId) {
  const row = db.prepare('SELECT goal, goal_updated_at FROM projects WHERE id = ?').get(projectId);
  return { goal: row?.goal || '', updated_at: row?.goal_updated_at || null };
}

function setGoal(projectId, goal) {
  db.prepare('UPDATE projects SET goal = ?, goal_updated_at = ?, updated_at = ? WHERE id = ?')
    .run(String(goal || '').trim(), nowISO(), nowISO(), projectId);
  return getGoal(projectId);
}

function listMilestones(projectId) {
  const rows = db.prepare(`SELECT * FROM project_milestones WHERE project_id = ?
    ORDER BY happen_date ASC, sort_order ASC, created_at ASC`).all(projectId);
  const now = today();
  return rows.map((r) => {
    // 展示态：计划中但日期已过 → 视为延期，避免大盘出现「计划中」的历史节点。
    // 进行中 / 高风险由维护人显式指定，日期过了也不改写，保留其本意。
    const status = r.status === 'planned' && r.happen_date < now ? 'delay' : r.status;
    return {
      ...r,
      track: r.track || DEFAULT_TRACK,
      status,
      status_label: STATUS_LABEL[status] || status,
      is_key: r.is_key ? 1 : 0,
      is_past: r.happen_date < now,
    };
  });
}

/**
 * 按「关键子项目（轨道）」把节点分组，供大盘与周报画多行横向时间轴。
 * 每组附带该轨自身的起止日期，用于计算点的横向比例位置。
 */
function timelineTracks(projectId) {
  const list = listMilestones(projectId);
  const order = [];
  const map = new Map();
  for (const item of list) {
    const key = item.track;
    if (!map.has(key)) {
      map.set(key, { track: key, items: [] });
      order.push(key);
    }
    map.get(key).items.push(item);
  }
  const tracks = order.map((key) => {
    const items = map.get(key).items
      .slice()
      .sort((a, b) => String(a.happen_date).localeCompare(String(b.happen_date)) || a.sort_order - b.sort_order);
    return {
      track: key,
      items,
      start_date: items[0]?.happen_date || null,
      end_date: items[items.length - 1]?.happen_date || null,
      done: items.filter((i) => i.status === 'done').length,
      doing: items.filter((i) => i.status === 'doing').length,
      risk: items.filter((i) => i.status === 'risk').length,
      delay: items.filter((i) => i.status === 'delay').length,
      key: items.filter((i) => i.is_key).length,
    };
  });
  const all = list.map((i) => i.happen_date).sort();
  return {
    tracks,
    total: list.length,
    start_date: all[0] || null,
    end_date: all[all.length - 1] || null,
  };
}

function normalizeDate(value) {
  if (!value) return null;
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function createMilestone(projectId, data, user) {
  const title = String(data.title || '').trim();
  if (!title) return { error: '节点名称不能为空' };
  if (title.length > 80) return { error: '节点名称不能超过 80 字' };
  const happen = normalizeDate(data.happen_date);
  if (!happen) return { error: '请选择节点日期' };
  const status = MILESTONE_STATUS.includes(data.status) ? data.status : 'planned';
  const track = String(data.track || '').trim().slice(0, 40) || null;
  const isKey = data.is_key ? 1 : 0;
  const id = uid();
  const ts = nowISO();
  const maxOrder = db.prepare('SELECT COALESCE(MAX(sort_order),0) m FROM project_milestones WHERE project_id=?').get(projectId).m;
  db.prepare(`INSERT INTO project_milestones (id,project_id,track,title,happen_date,status,owner_name,owner_emp_no,note,is_key,sort_order,created_by,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, projectId, track, title, happen, status,
    String(data.owner_name || '').trim() || null, String(data.owner_emp_no || '').trim() || null,
    String(data.note || '').trim().slice(0, 300) || null, isKey, maxOrder + 10, user?.id || null, ts, ts
  );
  return { milestone: db.prepare('SELECT * FROM project_milestones WHERE id=?').get(id) };
}

function updateMilestone(projectId, milestoneId, data) {
  const row = db.prepare('SELECT * FROM project_milestones WHERE id=? AND project_id=?').get(milestoneId, projectId);
  if (!row) return { error: '节点不存在', notFound: true };
  const sets = [];
  const params = [];
  if ('title' in data) {
    const title = String(data.title || '').trim();
    if (!title) return { error: '节点名称不能为空' };
    sets.push('title = ?'); params.push(title.slice(0, 80));
  }
  if ('happen_date' in data) {
    const happen = normalizeDate(data.happen_date);
    if (!happen) return { error: '请选择节点日期' };
    sets.push('happen_date = ?'); params.push(happen);
  }
  if ('status' in data) {
    const status = MILESTONE_STATUS.includes(data.status) ? data.status : 'planned';
    sets.push('status = ?'); params.push(status);
  }
  if ('track' in data) {
    sets.push('track = ?');
    params.push(String(data.track || '').trim().slice(0, 40) || null);
  }
  if ('is_key' in data) {
    sets.push('is_key = ?');
    params.push(data.is_key ? 1 : 0);
  }
  for (const [key, limit] of [['owner_name', 32], ['owner_emp_no', 32], ['note', 300]]) {
    if (key in data) { sets.push(`${key} = ?`); params.push(String(data[key] || '').trim().slice(0, limit) || null); }
  }
  if (!sets.length) return { error: '没有可修改的字段' };
  sets.push('updated_at = ?'); params.push(nowISO());
  db.prepare(`UPDATE project_milestones SET ${sets.join(', ')} WHERE id = ?`).run(...params, milestoneId);
  return { milestone: db.prepare('SELECT * FROM project_milestones WHERE id=?').get(milestoneId) };
}

function deleteMilestone(projectId, milestoneId) {
  const row = db.prepare('SELECT id FROM project_milestones WHERE id=? AND project_id=?').get(milestoneId, projectId);
  if (!row) return { error: '节点不存在', notFound: true };
  db.prepare('DELETE FROM project_milestones WHERE id=?').run(milestoneId);
  return { ok: true };
}

// ---------- 项目人员名册（姓名 / 工号 / 角色，不是系统账号） ----------
const PERSON_ROLES = ['项目经理', '技术负责人', '需求分析', '开发', '测试', '测试经理', '解决方案', '质量', '其他'];

function listPeople(projectId) {
  return db.prepare(`SELECT p.*, u.username AS linked_username
    FROM project_people p LEFT JOIN users u ON u.id = p.user_id
    WHERE p.project_id=? ORDER BY p.sort_order ASC, p.name ASC`).all(projectId);
}

/** 按工号取项目人员（导入与人员下拉共用） */
function personByEmp(projectId, empNo) {
  const emp = String(empNo || '').trim();
  if (!emp) return null;
  return db.prepare('SELECT * FROM project_people WHERE project_id=? AND emp_no=?').get(projectId, emp);
}

/** 新增或更新（按工号唯一）一个项目人员，返回 { person, created } */
function upsertPerson(projectId, { name, emp_no, role_label }, sortOrder = 0) {
  const emp = String(emp_no || '').trim();
  const nm = String(name || '').trim();
  if (!emp) return { error: '工号不能为空' };
  if (!nm) return { error: '姓名不能为空' };
  const ts = nowISO();
  const user = db.prepare("SELECT id, name FROM users WHERE emp_no=? AND status='active'").get(emp);
  const exist = db.prepare('SELECT * FROM project_people WHERE project_id=? AND emp_no=?').get(projectId, emp);
  const role = String(role_label || '').trim().slice(0, 24) || null;
  if (exist) {
    db.prepare('UPDATE project_people SET name=?, role_label=?, user_id=?, updated_at=? WHERE id=?')
      .run(nm, role || exist.role_label, user?.id || exist.user_id || null, ts, exist.id);
    // 若名册里改的正是系统用户名，同步回 users，保持两处显示一致
    if (user && user.name !== nm) db.prepare('UPDATE users SET name=? WHERE id=?').run(nm, user.id);
    return { person: db.prepare('SELECT * FROM project_people WHERE id=?').get(exist.id), created: false };
  }
  const id = uid();
  db.prepare(`INSERT INTO project_people (id,project_id,name,emp_no,role_label,user_id,sort_order,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(id, projectId, nm, emp, role, user?.id || null, sortOrder, ts, ts);
  return { person: db.prepare('SELECT * FROM project_people WHERE id=?').get(id), created: true };
}

function updatePerson(projectId, personId, patch) {
  const row = db.prepare('SELECT * FROM project_people WHERE id=? AND project_id=?').get(personId, projectId);
  if (!row) return { error: '人员不存在', notFound: true };
  const name = String(patch?.name ?? row.name).trim().slice(0, 32);
  const role = String(patch?.role_label ?? row.role_label ?? '').trim().slice(0, 24) || null;
  if (!name) return { error: '姓名不能为空' };
  db.prepare('UPDATE project_people SET name=?, role_label=?, updated_at=? WHERE id=?').run(name, role, nowISO(), personId);
  return { person: db.prepare('SELECT * FROM project_people WHERE id=?').get(personId) };
}

function deletePerson(projectId, personId) {
  const row = db.prepare('SELECT * FROM project_people WHERE id=? AND project_id=?').get(personId, projectId);
  if (!row) return { error: '人员不存在', notFound: true };
  db.prepare('DELETE FROM project_people WHERE id=?').run(personId);
  return { ok: true, removed: row };
}

/** 首次进入人员页时，把系统账号里的项目成员铺入名册，避免一上来空表 */
function seedPeopleFromMembers(projectId) {
  const count = db.prepare('SELECT COUNT(*) c FROM project_people WHERE project_id=?').get(projectId).c;
  if (count) return listPeople(projectId);
  const members = db.prepare(`SELECT m.role_label, u.name, u.emp_no, u.id AS user_id
    FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=? ORDER BY m.role_in_project DESC, u.name`).all(projectId);
  const project = db.prepare('SELECT owner_name FROM projects WHERE id=?').get(projectId);
  const ts = nowISO();
  let i = 0;
  for (const m of members) {
    i += 1;
    const role = m.role_label || (project?.owner_name === m.name ? '项目经理' : '开发');
    db.prepare(`INSERT OR IGNORE INTO project_people (id,project_id,name,emp_no,role_label,user_id,sort_order,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(uid(), projectId, m.name, m.emp_no, role, m.user_id, i * 10, ts, ts);
  }
  return listPeople(projectId);
}

// ---------- 业务 Tab 配置（需求 / 事务 / 问题 三个场景的数据类型） ----------
/** 场景 → 该场景下的默认 Tab；问题沿用原有的现场 / 实验室两条 */
const TAB_DEFAULTS = {
  issues: ['现场问题', '实验室问题'],
  requirements: [],
  transactions: [],
};
const TAB_SCENES = Object.keys(TAB_DEFAULTS);
/** 问题分类的历史取值（field/lab）到 Tab 名称的映射，仅用于一次性迁移 */
const LEGACY_ISSUE_CATEGORY = { field: '现场问题', lab: '实验室问题' };

function listTabs(projectId, module) {
  return db.prepare('SELECT * FROM module_tabs WHERE project_id=? AND module=? ORDER BY sort_order ASC, name ASC').all(projectId, module);
}

function ensureTabs(projectId, module) {
  const existing = listTabs(projectId, module);
  if (existing.length) return existing;
  const defaults = TAB_DEFAULTS[module] || [];
  if (!defaults.length) return existing;
  const ts = nowISO();
  defaults.forEach((name, i) => {
    db.prepare('INSERT OR IGNORE INTO module_tabs (id,project_id,module,name,sort_order,created_at) VALUES (?,?,?,?,?,?)')
      .run(uid(), projectId, module, name, (i + 1) * 10, ts);
  });
  // 问题模块：历史数据按 category 归到对应 Tab
  if (module === 'issues') {
    for (const [cat, name] of Object.entries(LEGACY_ISSUE_CATEGORY)) {
      db.prepare(`UPDATE issues SET data_type=? WHERE project_id=? AND data_type IS NULL AND category=?`).run(name, projectId, cat);
    }
  }
  return listTabs(projectId, module);
}

/** 整体替换某个场景的 Tab 列表，返回 { tabs, errors, removed } */
function replaceTabs(projectId, module, names) {
  if (!TAB_SCENES.includes(module)) return { errors: ['该模块不支持配置 Tab'] };
  const clean = [];
  for (const raw of names || []) {
    const name = String(raw || '').trim().slice(0, 24);
    if (!name) continue;
    if (clean.includes(name)) continue;
    clean.push(name);
  }
  if (clean.length > 12) return { errors: ['每个场景最多 12 个 Tab'] };
  const current = listTabs(projectId, module);
  const removed = current.filter((t) => !clean.includes(t.name));
  // 仍有数据挂着的 Tab 不允许直接删除，避免记录变成孤儿数据
  for (const t of removed) {
    const c = db.prepare(`SELECT COUNT(*) c FROM ${module} WHERE project_id=? AND data_type=? AND deleted_at IS NULL`).get(projectId, t.name).c;
    if (c > 0) return { errors: [`Tab「${t.name}」下还有 ${c} 条数据，请先迁移或清空后再删除`] };
  }
  const ts = nowISO();
  for (const t of removed) db.prepare('DELETE FROM module_tabs WHERE id=?').run(t.id);
  clean.forEach((name, i) => {
    const exist = current.find((t) => t.name === name);
    if (exist) db.prepare('UPDATE module_tabs SET sort_order=? WHERE id=?').run((i + 1) * 10, exist.id);
    else db.prepare('INSERT OR IGNORE INTO module_tabs (id,project_id,module,name,sort_order,created_at) VALUES (?,?,?,?,?,?)').run(uid(), projectId, module, name, (i + 1) * 10, ts);
  });
  return { tabs: listTabs(projectId, module), removed };
}

/** 记录归档到哪个 Tab；未设置且有默认 Tab 时落到第一个 */
function defaultTabName(projectId, module) {
  const tabs = ensureTabs(projectId, module);
  return tabs.length ? tabs[0].name : null;
}

function listRoles(projectId) {
  return db.prepare('SELECT * FROM project_roles WHERE project_id=? ORDER BY sort_order ASC, name ASC').all(projectId);
}

/** 首次进入角色配置时把默认角色写入项目，保证下拉框永远有内容可选 */
function ensureRoles(projectId) {
  const existing = listRoles(projectId);
  if (existing.length) return existing;
  const ts = nowISO();
  DEFAULT_ROLES.forEach((r, i) => {
    db.prepare('INSERT OR IGNORE INTO project_roles (id,project_id,name,is_lead,sort_order,created_at) VALUES (?,?,?,?,?,?)')
      .run(uid(), projectId, r.name, r.is_lead, (i + 1) * 10, ts);
  });
  return listRoles(projectId);
}

function replaceRoles(projectId, names, keepNames = []) {
  const ts = nowISO();
  const clean = [];
  for (const raw of names) {
    const name = String(raw || '').trim().slice(0, 24);
    if (!name) continue;
    if (!clean.includes(name)) clean.push(name);
  }
  // 已删除的角色如果仍有成员在用，保留下来，避免成员角色变成悬空值
  for (const keep of keepNames) {
    if (keep && !clean.includes(keep)) clean.push(keep);
  }
  const current = listRoles(projectId);
  for (const r of current) {
    if (!clean.includes(r.name)) db.prepare('DELETE FROM project_roles WHERE id=?').run(r.id);
  }
  clean.forEach((name, i) => {
    const exist = current.find((r) => r.name === name);
    if (exist) db.prepare('UPDATE project_roles SET sort_order=? WHERE id=?').run((i + 1) * 10, exist.id);
    else db.prepare('INSERT OR IGNORE INTO project_roles (id,project_id,name,is_lead,sort_order,created_at) VALUES (?,?,?,0,?,?)')
      .run(uid(), projectId, name, (i + 1) * 10, ts);
  });
  return listRoles(projectId);
}

/** 时间轴 + 目标 + 角色，供大盘、周报、导出统一取用 */
function projectPlan(projectId) {
  const project = db.prepare('SELECT id, code, name, description, goal, goal_updated_at, owner_name, start_date, end_date, status FROM projects WHERE id=?').get(projectId);
  return {
    goal: project?.goal || '',
    goal_updated_at: project?.goal_updated_at || null,
    start_date: project?.start_date || null,
    end_date: project?.end_date || null,
    roles: listRoles(projectId),
    people: listPeople(projectId),
    milestones: listMilestones(projectId),
    timeline: timelineTracks(projectId),
    tabs: {
      requirements: ensureTabs(projectId, 'requirements'),
      transactions: ensureTabs(projectId, 'transactions'),
      issues: ensureTabs(projectId, 'issues'),
    },
  };
}

module.exports = {
  STATUS_LABEL, MILESTONE_STATUS, DEFAULT_ROLES, DEFAULT_TRACK, PERSON_ROLES,
  getGoal, setGoal, listMilestones, timelineTracks, createMilestone, updateMilestone, deleteMilestone,
  listRoles, ensureRoles, replaceRoles,
  listPeople, personByEmp, upsertPerson, updatePerson, deletePerson, seedPeopleFromMembers,
  TAB_SCENES, TAB_DEFAULTS, listTabs, ensureTabs, replaceTabs, defaultTabName,
  projectPlan, today,
};
