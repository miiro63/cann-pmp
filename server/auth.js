'use strict';
const crypto = require('crypto');
const { db, nowISO, uid } = require('./db');

const SESSION_COOKIE = 'cann_sid';
const SESSION_TTL_MS = 1000 * 60 * 60 * 12;

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [algo, salt, hash] = String(stored).split('$');
    if (algo !== 'scrypt') return false;
    const calc = crypto.scryptSync(password, salt, 64).toString('hex');
    const a = Buffer.from(calc, 'hex');
    const b = Buffer.from(hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function createSession(userId, req, res) {
  const token = crypto.randomBytes(32).toString('hex');
  const created = nowISO();
  const expires = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.prepare('INSERT INTO sessions (token,user_id,created_at,expires_at,ip,user_agent) VALUES (?,?,?,?,?,?)')
    .run(token, userId, created, expires, req.ip || '', String(req.headers['user-agent'] || '').slice(0, 300));
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  return token;
}

function destroySession(req, res) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
}

function attachUser(req, _res, next) {
  req.user = null;
  const token = req.cookies?.[SESSION_COOKIE];
  if (token) {
    const row = db.prepare(`SELECT s.token, s.expires_at, u.* FROM sessions s
      JOIN users u ON u.id = s.user_id WHERE s.token = ?`).get(token);
    if (row && new Date(row.expires_at).getTime() > Date.now() && row.status === 'active') {
      req.user = {
        id: row.id,
        username: row.username,
        name: row.name,
        emp_no: row.emp_no,
        department: row.department,
        role: row.role,
        status: row.status,
      };
      req.sessionToken = token;
    }
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: '未登录或会话已过期' });
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: '未登录或会话已过期' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: '没有操作权限' });
    next();
  };
}

const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const loginAttempts = new Map();

function checkLoginRate(key) {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || now - entry.first > LOGIN_WINDOW_MS) {
    loginAttempts.set(key, { first: now, count: 1 });
    return true;
  }
  entry.count += 1;
  return entry.count <= 8;
}

function resetLoginRate(key) {
  loginAttempts.delete(key);
}

function validateRegistration({ username, password, name, emp_no, department }) {
  if (!/^[A-Za-z0-9_]{3,10}$/.test(String(username || ''))) return '用户名需为 3-10 位字母、数字或下划线';
  if (String(password || '').length < 8) return '密码至少 8 位';
  if (!name || String(name).trim().length < 1) return '请填写姓名';
  if (!/^[A-Za-z0-9-]{2,20}$/.test(String(emp_no || ''))) return '工号格式不正确（2-20 位字母、数字或短横线）';
  if (!department || String(department).trim().length < 1) return '请填写部门';
  return null;
}

function writeAudit(entry) {
  db.prepare(`INSERT INTO audit_logs (id,user_id,user_name,user_emp_no,action,project_id,module,record_id,
    description,before_data,after_data,result,ip,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    uid(),
    entry.user_id || null,
    entry.user_name || null,
    entry.user_emp_no || null,
    entry.action,
    entry.project_id || null,
    entry.module || null,
    entry.record_id || null,
    entry.description || '',
    entry.before_data ? JSON.stringify(entry.before_data) : null,
    entry.after_data ? JSON.stringify(entry.after_data) : null,
    entry.result || 'success',
    entry.ip || '',
    nowISO()
  );
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  attachUser,
  requireAuth,
  requireRole,
  checkLoginRate,
  resetLoginRate,
  validateRegistration,
  writeAudit,
  SESSION_COOKIE,
};
