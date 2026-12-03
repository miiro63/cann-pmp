'use strict';
/**
 * 环境自检：登录「密码错误」时先跑一遍这个脚本，能直接定位原因。
 * 用法：npm run doctor
 */
const path = require('path');
const fs = require('fs');

const DEMO = [
  ['admin', 'Cann@2024', '超级管理员'],
  ['lihan', 'Cann@2024', '管理员'],
  ['sunqian', 'Cann@2024', '项目管理员'],
  ['wangyu', 'Cann@2024', '普通用户'],
];

const ok = (m) => console.log(`  \x1b[32m✓\x1b[0m ${m}`);
const bad = (m) => console.log(`  \x1b[31m✗\x1b[0m ${m}`);
const tip = (m) => console.log(`    \x1b[36m→ ${m}\x1b[0m`);

console.log('\nCANN PMP 环境自检\n');

// 1. Node 与依赖
console.log('[1] 运行时');
const major = Number(process.versions.node.split('.')[0]);
if (major >= 22) ok(`Node ${process.versions.node}`);
else { bad(`Node ${process.versions.node}，需要 >= 22（node:sqlite 依赖）`); tip('nvm install 22 && nvm use 22'); }

for (const dep of ['express', 'cookie-parser', 'exceljs']) {
  try { require.resolve(dep); ok(`依赖 ${dep} 已安装`); }
  catch { bad(`依赖 ${dep} 缺失`); tip('npm ci'); }
}

// 2. 数据库
console.log('\n[2] 数据库');
let db;
try {
  db = require('../server/db').db;
  ok(`数据库文件：${process.env.DB_FILE || path.join(__dirname, '..', 'data', 'cann-pmp.db')}`);
} catch (e) {
  bad(`数据库无法打开：${e.message}`);
  process.exit(1);
}

const count = (sql) => { try { return db.prepare(sql).get().c; } catch { return -1; } };
const total = count('SELECT COUNT(*) c FROM users');
const active = count("SELECT COUNT(*) c FROM users WHERE status='active'");
const projects = count('SELECT COUNT(*) c FROM projects');
if (total <= 0) {
  bad('users 表为空 —— 这就是登录一直提示「用户名或密码错误」的原因');
  tip('npm run seed:force');
} else {
  ok(`用户 ${total} 个（可用 ${active} 个），项目 ${projects} 个`);
}

// 3. 演示账号密码
console.log('\n[3] 演示账号校验（密码统一 Cann@2024）');
if (total > 0) {
  const auth = require('../server/auth');
  for (const [username, password, label] of DEMO) {
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!u) { bad(`${username}（${label}）不存在`); continue; }
    const passOk = auth.verifyPassword(password, u.password_hash);
    if (!passOk) { bad(`${username}（${label}）密码不匹配，可能不是 seed 生成的库`); tip('npm run seed:force 可重置为演示密码'); }
    else if (u.status !== 'active') { bad(`${username}（${label}）密码正确但状态为 ${u.status}`); }
    else ok(`${username} / ${password}（${label}）可登录`);
  }
}

// 4. PDF / 图片依赖（周报导出需要）
console.log('\n[4] PDF 依赖');
try {
  const r = require('child_process').spawnSync('python3', ['-c', 'import weasyprint,sys;print(weasyprint.__version__)'], { encoding: 'utf8', timeout: 30000 });
  if (r.status === 0) ok(`weasyprint ${String(r.stdout).trim()}`);
  else { bad('weasyprint 不可用（周报 PDF 导出会失败）'); tip('sudo pip3 install --break-system-packages weasyprint'); }
} catch (e) { bad(`无法调用 python3：${e.message}`); }
try {
  const r = require('child_process').spawnSync('python3', ['-c', 'import pypdfium2, PIL; print("ok")'], { encoding: 'utf8', timeout: 30000 });
  if (r.status === 0) ok('pypdfium2 / pillow 可用（PNG 长图与 Excel 内嵌图）');
  else { bad('pypdfium2 / pillow 不可用（PNG 长图与 Excel 内嵌图会失败）'); tip('sudo pip3 install --break-system-packages pypdfium2 pillow'); }
} catch (e) { bad(`无法调用 python3：${e.message}`); }
try {
  const r = require('child_process').spawnSync('fc-list', [':lang=zh'], { encoding: 'utf8', timeout: 20000 });
  const count = String(r.stdout || '').split('\n').filter(Boolean).length;
  if (count > 0) ok(`中文字体 ${count} 个`);
  else { bad('缺少中文字体，PDF 中文会变方块'); tip('sudo apt-get install -y fonts-noto-cjk'); }
} catch (e) { bad('未安装 fontconfig，无法检查中文字体'); }

// 5. 前端资源
console.log('\n[5] 前端资源');
for (const f of ['public/index.html', 'public/js/views/auth.js', 'public/css/app.css']) {
  const p = path.join(__dirname, '..', f);
  if (fs.existsSync(p)) ok(f);
  else bad(`${f} 缺失`);
}

console.log('\n自检结束。仍有问题时把以上输出贴出来。\n');
