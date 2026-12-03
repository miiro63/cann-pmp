'use strict';
const express = require('express');
const { db, nowISO, uid } = require('../db');
const auth = require('../auth');
const { sendNotification } = require('../services/notify');

const router = express.Router();

// ---------- 认证 ----------
router.post('/auth/register', (req, res) => {
  const { username, password, name, emp_no, department } = req.body || {};
  const err = auth.validateRegistration({ username, password, name, emp_no, department });
  if (err) return res.status(400).json({ error: err });
  const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(String(username).trim());
  if (exists) return res.status(409).json({ error: '用户名已被占用' });
  const empExists = db.prepare('SELECT id FROM users WHERE emp_no = ?').get(String(emp_no).trim());
  if (empExists) return res.status(409).json({ error: '工号已被注册' });

  const id = uid();
  const ts = nowISO();
  db.prepare(`INSERT INTO users (id,username,password_hash,name,emp_no,department,role,status,created_at,updated_at)
    VALUES (?,?,?,?,?,?,'user','pending',?,?)`).run(
    id, String(username).trim(), auth.hashPassword(password), String(name).trim(), String(emp_no).trim(), String(department).trim(), ts, ts
  );
  const admins = db.prepare("SELECT id FROM users WHERE role IN ('super_admin','admin') AND status='active'").all();
  for (const a of admins) {
    sendNotification({
      userId: a.id, projectId: null, type: 'approval',
      title: '新用户注册待审批', content: `${name}（${emp_no}，${department}）提交了注册申请，请及时审批。`,
      dedupeKey: `register:${id}:${a.id}`,
    });
  }
  auth.writeAudit({ action: 'register', user_id: id, user_name: name, user_emp_no: emp_no, description: `用户 ${username} 提交注册申请`, ip: req.ip });
  res.status(201).json({ ok: true, message: '注册成功，请等待管理员审批' });
});

router.post('/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  const key = `${req.ip}:${username}`;
  if (!auth.checkLoginRate(key)) return res.status(429).json({ error: '登录尝试过于频繁，请稍后再试' });
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim());
  if (!user || !auth.verifyPassword(String(password || ''), user.password_hash)) {
    // 常见误判：容器/新机器上数据库为空，此时任何账号都是「密码错误」，直接给出可操作的提示
    if (!user && db.prepare('SELECT COUNT(*) c FROM users').get().c === 0) {
      return res.status(503).json({ error: '系统尚未初始化：数据库中没有任何账号，请先在终端执行 npm run seed', code: 'EMPTY_DB' });
    }
    auth.writeAudit({ action: 'login', user_name: String(username || ''), description: '登录失败：用户名或密码错误', result: 'fail', ip: req.ip });
    return res.status(401).json({ error: '用户名或密码错误' });
  }
  if (user.status === 'pending') return res.status(403).json({ error: '账号正在等待管理员审批，暂无法登录' });
  if (user.status === 'rejected') return res.status(403).json({ error: '注册申请已被拒绝，请联系管理员' });
  if (user.status === 'disabled') return res.status(403).json({ error: '账号已被禁用，请联系管理员' });
  auth.resetLoginRate(key);
  auth.createSession(user.id, req, res);
  auth.writeAudit({ action: 'login', user_id: user.id, user_name: user.name, user_emp_no: user.emp_no, description: '用户登录', ip: req.ip });
  res.json({ user: { id: user.id, username: user.username, name: user.name, emp_no: user.emp_no, department: user.department, role: user.role } });
});

router.post('/auth/logout', (req, res) => {
  if (req.user) {
    auth.writeAudit({ action: 'logout', user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, description: '用户退出登录', ip: req.ip });
  }
  auth.destroySession(req, res);
  res.json({ ok: true });
});

router.get('/auth/me', auth.requireAuth, (req, res) => {
  const memberships = db.prepare(`SELECT m.project_id, m.role_in_project, m.perm_view, m.perm_create, m.perm_edit, m.perm_delete,
    m.perm_export, m.perm_workload, m.perm_dashboard, m.perm_report, m.perm_notify, m.perm_alert, p.name, p.code, p.status
    FROM project_members m JOIN projects p ON p.id = m.project_id WHERE m.user_id = ? ORDER BY p.created_at ASC`).all(req.user.id);
  const allProjects = ['super_admin', 'admin'].includes(req.user.role)
    ? db.prepare("SELECT id, name, code, status FROM projects ORDER BY created_at ASC").all()
    : null;
  res.json({ user: req.user, memberships, allProjects, serverTime: nowISO() });
});

router.post('/auth/password', auth.requireAuth, (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!auth.verifyPassword(String(oldPassword || ''), row.password_hash)) return res.status(400).json({ error: '原密码不正确' });
  if (String(newPassword || '').length < 8) return res.status(400).json({ error: '新密码至少 8 位' });
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(auth.hashPassword(newPassword), nowISO(), req.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').run(req.user.id, req.sessionToken);
  auth.writeAudit({ action: 'password', user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, description: '修改登录密码', ip: req.ip });
  res.json({ ok: true });
});

// ---------- 人员检索（用于表单人员选择） ----------
router.get('/users/lookup', auth.requireAuth, (req, res) => {
  const emp = String(req.query.emp || '').trim();
  if (!emp) return res.json({ found: false });
  const user = db.prepare("SELECT id, name, emp_no, department FROM users WHERE emp_no = ? AND status = 'active'").get(emp);
  res.json({ found: !!user, user: user || null });
});

router.get('/users/search', auth.requireAuth, (req, res) => {
  const q = `%${String(req.query.q || '').trim()}%`;
  const rows = db.prepare(`SELECT id, name, emp_no, department FROM users
    WHERE status = 'active' AND (name LIKE ? OR emp_no LIKE ?) ORDER BY name LIMIT 10`).all(q, q);
  res.json({ users: rows });
});

// ---------- 用户审批与管理 ----------
router.get('/admin/users', auth.requireAuth, auth.requireRole('super_admin', 'admin'), (req, res) => {
  const status = req.query.status;
  const q = `%${String(req.query.keyword || '').trim()}%`;
  const where = ['1=1'];
  const params = [];
  if (status) { where.push('status = ?'); params.push(status); }
  if (req.query.keyword) { where.push('(name LIKE ? OR username LIKE ? OR emp_no LIKE ? OR department LIKE ?)'); params.push(q, q, q, q); }
  const rows = db.prepare(`SELECT id, username, name, emp_no, department, role, status, created_at, approved_at, reject_reason
    FROM users WHERE ${where.join(' AND ')} ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC`).all(...params);
  const pending = db.prepare("SELECT COUNT(*) c FROM users WHERE status='pending'").get().c;
  res.json({ users: rows, pending });
});

router.post('/admin/users/:id/approve', auth.requireAuth, auth.requireRole('super_admin', 'admin'), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  if (user.status === 'active') return res.status(400).json({ error: '用户已是启用状态' });
  db.prepare("UPDATE users SET status='active', approved_by=?, approved_at=?, updated_at=?, reject_reason=NULL WHERE id=?")
    .run(req.user.id, nowISO(), nowISO(), user.id);
  sendNotification({
    userId: user.id, projectId: null, type: 'approval', title: '注册申请已通过',
    content: '您的账号注册申请已通过审批，现在可以登录 CANN 项目管理平台。', dedupeKey: `approve:${user.id}`,
  });
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'user_approve', module: 'users', record_id: user.id, description: `审批通过用户 ${user.name}（${user.emp_no}）`, ip: req.ip });
  res.json({ ok: true });
});

router.post('/admin/users/:id/reject', auth.requireAuth, auth.requireRole('super_admin', 'admin'), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  db.prepare("UPDATE users SET status='rejected', reject_reason=?, updated_at=? WHERE id=?").run(String(req.body?.reason || ''), nowISO(), user.id);
  sendNotification({ userId: user.id, projectId: null, type: 'approval', title: '注册申请未通过', content: `您的注册申请未通过审批。${req.body?.reason || ''}`, dedupeKey: `reject:${user.id}` });
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'user_reject', module: 'users', record_id: user.id, description: `拒绝用户 ${user.name} 的注册申请`, ip: req.ip });
  res.json({ ok: true });
});

router.post('/admin/users/:id/toggle', auth.requireAuth, auth.requireRole('super_admin', 'admin'), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  if (user.role === 'super_admin') return res.status(403).json({ error: '不能禁用超级管理员' });
  const next = user.status === 'disabled' ? 'active' : 'disabled';
  db.prepare('UPDATE users SET status=?, updated_at=? WHERE id=?').run(next, nowISO(), user.id);
  sendNotification({ userId: user.id, projectId: null, type: 'permission', title: next === 'active' ? '账号已启用' : '账号已禁用', content: `您的账号状态已变更为${next === 'active' ? '启用' : '禁用'}。`, dedupeKey: `toggle:${user.id}:${nowISO()}` });
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'user_toggle', module: 'users', record_id: user.id, description: `${next === 'active' ? '启用' : '禁用'}用户 ${user.name}`, ip: req.ip });
  res.json({ ok: true, status: next });
});

router.post('/admin/users/:id/role', auth.requireAuth, auth.requireRole('super_admin'), (req, res) => {
  const role = req.body?.role;
  if (!['admin', 'project_admin', 'user'].includes(role)) return res.status(400).json({ error: '角色取值非法' });
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: '用户不存在' });
  if (user.role === 'super_admin') return res.status(403).json({ error: '不能修改超级管理员角色' });
  db.prepare('UPDATE users SET role=?, updated_at=? WHERE id=?').run(role, nowISO(), user.id);
  const ROLE_TEXT = { admin: '管理员', project_admin: '项目管理员', user: '普通用户' };
  sendNotification({ userId: user.id, projectId: null, type: 'permission', title: '角色权限已变更', content: `您的系统角色已调整为「${ROLE_TEXT[role]}」。`, dedupeKey: `role:${user.id}:${nowISO()}` });
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'role_change', module: 'users', record_id: user.id, description: `将 ${user.name} 的角色调整为 ${ROLE_TEXT[role]}`, before_data: { role: user.role }, after_data: { role }, ip: req.ip });
  res.json({ ok: true });
});

module.exports = router;
