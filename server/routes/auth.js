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

// 超级管理员直接新增用户：无需注册审批，创建即启用（status='active'）
router.post('/admin/users', auth.requireAuth, auth.requireRole('super_admin'), (req, res) => {
  const { username, password, name, emp_no, department, role } = req.body || {};
  const err = auth.validateRegistration({ username, password, name, emp_no, department });
  if (err) return res.status(400).json({ error: err });

  const uname = String(username).trim();
  const emp = String(emp_no).trim();
  if (db.prepare('SELECT id FROM users WHERE username = ?').get(uname)) return res.status(409).json({ error: '用户名已被占用' });
  const dup = db.prepare('SELECT name FROM users WHERE emp_no = ?').get(emp);
  if (dup) return res.status(409).json({ error: `工号 ${emp} 已被「${dup.name}」占用` });

  // 角色可选，默认普通用户；不允许直接创建超级管理员
  const nextRole = ['user', 'project_admin', 'admin'].includes(role) ? role : 'user';
  const id = uid();
  const ts = nowISO();
  db.prepare(`INSERT INTO users (id,username,password_hash,name,emp_no,department,role,status,approved_by,approved_at,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,'active',?,?,?,?)`).run(
    id, uname, auth.hashPassword(String(password)), String(name).trim(), emp, String(department).trim(),
    nextRole, req.user.id, ts, ts, ts
  );

  const ROLE_TEXT = { admin: '管理员', project_admin: '项目管理员', user: '普通用户' };
  sendNotification({
    userId: id, projectId: null, type: 'permission', title: '账号已开通',
    content: `管理员已为您开通账号「${uname}」，可直接登录 CANN 项目管理平台。`, dedupeKey: `user_create:${id}`,
  });
  auth.writeAudit({
    user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'user_create', module: 'users', record_id: id,
    description: `新增用户 ${String(name).trim()}（${emp}，@${uname}），角色 ${ROLE_TEXT[nextRole]}，无需审批直接启用`,
    after_data: { username: uname, name: String(name).trim(), emp_no: emp, department: String(department).trim(), role: nextRole, status: 'active' },
    ip: req.ip,
  });
  res.status(201).json({
    ok: true,
    user: { id, username: uname, name: String(name).trim(), emp_no: emp, department: String(department).trim(), role: nextRole, status: 'active' },
  });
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

// 超级管理员可修正姓名、工号、部门：这类字段会写进业务记录的冗余列，改完必须同步历史数据。
// 只允许超管调用——它既能绕过「工号唯一」，也会回写所有业务表。
router.patch('/admin/users/:id/profile', auth.requireAuth, auth.requireRole('super_admin'), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: '用户不存在' });

  const name = 'name' in (req.body || {}) ? String(req.body.name || '').trim() : user.name;
  const empNo = 'emp_no' in (req.body || {}) ? String(req.body.emp_no || '').trim() : user.emp_no;
  const department = 'department' in (req.body || {}) ? String(req.body.department || '').trim() : user.department;

  if (!name) return res.status(400).json({ error: '姓名不能为空' });
  if (name.length > 32) return res.status(400).json({ error: '姓名不能超过 32 个字符' });
  if (!empNo) return res.status(400).json({ error: '工号不能为空' });
  if (!/^[A-Za-z0-9_-]{2,32}$/.test(empNo)) return res.status(400).json({ error: '工号仅支持字母、数字、下划线与短横线，长度 2-32 位' });
  if (department.length > 64) return res.status(400).json({ error: '部门不能超过 64 个字符' });

  if (name === user.name && empNo === user.emp_no && department === user.department) {
    return res.json({ ok: true, unchanged: true, user: { id: user.id, name, emp_no: empNo, department } });
  }
  if (empNo !== user.emp_no) {
    const dup = db.prepare('SELECT id, name FROM users WHERE emp_no = ? AND id <> ?').get(empNo, user.id);
    if (dup) return res.status(409).json({ error: `工号 ${empNo} 已被「${dup.name}」占用` });
  }

  const ts = nowISO();
  db.prepare('UPDATE users SET name = ?, emp_no = ?, department = ?, updated_at = ? WHERE id = ?').run(name, empNo, department, ts, user.id);

  // 同步冗余字段：业务表里存的是「姓名 + 工号」快照，不同步会出现列表与用户表不一致。
  const personCols = {
    requirements: [['owner_name', 'owner_emp_no', 'owner_user_id'], ['se_name', 'se_emp_no', 'se_user_id']],
    transactions: [['lab_owner_name', 'lab_owner_emp_no', 'lab_owner_user_id'], ['site_tracker_name', 'site_tracker_emp_no', 'site_tracker_user_id']],
    issues: [['owner_name', 'owner_emp_no', 'owner_user_id']],
    improvements: [['owner_name', 'owner_emp_no', 'owner_user_id']],
    trainings: [['trainer_name', 'trainer_emp_no', 'trainer_user_id']],
  };
  for (const [table, groups] of Object.entries(personCols)) {
    for (const [nCol, eCol, idCol] of groups) {
      db.prepare(`UPDATE ${table} SET ${nCol} = ?, ${eCol} = ? WHERE ${idCol} = ?`).run(name, empNo, user.id);
      if (user.emp_no !== empNo) {
        // 历史数据可能只有工号没有 user_id（手工填写），一并按旧工号回写
        db.prepare(`UPDATE ${table} SET ${nCol} = ?, ${eCol} = ? WHERE ${eCol} = ? AND (${idCol} IS NULL OR ${idCol} = ?)`)
          .run(name, empNo, user.emp_no, user.id);
      }
    }
  }
  // 提交人 / 审核人等冗余列
  for (const table of ['requirements', 'transactions', 'issues', 'improvements', 'trainings']) {
    db.prepare(`UPDATE ${table} SET submitter_name = ?, submitter_emp_no = ? WHERE submitter_id = ?`).run(name, empNo, user.id);
    if (user.emp_no !== empNo) {
      db.prepare(`UPDATE ${table} SET submitter_name = ?, submitter_emp_no = ? WHERE submitter_emp_no = ?`).run(name, empNo, user.emp_no);
    }
  }
  for (const table of ['requirements', 'transactions', 'issues', 'improvements', 'trainings']) {
    db.prepare(`UPDATE ${table} SET last_modified_by = ? WHERE last_modified_by = ?`).run(name, user.name);
  }
  db.prepare('UPDATE projects SET owner_name = ?, owner_emp_no = ? WHERE owner_id = ?').run(name, empNo, user.id);
  if (user.emp_no !== empNo) {
    db.prepare('UPDATE projects SET owner_name = ?, owner_emp_no = ? WHERE owner_emp_no = ?').run(name, empNo, user.emp_no);
  }
  db.prepare(`UPDATE project_applications SET reviewer_name = ? WHERE reviewer_id = ?`).run(name, user.id);
  db.prepare(`UPDATE project_milestones SET owner_name = ?, owner_emp_no = ? WHERE owner_emp_no = ?`).run(name, empNo, user.emp_no);
  for (const table of ['requirement_progress', 'transaction_progress', 'business_histories']) {
    db.prepare(`UPDATE ${table} SET user_name = ?, user_emp_no = ? WHERE user_id = ?`).run(name, empNo, user.id);
  }

  sendNotification({
    userId: user.id, projectId: null, type: 'permission', title: '账号资料已更新',
    content: `管理员已将您的账号资料更新为：${name}（${empNo}，${department || '未填写部门'}）。`,
    dedupeKey: `profile:${user.id}:${ts}`,
  });
  auth.writeAudit({
    user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'user_profile', module: 'users', record_id: user.id,
    description: `修改用户资料：${user.name}（${user.emp_no}）→ ${name}（${empNo}，${department || '未填写'}）`,
    before_data: { name: user.name, emp_no: user.emp_no, department: user.department },
    after_data: { name, emp_no: empNo, department }, ip: req.ip,
  });
  res.json({ ok: true, user: { id: user.id, name, emp_no: empNo, department } });
});

module.exports = router;
