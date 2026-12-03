'use strict';
const express = require('express');
const { db, nowISO, uid } = require('../db');
const auth = require('../auth');
const { sendNotification, projectAdmins } = require('../services/notify');

const router = express.Router();

const PERM_PRESETS = {
  view: { perm_view: 1, perm_create: 0, perm_edit: 0, perm_delete: 0, perm_export: 0, perm_workload: 0, perm_dashboard: 1, perm_report: 0, perm_notify: 0, perm_alert: 0 },
  edit: { perm_view: 1, perm_create: 1, perm_edit: 1, perm_delete: 0, perm_export: 1, perm_workload: 1, perm_dashboard: 1, perm_report: 0, perm_notify: 0, perm_alert: 0 },
  full: { perm_view: 1, perm_create: 1, perm_edit: 1, perm_delete: 1, perm_export: 1, perm_workload: 1, perm_dashboard: 1, perm_report: 1, perm_notify: 0, perm_alert: 0 },
};

// 审批权限：超级管理员 / 管理员（全局），或该项目的项目管理员
function canReview(user, projectId) {
  if (['super_admin', 'admin'].includes(user.role)) return true;
  const m = db.prepare('SELECT role_in_project FROM project_members WHERE project_id = ? AND user_id = ?').get(projectId, user.id);
  return !!(m && m.role_in_project === 'admin');
}

function reviewerProjectIds(user) {
  if (['super_admin', 'admin'].includes(user.role)) return null; // 全部
  return db.prepare("SELECT project_id FROM project_members WHERE user_id = ? AND role_in_project = 'admin'").all(user.id).map((r) => r.project_id);
}

// ---------- 可申请项目 ----------
router.get('/applications/available-projects', auth.requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT p.id, p.code, p.name, p.description, p.status, p.owner_name,
      (SELECT COUNT(*) FROM project_members x WHERE x.project_id = p.id) member_count
    FROM projects p
    WHERE p.status = 'active'
      AND p.id NOT IN (SELECT project_id FROM project_members WHERE user_id = ?)
    ORDER BY p.created_at ASC`).all(req.user.id);
  const applied = db.prepare("SELECT project_id FROM project_applications WHERE user_id = ? AND status = 'pending'")
    .all(req.user.id).map((r) => r.project_id);
  const appliedSet = new Set(applied);
  res.json({ projects: rows.map((r) => ({ ...r, applied: appliedSet.has(r.id) })), canApply: !['super_admin', 'admin'].includes(req.user.role) });
});

// ---------- 我的申请 ----------
router.get('/applications/mine', auth.requireAuth, (req, res) => {
  const rows = db.prepare(`SELECT a.*, p.name project_name, p.code project_code, p.status project_status
    FROM project_applications a JOIN projects p ON p.id = a.project_id
    WHERE a.user_id = ? ORDER BY a.created_at DESC`).all(req.user.id);
  res.json({ applications: rows });
});

router.post('/applications', auth.requireAuth, (req, res) => {
  const projectId = String(req.body?.project_id || '');
  const reason = String(req.body?.reason || '').trim().slice(0, 300);
  if (!projectId) return res.status(400).json({ error: '请选择要申请的项目' });
  if (['super_admin', 'admin'].includes(req.user.role)) return res.status(400).json({ error: '管理员默认可见全部项目，无需申请' });
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
  if (!project) return res.status(404).json({ error: '项目不存在' });
  if (project.status !== 'active') return res.status(400).json({ error: '该项目已归档，暂不接受申请' });
  const member = db.prepare('SELECT id FROM project_members WHERE project_id = ? AND user_id = ?').get(projectId, req.user.id);
  if (member) return res.status(409).json({ error: '您已是该项目成员，无需申请' });
  const pending = db.prepare("SELECT id FROM project_applications WHERE project_id = ? AND user_id = ? AND status = 'pending'").get(projectId, req.user.id);
  if (pending) return res.status(409).json({ error: '您已提交过申请，请等待审批' });

  const id = uid();
  const ts = nowISO();
  db.prepare(`INSERT INTO project_applications (id,project_id,user_id,reason,status,created_at,updated_at)
    VALUES (?,?,?,?,'pending',?,?)`).run(id, projectId, req.user.id, reason, ts, ts);

  // 通知：全局管理员 + 该项目内管理员
  const targets = new Map();
  for (const r of db.prepare("SELECT id, name FROM users WHERE role IN ('super_admin','admin') AND status='active'").all()) targets.set(r.id, r);
  for (const r of projectAdmins(projectId)) targets.set(r.id, r);
  for (const [uid2] of targets) {
    sendNotification({
      userId: uid2, projectId, type: 'project_apply',
      title: '新的项目加入申请',
      content: `${req.user.name}（${req.user.emp_no}，${req.user.department}）申请加入项目「${project.name}」。${reason ? '理由：' + reason : ''}`,
      dedupeKey: `apply:${id}:${uid2}`,
    });
  }
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'application_submit', project_id: projectId, module: 'projects', record_id: id, description: `申请加入项目「${project.name}」`, ip: req.ip });
  res.status(201).json({ ok: true, id });
});

// ---------- 审批列表 ----------
router.get('/applications', auth.requireAuth, (req, res) => {
  const status = String(req.query.status || '');
  const listScope = reviewerProjectIds(req.user);
  if (listScope && !listScope.length) return res.json({ applications: [], pending: 0, canReview: false });
  const where = ['1=1'];
  const params = [];
  if (listScope) {
    where.push(`a.project_id IN (${listScope.map(() => '?').join(',')})`);
    params.push(...listScope);
  }
  if (status) { where.push('a.status = ?'); params.push(status); }
  const rows = db.prepare(`SELECT a.*, p.name project_name, p.code project_code,
      u.name user_name, u.emp_no user_emp_no, u.department user_department, u.username user_username, u.status user_status
    FROM project_applications a JOIN projects p ON p.id = a.project_id JOIN users u ON u.id = a.user_id
    WHERE ${where.join(' AND ')}
    ORDER BY CASE a.status WHEN 'pending' THEN 0 ELSE 1 END, a.created_at DESC`).all(...params);
  const pending = db.prepare(`SELECT COUNT(*) c FROM project_applications a WHERE a.status='pending'${listScope ? ` AND a.project_id IN (${listScope.map(() => '?').join(',') || "''"})` : ''}`)
    .get(...(listScope || [])).c;
  res.json({ applications: rows, pending, canReview: true });
});

router.post('/applications/:id/approve', auth.requireAuth, (req, res) => {
  const app = db.prepare('SELECT * FROM project_applications WHERE id = ?').get(req.params.id);
  if (!app) return res.status(404).json({ error: '申请不存在' });
  if (app.status !== 'pending') return res.status(400).json({ error: '该申请已处理' });
  if (!canReview(req.user, app.project_id)) return res.status(403).json({ error: '无权审批该申请' });
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(app.project_id);
  const applicant = db.prepare('SELECT * FROM users WHERE id = ?').get(app.user_id);
  if (!project || !applicant) return res.status(404).json({ error: '项目或申请人不存在' });

  const preset = PERM_PRESETS[String(req.body?.preset || 'edit')] || PERM_PRESETS.edit;
  const exists = db.prepare('SELECT id FROM project_members WHERE project_id = ? AND user_id = ?').get(app.project_id, app.user_id);
  if (!exists) {
    db.prepare(`INSERT INTO project_members (id,project_id,user_id,role_in_project,perm_view,perm_create,perm_edit,perm_delete,perm_export,perm_workload,perm_dashboard,perm_report,perm_notify,perm_alert,created_at)
      VALUES (?,?,?,'member',?,?,?,?,?,?,?,?,?,?,?)`).run(
      uid(), app.project_id, app.user_id,
      preset.perm_view, preset.perm_create, preset.perm_edit, preset.perm_delete, preset.perm_export,
      preset.perm_workload, preset.perm_dashboard, preset.perm_report, preset.perm_notify, preset.perm_alert, nowISO()
    );
  }
  const ts = nowISO();
  db.prepare("UPDATE project_applications SET status='approved', reviewer_id=?, reviewer_name=?, review_note=?, reviewed_at=?, updated_at=? WHERE id=?")
    .run(req.user.id, req.user.name, String(req.body?.note || '').slice(0, 200), ts, ts, app.id);
  sendNotification({
    userId: app.user_id, projectId: app.project_id, type: 'project_apply', title: '项目申请已通过',
    content: `您加入项目「${project.name}」的申请已通过审批，现在可以访问该项目数据。`,
    dedupeKey: `apply-ok:${app.id}`,
  });
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'application_approve', project_id: app.project_id, module: 'projects', record_id: app.id, description: `通过 ${applicant.name} 加入项目「${project.name}」的申请`, ip: req.ip });
  res.json({ ok: true });
});

router.post('/applications/:id/reject', auth.requireAuth, (req, res) => {
  const app = db.prepare('SELECT * FROM project_applications WHERE id = ?').get(req.params.id);
  if (!app) return res.status(404).json({ error: '申请不存在' });
  if (app.status !== 'pending') return res.status(400).json({ error: '该申请已处理' });
  if (!canReview(req.user, app.project_id)) return res.status(403).json({ error: '无权审批该申请' });
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(app.project_id);
  const note = String(req.body?.note || '').slice(0, 200);
  const ts = nowISO();
  db.prepare("UPDATE project_applications SET status='rejected', reviewer_id=?, reviewer_name=?, review_note=?, reviewed_at=?, updated_at=? WHERE id=?")
    .run(req.user.id, req.user.name, note, ts, ts, app.id);
  sendNotification({
    userId: app.user_id, projectId: app.project_id, type: 'project_apply', title: '项目申请未通过',
    content: `您加入项目「${project ? project.name : ''}」的申请未通过。${note}`,
    dedupeKey: `apply-no:${app.id}`,
  });
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'application_reject', project_id: app.project_id, module: 'projects', record_id: app.id, description: `拒绝加入项目「${project ? project.name : ''}」的申请`, ip: req.ip });
  res.json({ ok: true });
});

// 撤回自己的待审批申请
router.delete('/applications/:id', auth.requireAuth, (req, res) => {
  const app = db.prepare('SELECT * FROM project_applications WHERE id = ?').get(req.params.id);
  if (!app) return res.status(404).json({ error: '申请不存在' });
  if (app.user_id !== req.user.id) return res.status(403).json({ error: '只能撤回自己的申请' });
  if (app.status !== 'pending') return res.status(400).json({ error: '该申请已处理，无法撤回' });
  db.prepare('DELETE FROM project_applications WHERE id = ?').run(app.id);
  res.json({ ok: true });
});

module.exports = router;
