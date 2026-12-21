'use strict';
const express = require('express');
const { db, nowISO, uid } = require('../db');
const auth = require('../auth');
const { projectMiddleware, scopeFilter } = require('../permissions');
const { dashboard, workloadRows, buildWeeklyReport, DONE_STATUS, normalizeLayout, applyLayout, reportCharts } = require('../services/stats');
const { upcomingList, alertInfo } = require('../services/alerts');
const { sendNotification } = require('../services/notify');
const plan = require('../services/projectplan');
const exporter = require('../services/export');

const router = express.Router({ mergeParams: true });

// 历史快照里的 statusDist 可能是旧状态名（如「开发中」「已交付」），按现行五态映射后再重算图表
const LEGACY_REQ_STATUS = {
  需求澄清: '需求分析', 方案分析: '需求分析', 待提交JDC: '需求分析', 待RAT评审: '需求分析',
  RAT已接纳: '版本接纳', 开发中: '迭代开发', 已交付: '版本交付', 关闭: '验收落地',
};

// 老快照里需求明细行（newList / overdue 等）的 status 仍是旧名，递归换成现行五态，
// 避免导出的 PDF / Excel / 邮件里冒出新旧混排的状态名称。
function migrateLegacyReqStatus(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node)) { node.forEach((x) => migrateLegacyReqStatus(x, depth + 1)); return; }
  if (typeof node.status === 'string' && LEGACY_REQ_STATUS[node.status]) node.status = LEGACY_REQ_STATUS[node.status];
  for (const v of Object.values(node)) if (v && typeof v === 'object') migrateLegacyReqStatus(v, depth + 1);
}

/**
 * 历史周报的 stats_json 是生成时的快照，图表口径随后可能调整（如需求状态体系重构）。
 * 快照里保留了原始 statusDist，这里按当前口径重算 statusChart，保证老周报的预览 / 导出也是新口径。
 */
function refreshStatusChart(stats) {
  if (!stats) return;
  if (stats.requirements) migrateLegacyReqStatus(stats.requirements);
  if (!stats.snapshot || !stats.snapshot.statusDist) return;
  const reqRows = stats.snapshot.statusDist.requirements || [];
  const mergedMap = new Map();
  for (const row of reqRows) {
    const name = LEGACY_REQ_STATUS[row.name] || row.name;
    mergedMap.set(name, (mergedMap.get(name) || 0) + (row.value || 0));
  }
  stats.snapshot = {
    ...stats.snapshot,
    statusDist: { ...stats.snapshot.statusDist, requirements: [...mergedMap.entries()].map(([name, value]) => ({ name, value })) },
  };
  stats.charts = reportCharts(stats);
}

router.get('/dashboard', auth.requireAuth, projectMiddleware, (req, res) => {
  if (!req.access.canDashboard && !req.access.isProjectAdmin) return res.status(403).json({ error: '没有查看项目大盘的权限' });
  const data = dashboard(req.project.id);
  // 项目目标、关键事件与角色矩阵一并返回，大盘首屏即可展示，避免前端多次请求
  data.plan = plan.projectPlan(req.project.id);
  data.canEditGoal = !!req.access.isProjectAdmin;
  data.canEditTimeline = !!req.access.isProjectAdmin;
  data.canEditRole = !!req.access.isProjectAdmin;
  res.json(data);
});

router.get('/workload', auth.requireAuth, projectMiddleware, (req, res) => {
  const scope = req.query.scope === 'all' ? 'all' : 'primary';
  const result = workloadRows(req.project.id, scope, { department: req.query.department || null, emp: req.query.emp || null });
  const canAll = req.access.isProjectAdmin || req.access.canWorkload;
  if (!canAll) {
    const mine = result.rows.filter((r) => r.emp_no === req.user.emp_no);
    return res.json({ ...result, rows: mine, restricted: true, summary: {
      people: mine.length, total: mine.reduce((s, r) => s + r.total, 0), done: mine.reduce((s, r) => s + r.done, 0),
      overdue: mine.reduce((s, r) => s + r.overdue, 0), avgRate: mine.length && mine[0].total ? Math.round((mine[0].done / mine[0].total) * 1000) / 10 : 0,
    } });
  }
  res.json(result);
});

router.get('/alerts', auth.requireAuth, projectMiddleware, (req, res) => {
  const items = upcomingList(req.project.id, 100);
  const records = db.prepare(`SELECT * FROM alert_records WHERE project_id=? AND resolved_at IS NULL ORDER BY created_at DESC LIMIT 50`).all(req.project.id);
  res.json({ items, records, soonDays: db.prepare('SELECT soon_days FROM project_settings WHERE project_id=?').get(req.project.id)?.soon_days ?? 7 });
});

router.get('/search', auth.requireAuth, projectMiddleware, (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q || q.length < 1) return res.json({ groups: [] });
  const like = `%${q}%`;
  const groups = [];
  const defs = [
    { module: 'requirements', label: '关键需求', fields: ['title', 'description', 'owner_name', 'component'] },
    { module: 'transactions', label: '事务跟踪', fields: ['title', 'detail', 'component'] },
    { module: 'issues', label: '问题', fields: ['title', 'description', 'dts_no', 'customer'] },
    { module: 'improvements', label: '回溯改进', fields: ['title', 'description', 'customer'] },
    { module: 'trainings', label: '培训记录', fields: ['title', 'trainer_name'] },
  ];
  for (const def of defs) {
    const scope = scopeFilter({ ...req.access, userId: req.user.id, userEmp: req.user.emp_no }, def.module, 't');
    const where = def.fields.map((f) => `t.${f} LIKE ?`).join(' OR ');
    const params = def.fields.map(() => like);
    const rows = db.prepare(`SELECT t.id, t.title, t.status FROM ${def.module} t
      WHERE t.project_id=? AND t.deleted_at IS NULL AND (${where})${scope.sql} ORDER BY t.updated_at DESC LIMIT 5`)
      .all(req.project.id, ...params, ...scope.params);
    if (rows.length) groups.push({ module: def.module, label: def.label, items: rows });
  }
  res.json({ groups });
});

// ---------- 周报 ----------
function lastNaturalWeek() {
  const nowBj = new Date(Date.now() + 8 * 3600 * 1000);
  const day = nowBj.getUTCDay();
  const diffToMonday = (day + 6) % 7;
  const thisMonday = new Date(nowBj);
  thisMonday.setUTCDate(thisMonday.getUTCDate() - diffToMonday);
  const lastMonday = new Date(thisMonday.getTime() - 7 * 86400000);
  const lastSunday = new Date(thisMonday.getTime() - 86400000);
  return { start: lastMonday.toISOString().slice(0, 10), end: lastSunday.toISOString().slice(0, 10) };
}

router.get('/reports/default-period', auth.requireAuth, projectMiddleware, (req, res) => {
  res.json(lastNaturalWeek());
});

router.post('/reports/preview', auth.requireAuth, projectMiddleware, (req, res) => {
  if (!req.access.canReport) return res.status(403).json({ error: '没有生成周报的权限' });
  const def = lastNaturalWeek();
  const start = req.body?.start || def.start;
  const end = req.body?.end || def.end;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return res.status(400).json({ error: '日期格式不正确' });
  if (start > end) return res.status(400).json({ error: '开始日期不能晚于结束日期' });
  const report = buildWeeklyReport(req.project.id, start, end, {
    summary: req.body?.summary || '', risks: req.body?.risks || '', next: req.body?.next || '',
  });
  if (req.body?.layout) applyLayout(report, req.body.layout);
  res.json({ report });
});

router.post('/reports', auth.requireAuth, projectMiddleware, (req, res) => {
  if (!req.access.canReport) return res.status(403).json({ error: '没有生成周报的权限' });
  const def = lastNaturalWeek();
  const start = req.body?.start || def.start;
  const end = req.body?.end || def.end;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return res.status(400).json({ error: '日期格式不正确' });
  if (start > end) return res.status(400).json({ error: '开始日期不能晚于结束日期' });
  const manual = { summary: req.body?.summary || '', risks: req.body?.risks || '', next: req.body?.next || '' };
  const report = buildWeeklyReport(req.project.id, start, end, manual);
  const layout = normalizeLayout(req.body?.layout, report);
  applyLayout(report, layout);
  const prev = db.prepare('SELECT MAX(version) v FROM weekly_reports WHERE project_id=?').get(req.project.id).v || 0;
  const id = uid();
  db.prepare(`INSERT INTO weekly_reports (id,project_id,period_start,period_end,generated_by,generated_by_name,generated_at,version,summary,risks,next_focus,stats_json,layout_json)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, req.project.id, start, end, req.user.id, req.user.name, nowISO(), prev + 1,
    layout.texts.summary, layout.texts.risks, layout.texts.next, JSON.stringify({ ...report, manual }), JSON.stringify(layout));
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'report_generate', project_id: req.project.id, module: 'reports', record_id: id, description: `生成项目周报（${start} ~ ${end}，v${prev + 1}）`, ip: req.ip });
  res.status(201).json({ id, version: prev + 1, report });
});

// 周报编辑页：保存板块顺序、隐藏项与文字段落
router.patch('/reports/:id', auth.requireAuth, projectMiddleware, (req, res) => {
  if (!req.access.canReport) return res.status(403).json({ error: '没有编辑周报的权限' });
  const row = db.prepare('SELECT * FROM weekly_reports WHERE id=? AND project_id=?').get(req.params.id, req.project.id);
  if (!row) return res.status(404).json({ error: '周报不存在' });
  const stats = JSON.parse(row.stats_json || '{}');
  stats.manual = { summary: row.summary, risks: row.risks, next: row.next_focus };
  const layout = normalizeLayout(req.body?.layout, stats);
  db.prepare('UPDATE weekly_reports SET layout_json=?, summary=?, risks=?, next_focus=? WHERE id=?')
    .run(JSON.stringify(layout), layout.texts.summary, layout.texts.risks, layout.texts.next, row.id);
  auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'report_edit', project_id: req.project.id, module: 'reports', record_id: row.id, description: `编辑周报版式（v${row.version}）`, ip: req.ip });
  res.json({ layout });
});

router.get('/reports', auth.requireAuth, projectMiddleware, (req, res) => {
  if (!req.access.canReportDownload && !req.access.canReport) return res.status(403).json({ error: '没有权限查看周报' });
  const rows = db.prepare(`SELECT id,period_start,period_end,generated_by_name,generated_at,version,file_path
    FROM weekly_reports WHERE project_id=? ORDER BY generated_at DESC LIMIT 50`).all(req.project.id);
  res.json({ reports: rows });
});

router.get('/reports/:id', auth.requireAuth, projectMiddleware, (req, res) => {
  if (!req.access.canReport) return res.status(403).json({ error: '没有权限查看周报' });
  const row = db.prepare('SELECT * FROM weekly_reports WHERE id=? AND project_id=?').get(req.params.id, req.project.id);
  if (!row) return res.status(404).json({ error: '周报不存在' });
  let layout = null;
  try { layout = JSON.parse(row.layout_json || 'null'); } catch { layout = null; }
  const stats = JSON.parse(row.stats_json || '{}');
  refreshStatusChart(stats);
  res.json({ report: { ...row, layout, stats } });
});

router.get('/reports/:id/download', auth.requireAuth, projectMiddleware, async (req, res, next) => {
  // 下载 PDF / Excel：仅超级管理员、管理员、项目管理员可执行
  if (!req.access.canReportDownload) return res.status(403).json({ error: '仅超级管理员、管理员与项目管理员可下载周报文件' });
  const row = db.prepare('SELECT * FROM weekly_reports WHERE id=? AND project_id=?').get(req.params.id, req.project.id);
  if (!row) return res.status(404).json({ error: '周报不存在' });
  const stats = JSON.parse(row.stats_json || '{}');
  stats.manual = { summary: row.summary, risks: row.risks, next: row.next_focus };
  refreshStatusChart(stats);
  // 应用编辑页保存的板块顺序 / 隐藏项 / 文字，导出内容与预览保持一致
  let layout = null;
  try { layout = JSON.parse(row.layout_json || 'null'); } catch { layout = null; }
  applyLayout(stats, layout);
  const format = ['xlsx', 'png', 'eml'].includes(req.query.format) ? req.query.format : 'pdf';
  const filename = `${req.project.name}-周报-${row.period_start}-${row.period_end}`;
  try {
    if (format === 'eml') {
      // mode=image：全篇按图片内嵌（文字不可选但观感 100% 还原）；默认 html：正文为可读文字 + 图表内嵌图片
      const mailMode = req.query.mode === 'image' ? 'image' : 'html';
      const buf = await exporter.weeklyReportEmail(stats, { mode: mailMode });
      res.setHeader('Content-Type', 'message/rfc822');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename + '.eml')}`);
      res.setHeader('Content-Length', buf.length);
      res.end(buf);
      auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'report_download', project_id: req.project.id, module: 'reports', record_id: row.id, description: `导出周报邮件${mailMode === 'image' ? '（全篇图片版）' : ''}（${row.period_start} ~ ${row.period_end}）`, ip: req.ip });
    } else if (format === 'png') {
      const filePath = await exporter.weeklyReportPng(stats);
      const buf = require('fs').readFileSync(filePath);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename + '.png')}`);
      res.setHeader('Content-Length', buf.length);
      res.end(buf);
      auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'report_download', project_id: req.project.id, module: 'reports', record_id: row.id, description: `下载周报长图（${row.period_start} ~ ${row.period_end}）`, ip: req.ip });
    } else if (format === 'xlsx') {
      const buf = await exporter.weeklyReportExcel(stats);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename + '.xlsx')}`);
      res.setHeader('Content-Length', buf.length);
      res.send(buf);
      auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'report_download', project_id: req.project.id, module: 'reports', record_id: row.id, description: `下载周报 Excel（${row.period_start} ~ ${row.period_end}）`, ip: req.ip });
    } else {
      const filePath = await exporter.weeklyReportPdf(stats);
      db.prepare('UPDATE weekly_reports SET file_path=? WHERE id=?').run(filePath, row.id);
      const buf = require('fs').readFileSync(filePath);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(filename + '.pdf')}`);
      res.setHeader('Content-Length', buf.length);
      res.end(buf);
      auth.writeAudit({ user_id: req.user.id, user_name: req.user.name, user_emp_no: req.user.emp_no, action: 'report_download', project_id: req.project.id, module: 'reports', record_id: row.id, description: `下载周报 PDF（${row.period_start} ~ ${row.period_end}）`, ip: req.ip });
    }
  } catch (e) {
    console.error('[report download]', e.message, e.detail ? `\n${e.detail}` : '');
    const msg = e.message && /文件生成失败|PDF 生成失败|图片生成失败/.test(e.message) ? e.message : '文件生成失败，请稍后重试';
    if (!res.headersSent) res.status(500).json({ error: msg });
  }
});

module.exports = router;
