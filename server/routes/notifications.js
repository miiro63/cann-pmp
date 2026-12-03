'use strict';
const express = require('express');
const { db, nowISO } = require('../db');
const auth = require('../auth');

const router = express.Router();

router.get('/', auth.requireAuth, (req, res) => {
  const where = ['n.user_id = ?'];
  const params = [req.user.id];
  const pid = req.query.projectId;
  if (pid && pid !== 'all') { where.push('(n.project_id = ? OR n.project_id IS NULL)'); params.push(pid); }
  if (req.query.unread === '1') where.push('n.is_read = 0');
  if (req.query.type) { where.push('n.type = ?'); params.push(req.query.type); }
  const page = Math.max(1, parseInt(req.query.page || '1', 10));
  const pageSize = 15;
  const total = db.prepare(`SELECT COUNT(*) c FROM notifications n WHERE ${where.join(' AND ')}`).get(...params).c;
  const items = db.prepare(`SELECT n.*, p.name project_name FROM notifications n LEFT JOIN projects p ON p.id=n.project_id
    WHERE ${where.join(' AND ')} ORDER BY n.created_at DESC LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize);
  res.json({ items, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) });
});

router.get('/unread-count', auth.requireAuth, (req, res) => {
  const c = db.prepare('SELECT COUNT(*) c FROM notifications WHERE user_id=? AND is_read=0').get(req.user.id).c;
  res.json({ count: c });
});

router.post('/read-all', auth.requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET is_read=1, read_at=? WHERE user_id=? AND is_read=0').run(nowISO(), req.user.id);
  res.json({ ok: true });
});

router.post('/:id/read', auth.requireAuth, (req, res) => {
  const n = db.prepare('SELECT * FROM notifications WHERE id=? AND user_id=?').get(req.params.id, req.user.id);
  if (!n) return res.status(404).json({ error: '通知不存在' });
  db.prepare('UPDATE notifications SET is_read=1, read_at=? WHERE id=?').run(nowISO(), n.id);
  res.json({ ok: true, notification: n });
});

module.exports = router;
