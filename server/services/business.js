'use strict';
const { db, nowISO, uid, parseBeijing } = require('../db');
const { diffChanges, addHistory } = require('./history');
const { sendNotification, businessRecipients } = require('./notify');
const { attachAlerts, resolveAlerts, ALERT_MODULES } = require('./alerts');

const STATUS = {
  requirements: ['需求澄清', '方案分析', '待提交JDC', '待RAT评审', 'RAT已接纳', '开发中', '已交付', '关闭'],
  transactions: ['开启', '挂起', '关闭'],
  issues: ['开启', '挂起', '关闭'],
  improvements: ['开启', '挂起', '关闭'],
  trainings: ['待开始', '完成'],
};

const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];

const CONFIG = {
  requirements: {
    label: '关键需求', table: 'requirements', titleField: 'title',
    dateField: 'plan_date', progressTable: 'requirement_progress', progressFk: 'requirement_id',
    personFields: ['se', 'owner'],
    searchFields: ['title', 'owner_name', 'owner_emp_no', 'se_name', 'se_emp_no', 'submitter_name', 'component', 'description', 'landing_version'],
    searchProgress: true,
    filters: ['status', 'priority', 'component', 'owner_emp_no', 'se_emp_no'],
    sortFields: ['priority', 'plan_date', 'actual_date', 'created_at', 'updated_at'],
    required: ['title', 'status', 'priority', 'se_name', 'se_emp_no', 'owner_name', 'owner_emp_no', 'plan_date'],
    limits: { title: 64, description: 256, component: 64, progress: 512, landing_version: 256 },
    ordinaryEdit: ['title', 'description', 'status', 'priority', 'progress', 'jdc_url', 'plan_date', 'actual_date', 'landing_version', 'se_name', 'se_emp_no'],
  },
  transactions: {
    label: '事务跟踪', table: 'transactions', titleField: 'title',
    dateField: 'plan_date', progressTable: 'transaction_progress', progressFk: 'transaction_id',
    personFields: ['lab', 'site'],
    searchFields: ['title', 'detail', 'lab_owner_name', 'lab_owner_emp_no', 'site_tracker_name', 'site_tracker_emp_no', 'submitter_name', 'component'],
    searchProgress: true,
    filters: ['status', 'priority', 'component', 'lab_owner_emp_no', 'site_tracker_emp_no'],
    sortFields: ['priority', 'plan_date', 'created_at', 'updated_at'],
    required: ['title', 'progress', 'priority', 'plan_date', 'status'],
    limits: { title: 64, detail: 256, conclusion: 256, component: 64, progress: 512 },
    ordinaryEdit: ['title', 'detail', 'progress', 'priority', 'component', 'plan_date', 'status', 'conclusion', 'lab_owner_name', 'lab_owner_emp_no', 'site_tracker_name', 'site_tracker_emp_no'],
  },
  issues: {
    label: '问题', table: 'issues', titleField: 'title',
    dateField: 'plan_date', progressTable: null,
    personFields: ['owner'],
    searchFields: ['customer', 'title', 'description', 'dts_no', 'owner_name', 'owner_emp_no', 'submitter_name', 'component', 'version'],
    filters: ['category', 'status', 'risk', 'component', 'owner_emp_no'],
    sortFields: ['risk', 'plan_date', 'created_at', 'occurred_date'],
    required: ['title', 'status', 'owner_name', 'owner_emp_no', 'risk', 'occurred_date'],
    limits: { title: 64, description: 256, root_cause: 512, component: 64, customer: 64, device_type: 64, version: 64, dts_no: 64 },
    ordinaryEdit: ['customer', 'occurred_date', 'device_type', 'version', 'title', 'description', 'dts_no', 'issue_url', 'status', 'component', 'risk', 'plan_date', 'actual_date', 'root_cause', 'owner_name', 'owner_emp_no'],
  },
  improvements: {
    label: '回溯改进', table: 'improvements', titleField: 'title',
    dateField: 'plan_date', progressTable: null,
    personFields: ['owner'],
    searchFields: ['title', 'customer', 'category', 'owner_name', 'owner_emp_no', 'description'],
    filters: ['status', 'category', 'owner_emp_no'],
    sortFields: ['plan_date', 'created_at', 'occurred_at'],
    required: ['title', 'category', 'occurred_at', 'owner_name', 'owner_emp_no', 'plan_date', 'status'],
    limits: { title: 64, description: 512, expected_goal: 512, miss_reason: 512, improvement_plan: 512, category: 64, customer: 64 },
    ordinaryEdit: ['customer', 'category', 'occurred_at', 'title', 'description', 'expected_goal', 'miss_reason', 'improvement_plan', 'owner_name', 'owner_emp_no', 'plan_date', 'status'],
  },
  trainings: {
    label: '培训记录', table: 'trainings', titleField: 'title',
    dateField: 'train_time', progressTable: null,
    personFields: ['trainer'],
    searchFields: ['title', 'trainer_name', 'trainer_emp_no', 'submitter_name'],
    filters: ['status', 'trainer_emp_no'],
    sortFields: ['train_time', 'created_at'],
    required: ['title', 'trainer_name', 'trainer_emp_no', 'train_time', 'status'],
    limits: { title: 128, material_url: 512, video_url: 512 },
    ordinaryEdit: ['title', 'trainer_name', 'trainer_emp_no', 'train_time', 'status', 'material_url', 'video_url'],
  },
};

const PERSON_PREFIX_NAME = { se: 'se', owner: 'owner', lab: 'lab_owner', site: 'site_tracker', trainer: 'trainer' };

/** 支持可配置 Tab 的场景：记录用 data_type 归到某个 Tab */
const TAB_MODULES = ['requirements', 'transactions', 'issues'];

/**
 * 人员归一：先查项目人员名册（只要姓名 / 工号），再对齐到系统账号。
 * 名册里的人如果没有系统账号，照样能写进业务记录，只是不会有站内通知。
 * 顺手把名册里的人反哺进 users 之外的引用字段，保证列表与矩阵显示一致。
 */
function normalizePersonFields(module, data, projectId) {
  const out = { ...data };
  for (const role of CONFIG[module].personFields) {
    const prefix = PERSON_PREFIX_NAME[role];
    const empKey = `${prefix}_emp_no`;
    const nameKey = `${prefix}_name`;
    const uidKey = `${prefix}_user_id`;
    if (empKey in out) {
      const emp = String(out[empKey] || '').trim();
      if (!emp) {
        out[uidKey] = null;
        continue;
      }
      const user = db.prepare("SELECT id, name, emp_no FROM users WHERE emp_no = ? AND status = 'active'").get(emp);
      const person = projectId ? require('./projectplan').personByEmp(projectId, emp) : null;
      if (user) {
        out[empKey] = user.emp_no;
        if (!out[nameKey]) out[nameKey] = user.name;
        out[uidKey] = user.id;
      } else {
        // 没有系统账号也允许录入，姓名以名册为准
        out[empKey] = emp;
        if (person && !out[nameKey]) out[nameKey] = person.name;
        out[uidKey] = null;
      }
    }
  }
  // Tab 归属：未指定时落到该场景的第一个 Tab
  if (TAB_MODULES.includes(module) && projectId) {
    const { ensureTabs } = require('./projectplan');
    const tabs = ensureTabs(projectId, module);
    const names = tabs.map((t) => t.name);
    const wanted = String(out.data_type || '').trim();
    if (!wanted && names.length) out.data_type = names[0];
    else if (wanted && names.length && !names.includes(wanted)) {
      out._tabError = `「${wanted}」不是当前场景下的有效 Tab`;
    }
  }
  return out;
}

function validate(module, data, { partial = false } = {}) {
  const conf = CONFIG[module];
  const errors = [];
  const fields = partial ? Object.keys(data) : Object.keys({ ...data });
  for (const field of conf.required) {
    if (partial && !(field in data)) continue;
    const v = data[field];
    if (v === undefined || v === null || String(v).trim() === '') {
      const labels = {
        title: '概述', status: '状态', priority: '优先级', se_name: '需求分析SE姓名', se_emp_no: '需求分析SE工号',
        owner_name: '责任人姓名', owner_emp_no: '责任人工号', plan_date: '计划时间', progress: '进展',
        risk: '风险等级', occurred_date: '问题发生日期', category: '类别', occurred_at: '回溯时间',
        trainer_name: '培训人姓名', trainer_emp_no: '培训人工号', train_time: '培训时间',
      };
      errors.push(`${labels[field] || field}不能为空`);
    }
  }
  for (const [field, max] of Object.entries(conf.limits)) {
    if (data[field] !== undefined && data[field] !== null && String(data[field]).length > max) {
      errors.push(`${field} 长度不能超过 ${max} 字符`);
    }
  }
  if (data.status !== undefined && !STATUS[module].includes(data.status)) errors.push('状态取值非法');
  if (data.priority !== undefined && !PRIORITIES.includes(data.priority)) errors.push('优先级取值非法');
  if (module === 'issues' && data.risk !== undefined && !['高', '中', '低'].includes(data.risk)) errors.push('风险等级非法');
  if (module === 'transactions' && !partial) {
    if (!data.lab_owner_emp_no && !data.site_tracker_emp_no) errors.push('实验室责任人和现场跟踪人至少填写一项');
  }
  for (const [key, value] of Object.entries(data)) {
    if (/(_url)$/.test(key) && value) {
      if (!/^https?:\/\/[^\s]+$/i.test(String(value))) errors.push('链接必须以 http:// 或 https:// 开头');
    }
  }
  return errors;
}

function priorityOrderSql(alias = 't') {
  return `CASE ${alias}.priority WHEN 'P0' THEN 0 WHEN 'P1' THEN 1 WHEN 'P2' THEN 2 ELSE 3 END`;
}

function riskOrderSql(alias = 't') {
  return `CASE ${alias}.risk WHEN '高' THEN 0 WHEN '中' THEN 1 ELSE 2 END`;
}

function listRecords(module, access, project, query, soonDays) {
  const conf = CONFIG[module];
  const where = ['t.project_id = ?', 't.deleted_at IS NULL'];
  const params = [project.id];

  // 可配置 Tab：传 tab=__overview 或空表示总览（全部数据），传其它值精确匹配该 Tab；
  // 传 tab=__none 只看未归类的历史数据。问题模块的历史 category 也一并兼容。
  const tabModules = TAB_MODULES.includes(module);
  const tabParam = tabModules && query.tab !== undefined ? String(query.tab) : null;
  if (tabModules && tabParam && tabParam !== '__overview') {
    if (tabParam === '__none') where.push('(t.data_type IS NULL OR t.data_type = \'\')');
    else { where.push('t.data_type = ?'); params.push(tabParam); }
  }

  if (query.keyword) {
    const kw = `%${query.keyword.trim()}%`;
    const like = conf.searchFields.map((f) => `t.${f} LIKE ?`).join(' OR ');
    let clause = `(${like})`;
    params.push(...conf.searchFields.map(() => kw));
    if (conf.searchProgress && module === 'requirements') {
      clause += ` OR EXISTS (SELECT 1 FROM requirement_progress p WHERE p.requirement_id = t.id AND p.content LIKE ?)`;
      params.push(kw);
    }
    if (conf.searchProgress && module === 'transactions') {
      clause += ` OR EXISTS (SELECT 1 FROM transaction_progress p WHERE p.transaction_id = t.id AND p.content LIKE ?)`;
      params.push(kw);
    }
    where.push(`(${clause})`);
  }
  for (const f of conf.filters) {
    if (query[f]) {
      where.push(`t.${f} = ?`);
      params.push(query[f]);
    }
  }
  const dateRanges = [
    ['created', 'created_at'],
    ['plan', conf.dateField],
    ['occurred', module === 'improvements' ? 'occurred_at' : 'occurred_date'],
    ['train', 'train_time'],
  ];
  for (const [prefix, column] of dateRanges) {
    if (query[`${prefix}From`]) {
      where.push(`t.${column} >= ?`);
      params.push(parseBeijing(query[`${prefix}From`]));
    }
    if (query[`${prefix}To`]) {
      const d = new Date(`${query[`${prefix}To`]}T00:00:00+08:00`);
      d.setDate(d.getDate() + 1);
      where.push(`t.${column} < ?`);
      params.push(d.toISOString());
    }
  }
  if (query.due) {
    const done = ALERT_MODULES[module].done;
    const ph = done.map(() => '?').join(',');
    if (query.due === 'overdue') {
      where.push(`t.${conf.dateField} IS NOT NULL AND t.${conf.dateField} < ? AND t.status NOT IN (${ph})`);
      params.push(nowISO(), ...done);
    } else if (query.due === 'soon') {
      const start = nowISO();
      const end = new Date(Date.now() + (soonDays || 7) * 86400000).toISOString();
      where.push(`t.${conf.dateField} IS NOT NULL AND t.${conf.dateField} >= ? AND t.${conf.dateField} < ? AND t.status NOT IN (${ph})`);
      params.push(start, end, ...done);
    }
  }

  const { scopeFilter } = require('../permissions');
  const scope = scopeFilter({ ...access, userId: access.userId, userEmp: access.userEmp }, module, 't');
  const whereSql = where.join(' AND ') + scope.sql;
  const scopeParams = scope.params;

  const total = db.prepare(`SELECT COUNT(*) c FROM ${conf.table} t WHERE ${whereSql}`).get(...params, ...scopeParams).c;

  const sortMap = {
    priority: priorityOrderSql('t'), risk: riskOrderSql('t'),
    plan_date: 't.' + conf.dateField, created_at: 't.created_at', updated_at: 't.updated_at',
    occurred_date: 't.occurred_date', occurred_at: 't.occurred_at', train_time: 't.train_time',
    submit_time: 't.created_at',
  };
  const sortKey = query.sort && sortMap[query.sort] ? query.sort : 'updated_at';
  const dir = String(query.order || 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
  const orderSql = `${sortMap[sortKey]} ${dir}`;

  const page = Math.max(1, parseInt(query.page || '1', 10));
  const pageSize = [20, 50, 100].includes(parseInt(query.pageSize, 10)) ? parseInt(query.pageSize, 10) : 20;
  const all = String(query.all) === '1';
  const items = all
    ? db.prepare(`SELECT t.* FROM ${conf.table} t WHERE ${whereSql} ORDER BY ${orderSql}, t.rowid DESC`).all(...params, ...scopeParams)
    : db.prepare(`SELECT t.* FROM ${conf.table} t WHERE ${whereSql} ORDER BY ${orderSql}, t.rowid DESC LIMIT ? OFFSET ?`)
      .all(...params, ...scopeParams, pageSize, (page - 1) * pageSize);

  const compCol = module === 'improvements' ? 'category' : module === 'trainings' ? null : 'component';
  const components = compCol
    ? db.prepare(`SELECT DISTINCT ${compCol} AS c FROM ${conf.table} WHERE project_id=? AND deleted_at IS NULL AND ${compCol} IS NOT NULL AND ${compCol} <> ''`).all(project.id).map((r) => r.c)
    : [];
  const owners = [];
  const ownerSql = {
    requirements: "SELECT DISTINCT owner_name name, owner_emp_no emp FROM requirements WHERE project_id=? AND deleted_at IS NULL AND owner_emp_no IS NOT NULL",
    transactions: "SELECT DISTINCT lab_owner_name name, lab_owner_emp_no emp FROM transactions WHERE project_id=? AND deleted_at IS NULL AND lab_owner_emp_no IS NOT NULL",
    issues: "SELECT DISTINCT owner_name name, owner_emp_no emp FROM issues WHERE project_id=? AND deleted_at IS NULL AND owner_emp_no IS NOT NULL",
    improvements: "SELECT DISTINCT owner_name name, owner_emp_no emp FROM improvements WHERE project_id=? AND deleted_at IS NULL AND owner_emp_no IS NOT NULL",
    trainings: "SELECT DISTINCT trainer_name name, trainer_emp_no emp FROM trainings WHERE project_id=? AND deleted_at IS NULL AND trainer_emp_no IS NOT NULL",
  };
  if (ownerSql[module]) owners.push(...db.prepare(ownerSql[module]).all(project.id));

  const summary = {};
  const statusRows = db.prepare(`SELECT status, COUNT(*) c FROM ${conf.table} WHERE project_id=? AND deleted_at IS NULL GROUP BY status`).all(project.id);
  for (const r of statusRows) summary[r.status] = r.c;
  summary.__all = statusRows.reduce((s, r) => s + r.c, 0);
  if (module === 'issues') {
    const catRows = db.prepare('SELECT category, COUNT(*) c FROM issues WHERE project_id=? AND deleted_at IS NULL GROUP BY category').all(project.id);
    summary.__field = catRows.find((r) => r.category === 'field')?.c || 0;
    summary.__lab = catRows.find((r) => r.category === 'lab')?.c || 0;
  }

  // Tab 列表与各 Tab 的记录数（总览 + 每个 Tab + 未归类）
  let tabs = [];
  if (tabModules) {
    const { ensureTabs } = require('./projectplan');
    const list = ensureTabs(project.id, module);
    const counts = db.prepare(`SELECT data_type, COUNT(*) c FROM ${conf.table} WHERE project_id=? AND deleted_at IS NULL GROUP BY data_type`).all(project.id);
    const cnt = (name) => counts.find((r) => (r.data_type || '') === name)?.c || 0;
    tabs = list.map((t) => ({ id: t.id, name: t.name, count: cnt(t.name) }));
    summary.__uncategorized = counts.filter((r) => !r.data_type).reduce((s, r) => s + r.c, 0);
  }

  return {
    items: attachAlerts(module, items, soonDays),
    pagination: { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    options: { components: [...new Set(components)], owners },
    summary,
    tabs,
  };
}

function getRecord(module, id, projectId) {
  const conf = CONFIG[module];
  return db.prepare(`SELECT * FROM ${conf.table} WHERE id = ? AND project_id = ? AND deleted_at IS NULL`).get(id, projectId);
}

function listProgress(module, recordId) {
  const conf = CONFIG[module];
  if (!conf.progressTable) return [];
  return db.prepare(`SELECT * FROM ${conf.progressTable} WHERE ${conf.progressFk} = ? ORDER BY created_at DESC`).all(recordId);
}

function addProgress(module, projectId, recordId, content, user) {
  const conf = CONFIG[module];
  if (!conf.progressTable) return null;
  const id = uid();
  const ts = nowISO();
  db.prepare(`INSERT INTO ${conf.progressTable} (id,project_id,${conf.progressFk},content,user_id,user_name,user_emp_no,created_at)
    VALUES (?,?,?,?,?,?,?,?)`).run(id, projectId, recordId, content, user.id, user.name, user.emp_no, ts);
  db.prepare(`UPDATE ${conf.table} SET progress = ?, updated_at = ?, last_modified_by = ? WHERE id = ?`)
    .run(content.slice(0, 512), ts, user.name, recordId);
  addHistory({ projectId, module, recordId, user, action: 'progress', note: content });
  const record = db.prepare(`SELECT * FROM ${conf.table} WHERE id = ?`).get(recordId);
  notifyBusiness(projectId, module, record, 'progress', `新增进展：${record.title}`, content, user);
  return id;
}

function notifyBusiness(projectId, module, record, type, title, content, actor) {
  const recipients = businessRecipients(projectId, module, record, actor?.id);
  for (const r of recipients) {
    sendNotification({
      userId: r.id, projectId, type, title, content, module, recordId: record.id,
      dedupeKey: type === 'progress' ? `progress:${record.id}:${nowISO()}:${r.id}` : null,
    });
  }
}

function createRecord(module, project, data, user) {
  const conf = CONFIG[module];
  const clean = normalizePersonFields(module, { ...data }, project.id);
  const errors = validate(module, clean);
  if (clean._tabError) errors.push(clean._tabError);
  if (errors.length) return { errors };
  const id = uid();
  const ts = nowISO();
  const base = {
    id, project_id: project.id,
    submitter_id: user.id, submitter_name: user.name, submitter_emp_no: user.emp_no,
    created_at: ts, updated_at: ts, last_modified_by: user.name,
  };

  if (module === 'requirements') {
    const progress = (clean.progress || '').slice(0, 512);
    db.prepare(`INSERT INTO requirements (id,project_id,data_type,title,description,status,priority,progress,se_name,se_emp_no,se_user_id,
      owner_name,owner_emp_no,owner_user_id,component,jdc_url,plan_date,actual_date,landing_version,submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      base.id, project.id, clean.data_type || null, clean.title, clean.description || '', clean.status, clean.priority, progress,
      clean.se_name, clean.se_emp_no, clean.se_user_id || null,
      clean.owner_name, clean.owner_emp_no, clean.owner_user_id || null,
      clean.component || null, clean.jdc_url || null, parseBeijing(clean.plan_date),
      clean.actual_date ? parseBeijing(clean.actual_date) : null, clean.landing_version || null,
      user.id, user.name, user.emp_no, ts, ts, user.name
    );
    if (progress) {
      db.prepare(`INSERT INTO requirement_progress (id,project_id,requirement_id,content,user_id,user_name,user_emp_no,created_at)
        VALUES (?,?,?,?,?,?,?,?)`).run(uid(), project.id, id, progress, user.id, user.name, user.emp_no, ts);
    }
  } else if (module === 'transactions') {
    db.prepare(`INSERT INTO transactions (id,project_id,data_type,title,detail,progress,priority,lab_owner_name,lab_owner_emp_no,lab_owner_user_id,
      site_tracker_name,site_tracker_emp_no,site_tracker_user_id,submitter_id,submitter_name,submitter_emp_no,component,plan_date,status,conclusion,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      base.id, project.id, clean.data_type || null, clean.title, clean.detail || '', clean.progress, clean.priority,
      clean.lab_owner_name || null, clean.lab_owner_emp_no || null, clean.lab_owner_user_id || null,
      clean.site_tracker_name || null, clean.site_tracker_emp_no || null, clean.site_tracker_user_id || null,
      user.id, user.name, user.emp_no, clean.component || null, parseBeijing(clean.plan_date), clean.status, clean.conclusion || null, ts, ts, user.name
    );
    db.prepare(`INSERT INTO transaction_progress (id,project_id,transaction_id,content,user_id,user_name,user_emp_no,created_at)
      VALUES (?,?,?,?,?,?,?,?)`).run(uid(), project.id, id, clean.progress, user.id, user.name, user.emp_no, ts);
  } else if (module === 'issues') {
    db.prepare(`INSERT INTO issues (id,project_id,category,data_type,customer,occurred_date,device_type,version,title,description,dts_no,issue_url,status,
      component,owner_name,owner_emp_no,owner_user_id,risk,plan_date,actual_date,root_cause,submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      base.id, project.id, clean.category || (clean.data_type === '实验室问题' ? 'lab' : 'field'), clean.data_type || null, clean.customer || null, parseBeijing(clean.occurred_date), clean.device_type || null, clean.version || null,
      clean.title, clean.description || '', clean.dts_no || null, clean.issue_url || null, clean.status, clean.component || null,
      clean.owner_name, clean.owner_emp_no, clean.owner_user_id || null, clean.risk,
      clean.plan_date ? parseBeijing(clean.plan_date) : null, clean.actual_date ? parseBeijing(clean.actual_date) : null,
      clean.root_cause || null, user.id, user.name, user.emp_no, ts, ts, user.name
    );
  } else if (module === 'improvements') {
    db.prepare(`INSERT INTO improvements (id,project_id,customer,category,occurred_at,title,description,expected_goal,miss_reason,improvement_plan,
      owner_name,owner_emp_no,owner_user_id,plan_date,status,submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      base.id, project.id, clean.customer || null, clean.category, parseBeijing(clean.occurred_at), clean.title, clean.description || '',
      clean.expected_goal || null, clean.miss_reason || null, clean.improvement_plan || null,
      clean.owner_name, clean.owner_emp_no, clean.owner_user_id || null, parseBeijing(clean.plan_date), clean.status,
      user.id, user.name, user.emp_no, ts, ts, user.name
    );
  } else if (module === 'trainings') {
    db.prepare(`INSERT INTO trainings (id,project_id,title,trainer_name,trainer_emp_no,trainer_user_id,train_time,status,material_url,video_url,
      submitter_id,submitter_name,submitter_emp_no,created_at,updated_at,last_modified_by)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      base.id, project.id, clean.title, clean.trainer_name, clean.trainer_emp_no, clean.trainer_user_id || null,
      parseBeijing(clean.train_time), clean.status, clean.material_url || null, clean.video_url || null,
      user.id, user.name, user.emp_no, ts, ts, user.name
    );
  }

  addHistory({ projectId: project.id, module, recordId: id, user, action: 'create', note: `创建${conf.label}「${clean.title}」` });
  const record = db.prepare(`SELECT * FROM ${conf.table} WHERE id = ?`).get(id);
  const assignEmp = module === 'requirements' ? clean.owner_emp_no : module === 'transactions' ? (clean.lab_owner_emp_no || clean.site_tracker_emp_no) : module === 'trainings' ? clean.trainer_emp_no : clean.owner_emp_no;
  notifyBusiness(project.id, module, record, module === 'issues' ? 'issue_new' : 'assign',
    `新任务分配：${clean.title}`, `${user.name} 在项目中创建了${conf.label}「${clean.title}」，计划时间 ${String(record[conf.dateField] || '').slice(0, 10)}。`, user);
  return { record, assignEmp };
}

function updateRecord(module, project, record, data, user, access) {
  const conf = CONFIG[module];
  const isAdmin = access.isProjectAdmin;
  let allowed = { ...data };
  if (!isAdmin) {
    allowed = {};
    for (const f of [...conf.ordinaryEdit, 'data_type']) if (f in data) allowed[f] = data[f];
    if (!Object.keys(allowed).length) return { errors: ['没有可修改的字段权限'] };
  }
  const clean = normalizePersonFields(module, allowed, project.id);
  const errors = validate(module, clean, { partial: true });
  if (clean._tabError) errors.push(clean._tabError);
  if (module === 'transactions' && ('lab_owner_emp_no' in clean || 'site_tracker_emp_no' in clean)) {
    const lab = 'lab_owner_emp_no' in clean ? clean.lab_owner_emp_no : record.lab_owner_emp_no;
    const site = 'site_tracker_emp_no' in clean ? clean.site_tracker_emp_no : record.site_tracker_emp_no;
    if (!lab && !site) errors.push('实验室责任人和现场跟踪人至少填写一项');
  }
  if (errors.length) return { errors };

  const changes = diffChanges(module, record, clean);
  if (!changes.length) return { record, noChange: true };

  const sets = [];
  const params = [];
  for (const c of changes) {
    let value = clean[c.field];
    if (['plan_date', 'occurred_date', 'occurred_at', 'train_time', 'actual_date'].includes(c.field) && value) value = parseBeijing(value);
    if (c.field.endsWith('_user_id') || c.field === 'component' || c.field === 'jdc_url' || c.field === 'issue_url' || c.field === 'landing_version') value = value || null;
    sets.push(`${c.field} = ?`);
    params.push(value);
  }
  if ('se_emp_no' in clean) { sets.push('se_user_id = ?'); params.push(clean.se_user_id || null); }
  if ('owner_emp_no' in clean) { sets.push('owner_user_id = ?'); params.push(clean.owner_user_id || null); }
  if ('lab_owner_emp_no' in clean) { sets.push('lab_owner_user_id = ?'); params.push(clean.lab_owner_user_id || null); }
  if ('site_tracker_emp_no' in clean) { sets.push('site_tracker_user_id = ?'); params.push(clean.site_tracker_user_id || null); }
  if ('trainer_emp_no' in clean) { sets.push('trainer_user_id = ?'); params.push(clean.trainer_user_id || null); }
  sets.push('updated_at = ?'); params.push(nowISO());
  sets.push('last_modified_by = ?'); params.push(user.name);
  db.prepare(`UPDATE ${conf.table} SET ${sets.join(', ')} WHERE id = ?`).run(...params, record.id);

  const statusChange = changes.find((c) => c.field === 'status');
  const ownerChange = changes.find((c) => ['owner_emp_no', 'lab_owner_emp_no', 'site_tracker_emp_no', 'trainer_emp_no'].includes(c.field));
  addHistory({ projectId: project.id, module, recordId: record.id, user, action: statusChange ? 'status' : ownerChange ? 'owner' : 'update', changes });
  if (statusChange) {
    addHistory({ projectId: project.id, module, recordId: record.id, user, action: 'status_note', note: `状态由「${statusChange.old || '空'}」变更为「${statusChange.new}」` });
  }
  const updated = db.prepare(`SELECT * FROM ${conf.table} WHERE id = ?`).get(record.id);
  if (statusChange) {
    notifyBusiness(project.id, module, updated, 'status_change', `状态变更：${updated.title}`,
      `${user.name} 将${conf.label}「${updated.title}」的状态从「${statusChange.old}」变更为「${statusChange.new}」。`, user);
    if (require('./alerts').isDone(module, updated.status)) resolveAlerts(module, updated.id);
  }
  if (ownerChange) {
    notifyBusiness(project.id, module, updated, 'owner_change', `责任人变更：${updated.title}`,
      `${user.name} 调整了${conf.label}「${updated.title}」的责任人信息。`, user);
  }
  if (!statusChange && !ownerChange) {
    notifyBusiness(project.id, module, updated, 'update', `记录更新：${updated.title}`,
      `${user.name} 更新了${conf.label}「${updated.title}」的 ${changes.length} 个字段。`, user);
  }
  return { record: updated, changes };
}

function softDelete(module, project, record, user) {
  const conf = CONFIG[module];
  db.prepare(`UPDATE ${conf.table} SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ?`)
    .run(nowISO(), user.name, nowISO(), record.id);
  addHistory({ projectId: project.id, module, recordId: record.id, user, action: 'delete', note: `删除${conf.label}「${record.title}」` });
  resolveAlerts(module, record.id);
}

// 导出列：覆盖全部业务字段（而非列表页展示列）。顺序按「标识 → 状态 → 人员 → 时间 → 内容 → 链接 → 审计」组织。
const EXPORT_COLUMNS = {
  requirements: [
    ['data_type', '数据类型'],
    ['title', '需求概述'],
    ['description', '详细描述'],
    ['status', '状态'],
    ['priority', '优先级'],
    ['progress', '当前进展'],
    ['component', '责任组件'],
    ['jdc_url', 'JDC 链接'],
    ['se_name', '需求分析 SE'],
    ['se_emp_no', 'SE 工号'],
    ['owner_name', '当前责任人'],
    ['owner_emp_no', '责任人工号'],
    ['plan_date', '计划交付时间'],
    ['actual_date', '实际交付时间'],
    ['landing_version', '落地版本'],
    ['created_at', '提出时间'],
    ['updated_at', '最后更新时间'],
    ['submitter_name', '提交人'],
    ['submitter_emp_no', '提交人工号'],
    ['last_modified_by', '最后操作人'],
  ],
  transactions: [
    ['data_type', '数据类型'],
    ['title', '事项概述'],
    ['detail', '事项详情'],
    ['status', '状态'],
    ['priority', '优先级'],
    ['progress', '当前进展'],
    ['conclusion', '结论'],
    ['component', '责任组件'],
    ['lab_owner_name', '实验室责任人'],
    ['lab_owner_emp_no', '实验室责任人工号'],
    ['site_tracker_name', '现场跟踪人'],
    ['site_tracker_emp_no', '现场跟踪人工号'],
    ['plan_date', '计划完成时间'],
    ['created_at', '提出时间'],
    ['updated_at', '最后更新时间'],
    ['submitter_name', '提交人'],
    ['submitter_emp_no', '提交人工号'],
    ['last_modified_by', '最后操作人'],
  ],
  issues: [
    ['data_type', '数据类型'],
    ['category_label', '问题分类'],
    ['customer', '客户'],
    ['title', '问题概述'],
    ['description', '详细描述'],
    ['dts_no', 'DTS 单号'],
    ['issue_url', '问题链接'],
    ['status', '状态'],
    ['risk', '风险等级'],
    ['component', '责任组件'],
    ['owner_name', '责任人'],
    ['owner_emp_no', '责任人工号'],
    ['device_type', '设备型号'],
    ['version', '版本'],
    ['occurred_date', '问题发生日期'],
    ['plan_date', '计划解决时间'],
    ['actual_date', '实际解决时间'],
    ['root_cause', '问题根因'],
    ['created_at', '创建时间'],
    ['updated_at', '最后更新时间'],
    ['submitter_name', '提交人'],
    ['submitter_emp_no', '提交人工号'],
    ['last_modified_by', '最后操作人'],
  ],
  improvements: [
    ['customer', '客户'],
    ['category', '类别'],
    ['title', '概述'],
    ['description', '详细描述'],
    ['occurred_at', '发生时间'],
    ['expected_goal', '预期目标'],
    ['miss_reason', '差距原因'],
    ['improvement_plan', '改进措施'],
    ['status', '状态'],
    ['owner_name', '责任人'],
    ['owner_emp_no', '责任人工号'],
    ['plan_date', '计划完成时间'],
    ['created_at', '提交时间'],
    ['updated_at', '最后更新时间'],
    ['submitter_name', '提交人'],
    ['submitter_emp_no', '提交人工号'],
    ['last_modified_by', '最后操作人'],
  ],
  trainings: [
    ['title', '培训主题'],
    ['trainer_name', '培训人'],
    ['trainer_emp_no', '培训人工号'],
    ['train_time', '培训时间'],
    ['status', '状态'],
    ['material_url', '材料链接'],
    ['video_url', '录屏链接'],
    ['created_at', '创建时间'],
    ['updated_at', '最后更新时间'],
    ['submitter_name', '提交人'],
    ['submitter_emp_no', '提交人工号'],
    ['last_modified_by', '最后操作人'],
  ],
};

function exportColumns(module) {
  return EXPORT_COLUMNS[module] || [];
}

module.exports = {
  CONFIG, STATUS, PRIORITIES, listRecords, getRecord, listProgress, addProgress,
  createRecord, updateRecord, softDelete, exportColumns, validate, notifyBusiness,
};
