'use strict';
/**
 * 表格批量导入：一个 xlsx 里按 Sheet 名区分业务
 *   关键需求 / 事务跟踪 / 问题列表 / 培训 / 负向改进 / 人员管理
 * 设计要点：
 *   1. 先解析、校验、生成预览（不落库），用户确认后再执行，避免半截脏数据；
 *   2. 每一行独立判断，坏行只报错不中断，好行照常入库；
 *   3. 人员管理只维护「姓名 / 工号 / 角色」到项目名册，不创建也不修改系统账号；
 *   4. 业务行里的人员先按工号匹配名册与系统账号，匹配不上时自动补进名册（不建账号）。
 */
const ExcelJS = require('exceljs');
const { db, nowISO, uid, parseBeijing } = require('../db');
const svc = require('./business');
const plan = require('./projectplan');
const { addHistory } = require('./history');

const MAX_ROWS = 2000;
/** 模板里写在数据下方的「填写说明」，解析时按整行忽略 */
const FILL_NOTE_PREFIX = '填写说明';

// ---------- Excel 统一样式：全表微软雅黑 + 清爽淡蓝表头 ----------
// ExcelJS 对新单元格默认用 Calibri，导出/模板必须逐格显式指定字体，否则打开就是默认字体。
const EXCEL_FONT = '微软雅黑';
const EXCEL_HEAD_FILL = 'FFD6E4F7'; // 清爽淡蓝：比浅到几乎看不见的 EFF6FF 有层次，又不像深蓝那么压人
const EXCEL_HEAD_TEXT = 'FF1E3A8A';
const EXCEL_HEAD_BORDER = 'FFB4CBE6';
const EXCEL_BODY_BORDER = 'FFE1E8F0';

function excelHeadCell(cell) {
  cell.font = { name: EXCEL_FONT, bold: true, size: 10.5, color: { argb: EXCEL_HEAD_TEXT } };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXCEL_HEAD_FILL } };
  cell.alignment = { vertical: 'middle', horizontal: 'left' };
  cell.border = {
    top: { style: 'thin', color: { argb: EXCEL_HEAD_BORDER } }, left: { style: 'thin', color: { argb: EXCEL_HEAD_BORDER } },
    bottom: { style: 'thin', color: { argb: EXCEL_HEAD_BORDER } }, right: { style: 'thin', color: { argb: EXCEL_HEAD_BORDER } },
  };
}

function excelBodyCell(cell) {
  cell.font = { name: EXCEL_FONT, size: 10 };
  cell.alignment = { vertical: 'middle' };
  cell.border = {
    top: { style: 'thin', color: { argb: EXCEL_BODY_BORDER } }, left: { style: 'thin', color: { argb: EXCEL_BODY_BORDER } },
    bottom: { style: 'thin', color: { argb: EXCEL_BODY_BORDER } }, right: { style: 'thin', color: { argb: EXCEL_BODY_BORDER } },
  };
}

/** Sheet 名称 → 业务模块 */
const SHEET_MODULES = [
  { key: 'requirements', names: ['关键需求', '需求'], label: '关键需求' },
  { key: 'transactions', names: ['事务跟踪', '事务'], label: '事务跟踪' },
  { key: 'issues', names: ['问题列表', '问题'], label: '问题列表' },
  { key: 'trainings', names: ['培训', '培训记录'], label: '培训' },
  { key: 'improvements', names: ['负向改进', '回溯改进', '改进'], label: '负向改进' },
  { key: 'people', names: ['人员管理', '人员'], label: '人员管理' },
];

/**
 * 每个 Sheet 的列定义。aliases 支持常见别名，match 用于按列名识别。
 * kind: text / date / person(姓名+工号成对) / enum
 */
const SHEET_COLUMNS = {
  requirements: [
    { key: 'data_type', label: '数据类型', aliases: ['tab', '所属tab', '分类'] },
    { key: 'title', label: '需求概述', aliases: ['概述', '标题'], required: true },
    { key: 'description', label: '详细描述', aliases: ['描述', '说明'] },
    { key: 'status', label: '状态', aliases: ['需求状态'], enum: svc.STATUS.requirements, required: true },
    { key: 'priority', label: '优先级', aliases: ['优先级别'], enum: svc.PRIORITIES, required: true },
    { key: 'component', label: '责任组件', aliases: ['组件', '模块'] },
    { key: 'jdc_url', label: 'JDC链接', aliases: ['jdc', '链接'] },
    { key: 'se_name', label: '需求分析SE姓名', aliases: ['se姓名', '需求分析se'], person: 'se' },
    { key: 'se_emp_no', label: 'SE工号', aliases: ['se'], person: 'se' },
    { key: 'owner_name', label: '当前责任人姓名', aliases: ['责任人', '责任人姓名'], person: 'owner' },
    { key: 'owner_emp_no', label: '责任人工号', aliases: ['责任人编号'], person: 'owner' },
    { key: 'plan_date', label: '计划交付时间', aliases: ['计划时间', '计划交付'], kind: 'date', required: true },
    { key: 'actual_date', label: '实际交付时间', aliases: ['实际交付'], kind: 'date' },
    { key: 'landing_version', label: '落地版本', aliases: ['落地版本号', '版本'] },
    { key: 'progress', label: '当前进展', aliases: ['进展'] },
  ],
  transactions: [
    { key: 'data_type', label: '数据类型', aliases: ['tab', '所属tab', '分类'] },
    { key: 'title', label: '事项概述', aliases: ['概述', '标题'], required: true },
    { key: 'detail', label: '事项详情', aliases: ['详情', '描述'] },
    { key: 'status', label: '状态', enum: svc.STATUS.transactions, required: true },
    { key: 'priority', label: '优先级', enum: svc.PRIORITIES, required: true },
    { key: 'component', label: '责任组件', aliases: ['组件', '模块'] },
    { key: 'lab_owner_name', label: '实验室责任人姓名', aliases: ['实验室责任人'], person: 'lab' },
    { key: 'lab_owner_emp_no', label: '实验室责任人工号', aliases: ['实验室责任人编号'], person: 'lab' },
    { key: 'site_tracker_name', label: '现场跟踪人姓名', aliases: ['现场跟踪人'], person: 'site' },
    { key: 'site_tracker_emp_no', label: '现场跟踪人工号', aliases: ['现场跟踪人编号'], person: 'site' },
    { key: 'plan_date', label: '计划完成时间', aliases: ['计划时间'], kind: 'date', required: true },
    { key: 'progress', label: '当前进展', aliases: ['进展'], required: true },
    { key: 'conclusion', label: '结论归档', aliases: ['结论'] },
  ],
  issues: [
    { key: 'data_type', label: '数据类型', aliases: ['tab', '所属tab', '问题分类', '分类'] },
    { key: 'title', label: '问题概述', aliases: ['概述', '标题'], required: true },
    { key: 'customer', label: '客户', aliases: ['客户名称'] },
    { key: 'occurred_date', label: '问题发生日期', aliases: ['发生日期'], kind: 'date', required: true },
    { key: 'device_type', label: '设备类型', aliases: ['设备型号'] },
    { key: 'version', label: '版本', aliases: ['版本号'] },
    { key: 'description', label: '问题描述', aliases: ['描述'] },
    { key: 'status', label: '状态', enum: svc.STATUS.issues, required: true },
    { key: 'risk', label: '风险等级', aliases: ['风险'], enum: ['高', '中', '低'], required: true },
    { key: 'component', label: '责任组件', aliases: ['组件'] },
    { key: 'dts_no', label: 'DTS单号', aliases: ['dts', '单号'] },
    { key: 'issue_url', label: 'Issue链接', aliases: ['问题链接', '链接'] },
    { key: 'owner_name', label: '责任人姓名', aliases: ['责任人'], person: 'owner' },
    { key: 'owner_emp_no', label: '责任人工号', aliases: ['责任人编号'], person: 'owner' },
    { key: 'plan_date', label: '计划解决时间', aliases: ['计划时间'], kind: 'date' },
    { key: 'actual_date', label: '实际解决时间', aliases: ['实际解决'], kind: 'date' },
    { key: 'root_cause', label: '问题根因', aliases: ['根因'] },
  ],
  trainings: [
    { key: 'title', label: '培训主题', aliases: ['主题', '标题'], required: true },
    { key: 'trainer_name', label: '培训人姓名', aliases: ['培训人'], person: 'trainer' },
    { key: 'trainer_emp_no', label: '培训人工号', aliases: ['培训人编号'], person: 'trainer' },
    { key: 'train_time', label: '培训时间', kind: 'date', required: true },
    { key: 'status', label: '状态', enum: svc.STATUS.trainings, required: true },
    { key: 'material_url', label: '材料链接', aliases: ['材料归档链接'], },
    { key: 'video_url', label: '录屏链接', aliases: ['录屏归档链接'] },
  ],
  improvements: [
    { key: 'title', label: '概述', aliases: ['标题', '改进概述'], required: true },
    { key: 'category', label: '类别', aliases: ['分类'], required: true },
    { key: 'customer', label: '客户' },
    { key: 'occurred_at', label: '回溯时间', aliases: ['发生时间'], kind: 'date', required: true },
    { key: 'description', label: '详细描述', aliases: ['描述'] },
    { key: 'status', label: '状态', enum: svc.STATUS.improvements, required: true },
    { key: 'plan_date', label: '计划完成时间', aliases: ['计划时间'], kind: 'date', required: true },
    { key: 'owner_name', label: '责任人姓名', aliases: ['责任人'], person: 'owner' },
    { key: 'owner_emp_no', label: '责任人工号', aliases: ['责任人编号'], person: 'owner' },
    { key: 'expected_goal', label: '预期达成目标', aliases: ['预期目标'] },
    { key: 'miss_reason', label: '未达成目标原因', aliases: ['差距原因'] },
    { key: 'improvement_plan', label: '后续改进计划', aliases: ['改进措施'] },
  ],
  people: [
    { key: 'name', label: '姓名', aliases: ['人员姓名'], required: true },
    { key: 'emp_no', label: '工号', aliases: ['人员工号', '员工工号'], required: true },
    { key: 'role_label', label: '角色', aliases: ['项目角色'] },
  ],
};

/** 表头归一：去空格、统一大小写、去掉括号说明与标点，便于宽松匹配 */
function normHeader(s) {
  return String(s || '')
    .replace(/\s+/g, '')
    .replace(/[（(][^）)]*[）)]/g, '')
    .replace(/[*:：·.\-_/]/g, '')
    .toLowerCase();
}

function cellText(cell) {
  if (!cell) return '';
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') {
    if (v.text !== undefined) return String(v.text).trim();
    if (v.richText) return v.richText.map((r) => r.text).join('').trim();
    if (v.result !== undefined) return String(v.result).trim();
    if (v.hyperlink) return String(v.text || v.hyperlink).trim();
    if (v.href) return String(v.text || v.href).trim();
    if (v.formula) return '';
    return '';
  }
  return String(v).trim();
}

/** 日期：支持 Date 对象、2026-12-01、2026/12/1、2026年12月1日、20261201、带时分 */
function toDateText(cell, raw) {
  const v = cell && cell.value;
  if (v instanceof Date) {
    const bj = new Date(v.getTime() + 8 * 3600 * 1000);
    const hasTime = bj.getUTCHours() || bj.getUTCMinutes();
    const d = bj.toISOString().slice(0, 10);
    return hasTime ? `${d} ${bj.toISOString().slice(11, 16)}` : d;
  }
  const s = String(raw || '').trim();
  if (!s) return '';
  let m = s.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/);
  if (!m) m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) {
    const [, y, mo, d] = m;
    const time = s.match(/(\d{1,2}):(\d{2})/);
    const dateStr = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return time ? `${dateStr} ${String(time[1]).padStart(2, '0')}:${time[2]}` : dateStr;
  }
  const t = Date.parse(s);
  if (!Number.isNaN(t)) return new Date(t + 8 * 3600 * 1000).toISOString().slice(0, 10);
  return s;
}

function isDateText(s) {
  return /^\d{4}-\d{2}-\d{2}( \d{2}:\d{2})?$/.test(String(s || ''));
}

/** 解析一个 Sheet：识别表头行（前 5 行里列名命中最多的一行） */
function parseSheet(ws, module) {
  const cols = SHEET_COLUMNS[module];
  const wanted = new Map();
  for (const c of cols) {
    wanted.set(normHeader(c.label), c.key);
    for (const a of c.aliases || []) wanted.set(normHeader(a), c.key);
  }
  let headerRow = 0;
  let map = {};
  const scanTo = Math.min(ws.rowCount, 5);
  for (let r = 1; r <= scanTo; r += 1) {
    const row = ws.getRow(r);
    const cur = {};
    let hits = 0;
    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const key = wanted.get(normHeader(cellText(cell)));
      if (key) { cur[colNumber] = key; hits += 1; }
    });
    if (hits > Object.keys(map).length) { map = cur; headerRow = r; }
  }
  const rows = [];
  if (!headerRow) return { rows, headerRow: 0, columnMap: {}, headers: [] };
  const headers = Object.keys(map).map((n) => ({ col: Number(n), key: map[n], label: (cols.find((c) => c.key === map[n]) || {}).label }));
  for (let r = headerRow + 1; r <= ws.rowCount; r += 1) {
    const row = ws.getRow(r);
    const raw = {};
    let hasValue = false;
    for (const [colStr, key] of Object.entries(map)) {
      const cell = row.getCell(Number(colStr));
      const text = cellText(cell);
      const col = cols.find((c) => c.key === key);
      const value = col && col.kind === 'date' ? toDateText(cell, text) : text;
      raw[key] = value;
      if (text) hasValue = true;
    }
    if (!hasValue) continue;
    // 模板里的「填写说明」合并行不是数据，按前缀识别后跳过
    const firstVal = Object.values(raw).find((v) => String(v || '').trim());
    if (String(firstVal || '').startsWith(FILL_NOTE_PREFIX)) continue;
    rows.push({ rowNumber: r, data: raw });
  }
  return { rows, headerRow, columnMap: map, headers };
}

/** 校验单行，返回 { record, errors } */
function validateRow(module, data, ctx) {
  const cols = SHEET_COLUMNS[module];
  const errors = [];
  const record = {};
  for (const c of cols) {
    let v = data[c.key];
    if (v === undefined || v === null) v = '';
    v = String(v).trim();
    if (c.kind === 'date' && v && !isDateText(v)) {
      errors.push(`${c.label}「${v}」不是合法日期`);
      continue;
    }
    if (c.enum && v && !c.enum.includes(v)) {
      errors.push(`${c.label}「${v}」不在可选值（${c.enum.join('/')}）内`);
      continue;
    }
    if (c.required && !v) {
      errors.push(`${c.label}不能为空`);
      continue;
    }
    record[c.key] = v;
  }
  // 人员成对校验：填了工号却查不到姓名时，允许从名册补；两者都填必须一致
  for (const prefix of new Set(cols.filter((c) => c.person).map((c) => c.person))) {
    const nameKey = `${prefix === 'owner' ? 'owner' : prefix}_name`;
    const empKey = `${prefix === 'owner' ? 'owner' : prefix}_emp_no`;
    const nm = record[nameKey] || '';
    const emp = record[empKey] || '';
    if (emp) {
      const known = plan.personByEmp(ctx.projectId, emp);
      const user = db.prepare("SELECT name FROM users WHERE emp_no=? AND status='active'").get(emp);
      const realName = known?.name || user?.name;
      if (realName) {
        if (nm && nm !== realName) errors.push(`工号 ${emp} 对应的是「${realName}」，与填写的「${nm}」不一致`);
        record[nameKey] = realName;
      } else if (!nm) {
        // 名册里没有这个人：默认按录入的姓名补进名册
        record[nameKey] = '';
        errors.push(`工号 ${emp} 尚未在项目人员名册中，请先在「人员管理」维护或填写姓名`);
      }
      record[empKey] = emp;
    }
  }
  // Tab 归属：填了就必须是当前场景下已有的 Tab；没填落第一个
  if (record.data_type) {
    const tabs = plan.ensureTabs(ctx.projectId, module).map((t) => t.name);
    if (tabs.length && !tabs.includes(record.data_type)) errors.push(`数据类型「${record.data_type}」不存在，请先在 Tab 配置中创建`);
  }
  return { record, errors };
}

/**
 * 解析整个工作簿
 * 说明页（填写说明 / 说明 / readme）视为已知但不导入，不计入「未识别工作表」噪音。
 */
const GUIDE_SHEET = /^(填写说明|说明|readme|指南)$/i;
async function parseWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const sheets = [];
  for (const ws of wb.worksheets) {
    const name = String(ws.name || '').trim();
    const hit = SHEET_MODULES.find((m) => m.names.some((n) => normHeader(name) === normHeader(n) || normHeader(name).startsWith(normHeader(n))));
    if (!hit) { sheets.push({ sheet: name, module: null, skipped: true, guide: GUIDE_SHEET.test(name) }); continue; }
    const parsed = parseSheet(ws, hit.key);
    sheets.push({ sheet: name, module: hit.key, label: hit.label, ...parsed });
  }
  const unknown = sheets.filter((s) => s.skipped && !s.guide);
  return { sheets, unknown };
}

/** 预览：逐行给出「新增 / 更新 / 错误」判定 */
function preview(projectId, parsed) {
  const result = { sheets: [], total: { rows: 0, valid: 0, invalid: 0, create: 0, update: 0 } };
  for (const s of parsed.sheets) {
    if (s.skipped) continue;
    const ctx = { projectId };
    const rows = (s.rows || []).slice(0, MAX_ROWS).map((r) => {
      if (s.module === 'people') {
        const name = String(r.data.name || '').trim();
        const emp = String(r.data.emp_no || '').trim();
        const errs = [];
        if (!name) errs.push('姓名不能为空');
        if (!emp) errs.push('工号不能为空');
        const exist = emp ? plan.personByEmp(projectId, emp) : null;
        return { rowNumber: r.rowNumber, action: errs.length ? 'error' : exist ? 'update' : 'create', errors: errs, data: { name, emp_no: emp, role_label: String(r.data.role_label || '').trim() } };
      }
      const { record, errors } = validateRow(s.module, r.data, ctx);
      return { rowNumber: r.rowNumber, action: errors.length ? 'error' : 'create', errors, data: record };
    });
    const valid = rows.filter((r) => r.action !== 'error').length;
    result.sheets.push({ module: s.module, label: s.label, sheet: s.sheet, headerRow: s.headerRow, headers: s.headers, rows });
    result.total.rows += rows.length;
    result.total.valid += valid;
    result.total.invalid += rows.length - valid;
    result.total.create += rows.filter((r) => r.action === 'create').length;
    result.total.update += rows.filter((r) => r.action === 'update').length;
  }
  return result;
}

/** 执行导入：只处理预览里 action !== 'error' 的行 */
function commit(projectId, project, previewResult, user) {
  const summary = { created: {}, updated: {}, errors: [], peopleAdded: 0 };
  for (const s of previewResult.sheets || []) {
    const label = s.label || s.module;
    summary.created[label] = 0;
    summary.updated[label] = 0;
    if (s.module === 'people') {
      let order = db.prepare('SELECT COALESCE(MAX(sort_order),0) m FROM project_people WHERE project_id=?').get(projectId).m;
      for (const r of s.rows) {
        if (r.action === 'error') continue;
        order += 10;
        const res = plan.upsertPerson(projectId, r.data, order);
        if (res.error) { summary.errors.push(`人员管理 第 ${r.rowNumber} 行：${res.error}`); continue; }
        if (res.created) summary.created[label] += 1; else summary.updated[label] += 1;
      }
      continue;
    }
    for (const r of s.rows) {
      if (r.action === 'error') continue;
      // 业务行：先把人员补进名册（不建系统账号），再交给业务服务落库
      try {
        registerPeople(projectId, s.module, r.data, summary, user);
        const res = svc.createRecord(s.module, project, r.data, user);
        if (res.errors) {
          summary.errors.push(`${label} 第 ${r.rowNumber} 行：${res.errors.join('；')}`);
          continue;
        }
        summary.created[label] += 1;
        addHistory({ projectId, module: s.module, recordId: res.record.id, user, action: 'create', note: `通过表格导入创建${label}「${res.record.title}」` });
      } catch (e) {
        summary.errors.push(`${label} 第 ${r.rowNumber} 行：${e.message}`);
      }
    }
  }
  return summary;
}

/** 把业务行里出现的新人员补进名册，保证下拉框与人员矩阵里能选到 */
function registerPeople(projectId, module, record, summary) {
  const prefixes = module === 'requirements' ? ['se', 'owner']
    : module === 'transactions' ? ['lab_owner', 'site_tracker']
      : module === 'trainings' ? ['trainer'] : ['owner'];
  let order = db.prepare('SELECT COALESCE(MAX(sort_order),0) m FROM project_people WHERE project_id=?').get(projectId).m;
  for (const p of prefixes) {
    const emp = record[`${p}_emp_no`];
    const name = record[`${p}_name`];
    if (!emp || !name) continue;
    if (plan.personByEmp(projectId, emp)) continue;
    order += 10;
    const res = plan.upsertPerson(projectId, { name, emp_no: emp, role_label: '其他' }, order);
    if (!res.error) summary.peopleAdded += 1;
  }
}

const TEMPLATE_SHEETS = [
  { name: '关键需求', module: 'requirements', samples: [
    { data_type: '', title: '样例：算子融合性能优化', description: '补充背景与验收口径', status: '迭代开发', priority: 'P1', component: '算子融合', jdc_url: '', se_name: '王宇', se_emp_no: 'C0101', owner_name: '赵敏', owner_emp_no: 'C0102', plan_date: '2026-12-20', progress: '完成初版设计' },
  ] },
  { name: '事务跟踪', module: 'transactions', samples: [
    { data_type: '', title: '样例：客户现场环境搭建', detail: '现场协调事项', status: '开启', priority: 'P2', component: '通信库', lab_owner_name: '陈昊', lab_owner_emp_no: 'C0103', site_tracker_name: '刘洋', site_tracker_emp_no: 'C0104', plan_date: '2026-12-15', progress: '设备已到位', conclusion: '' },
  ] },
  { name: '问题列表', module: 'issues', samples: [
    { data_type: '现场问题', title: '样例：训练任务偶发卡死', customer: '客户A', occurred_date: '2026-12-01', device_type: '910B', version: '8.2.RC1', description: '现象与复现步骤', status: '开启', risk: '高', component: '通信库', dts_no: 'DTS-001', issue_url: '', owner_name: '赵敏', owner_emp_no: 'C0102', plan_date: '2026-12-10', actual_date: '', root_cause: '' },
  ] },
  { name: '培训', module: 'trainings', samples: [
    { title: '样例：CANN 8.2 新特性培训', trainer_name: '李涵', trainer_emp_no: 'C0002', train_time: '2026-12-12 14:00', status: '待开始', material_url: '', video_url: '' },
  ] },
  { name: '负向改进', module: 'improvements', samples: [
    { title: '样例：版本转测延期复盘', category: '流程改进', customer: '内部', occurred_at: '2026-11-28', description: '复盘背景', status: '开启', plan_date: '2026-12-25', owner_name: '孙倩', owner_emp_no: 'C0105', expected_goal: '转测准点率提升', miss_reason: '', improvement_plan: '' },
  ] },
  { name: '人员管理', module: 'people', samples: [
    { name: '王宇', emp_no: 'C0101', role_label: '开发' },
  ] },
];

/** 生成导入模板：每个业务一个 Sheet，表头带必填标记，附一行样例与填写说明 */
async function buildTemplate(projectName) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CANN 管理平台';
  for (const s of TEMPLATE_SHEETS) {
    const ws = wb.addWorksheet(s.name.slice(0, 30));
    const cols = SHEET_COLUMNS[s.module];
    ws.columns = cols.map((c) => ({ header: `${c.label}${c.required ? ' *' : ''}`, key: c.key, width: Math.max(12, Math.min(34, c.label.length * 2 + 8)) }));
    ws.getRow(1).eachCell((cell) => excelHeadCell(cell));
    ws.getRow(1).height = 24;
    s.samples.forEach((sample) => {
      const r = ws.addRow(sample);
      r.eachCell({ includeEmpty: true }, (cell) => excelBodyCell(cell));
    });
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    const tips = [];
    if (s.module !== 'people') {
      tips.push('数据类型列可留空，留空时归入该场景的第一个 Tab；也可填该场景已配置的 Tab 名称');
      tips.push('带 * 的列为必填；日期支持 2026-12-01 / 2026/12/1 / 2026年12月1日 等写法');
      tips.push('人员请填工号，系统按工号匹配项目人员名册；名册里没有的人会按填写姓名自动补入名册（不创建系统账号）');
    } else {
      tips.push('人员管理只维护项目人员名册（姓名 / 工号 / 角色），不会创建或修改系统登录账号');
      tips.push('工号是唯一标识：已存在则更新姓名与角色，不存在则新增');
    }
    const note = ws.addRow([]);
    note.getCell(1).value = `填写说明：${tips.join('；')}`;
    note.getCell(1).font = { name: EXCEL_FONT, size: 9, color: { argb: 'FF64748B' } };
    note.getCell(1).alignment = { wrapText: true, vertical: 'top' };
    ws.mergeCells(note.number, 1, note.number, cols.length);
    note.height = 42;
  }
  const guide = wb.addWorksheet('填写说明');
  guide.columns = [{ width: 22 }, { width: 90 }];
  const guideHead = guide.addRow(['Sheet 名称', '对应的业务模块与说明']);
  guideHead.height = 24;
  guideHead.eachCell((cell) => excelHeadCell(cell));
  for (const s of TEMPLATE_SHEETS) {
    const r = guide.addRow([s.name, s.module === 'people' ? '项目人员名册：姓名 / 工号 / 角色，不涉及系统账号' : `${s.name}数据，导入后可在对应页面按 Tab 查看`]);
    r.eachCell({ includeEmpty: true }, (cell) => excelBodyCell(cell));
  }
  const warnRow = guide.addRow(['注意', `单个 Sheet 最多导入 ${MAX_ROWS} 行；解析失败的行会单独报错，其余行仍然导入`]);
  warnRow.eachCell({ includeEmpty: true }, (cell) => excelBodyCell(cell));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * 整包导出：把整个项目的业务数据与人员名册导出成一个 xlsx，一个业务一个 Sheet。
 * 列与导入模板完全一致（同一份 SHEET_COLUMNS），所以「导出 → 离线修改 → 再导入」是闭环的。
 *
 * 注意：导入只做新增（人员按工号更新），回导整包会产生重复记录，
 * 适合做备份、跨项目迁移与线下核对，不适合原样回灌同一个项目。
 *
 * @param {string} projectId
 * @param {{ projectName?: string, modules?: string[] }} opts modules 为允许导出的模块（含 people）
 */
async function buildExport(projectId, { projectName = '', modules } = {}) {
  const allowed = new Set(modules && modules.length ? modules : SHEET_MODULES.map((m) => m.key));
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CANN 项目管理平台';
  wb.created = new Date();
  const counts = {};

  for (const def of SHEET_MODULES) {
    if (!allowed.has(def.key)) continue;
    const cols = SHEET_COLUMNS[def.key];
    const ws = wb.addWorksheet(def.names[0].slice(0, 30));
    ws.columns = cols.map((c) => ({ header: `${c.label}${c.required ? ' *' : ''}`, key: c.key, width: Math.max(12, Math.min(34, c.label.length * 2 + 8)) }));
    ws.getRow(1).eachCell((cell) => excelHeadCell(cell));
    ws.getRow(1).height = 24;
    ws.views = [{ state: 'frozen', ySplit: 1 }];

    let records = [];
    if (def.key === 'people') {
      records = plan.listPeople(projectId);
    } else {
      const table = { requirements: 'requirements', transactions: 'transactions', issues: 'issues', trainings: 'trainings', improvements: 'improvements' }[def.key];
      records = db.prepare(`SELECT * FROM ${table} WHERE project_id=? AND deleted_at IS NULL ORDER BY created_at ASC, rowid ASC`).all(projectId);
    }
    for (const rec of records) {
      const row = {};
      for (const c of cols) {
        const v = rec[c.key];
        row[c.key] = v === null || v === undefined ? '' : String(v);
      }
      const added = ws.addRow(row);
      added.eachCell({ includeEmpty: true }, (cell) => excelBodyCell(cell));
    }
    counts[def.key] = records.length;
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
  }

  const guide = wb.addWorksheet('填写说明');
  guide.columns = [{ width: 22 }, { width: 96 }];
  const guideHead = guide.addRow(['Sheet 名称', '内容与说明']);
  guideHead.height = 24;
  guideHead.eachCell((cell) => excelHeadCell(cell));
  for (const def of SHEET_MODULES) {
    if (!allowed.has(def.key)) continue;
    const n = counts[def.key] || 0;
    const r = guide.addRow([def.names[0], def.key === 'people'
      ? `项目人员名册（姓名 / 工号 / 角色）共 ${n} 人，不涉及系统登录账号`
      : `${def.label}数据共 ${n} 条，列与导入模板一致`]);
    r.eachCell({ includeEmpty: true }, (cell) => excelBodyCell(cell));
  }
  guide.addRow([]);
  const tailRows = [
    ['导出时间', nowISO()],
    ['导出范围', '当前项目下所有未删除的记录，不受列表筛选与 Tab 影响'],
    ['再次导入', '导入按「新增」处理（人员按工号更新），整包原样回灌会产生重复记录；建议只用于备份、跨项目迁移与线下核对'],
    ['修改后导入', '可直接在导出的文件里增删改行再导入；带 * 的列为必填，日期支持 2026-12-01 / 2026/12/1 / 2026年12月1日'],
  ];
  for (const t of tailRows) {
    const r = guide.addRow(t);
    r.eachCell({ includeEmpty: true }, (cell) => excelBodyCell(cell));
  }
  guide.getColumn(2).alignment = { wrapText: true, vertical: 'top' };
  return { buffer: Buffer.from(await wb.xlsx.writeBuffer()), counts };
}

module.exports = {
  SHEET_MODULES, SHEET_COLUMNS, MAX_ROWS,
  parseWorkbook, preview, commit, buildTemplate, buildExport, toDateText, normHeader,
};
