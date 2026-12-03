'use strict';
const express = require('express');
const { db, nowISO, uid } = require('../db');
const auth = require('../auth');
const { projectMiddleware, requireProjectAdmin, MODULES, getAccess } = require('../permissions');
const { sendNotification } = require('../services/notify');
const { scanProjectAlerts } = require('../services/alerts');

const router = express.Router();

const DEFAULT_RULES = ['assign', 'owner_change', 'progress', 'issue_new', 'status_change', 'due_soon', 'overdue', 'approval', 'permission', 'member', 'training'];

function initProjectSettings(projectId) {
  db.prepare(`INSERT OR IGNORE INTO project_settings (project_id,soon_days,remind_days,remind_repeat,notify_assignee,notify_submitter,notify_owner,notify_unfinished_only,updated_at)
    VALUES (?,7,'7,3,1,0',1,1,1,1,1,?)`).run(projectId, nowISO());
  for (const type of DEFAULT_RULES) {
    db.prepare('INSERT OR IGNORE INTO notification_rules (id,project_id,type,enabled,channels) VALUES (?,?,?,1,?)')
      .run(uid(), projectId, type, 'inapp');
  }
}

router.get('/', auth.requireAuth, (req, res) => {
  let projects;
  if (['super_admin', 'admin'].includes(req.user.role)) {
    // 超级管理员与管理员可查看全部项目（管理员无需被加入项目）
    projects = db.prepare('SELECT p.*, (SELECT COUNT(*) FROM project_members m WHERE m.project_id=p.id) member_count FROM projects p ORDER BY p.created_at ASC').all();
  } else {
    projects = db.prepare(`SELECT p.*, m.role_in_project, (SELECT COUNT(*) FROM project_members x WHERE x.project_id=p.id) member_count
      FROM projects p JOIN project_members m ON m.project_id=p.id WHERE m.user_id=? ORDER BY p.created_at ASC`).all(req.user.id);
  }
  res.json({ projects });
});

router.post('/', auth.requireAuth, auth.requireRole('super_admin'), (req, res) => {
  const { name, code, description, owner_emp_no, owner_name, start_date, end_date } = req.body || {};
  if (!name || String(name).trim().length < 2) return res.status(400).json({ error: '项目名称至少 2 个字符' });
  if (code) {
    const dup = db.prepare('SELECT id FROM projects WHERE code = ?').get(String(code).trim());
    if (dup) return res.status(409).json({ error: '项目编号已存在' });
  }
  const id = uid();
  const ts = nowISO();
  let ownerUser = null;
  let finalOwnerName = owner_name || req.user.name;
  let finalOwnerEmp = owner_emp_no || req.user.emp_no;
  if (owner_emp_no) {
    ownerUser = db.prepare("SELECT id, name, emp_no FROM users WHERE emp_no=? AND status='active'").get(owner_emp_no);
    if (ownerUser) { finalOwnerName = ownerUser.name; finalOwnerEmp = ownerUser.emp_no; }
  } else {
    ownerUser = { id: req.user.id, name: req.user.name, emp_no: req.user.emp_no };
  }
  db.prepare(`INSERT INTO projects (id,code,name,description,owner_id,owner_name,owner_emp_no,status,start_date,end_date,created_at,updated_at,created_by)
    VALUES (?,?,?,?,?,?,?,'active',?,?,?,?,?)`).run(
    id, code ? String(code).trim() : null, String(name).trim(), description || '', ownerUser?.id || null, finalOwnerName, finalOwnerEmp,
    start_date || null, end_date || null, ts, ts, req.user.id
  );
  initProjectSettings(id);
  if (ownerUser?.id) {
    db.prepare(`INSERT INTO project_members (id,project_id,user_id,role_in_project,perm_view,perm_create,perm_edit,perm_delete,perm_export,perm_workload,perm_dashboard,perm_report,perm_notify,perm_alert,created_at)
      VALUES (?,?,?,'admin',1,1,1,1,1,1,1,1,1,1,?)`).run(uid(), id, ownerUser.id, ts);
  }
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'project_create', project_id: id, module: 'projects', record_id: id, description: `创建项目「${name}」`, ip: req.ip });
  res.status(201).json({ project: db.prepare('SELECT * FROM projects WHERE id=?').get(id) });
});

router.get('/:projectId', auth.requireAuth, projectMiddleware, (req, res) => {
  res.json({ project: req.project, access: req.access });
});

router.patch('/:projectId', auth.requireAuth, projectMiddleware, (req, res) => {
  if (!req.access.isProjectAdmin) return res.status(403).json({ error: '需要项目管理员权限' });
  const allowed = ['name', 'code', 'description', 'start_date', 'end_date', 'owner_name', 'owner_emp_no'];
  const sets = [];
  const params = [];
  for (const f of allowed) {
    if (f in (req.body || {})) { sets.push(`${f} = ?`); params.push(req.body[f] === '' ? null : req.body[f]); }
  }
  if (!sets.length) return res.status(400).json({ error: '没有可修改的字段' });
  if (req.body.code) {
    const dup = db.prepare('SELECT id FROM projects WHERE code=? AND id<>?').get(req.body.code, req.project.id);
    if (dup) return res.status(409).json({ error: '项目编号已存在' });
  }
  sets.push('updated_at = ?'); params.push(nowISO());
  db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ?`).run(...params, req.project.id);
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'project_update', project_id: req.project.id, module: 'projects', record_id: req.project.id, description: `修改项目「${req.project.name}」基础信息`, before_data: { name: req.project.name }, ip: req.ip });
  res.json({ project: db.prepare('SELECT * FROM projects WHERE id=?').get(req.project.id) });
});

router.post('/:projectId/archive', auth.requireAuth, projectMiddleware, requireProjectAdmin, (req, res) => {
  db.prepare("UPDATE projects SET status='archived', updated_at=? WHERE id=?").run(nowISO(), req.project.id);
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'project_archive', project_id: req.project.id, module: 'projects', description: `归档项目「${req.project.name}」`, ip: req.ip });
  res.json({ ok: true });
});

router.post('/:projectId/restore', auth.requireAuth, projectMiddleware, requireProjectAdmin, (req, res) => {
  db.prepare("UPDATE projects SET status='active', updated_at=? WHERE id=?").run(nowISO(), req.project.id);
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'project_restore', project_id: req.project.id, module: 'projects', description: `恢复项目「${req.project.name}」`, ip: req.ip });
  res.json({ ok: true });
});

router.delete('/:projectId', auth.requireAuth, auth.requireRole('super_admin'), (req, res) => {
  const project = db.prepare('SELECT * FROM projects WHERE id=?').get(req.params.projectId);
  if (!project) return res.status(404).json({ error: '项目不存在' });
  const counts = MODULES.map((m) => db.prepare(`SELECT COUNT(*) c FROM ${m} WHERE project_id=?`).get(project.id).c);
  const businessCount = counts.reduce((a, b) => a + b, 0);
  if (businessCount > 0) {
    db.prepare("UPDATE projects SET status='archived', updated_at=? WHERE id=?").run(nowISO(), project.id);
    return res.json({ archived: true, message: '项目包含业务数据，已按规范转为归档，不允许物理删除' });
  }
  db.prepare('DELETE FROM projects WHERE id=?').run(project.id);
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'project_delete', module: 'projects', record_id: project.id, description: `删除空项目「${project.name}」`, before_data: { name: project.name }, ip: req.ip });
  res.json({ deleted: true });
});

// ---------- 项目成员 ----------
router.get('/:projectId/members', auth.requireAuth, projectMiddleware, (req, res) => {
  const members = db.prepare(`SELECT m.*, u.name, u.username, u.emp_no, u.department, u.role, u.status
    FROM project_members m JOIN users u ON u.id=m.user_id WHERE m.project_id=? ORDER BY m.role_in_project DESC, u.name`).all(req.project.id);
  const candidates = db.prepare(`SELECT id, name, username, emp_no, department FROM users WHERE status='active'
    AND id NOT IN (SELECT user_id FROM project_members WHERE project_id=?) ORDER BY name`).all(req.project.id);
  res.json({ members, candidates });
});

router.post('/:projectId/members', auth.requireAuth, projectMiddleware, requireProjectAdmin, (req, res) => {
  const { user_id, role_in_project = 'member', perm_view = 0, perm_create = 0, perm_edit = 0, perm_delete = 0, perm_export = 0, perm_workload = 0, perm_dashboard = 1, perm_report = 0, perm_notify = 0, perm_alert = 0 } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(user_id);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  if (role_in_project === 'admin' && !['super_admin', 'admin'].includes(req.user.role)) return res.status(403).json({ error: '只有超级管理员或管理员可以授予项目内管理员角色' });
  const exists = db.prepare('SELECT id FROM project_members WHERE project_id=? AND user_id=?').get(req.project.id, user_id);
  if (exists) return res.status(409).json({ error: '该用户已是项目成员' });
  db.prepare(`INSERT INTO project_members (id,project_id,user_id,role_in_project,perm_view,perm_create,perm_edit,perm_delete,perm_export,perm_workload,perm_dashboard,perm_report,perm_notify,perm_alert,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(uid(), req.project.id, user_id, role_in_project,
    perm_view ? 1 : 0, perm_create ? 1 : 0, perm_edit ? 1 : 0, perm_delete ? 1 : 0, perm_export ? 1 : 0,
    perm_workload ? 1 : 0, perm_dashboard ? 1 : 0, perm_report ? 1 : 0, perm_notify ? 1 : 0, perm_alert ? 1 : 0, nowISO());
  sendNotification({ userId: user_id, projectId: req.project.id, type: 'member', title: '已加入项目', content: `您已被添加到项目「${req.project.name}」。`, dedupeKey: `member:${req.project.id}:${user_id}:${nowISO()}` });
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'member_add', project_id: req.project.id, module: 'projects', record_id: user_id, description: `添加项目成员 ${user.name}（${user.emp_no}）`, ip: req.ip });
  res.status(201).json({ ok: true });
});

router.patch('/:projectId/members/:memberId', auth.requireAuth, projectMiddleware, requireProjectAdmin, (req, res) => {
  const member = db.prepare('SELECT * FROM project_members WHERE id=? AND project_id=?').get(req.params.memberId, req.project.id);
  if (!member) return res.status(404).json({ error: '成员不存在' });
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(member.user_id);
  if (target.role === 'super_admin') return res.status(403).json({ error: '不能修改超级管理员的项目权限' });
  if (member.role_in_project === 'admin' && !['super_admin', 'admin'].includes(req.user.role)) return res.status(403).json({ error: '只有超级管理员或管理员可以修改项目内管理员权限' });
  const permFields = ['perm_view', 'perm_create', 'perm_edit', 'perm_delete', 'perm_export', 'perm_workload', 'perm_dashboard', 'perm_report', 'perm_notify', 'perm_alert'];
  const sets = [];
  const params = [];
  for (const f of permFields) {
    if (f in (req.body || {})) { sets.push(`${f} = ?`); params.push(req.body[f] ? 1 : 0); }
  }
  if (req.body?.role_in_project && ['super_admin', 'admin'].includes(req.user.role)) {
    sets.push('role_in_project = ?'); params.push(req.body.role_in_project === 'admin' ? 'admin' : 'member');
  }
  if (!sets.length) return res.status(400).json({ error: '没有可修改的权限字段' });
  db.prepare(`UPDATE project_members SET ${sets.join(', ')} WHERE id = ?`).run(...params, member.id);
  sendNotification({ userId: member.user_id, projectId: req.project.id, type: 'permission', title: '项目权限已调整', content: `您在项目「${req.project.name}」中的权限已被管理员调整。`, dedupeKey: `perm:${member.id}:${nowISO()}` });
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'member_perm', project_id: req.project.id, module: 'projects', record_id: member.user_id, description: `调整成员 ${target.name} 的项目权限`, before_data: member, after_data: req.body, ip: req.ip });
  res.json({ ok: true });
});

router.delete('/:projectId/members/:memberId', auth.requireAuth, projectMiddleware, requireProjectAdmin, (req, res) => {
  const member = db.prepare('SELECT * FROM project_members WHERE id=? AND project_id=?').get(req.params.memberId, req.project.id);
  if (!member) return res.status(404).json({ error: '成员不存在' });
  const target = db.prepare('SELECT * FROM users WHERE id=?').get(member.user_id);
  if (target.role === 'super_admin') return res.status(403).json({ error: '不能移除超级管理员' });
  if (member.role_in_project === 'admin' && !['super_admin', 'admin'].includes(req.user.role)) return res.status(403).json({ error: '只有超级管理员或管理员可以移除项目内管理员' });
  db.prepare('DELETE FROM project_members WHERE id=?').run(member.id);
  sendNotification({ userId: member.user_id, projectId: req.project.id, type: 'member', title: '已移出项目', content: `您已被移出项目「${req.project.name}」。`, dedupeKey: `member-remove:${member.id}:${nowISO()}` });
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'member_remove', project_id: req.project.id, module: 'projects', record_id: member.user_id, description: `移除项目成员 ${target.name}`, ip: req.ip });
  res.json({ ok: true });
});

// ---------- 项目设置 / 通知与预警规则 ----------
router.get('/:projectId/settings', auth.requireAuth, projectMiddleware, requireProjectAdmin, (req, res) => {
  const settings = db.prepare('SELECT * FROM project_settings WHERE project_id=?').get(req.project.id);
  const rules = db.prepare('SELECT * FROM notification_rules WHERE project_id=? ORDER BY type').all(req.project.id);
  const modulePermissions = db.prepare('SELECT * FROM module_permissions WHERE project_id=?').all(req.project.id);
  res.json({ settings, rules, modulePermissions });
});

router.put('/:projectId/settings', auth.requireAuth, projectMiddleware, requireProjectAdmin, (req, res) => {
  const { soon_days, remind_days, remind_repeat, notify_assignee, notify_submitter, notify_owner, notify_unfinished_only, rules } = req.body || {};
  const soon = Math.min(60, Math.max(1, parseInt(soon_days || 7, 10)));
  const days = String(remind_days || '7,3,1,0').split(',').map((d) => parseInt(d, 10)).filter((d) => !Number.isNaN(d) && d >= 0 && d <= 90);
  if (!days.length) return res.status(400).json({ error: '提醒天数配置非法' });
  db.prepare(`UPDATE project_settings SET soon_days=?, remind_days=?, remind_repeat=?, notify_assignee=?, notify_submitter=?,
    notify_owner=?, notify_unfinished_only=?, updated_at=? WHERE project_id=?`).run(
    soon, days.join(','), remind_repeat ? 1 : 0, notify_assignee ? 1 : 0, notify_submitter ? 1 : 0, notify_owner ? 1 : 0,
    notify_unfinished_only ? 1 : 0, nowISO(), req.project.id
  );
  if (Array.isArray(rules)) {
    for (const r of rules) {
      db.prepare(`INSERT INTO notification_rules (id,project_id,type,enabled,channels) VALUES (?,?,?,?,?)
        ON CONFLICT(project_id,type) DO UPDATE SET enabled=excluded.enabled`).run(uid(), req.project.id, r.type, r.enabled ? 1 : 0, 'inapp');
    }
  }
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'settings_update', project_id: req.project.id, module: 'projects', description: '修改项目预警与通知配置', ip: req.ip });
  res.json({ ok: true });
});

router.put('/:projectId/module-permissions', auth.requireAuth, projectMiddleware, requireProjectAdmin, (req, res) => {
  const { user_id, module, can_view, can_create, can_edit, can_delete } = req.body || {};
  if (!MODULES.includes(module)) return res.status(400).json({ error: '模块非法' });
  const member = db.prepare('SELECT * FROM project_members WHERE project_id=? AND user_id=?').get(req.project.id, user_id);
  if (!member) return res.status(400).json({ error: '该用户不是项目成员' });
  if (member.role_in_project === 'admin' && !['super_admin', 'admin'].includes(req.user.role)) return res.status(403).json({ error: '只有超级管理员或管理员可以配置项目内管理员的模块权限' });
  db.prepare(`INSERT INTO module_permissions (id,project_id,user_id,module,can_view,can_create,can_edit,can_delete)
    VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(project_id,user_id,module) DO UPDATE SET can_view=excluded.can_view, can_create=excluded.can_create, can_edit=excluded.can_edit, can_delete=excluded.can_delete`).run(
    uid(), req.project.id, user_id, module, can_view ? 1 : 0, can_create ? 1 : 0, can_edit ? 1 : 0, can_delete ? 1 : 0
  );
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'module_perm', project_id: req.project.id, module: 'projects', record_id: user_id, description: `配置成员 ${user_id} 的 ${module} 模块权限`, ip: req.ip });
  res.json({ ok: true });
});

router.post('/:projectId/alerts/scan', auth.requireAuth, projectMiddleware, requireProjectAdmin, (req, res) => {
  const result = scanProjectAlerts(req.project.id, { includeAdmins: false });
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'alert_scan', project_id: req.project.id, module: 'projects', description: `手动执行预警扫描，新增 ${result.created} 条提醒`, ip: req.ip });
  res.json(result);
});

router.get('/:projectId/options', auth.requireAuth, projectMiddleware, (req, res) => {
  const users = db.prepare(`SELECT u.id, u.name, u.emp_no, u.department FROM project_members m JOIN users u ON u.id=m.user_id
    WHERE m.project_id=? AND u.status='active' ORDER BY u.name`).all(req.project.id);
  const components = {};
  for (const m of MODULES) {
    components[m] = db.prepare(`SELECT DISTINCT component FROM ${m} WHERE project_id=? AND deleted_at IS NULL AND component IS NOT NULL AND component<>''`).all(req.project.id).map((r) => r.component);
  }
  res.json({ users, components });
});

module.exports = { router, initProjectSettings };
