'use strict';
const express = require('express');
const { db } = require('../db');
const auth = require('../auth');

const router = express.Router();

router.get('/', auth.requireAuth, auth.requireRole('super_admin'), (req, res) => {
  const where = ['1=1'];
  const params = [];
  if (req.query.projectId) { where.push('project_id = ?'); params.push(req.query.projectId); }
  if (req.query.module) { where.push('module = ?'); params.push(req.query.module); }
  if (req.query.action) { where.push('action = ?'); params.push(req.query.action); }
  if (req.query.keyword) {
    where.push('(description LIKE ? OR user_name LIKE ? OR record_id LIKE ?)');
    const q = `%${req.query.keyword}%`;
    params.push(q, q, q);
  }
  if (req.query.from) { where.push('created_at >= ?'); params.push(`${req.query.from}T00:00:00+08:00`); }
  if (req.query.to) { where.push('created_at < ?'); params.push(`${req.query.to}T23:59:59+08:00`); }
  const page = Math.max(1, parseInt(req.query.page || '1', 10));
  const pageSize = [20, 50, 100].includes(parseInt(req.query.pageSize, 10)) ? parseInt(req.query.pageSize, 10) : 20;
  const total = db.prepare(`SELECT COUNT(*) c FROM audit_logs WHERE ${where.join(' AND ')}`).get(...params).c;
  const items = db.prepare(`SELECT * FROM audit_logs WHERE ${where.join(' AND ')} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, (page - 1) * pageSize);
  res.json({ items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
});

router.delete('/:id', auth.requireAuth, auth.requireRole('super_admin'), (req, res) => {
  const log = db.prepare('SELECT * FROM audit_logs WHERE id=?').get(req.params.id);
  if (!log) return res.status(404).json({ error: '日志不存在' });
  db.prepare('DELETE FROM audit_logs WHERE id=?').run(log.id);
  auth.writeAudit({
    user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'log_delete',
    project_id: log.project_id, module: 'audit', record_id: log.id,
    description: `删除审计日志：${log.description}（原操作人 ${log.user_name || '系统'}，时间 ${log.created_at}）`,
    before_data: { action: log.action, description: log.description, created_at: log.created_at }, ip: req.ip,
  });
  res.json({ ok: true });
});

module.exports = router;
