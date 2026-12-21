'use strict';
const { db, nowISO, uid } = require('../db');
const { sendNotification, businessRecipients, projectAdmins } = require('./notify');

const ALERT_MODULES = {
  requirements: { table: 'requirements', plan: 'plan_date', done: ['版本交付', '验收落地'], label: '需求', link: 'requirements' },
  transactions: { table: 'transactions', plan: 'plan_date', done: ['关闭'], label: '事务', link: 'transactions' },
  issues: { table: 'issues', plan: 'plan_date', done: ['关闭'], label: '问题', link: 'issues' },
  improvements: { table: 'improvements', plan: 'plan_date', done: ['关闭'], label: '回溯改进', link: 'improvements' },
  trainings: { table: 'trainings', plan: 'train_time', done: ['完成'], label: '培训', link: 'trainings' },
};

function beijingDayKey(date = new Date()) {
  return new Date(date.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function isDone(module, status) {
  const conf = ALERT_MODULES[module];
  return conf ? conf.done.includes(status) : false;
}

function alertInfo(module, record, soonDays = 7, now = new Date()) {
  const conf = ALERT_MODULES[module];
  if (!conf) return { level: 'none', days: null, text: '' };
  if (isDone(module, record.status)) return { level: 'done', days: null, text: '已完成' };
  const planRaw = record[conf.plan];
  if (!planRaw) return { level: 'none', days: null, text: '未设置计划时间' };
  const plan = new Date(planRaw);
  const days = Math.floor((plan.getTime() - now.getTime()) / 86400000);
  if (days < 0) return { level: 'overdue', days, text: `已超期 ${Math.abs(days)} 天` };
  if (days === 0) return { level: 'soon', days, text: '今天到期' };
  if (days <= soonDays) return { level: 'soon', days, text: `剩余 ${days} 天` };
  return { level: 'normal', days, text: `剩余 ${days} 天` };
}

function attachAlerts(module, rows, soonDays) {
  const now = new Date();
  return rows.map((r) => ({ ...r, alert: alertInfo(module, r, soonDays, now) }));
}

function resolveAlerts(module, recordId) {
  db.prepare('UPDATE alert_records SET resolved_at = ? WHERE module = ? AND record_id = ? AND resolved_at IS NULL')
    .run(nowISO(), module, recordId);
}

function scanProjectAlerts(projectId, options = {}) {
  const settings = db.prepare('SELECT * FROM project_settings WHERE project_id = ?').get(projectId);
  const soonDays = settings?.soon_days ?? 7;
  const remindDays = String(settings?.remind_days || '7,3,1,0').split(',').map((n) => parseInt(n, 10)).filter((n) => !Number.isNaN(n));
  const today = beijingDayKey();
  const now = new Date();
  let created = 0;
  let notified = 0;
  const details = [];

  for (const [module, conf] of Object.entries(ALERT_MODULES)) {
    const rows = db.prepare(`SELECT * FROM ${conf.table} WHERE project_id = ? AND deleted_at IS NULL`).all(projectId);
    for (const record of rows) {
      const info = alertInfo(module, record, soonDays, now);
      if (info.level === 'done') {
        resolveAlerts(module, record.id);
        continue;
      }
      let shouldAlert = false;
      let level = info.level;
      if (info.level === 'overdue') shouldAlert = true;
      else if (info.days !== null && remindDays.includes(info.days)) shouldAlert = true;
      if (!shouldAlert) continue;
      if (settings?.notify_unfinished_only && info.level === 'done') continue;

      const repeat = settings?.remind_repeat ?? 1;
      const alertKey = `${module}:${record.id}:${level}:${repeat ? today : 'once'}`;
      let inserted = false;
      try {
        db.prepare(`INSERT INTO alert_records (id,project_id,module,record_id,level,plan_date,alert_key,created_at)
          VALUES (?,?,?,?,?,?,?,?)`).run(uid(), projectId, module, record.id, level, record[conf.plan] || null, alertKey, nowISO());
        inserted = true;
        created += 1;
      } catch (e) {
        if (!String(e.message).includes('UNIQUE')) throw e;
      }
      if (!inserted) continue;

      const title = info.level === 'overdue'
        ? `【超期提醒】${conf.label}超期：${record.title}`
        : `【到期提醒】${conf.label}即将到期：${record.title}`;
      const content = `${conf.label}「${record.title}」计划时间 ${(record[conf.plan] || '').slice(0, 10)}，${info.text}，当前状态：${record.status}。请及时跟进处理。`;
      const recipients = businessRecipients(projectId, module, record, null);
      const sentTo = new Set();
      if (settings?.notify_assignee || settings?.notify_submitter || settings?.notify_owner) {
        for (const r of recipients) {
          if (sentTo.has(r.id)) continue;
          const id = sendNotification({
            userId: r.id, projectId, type: info.level === 'overdue' ? 'overdue' : 'due_soon',
            title, content, module, recordId: record.id, dedupeKey: `alert:${alertKey}:${r.id}`,
          });
          if (id) { notified += 1; sentTo.add(r.id); }
        }
      }
      if (options.includeAdmins) {
        for (const a of projectAdmins(projectId)) {
          if (sentTo.has(a.id)) continue;
          const id = sendNotification({
            userId: a.id, projectId, type: info.level === 'overdue' ? 'overdue' : 'due_soon',
            title, content, module, recordId: record.id, dedupeKey: `alert:${alertKey}:${a.id}`,
          });
          if (id) { notified += 1; sentTo.add(a.id); }
        }
      }
      details.push({ module, recordId: record.id, title: record.title, level, days: info.days });
    }
  }
  return { created, notified, details, scannedAt: nowISO() };
}

function runGlobalScan() {
  const projects = db.prepare("SELECT id FROM projects WHERE status = 'active'").all();
  const result = [];
  for (const p of projects) result.push({ projectId: p.id, ...scanProjectAlerts(p.id) });
  return result;
}

function upcomingList(projectId, limit = 12) {
  const settings = db.prepare('SELECT soon_days FROM project_settings WHERE project_id = ?').get(projectId);
  const soonDays = settings?.soon_days ?? 7;
  const now = new Date();
  const out = [];
  for (const [module, conf] of Object.entries(ALERT_MODULES)) {
    const priorityCol = ['requirements', 'transactions'].includes(module) ? 'priority' : 'NULL';
    const rows = db.prepare(`SELECT id,title,status,${conf.plan} as plan_date,${priorityCol} as priority FROM ${conf.table}
      WHERE project_id = ? AND deleted_at IS NULL`).all(projectId);
    for (const r of rows) {
      const info = alertInfo(module, r, soonDays, now);
      if (info.level === 'overdue' || info.level === 'soon') {
        out.push({ ...r, module, module_label: conf.label, alert: info });
      }
    }
  }
  const weight = { overdue: 0, soon: 1 };
  return out.sort((a, b) => (weight[a.alert.level] - weight[b.alert.level]) || (a.alert.days - b.alert.days)).slice(0, limit);
}

module.exports = { ALERT_MODULES, alertInfo, attachAlerts, scanProjectAlerts, runGlobalScan, upcomingList, resolveAlerts, isDone, beijingDayKey };
