'use strict';
/**
 * 数据库恢复脚本。必须在停止服务后执行。
 * 用法：node scripts/restore.js <备份文件>
 */
const fs = require('fs');
const path = require('path');

const src = process.argv[2];
if (!src || !fs.existsSync(src)) {
  console.error('用法：node scripts/restore.js <备份文件>');
  process.exit(1);
}
const header = fs.readFileSync(src).subarray(0, 15).toString();
if (header !== 'SQLite format 3') {
  console.error('目标文件不是有效的 SQLite 数据库');
  process.exit(1);
}

const dbFile = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'cann-pmp.db');
const safety = `${dbFile}.before-restore-${Date.now()}`;
if (fs.existsSync(dbFile)) {
  fs.copyFileSync(dbFile, safety);
  console.log(`已备份当前数据库：${safety}`);
}
fs.copyFileSync(src, dbFile);
for (const suffix of ['-wal', '-shm']) {
  const f = dbFile + suffix;
  if (fs.existsSync(f)) fs.unlinkSync(f);
}
console.log(`恢复完成：${dbFile}`);
console.log('请重新启动服务：npm start');
