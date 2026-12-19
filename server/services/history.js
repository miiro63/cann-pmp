'use strict';
const { db, nowISO, uid } = require('../db');

const FIELD_LABELS = {
  title: '概述', description: '描述', detail: '详情', status: '状态', priority: '优先级', risk: '风险等级',
  progress: '进展', component: '责任组件', plan_date: '计划完成时间', actual_date: '实际解决时间',
  owner_name: '责任人', owner_emp_no: '责任人工号', se_name: '需求分析SE', se_emp_no: 'SE工号',
  lab_owner_name: '实验室责任人', site_tracker_name: '现场跟踪人', trainer_name: '培训人',
  jdc_url: 'JDC链接', issue_url: 'Issue链接', dts_no: 'DTS单号', conclusion: '结论归档',
  root_cause: '问题根因', customer: '客户', category: '类别', occurred_date: '问题发生日期',
  occurred_at: '回溯时间', device_type: '设备类型', version: '版本', expected_goal: '预期达成目标',
  miss_reason: '未达成原因', improvement_plan: '后续改进计划', material_url: '材料归档链接',
  video_url: '录屏归档链接', train_time: '培训时间', landing_version: '落地版本', total: '合计',
};

// 同名字段在不同场景的显示名不同（actual_date：需求叫「实际交付时间」，问题叫「实际解决时间」）
const MODULE_FIELD_LABELS = {
  requirements: { actual_date: '实际交付时间', plan_date: '计划交付时间' },
};

const TRACKED_FIELDS = {
  requirements: ['title', 'description', 'status', 'priority', 'component', 'plan_date', 'actual_date', 'landing_version', 'jdc_url', 'owner_name', 'owner_emp_no', 'se_name', 'se_emp_no'],
  transactions: ['title', 'detail', 'status', 'priority', 'component', 'plan_date', 'lab_owner_name', 'lab_owner_emp_no', 'site_tracker_name', 'site_tracker_emp_no', 'conclusion'],
  issues: ['title', 'description', 'status', 'risk', 'component', 'plan_date', 'actual_date', 'root_cause', 'customer', 'device_type', 'version', 'dts_no', 'issue_url', 'owner_name', 'owner_emp_no'],
  improvements: ['title', 'description', 'status', 'category', 'plan_date', 'customer', 'occurred_at', 'expected_goal', 'miss_reason', 'improvement_plan', 'owner_name', 'owner_emp_no'],
  trainings: ['title', 'status', 'train_time', 'material_url', 'video_url', 'trainer_name', 'trainer_emp_no'],
};

function diffChanges(module, before, after, fields) {
  const changes = [];
  const list = fields || TRACKED_FIELDS[module] || [];
  for (const field of list) {
    if (!(field in after)) continue;
    const oldVal = before ? before[field] : null;
    const newVal = after[field];
    const norm = (v) => (v === null || v === undefined ? '' : String(v));
    if (norm(oldVal) !== norm(newVal)) {
      changes.push({ field, old: oldVal, new: newVal });
    }
  }
  return changes;
}

function addHistory({ projectId, module, recordId, user, action, changes = [], note, createdAt }) {
  const ts = createdAt || nowISO();
  const insert = db.prepare(`INSERT INTO business_histories
    (id,project_id,module,record_id,user_id,user_name,user_emp_no,action,field,old_value,new_value,note,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  if (!changes.length) {
    insert.run(uid(), projectId, module, recordId, user?.id || null, user?.name || null, user?.emp_no || null,
      action, null, null, null, note || '', ts);
  } else {
    for (const c of changes) {
      insert.run(uid(), projectId, module, recordId, user?.id || null, user?.name || null, user?.emp_no || null,
        action, c.field, c.old === null || c.old === undefined ? '' : String(c.old),
        c.new === null || c.new === undefined ? '' : String(c.new), note || '', ts);
    }
  }
}

function historyTimeline(projectId, module, recordId) {
  const rows = db.prepare(`SELECT * FROM business_histories WHERE project_id = ? AND module = ? AND record_id = ?
    ORDER BY created_at DESC, rowid DESC`).all(projectId, module, recordId);
  const byModule = MODULE_FIELD_LABELS[module] || {};
  return rows.map((r) => ({ ...r, field_label: byModule[r.field] || FIELD_LABELS[r.field] || r.field }));
}

module.exports = { FIELD_LABELS, TRACKED_FIELDS, diffChanges, addHistory, historyTimeline };
