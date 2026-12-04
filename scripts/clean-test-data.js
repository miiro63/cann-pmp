'use strict';
/**
 * 清理接口自动化测试留下的 AUTO-* 项目及其业务数据。
 *
 * 背景：删除接口对「含业务数据的项目」只会归档、不物理删除（防误删保护），
 * 因此跑完 npm test 后会在库里留下归档的 AUTO-* 项目。本脚本直接操作数据库做物理清理，
 * 只针对 code 以 AUTO- 开头的测试项目，以及工号以 AUTO- 开头的接口测试账号，不影响演示项目与真实账号。
 *
 * 用法：npm run clean:test-data
 *      建议先停掉服务（服务运行中会占用 WAL，直接改库有风险）。
 */
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'cann-pmp.db');

if (!fs.existsSync(DB_PATH)) {
  console.error(`[clean] 数据库不存在：${DB_PATH}`);
  process.exit(1);
}

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL');

const rows = db.prepare("SELECT id, code, name, status FROM projects WHERE code LIKE 'AUTO-%'").all();
const testUsers = db.prepare("SELECT id, username, name, emp_no FROM users WHERE emp_no LIKE 'AUTO-%'").all();
if (rows.length === 0 && testUsers.length === 0) {
  console.log('[clean] 没有需要清理的测试项目或测试账号。');
  process.exit(0);
}

const ids = rows.map((r) => r.id);
const marks = ids.map(() => '?').join(',');
const CHILD_TABLES = [
  'requirements', 'transactions', 'issues', 'improvements', 'trainings',
  'project_milestones', 'project_members', 'weekly_reports', 'module_permissions',
];

let removed = 0;
for (const table of CHILD_TABLES) {
  const exists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table);
  if (!exists) continue;
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes('project_id')) continue;
  const stmt = db.prepare(`DELETE FROM ${table} WHERE project_id IN (${marks})`);
  const res = stmt.run(...ids);
  if (res.changes > 0) console.log(`  ${table}: 删除 ${res.changes} 行`);
  removed += res.changes;
}

const projRes = db.prepare(`DELETE FROM projects WHERE id IN (${marks})`).run(...ids);
console.log(`  projects: 删除 ${projRes.changes} 行`);
removed += projRes.changes;

// 接口测试创建的账号：工号统一以 AUTO- 开头，真实账号不会命中
if (testUsers.length) {
  const uids = testUsers.map((u) => u.id);
  const umarks = uids.map(() => '?').join(',');
  for (const table of ['sessions', 'notifications', 'project_members']) {
    const exists = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(table);
    if (!exists) continue;
    const res = db.prepare(`DELETE FROM ${table} WHERE user_id IN (${umarks})`).run(...uids);
    if (res.changes > 0) console.log(`  ${table}: 删除 ${res.changes} 行`);
    removed += res.changes;
  }
  const uRes = db.prepare(`DELETE FROM users WHERE id IN (${umarks})`).run(...uids);
  console.log(`  users: 删除 ${uRes.changes} 行`);
  removed += uRes.changes;
}

db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
db.close();

console.log(`[clean] 已清理 ${rows.length} 个测试项目、${testUsers.length} 个测试账号，共 ${removed} 行数据：`);
for (const r of rows) console.log(`  - ${r.code} ${r.name} (${r.status})`);
for (const u of testUsers) console.log(`  - @${u.username} ${u.name} (${u.emp_no})`);
