'use strict';
const express = require('express');
const { db, nowISO } = require('../db');
const { writeAudit } = require('../auth');
const { moduleAction, canViewRecord, getAccess, isRecordOwner } = require('../permissions');
const { alertInfo } = require('../services/alerts');
const { historyTimeline } = require('../services/history');
const svc = require('../services/business');
const exporter = require('../services/export');

function buildModuleRouter(module) {
  const router = express.Router({ mergeParams: true });
  const conf = svc.CONFIG[module];

  router.get('/', (req, res) => {
    if (!moduleAction(req.access, module, 'view')) return res.status(403).json({ error: '没有查看权限' });
    const settings = db.prepare('SELECT soon_days FROM project_settings WHERE project_id = ?').get(req.project.id);
    const result = svc.listRecords(module, req.access, req.project, req.query, settings?.soon_days ?? 7);
    res.json(result);
  });

  router.post('/', (req, res) => {
    if (!moduleAction(req.access, module, 'create')) return res.status(403).json({ error: '没有新增权限' });
    const result = svc.createRecord(module, req.project, req.body || {}, req.user);
    if (result.errors) return res.status(400).json({ error: result.errors.join('；'), errors: result.errors });
    writeAudit({
      user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no,
      action: 'create', project_id: req.project.id, module, record_id: result.record.id,
      description: `新增${conf.label}「${result.record.title}」`, after_data: { title: result.record.title }, ip: req.ip,
    });
    res.status(201).json({ record: result.record });
  });

  router.get('/export', (req, res, next) => {
    try {
      if (!moduleAction(req.access, module, 'export')) return res.status(403).json({ error: '没有导出权限' });
      const settings = db.prepare('SELECT soon_days FROM project_settings WHERE project_id = ?').get(req.project.id);
      const result = svc.listRecords(module, req.access, req.project, { ...req.query, all: 1 }, settings?.soon_days ?? 7);
      const stamp = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
      const filename = `${req.project.name}-${conf.label}-${stamp}`;
      if (req.query.format === 'csv') {
        const csv = exporter.exportCsv(module, result.items);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename + '.csv')}`);
        writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'export', project_id: req.project.id, module, description: `导出${conf.label} CSV（${result.items.length} 条）`, ip: req.ip });
        return res.send(csv);
      }
      exporter.exportExcel(module, result.items, req.project.name, conf.label).then((buf) => {
        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename + '.xlsx')}`);
        writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'export', project_id: req.project.id, module, description: `导出${conf.label} Excel（${result.items.length} 条）`, ip: req.ip });
        res.send(buf);
      }).catch(next);
    } catch (e) { next(e); }
  });

  router.get('/:id', (req, res) => {
    if (!moduleAction(req.access, module, 'view')) return res.status(403).json({ error: '没有查看权限' });
    const record = svc.getRecord(module, req.params.id, req.project.id);
    if (!record) return res.status(404).json({ error: '记录不存在或已删除' });
    if (!canViewRecord(req.access, module, record)) return res.status(403).json({ error: '无权访问该记录' });
    const settings = db.prepare('SELECT soon_days FROM project_settings WHERE project_id = ?').get(req.project.id);
    const isOwner = isRecordOwner(req.access, module, record);
    const perms = {
      canEdit: moduleAction(req.access, module, 'edit') && (req.access.isProjectAdmin || isOwner),
      canDelete: moduleAction(req.access, module, 'delete'),
      isAdmin: req.access.isProjectAdmin,
      isOwner,
      limitedFields: !req.access.isProjectAdmin,
    };
    res.json({
      record: { ...record, alert: alertInfo(module, record, settings?.soon_days ?? 7) },
      history: historyTimeline(req.project.id, module, record.id),
      progress: svc.listProgress(module, record.id),
      permissions: perms,
    });
  });

  router.patch('/:id', (req, res) => {
    if (!moduleAction(req.access, module, 'edit')) return res.status(403).json({ error: '没有修改权限' });
    const record = svc.getRecord(module, req.params.id, req.project.id);
    if (!record) return res.status(404).json({ error: '记录不存在或已删除' });
    if (!canViewRecord(req.access, module, record)) return res.status(403).json({ error: '无权修改该记录' });
    if (!req.access.isProjectAdmin && !isRecordOwner(req.access, module, record)) {
      return res.status(403).json({ error: '普通用户只能修改自己负责的记录' });
    }
    const result = svc.updateRecord(module, req.project, record, req.body || {}, req.user, req.access);
    if (result.errors) return res.status(400).json({ error: result.errors.join('；'), errors: result.errors });
    writeAudit({
      user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no,
      action: 'update', project_id: req.project.id, module, record_id: record.id,
      description: `修改${conf.label}「${record.title}」${result.changes ? '：' + result.changes.map((c) => c.field).join(', ') : ''}`,
      before_data: result.changes ? Object.fromEntries(result.changes.map((c) => [c.field, c.old])) : null,
      after_data: result.changes ? Object.fromEntries(result.changes.map((c) => [c.field, c.new])) : null,
      ip: req.ip,
    });
    res.json({ record: result.record, changes: result.changes || [] });
  });

  router.delete('/:id', (req, res) => {
    if (!moduleAction(req.access, module, 'delete')) return res.status(403).json({ error: '没有删除权限' });
    const record = svc.getRecord(module, req.params.id, req.project.id);
    if (!record) return res.status(404).json({ error: '记录不存在或已删除' });
    svc.softDelete(module, req.project, record, req.user);
    writeAudit({
      user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no,
      action: 'delete', project_id: req.project.id, module, record_id: record.id,
      description: `删除${conf.label}「${record.title}」（软删除）`, before_data: { title: record.title, status: record.status }, ip: req.ip,
    });
    res.json({ ok: true });
  });

  router.post('/:id/progress', (req, res) => {
    if (!conf.progressTable) return res.status(400).json({ error: '该模块不支持进展记录' });
    if (!moduleAction(req.access, module, 'edit')) return res.status(403).json({ error: '没有提交进展的权限' });
    const record = svc.getRecord(module, req.params.id, req.project.id);
    if (!record) return res.status(404).json({ error: '记录不存在' });
    if (!canViewRecord(req.access, module, record)) return res.status(403).json({ error: '无权访问该记录' });
    const content = String(req.body?.content || '').trim();
    if (!content) return res.status(400).json({ error: '进展内容不能为空' });
    if (content.length > 512) return res.status(400).json({ error: '进展内容不能超过 512 字符' });
    svc.addProgress(module, req.project.id, record.id, content, req.user);
    writeAudit({
      user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no,
      action: 'progress', project_id: req.project.id, module, record_id: record.id,
      description: `提交${conf.label}进展：${content.slice(0, 60)}`, ip: req.ip,
    });
    res.status(201).json({ ok: true, progress: svc.listProgress(module, record.id) });
  });

  return router;
}

module.exports = { buildModuleRouter };
