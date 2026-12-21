'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'cann-pmp.db');

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  emp_no TEXT NOT NULL UNIQUE,
  department TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user',
  status TEXT NOT NULL DEFAULT 'pending',
  reject_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  approved_by TEXT,
  approved_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE,
  name TEXT NOT NULL,
  description TEXT,
  owner_id TEXT REFERENCES users(id),
  owner_name TEXT,
  owner_emp_no TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  start_date TEXT,
  end_date TEXT,
  goal TEXT,
  goal_updated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT
);

CREATE TABLE IF NOT EXISTS project_members (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role_in_project TEXT NOT NULL DEFAULT 'member',
  role_label TEXT,
  perm_view INTEGER NOT NULL DEFAULT 1,
  perm_create INTEGER NOT NULL DEFAULT 1,
  perm_edit INTEGER NOT NULL DEFAULT 1,
  perm_delete INTEGER NOT NULL DEFAULT 0,
  perm_export INTEGER NOT NULL DEFAULT 1,
  perm_workload INTEGER NOT NULL DEFAULT 0,
  perm_dashboard INTEGER NOT NULL DEFAULT 1,
  perm_report INTEGER NOT NULL DEFAULT 0,
  perm_notify INTEGER NOT NULL DEFAULT 0,
  perm_alert INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(project_id, user_id)
);

CREATE TABLE IF NOT EXISTS project_applications (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  reviewer_id TEXT,
  reviewer_name TEXT,
  review_note TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS ux_app_pending ON project_applications(project_id, user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS ix_app_user ON project_applications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_app_status ON project_applications(status, created_at DESC);

CREATE TABLE IF NOT EXISTS project_settings (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  soon_days INTEGER NOT NULL DEFAULT 7,
  remind_days TEXT NOT NULL DEFAULT '7,3,1,0',
  remind_repeat INTEGER NOT NULL DEFAULT 1,
  notify_assignee INTEGER NOT NULL DEFAULT 1,
  notify_submitter INTEGER NOT NULL DEFAULT 1,
  notify_owner INTEGER NOT NULL DEFAULT 1,
  notify_unfinished_only INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS module_permissions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  module TEXT NOT NULL,
  can_view INTEGER NOT NULL DEFAULT 1,
  can_create INTEGER NOT NULL DEFAULT 0,
  can_edit INTEGER NOT NULL DEFAULT 0,
  can_delete INTEGER NOT NULL DEFAULT 0,
  UNIQUE(project_id, user_id, module)
);

CREATE TABLE IF NOT EXISTS requirements (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT '需求分析',
  priority TEXT NOT NULL DEFAULT 'P2',
  progress TEXT DEFAULT '',
  se_name TEXT, se_emp_no TEXT, se_user_id TEXT,
  owner_name TEXT, owner_emp_no TEXT, owner_user_id TEXT,
  component TEXT,
  jdc_url TEXT,
  plan_date TEXT,
  actual_date TEXT,
  landing_version TEXT,
  submitter_id TEXT, submitter_name TEXT, submitter_emp_no TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_modified_by TEXT,
  deleted_at TEXT,
  deleted_by TEXT
);

CREATE TABLE IF NOT EXISTS requirement_progress (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  requirement_id TEXT NOT NULL REFERENCES requirements(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  user_id TEXT, user_name TEXT, user_emp_no TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS transactions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  title TEXT NOT NULL,
  detail TEXT DEFAULT '',
  progress TEXT DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'P2',
  lab_owner_name TEXT, lab_owner_emp_no TEXT, lab_owner_user_id TEXT,
  site_tracker_name TEXT, site_tracker_emp_no TEXT, site_tracker_user_id TEXT,
  submitter_id TEXT, submitter_name TEXT, submitter_emp_no TEXT,
  component TEXT,
  plan_date TEXT,
  status TEXT NOT NULL DEFAULT '开启',
  conclusion TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_modified_by TEXT,
  deleted_at TEXT,
  deleted_by TEXT
);

CREATE TABLE IF NOT EXISTS transaction_progress (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  content TEXT NOT NULL,
  user_id TEXT, user_name TEXT, user_emp_no TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  category TEXT NOT NULL DEFAULT 'field',
  customer TEXT,
  occurred_date TEXT,
  device_type TEXT,
  version TEXT,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  dts_no TEXT,
  issue_url TEXT,
  status TEXT NOT NULL DEFAULT '开启',
  component TEXT,
  owner_name TEXT, owner_emp_no TEXT, owner_user_id TEXT,
  risk TEXT NOT NULL DEFAULT '中',
  plan_date TEXT,
  actual_date TEXT,
  root_cause TEXT,
  submitter_id TEXT, submitter_name TEXT, submitter_emp_no TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_modified_by TEXT,
  deleted_at TEXT,
  deleted_by TEXT
);

CREATE TABLE IF NOT EXISTS improvements (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  customer TEXT,
  category TEXT NOT NULL,
  occurred_at TEXT,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  expected_goal TEXT,
  miss_reason TEXT,
  improvement_plan TEXT,
  owner_name TEXT, owner_emp_no TEXT, owner_user_id TEXT,
  plan_date TEXT,
  status TEXT NOT NULL DEFAULT '开启',
  submitter_id TEXT, submitter_name TEXT, submitter_emp_no TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_modified_by TEXT,
  deleted_at TEXT,
  deleted_by TEXT
);

CREATE TABLE IF NOT EXISTS trainings (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  title TEXT NOT NULL,
  trainer_name TEXT, trainer_emp_no TEXT, trainer_user_id TEXT,
  train_time TEXT,
  status TEXT NOT NULL DEFAULT '待开始',
  material_url TEXT,
  video_url TEXT,
  submitter_id TEXT, submitter_name TEXT, submitter_emp_no TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_modified_by TEXT,
  deleted_at TEXT,
  deleted_by TEXT
);

CREATE TABLE IF NOT EXISTS business_histories (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  module TEXT NOT NULL,
  record_id TEXT NOT NULL,
  user_id TEXT, user_name TEXT, user_emp_no TEXT,
  action TEXT NOT NULL,
  field TEXT,
  old_value TEXT,
  new_value TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  user_id TEXT, user_name TEXT, user_emp_no TEXT,
  action TEXT NOT NULL,
  project_id TEXT,
  module TEXT,
  record_id TEXT,
  description TEXT,
  before_data TEXT,
  after_data TEXT,
  result TEXT NOT NULL DEFAULT 'success',
  ip TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  project_id TEXT,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT,
  module TEXT,
  record_id TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  read_at TEXT,
  dedupe_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notification_rules (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  type TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  channels TEXT NOT NULL DEFAULT 'inapp',
  UNIQUE(project_id, type)
);

CREATE TABLE IF NOT EXISTS alert_records (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  module TEXT NOT NULL,
  record_id TEXT NOT NULL,
  level TEXT NOT NULL,
  plan_date TEXT,
  alert_key TEXT NOT NULL UNIQUE,
  notified_at TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS weekly_reports (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  generated_by TEXT,
  generated_by_name TEXT,
  generated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  summary TEXT,
  risks TEXT,
  next_focus TEXT,
  stats_json TEXT,
  file_path TEXT
);

CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  module TEXT,
  record_id TEXT,
  filename TEXT,
  mime TEXT,
  size INTEGER,
  path TEXT,
  uploaded_by TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_milestones (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  track TEXT,
  title TEXT NOT NULL,
  happen_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned',
  owner_name TEXT,
  owner_emp_no TEXT,
  note TEXT,
  is_key INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_roles (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  is_lead INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(project_id, name)
);

-- 项目人员名册：只维护「姓名 / 工号 / 角色」，与系统用户账号（users）完全独立。
-- 业务记录里的人员可以选择系统用户，也可以是只存在于名册里的人（外包、客户侧对接人等）。
CREATE TABLE IF NOT EXISTS project_people (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  emp_no TEXT NOT NULL,
  role_label TEXT,
  user_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(project_id, emp_no)
);

-- 业务模块的可配置 Tab（数据类型）：需求 / 事务 / 问题 三个场景按场景配置，
-- 问题原有的「现场 / 实验室」两条会作为默认配置迁移进来。
CREATE TABLE IF NOT EXISTS module_tabs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  module TEXT NOT NULL,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(project_id, module, name)
);

CREATE INDEX IF NOT EXISTS idx_ms_project ON project_milestones(project_id, happen_date);
CREATE INDEX IF NOT EXISTS idx_prole_project ON project_roles(project_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_people_project ON project_people(project_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_tabs_project ON module_tabs(project_id, module, sort_order);
CREATE INDEX IF NOT EXISTS idx_req_project ON requirements(project_id, deleted_at, status);
CREATE INDEX IF NOT EXISTS idx_req_owner ON requirements(project_id, owner_emp_no);
CREATE INDEX IF NOT EXISTS idx_req_plan ON requirements(project_id, plan_date);
CREATE INDEX IF NOT EXISTS idx_txn_project ON transactions(project_id, deleted_at, status);
CREATE INDEX IF NOT EXISTS idx_txn_plan ON transactions(project_id, plan_date);
CREATE INDEX IF NOT EXISTS idx_issue_project ON issues(project_id, category, deleted_at, status);
CREATE INDEX IF NOT EXISTS idx_issue_plan ON issues(project_id, plan_date);
CREATE INDEX IF NOT EXISTS idx_imp_project ON improvements(project_id, deleted_at, status);
CREATE INDEX IF NOT EXISTS idx_trn_project ON trainings(project_id, deleted_at, status);
CREATE INDEX IF NOT EXISTS idx_hist_record ON business_histories(module, record_id, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_project ON audit_logs(project_id, created_at);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read, created_at);
CREATE INDEX IF NOT EXISTS idx_alert_project ON alert_records(project_id, level);
`;

db.exec(SCHEMA);

// CREATE TABLE IF NOT EXISTS 不会给老库补列，这里做一次幂等迁移：
// 老库升级后无需删库即可获得「项目目标」「项目角色名称」等新字段。
function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}
ensureColumn('projects', 'goal', 'goal TEXT');
ensureColumn('projects', 'goal_updated_at', 'goal_updated_at TEXT');
ensureColumn('project_members', 'role_label', 'role_label TEXT');
ensureColumn('project_milestones', 'track', 'track TEXT');
// 关键节点：在大盘维护节点时勾选，时间轴上插一面小红旗
ensureColumn('project_milestones', 'is_key', 'is_key INTEGER NOT NULL DEFAULT 0');
// 周报编辑页保存的版式：板块顺序 / 隐藏项 / 各段文字
ensureColumn('weekly_reports', 'layout_json', "layout_json TEXT NOT NULL DEFAULT ''");
// 关键需求：实际交付时间、落地版本（交付后回填，列表与周报都会展示）
ensureColumn('requirements', 'actual_date', 'actual_date TEXT');
ensureColumn('requirements', 'landing_version', 'landing_version TEXT');
// 可配置 Tab 的数据类型：需求 / 事务 / 问题三个场景按此列区分，空值视为「未分类」
for (const t of ['requirements', 'transactions', 'issues']) {
  ensureColumn(t, 'data_type', 'data_type TEXT');
  db.exec(`CREATE INDEX IF NOT EXISTS idx_${t}_dtype ON ${t}(project_id, data_type, deleted_at)`);
}

// 需求状态体系调整（一次性幂等迁移）：
// 旧八态 → 新五态：需求澄清 / 方案分析 / 待提交JDC / 待RAT评审 → 需求分析，
// RAT已接纳 → 版本接纳，开发中 → 迭代开发，已交付 → 版本交付，关闭 → 验收落地。
// 重复执行无副作用（新状态名不在 WHERE 条件里），历史变更记录里的旧状态名一并同步。
const REQ_STATUS_MIGRATION = [
  ['需求澄清', '需求分析'],
  ['方案分析', '需求分析'],
  ['待提交JDC', '需求分析'],
  ['待RAT评审', '需求分析'],
  ['RAT已接纳', '版本接纳'],
  ['开发中', '迭代开发'],
  ['已交付', '版本交付'],
  ['关闭', '验收落地'],
];
function migrateRequirementStatuses() {
  const bump = db.prepare('UPDATE requirements SET status = ?, updated_at = ? WHERE status = ?');
  const bumpOldVal = db.prepare(`UPDATE business_histories SET old_value = ?
    WHERE module = 'requirements' AND field = 'status' AND old_value = ?`);
  const bumpNewVal = db.prepare(`UPDATE business_histories SET new_value = ?
    WHERE module = 'requirements' AND field = 'status' AND new_value = ?`);
  const bumpNote = db.prepare(`UPDATE business_histories SET note = replace(note, ?, ?)
    WHERE module = 'requirements' AND note LIKE ?`);
  const now = nowISO();
  for (const [oldName, newName] of REQ_STATUS_MIGRATION) {
    bump.run(newName, now, oldName);
    bumpOldVal.run(newName, oldName);
    bumpNewVal.run(newName, oldName);
    // note 里是「状态由「旧名」变更为「新名」」这样的文案，只替换带书名号的独立词
    bumpNote.run(`「${oldName}」`, `「${newName}」`, `%「${oldName}」%`);
    // 进展文本里自动生成的「当前处于XX阶段」也换成新状态名，避免页面出现新旧混排
    db.prepare('UPDATE requirements SET progress = replace(progress, ?, ?) WHERE progress LIKE ?')
      .run(`当前处于${oldName}阶段`, `当前处于${newName}阶段`, `%当前处于${oldName}阶段%`);
    db.prepare('UPDATE requirement_progress SET content = replace(content, ?, ?) WHERE content LIKE ?')
      .run(`当前处于${oldName}阶段`, `当前处于${newName}阶段`, `%当前处于${oldName}阶段%`);
  }
}

function nowISO() {
  return new Date().toISOString();
}

function uid() {
  return crypto.randomUUID();
}

function parseBeijing(value) {
  if (!value) return null;
  if (typeof value !== 'string') return new Date(value).toISOString();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return new Date(value + 'T00:00:00+08:00').toISOString();
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(value)) return new Date(value).toISOString();
  return new Date(value + (value.length === 16 ? ':00' : '') + '+08:00').toISOString();
}

migrateRequirementStatuses();

module.exports = { db, nowISO, uid, parseBeijing, DB_FILE };
