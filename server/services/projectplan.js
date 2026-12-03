'use strict';
/**
 * 项目「目标 / 关键时间节点（时间轴） / 项目角色」三块轻量配置的读写。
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
    milestones: listMilestones(projectId),
    timeline: timelineTracks(projectId),
  };
}

module.exports = {
  STATUS_LABEL, MILESTONE_STATUS, DEFAULT_ROLES, DEFAULT_TRACK,
  getGoal, setGoal, listMilestones, timelineTracks, createMilestone, updateMilestone, deleteMilestone,
  listRoles, ensureRoles, replaceRoles, projectPlan, today,
};
