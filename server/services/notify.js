'use strict';
const { db, nowISO, uid } = require('../db');

function ruleEnabled(projectId, type) {
  const rule = db.prepare('SELECT enabled FROM notification_rules WHERE project_id = ? AND type = ?').get(projectId, type);
  return rule ? rule.enabled === 1 : true;
}

function sendNotification({ userId, projectId, type, title, content, module, recordId, dedupeKey }) {
  if (!userId) return null;
  if (projectId && !ruleEnabled(projectId, type) && !String(type).startsWith('approval') && type !== 'permission') return null;
  const key = dedupeKey || null;
  const id = uid();
  try {
    db.prepare(`INSERT INTO notifications (id,user_id,project_id,type,title,content,module,record_id,is_read,dedupe_key,created_at)
      VALUES (?,?,?,?,?,?,?,?,0,?,?)`).run(id, userId, projectId || null, type, title, content || '', module || null, recordId || null, key, nowISO());
    return id;
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return null;
    throw e;
  }
}

function usersByEmp(empNos) {
  const list = [...new Set(empNos.filter(Boolean))];
  if (!list.length) return [];
  const placeholders = list.map(() => '?').join(',');
  return db.prepare(`SELECT id, name, emp_no FROM users WHERE emp_no IN (${placeholders}) AND status = 'active'`).all(...list);
}

function projectAdmins(projectId) {
  return db.prepare(`SELECT u.id, u.name FROM project_members m JOIN users u ON u.id = m.user_id
    WHERE m.project_id = ? AND m.role_in_project = 'admin' AND u.status = 'active'`).all(projectId);
}

function projectOwner(projectId) {
  const p = db.prepare('SELECT owner_id, owner_name FROM projects WHERE id = ?').get(projectId);
  return p && p.owner_id ? [{ id: p.owner_id, name: p.owner_name }] : [];
}

function businessRecipients(projectId, module, record, actorId) {
  const emps = [];
  if (module === 'requirements') emps.push(record.owner_emp_no, record.se_emp_no);
  if (module === 'transactions') emps.push(record.lab_owner_emp_no, record.site_tracker_emp_no);
  if (module === 'issues' || module === 'improvements') emps.push(record.owner_emp_no);
  if (module === 'trainings') emps.push(record.trainer_emp_no);
  const settings = db.prepare('SELECT * FROM project_settings WHERE project_id = ?').get(projectId) || {
    notify_assignee: 1, notify_submitter: 1, notify_owner: 1,
  };
  let recipients = [];
  if (settings.notify_assignee) recipients.push(...usersByEmp(emps));
  if (settings.notify_submitter && record.submitter_id) {
    recipients.push({ id: record.submitter_id, name: record.submitter_name });
  }
  if (settings.notify_owner) recipients.push(...projectOwner(projectId));
  const seen = new Set([actorId]);
  return recipients.filter((r) => r.id && !seen.has(r.id) && seen.add(r.id));
}

module.exports = { sendNotification, businessRecipients, projectAdmins, projectOwner, usersByEmp, ruleEnabled };
