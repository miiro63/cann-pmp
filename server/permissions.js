'use strict';
const { db } = require('./db');

const MODULES = ['requirements', 'transactions', 'issues', 'improvements', 'trainings'];

const PERSON_FIELDS = {
  requirements: ['owner_user_id', 'owner_emp_no', 'se_user_id', 'se_emp_no'],
  transactions: ['lab_owner_user_id', 'lab_owner_emp_no', 'site_tracker_user_id', 'site_tracker_emp_no'],
  issues: ['owner_user_id', 'owner_emp_no'],
  improvements: ['owner_user_id', 'owner_emp_no'],
  trainings: ['trainer_user_id', 'trainer_emp_no'],
};

function getMembership(projectId, userId) {
  return db.prepare('SELECT * FROM project_members WHERE project_id = ? AND user_id = ?').get(projectId, userId);
}

function getModulePermission(projectId, userId, module) {
  return db.prepare('SELECT * FROM module_permissions WHERE project_id = ? AND user_id = ? AND module = ?')
    .get(projectId, userId, module);
}

function getAccess(user, projectId) {
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
  if (!project) return null;
  const isSuper = user.role === 'super_admin';
  const membership = getMembership(projectId, user.id);
  const base = {
    project,
    isSuper,
    membership,
    isProjectAdmin: isSuper || (membership && membership.role_in_project === 'admin') || user.role === 'admin' && !!membership,
    viewAll: isSuper || (membership && membership.role_in_project === 'admin') || (membership && membership.perm_view === 1),
    canCreate: isSuper || (membership ? membership.perm_create === 1 || membership.role_in_project === 'admin' : false),
    canEdit: isSuper || (membership ? membership.perm_edit === 1 || membership.role_in_project === 'admin' : false),
    canDelete: isSuper || (membership ? membership.perm_delete === 1 || membership.role_in_project === 'admin' : false),
    canExport: isSuper || (membership ? membership.perm_export === 1 || membership.role_in_project === 'admin' : false),
    canWorkload: isSuper || (membership ? membership.perm_workload === 1 || membership.role_in_project === 'admin' : false),
    canDashboard: isSuper || (membership ? membership.perm_dashboard === 1 || membership.role_in_project === 'admin' : true),
    canReport: isSuper || (membership ? membership.perm_report === 1 || membership.role_in_project === 'admin' : false),
    canNotify: isSuper || (membership ? membership.perm_notify === 1 || membership.role_in_project === 'admin' : false),
    canAlert: isSuper || (membership ? membership.perm_alert === 1 || membership.role_in_project === 'admin' : false),
  };
  base.visible = isSuper || !!membership;
  base.modules = {};
  for (const m of MODULES) {
    const mp = membership ? getModulePermission(projectId, user.id, m) : null;
    base.modules[m] = {
      view: mp ? mp.can_view === 1 : base.visible,
      create: mp ? mp.can_create === 1 : base.canCreate,
      edit: mp ? mp.can_edit === 1 : base.canEdit,
      delete: mp ? mp.can_delete === 1 : base.canDelete,
    };
  }
  return base;
}

function moduleAction(access, module, action) {
  const mp = access.modules[module];
  if (!mp) return false;
  if (action === 'view') return mp.view;
  if (action === 'create') return mp.create && access.project.status === 'active';
  if (action === 'edit') return mp.edit && access.project.status === 'active';
  if (action === 'delete') return mp.delete && access.project.status === 'active';
  if (action === 'export') return access.canExport || access.isSuper;
  return false;
}

function scopeFilter(access, module, alias = 't') {
  if (access.viewAll) return { sql: '', params: [] };
  const fields = PERSON_FIELDS[module] || [];
  const clauses = fields.map((f) => `${alias}.${f} = ?`);
  const params = fields.map(() => access.userId);
  if (module === 'requirements') {
    clauses.push(`${alias}.se_emp_no = ?`, `${alias}.owner_emp_no = ?`, `${alias}.submitter_emp_no = ?`, `${alias}.submitter_id = ?`);
    params.push(access.userEmp, access.userEmp, access.userEmp, access.userId);
  } else if (module === 'transactions') {
    clauses.push(`${alias}.lab_owner_emp_no = ?`, `${alias}.site_tracker_emp_no = ?`, `${alias}.submitter_emp_no = ?`, `${alias}.submitter_id = ?`);
    params.push(access.userEmp, access.userEmp, access.userEmp, access.userId);
  } else {
    clauses.push(`${alias}.owner_emp_no = ?`, `${alias}.submitter_emp_no = ?`, `${alias}.submitter_id = ?`);
    params.push(access.userEmp, access.userEmp, access.userId);
    if (module === 'trainings') {
      clauses.push(`${alias}.trainer_emp_no = ?`);
      params.push(access.userEmp);
    }
  }
  return { sql: ` AND (${clauses.join(' OR ')})`, params };
}

function canViewRecord(access, module, record) {
  if (access.viewAll) return true;
  const emp = access.userEmp;
  const uidv = access.userId;
  if (module === 'requirements') {
    return [record.owner_emp_no, record.se_emp_no, record.submitter_emp_no].includes(emp)
      || [record.owner_user_id, record.se_user_id, record.submitter_id].includes(uidv);
  }
  if (module === 'transactions') {
    return [record.lab_owner_emp_no, record.site_tracker_emp_no, record.submitter_emp_no].includes(emp)
      || [record.lab_owner_user_id, record.site_tracker_user_id, record.submitter_id].includes(uidv);
  }
  if (module === 'trainings') {
    return [record.trainer_emp_no, record.submitter_emp_no].includes(emp)
      || [record.trainer_user_id, record.submitter_id].includes(uidv);
  }
  return [record.owner_emp_no, record.submitter_emp_no].includes(emp)
    || [record.owner_user_id, record.submitter_id].includes(uidv);
}

function isRecordOwner(access, module, record) {
  const emp = access.userEmp;
  if (module === 'requirements') return record.owner_emp_no === emp || record.se_emp_no === emp;
  if (module === 'transactions') return record.lab_owner_emp_no === emp || record.site_tracker_emp_no === emp;
  if (module === 'trainings') return record.trainer_emp_no === emp;
  return record.owner_emp_no === emp;
}

function projectMiddleware(req, res, next) {
  const projectId = req.params.projectId || req.params.pid;
  const access = getAccess(req.user, projectId);
  if (!access || !access.visible) return res.status(403).json({ error: '无权访问该项目' });
  if (!access.canDashboard && req.method === 'GET') {
    // still allow module access; dashboard route checks separately
  }
  access.userId = req.user.id;
  access.userEmp = req.user.emp_no;
  access.userName = req.user.name;
  req.project = access.project;
  req.access = access;
  next();
}

function requireProjectAdmin(req, res, next) {
  if (!req.access.isProjectAdmin) return res.status(403).json({ error: '需要项目管理员权限' });
  next();
}

function requireModuleAction(action, module) {
  return (req, res, next) => {
    if (!moduleAction(req.access, module, action)) {
      const labels = { view: '查看', create: '新增', edit: '修改', delete: '删除', export: '导出' };
      return res.status(403).json({ error: `没有${labels[action] || '操作'}权限${req.project.status === 'archived' ? '（项目已归档，只读）' : ''}` });
    }
    next();
  };
}

module.exports = {
  MODULES,
  PERSON_FIELDS,
  getAccess,
  moduleAction,
  scopeFilter,
  canViewRecord,
  isRecordOwner,
  projectMiddleware,
  requireProjectAdmin,
  requireModuleAction,
};
