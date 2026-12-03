'use strict';
/**
 * 数据库在线备份：使用 SQLite VACUUM INTO 生成一致性快照，可安全在服务运行时执行。
 * 用法：node scripts/backup.js [输出目录]
 */
const { db } = require('../server/db');
const fs = require('fs');
const path = require('path');

const outDir = process.argv[2] || path.join(__dirname, '..', 'data', 'backups');
fs.mkdirSync(outDir, { recursive: true });

const stamp = new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace(/[:.]/g, '-').slice(0, 19);
const target = path.join(outDir, `cann-pmp-${stamp}.db`);

db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
const stat = fs.statSync(target);
console.log(`备份完成：${target}（${(stat.size / 1024 / 1024).toFixed(2)} MB）`);
console.log('恢复：先停止服务，再执行 node scripts/restore.js <备份文件>');
