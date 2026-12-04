'use strict';
/**
 * 表格批量导入：
 *   GET  /template   下载导入模板（6 个 Sheet）
 *   POST /parse      上传 xlsx，返回逐行预览（不落库）
 *   POST /commit     带着预览结果确认导入
 * 需要「新增」权限（导入本质是批量新增）；人员管理要求项目管理员权限。
 */
const express = require('express');
const auth = require('../auth');
const { projectMiddleware, moduleAction } = require('../permissions');
const importer = require('../services/importer');

const router = express.Router({ mergeParams: true });

router.get('/template', auth.requireAuth, projectMiddleware, async (req, res, next) => {
  try {
    const buf = await importer.buildTemplate(req.project?.name || '');
    const filename = `${req.project.name}-导入模板.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(buf);
  } catch (e) { next(e); }
});

router.post('/parse', auth.requireAuth, projectMiddleware, async (req, res, next) => {
  try {
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: '请上传 .xlsx 文件（Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet）' });
    const parsed = await importer.parseWorkbook(req.body);
    const known = parsed.sheets.filter((s) => !s.skipped);
    if (!known.length) {
      return res.status(400).json({
        error: `没有识别到可导入的 Sheet，请使用模板中的名称：${importer.SHEET_MODULES.map((m) => m.names[0]).join(' / ')}`,
        unknown: parsed.unknown.map((u) => u.sheet),
      });
    }
    const allowed = [];
    const denied = [];
    for (const s of known) {
      if (s.module === 'people') {
        if (req.access.isProjectAdmin) allowed.push(s);
        else denied.push(s);
      } else if (moduleAction(req.access, s.module, 'create')) {
        allowed.push(s);
      } else {
        denied.push(s);
      }
    }
    const result = importer.preview(req.project.id, { sheets: allowed, unknown: parsed.unknown });
    res.json({
      ...result,
      denied: denied.map((s) => ({ module: s.module, label: s.label, reason: s.module === 'people' ? '人员管理需要项目管理员权限' : '没有该模块的新增权限' })),
      unknown: parsed.unknown.map((u) => u.sheet),
    });
  } catch (e) {
    if (/zip|Invalid|End of data|Corrupt/i.test(e.message || '')) return res.status(400).json({ error: '文件无法解析，请确认是 .xlsx 格式（不支持 .xls / .csv）' });
    next(e);
  }
});

router.post('/commit', auth.requireAuth, projectMiddleware, (req, res, next) => {
  try {
    const payload = req.body?.preview;
    if (!payload || !Array.isArray(payload.sheets)) return res.status(400).json({ error: '缺少导入预览数据，请重新解析文件' });
    const allowedSheets = [];
    for (const s of payload.sheets) {
      if (!importer.SHEET_COLUMNS[s.module]) continue;
      if (s.module === 'people' ? req.access.isProjectAdmin : moduleAction(req.access, s.module, 'create')) allowedSheets.push(s);
    }
    if (!allowedSheets.length) return res.status(403).json({ error: '没有可导入的数据或权限不足' });
    const summary = importer.commit(req.project.id, req.project, { sheets: allowedSheets }, req.user);
    auth.writeAudit({
      user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no,
      action: 'import', project_id: req.project.id, module: 'import',
      description: `表格导入：${Object.entries(summary.created).map(([k, v]) => `${k} ${v}`).join('、')}${summary.peopleAdded ? `，补入名册 ${summary.peopleAdded} 人` : ''}`,
      ip: req.ip,
    });
    res.json(summary);
  } catch (e) { next(e); }
});

module.exports = router;
