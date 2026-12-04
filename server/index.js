'use strict';
const express = require('express');
const cookieParser = require('cookie-parser');
const path = require('path');
const { db, nowISO } = require('./db');
const { attachUser } = require('./auth');
const { projectMiddleware, MODULES } = require('./permissions');
const { buildModuleRouter } = require('./routes/business');
const authRoutes = require('./routes/auth');
const projectsRoutes = require('./routes/projects');
const insightsRoutes = require('./routes/insights');
const notificationsRoutes = require('./routes/notifications');
const auditRoutes = require('./routes/audit');
const applicationsRoutes = require('./routes/applications');
const importRoutes = require('./routes/imports');
const { runGlobalScan } = require('./services/alerts');
const { STATUS, PRIORITIES } = require('./services/business');

const app = express();
const PORT = process.env.PORT || 3000;

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());
app.use(attachUser);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

app.use('/api', authRoutes);
app.use('/api/notifications', notificationsRoutes);
app.use('/api/audit-logs', auditRoutes);
app.use('/api', applicationsRoutes);
app.use('/api/projects', projectsRoutes.router);
// 表格导入：raw body 直接读 xlsx 二进制，绕开 json 解析
app.use(express.raw({ type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/octet-stream'], limit: '12mb' }));
app.use('/api/projects/:projectId/import', importRoutes);

for (const module of MODULES) {
  app.use(`/api/projects/:projectId/${module}`, projectMiddleware, buildModuleRouter(module));
}
app.use('/api/projects/:projectId', insightsRoutes);

app.get('/api/meta', (req, res) => {
  res.json({
    statuses: STATUS,
    priorities: PRIORITIES,
    modules: {
      requirements: { label: '关键需求', dateLabel: '计划交付时间', person: ['当前责任人', '需求分析SE'] },
      transactions: { label: '事务跟踪', dateLabel: '计划完成时间' },
      issues: { label: '问题', dateLabel: '计划解决时间' },
      improvements: { label: '回溯改进', dateLabel: '计划完成时间' },
      trainings: { label: '培训记录', dateLabel: '培训时间' },
    },
    serverTime: nowISO(),
  });
});

app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', etag: true, setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache') }));

app.use('/api', (req, res) => res.status(404).json({ error: '接口不存在' }));
app.use((req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

app.use((err, req, res, _next) => {
  console.error('[server error]', err && err.stack ? err.stack : err);
  if (res.headersSent) return;
  // 下载类接口把失败原因直接带回给前端，避免只看到「服务器内部错误」
  const isDownload = /\/download|\/export/.test(req.originalUrl || '');
  const detail = err && err.message ? String(err.message).slice(0, 400) : '';
  res.status(500).json({ error: isDownload && detail ? `文件生成失败：${detail}` : '服务器内部错误，请稍后重试' });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`CANN PMP server running at http://0.0.0.0:${PORT}`);
  try {
    const users = db.prepare("SELECT COUNT(*) c FROM users WHERE status='active'").get().c;
    if (users === 0) {
      console.warn('[warn] 数据库中没有可用账号，登录会一直提示「密码错误」。请执行：npm run seed');
    } else {
      console.log(`[db] 可用账号 ${users} 个`);
    }
  } catch (e) {
    console.warn('[warn] 数据库尚未建表，请执行：npm run seed');
  }
});

// 定时任务：每日预警扫描（幂等，同一业务记录同一天只生成一次）
const SCAN_INTERVAL = 30 * 60 * 1000;
setInterval(() => {
  try {
    const result = runGlobalScan();
    const total = result.reduce((s, r) => s + r.created, 0);
    if (total) console.log(`[alert-scan] ${new Date().toISOString()} 新增预警 ${total} 条`);
  } catch (e) {
    console.error('[alert-scan] failed', e);
  }
}, SCAN_INTERVAL).unref();

setInterval(() => {
  try { db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(nowISO()); } catch (e) { /* ignore */ }
}, 60 * 60 * 1000).unref();

process.on('SIGTERM', () => server.close(() => process.exit(0)));
process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e && e.stack ? e.stack : e));
