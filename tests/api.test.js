'use strict';
/**
 * CANN PMP 接口冒烟与权限自动化测试
 * 运行：npm test（需先启动服务：npm start）
 */
const test = require('node:test');
const assert = require('node:assert');
const base = process.env.TEST_BASE || 'http://localhost:3000';

class Client {
  constructor() { this.cookie = ''; }
  async req(path, { method = 'GET', body, raw = false } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(this.cookie ? { Cookie: this.cookie } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of setCookies) {
      const pair = c.split(';')[0];
      if (pair.startsWith('cann_sid=')) this.cookie = pair;
    }
    if (raw) return res;
    let data = null;
    const type = res.headers.get('content-type') || '';
    if (type.includes('application/json')) data = await res.json();
    else data = await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  login(username, password) { return this.req('/api/auth/login', { method: 'POST', body: { username, password } }); }
}

const admin = new Client();
const worker = new Client();
let projectId = null;
let requirementId = null;

test('未登录用户不能访问业务数据', async () => {
  const anon = new Client();
  const res = await anon.req('/api/projects');
  assert.equal(res.status, 401);
});

test('待审批用户不能登录', async () => {
  const res = await admin.login('wujun', 'Cann@2024');
  assert.equal(res.status, 403);
  assert.match(res.data.error, /审批/);
});

test('超级管理员可以登录', async () => {
  const res = await admin.login('admin', 'Cann@2024');
  assert.equal(res.status, 200);
  assert.equal(res.data.user.role, 'super_admin');
});

test('创建测试项目并添加普通成员', async () => {
  const suffix = Date.now().toString().slice(-6);
  let res = await admin.req('/api/projects', {
    method: 'POST',
    body: { name: `自动化测试项目 ${suffix}`, code: `AUTO-${suffix}`, description: '接口自动化测试专用项目' },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  projectId = res.data.project.id;

  const users = await admin.req('/api/admin/users?status=active');
  const wangyu = users.data.users.find((u) => u.emp_no === 'C0101');
  assert.ok(wangyu, '演示用户王宇应存在');

  res = await admin.req(`/api/projects/${projectId}/members`, { method: 'POST', body: { user_id: wangyu.id } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
});

test('管理员可以在项目中新增需求，普通成员默认不能编辑', async () => {
  let res = await admin.req(`/api/projects/${projectId}/requirements`, {
    method: 'POST',
    body: {
      title: '自动化测试需求：训练吞吐优化', description: '用于验证权限与预警',
      status: '开发中', priority: 'P1', se_name: '赵敏', se_emp_no: 'C0102',
      owner_name: '王宇', owner_emp_no: 'C0101', component: '通信库',
      plan_date: new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10) + 'T18:00',
      progress: '初始进展',
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  requirementId = res.data.record.id;

  res = await worker.login('wangyu', 'Cann@2024');
  assert.equal(res.status, 200);

  res = await worker.req(`/api/projects/${projectId}/requirements/${requirementId}`, { method: 'PATCH', body: { title: '越权修改标题' } });
  assert.equal(res.status, 403);

  res = await worker.req(`/api/projects/${projectId}/requirements/${requirementId}`, { method: 'DELETE' });
  assert.equal(res.status, 403);
});

test('普通用户只能看到本人负责或参与的数据', async () => {
  const res = await worker.req(`/api/projects/${projectId}/requirements?pageSize=20`);
  assert.equal(res.status, 200);
  assert.ok(res.data.pagination.total >= 1);
  for (const item of res.data.items) {
    assert.ok([item.owner_emp_no, item.se_emp_no, item.submitter_emp_no].includes('C0101'), '返回了非本人相关记录');
  }
});

test('管理员授权后普通用户可以修改本人记录，但不能修改责任人字段', async () => {
  const members = await admin.req(`/api/projects/${projectId}/members`);
  const member = members.data.members.find((m) => m.emp_no === 'C0101');
  let res = await admin.req(`/api/projects/${projectId}/members/${member.id}`, { method: 'PATCH', body: { perm_edit: 1 } });
  assert.equal(res.status, 200);

  res = await worker.req(`/api/projects/${projectId}/requirements/${requirementId}`, { method: 'PATCH', body: { title: '普通用户更新标题', owner_name: '赵敏', owner_emp_no: 'C0102' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.record.title, '普通用户更新标题');
  assert.equal(res.data.record.owner_emp_no, 'C0101', '普通用户不应能修改当前责任人');
});

test('跨项目访问被拒绝', async () => {
  const own = await worker.req('/api/projects');
  const ownIds = own.data.projects.map((p) => p.id);
  const all = await admin.req('/api/projects');
  const other = all.data.projects.find((p) => !ownIds.includes(p.id));
  assert.ok(other, '应存在普通用户未加入的项目');
  const res = await worker.req(`/api/projects/${other.id}/dashboard`);
  assert.equal(res.status, 403);
});

test('预警扫描具备幂等性', async () => {
  const first = await admin.req(`/api/projects/${projectId}/alerts/scan`, { method: 'POST' });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.ok(first.data.created >= 1, '应当生成至少一条预警');
  const second = await admin.req(`/api/projects/${projectId}/alerts/scan`, { method: 'POST' });
  assert.equal(second.data.created, 0, '同一天重复扫描不应重复生成预警');
});

test('导出遵循筛选与权限', async () => {
  let res = await admin.req(`/api/projects/${projectId}/requirements/export?format=csv`, { raw: true });
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, /需求概述/);
  assert.match(text, /普通用户更新标题/);

  const members = await admin.req(`/api/projects/${projectId}/members`);
  const member = members.data.members.find((m) => m.emp_no === 'C0101');
  await admin.req(`/api/projects/${projectId}/members/${member.id}`, { method: 'PATCH', body: { perm_export: 0 } });
  res = await worker.req(`/api/projects/${projectId}/requirements/export?format=csv`, { raw: true });
  assert.equal(res.status, 403);
});

test('周报统计与 PDF 导出', async () => {
  const def = await admin.req(`/api/projects/${projectId}/reports/default-period`);
  assert.equal(def.status, 200);
  let res = await admin.req(`/api/projects/${projectId}/reports/preview`, {
    method: 'POST', body: { start: def.data.start, end: def.data.end },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.report.project.id, projectId);

  res = await admin.req(`/api/projects/${projectId}/reports`, {
    method: 'POST', body: { start: def.data.start, end: def.data.end, summary: '自动化测试周报' },
  });
  assert.equal(res.status, 201);
  const reportId = res.data.id;

  res = await admin.req(`/api/projects/${projectId}/reports/${reportId}/download?format=pdf`, { raw: true });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /pdf/);
});

test('审计日志仅超级管理员可访问', async () => {
  let res = await admin.req('/api/audit-logs?pageSize=20');
  assert.equal(res.status, 200);
  assert.ok(res.data.total > 0);
  res = await worker.req('/api/audit-logs');
  assert.equal(res.status, 403);
});

test('通知未读数与已读操作', async () => {
  let res = await worker.req('/api/notifications/unread-count');
  assert.equal(res.status, 200);
  const before = res.data.count;
  res = await worker.req('/api/notifications/read-all', { method: 'POST' });
  assert.equal(res.status, 200);
  res = await worker.req('/api/notifications/unread-count');
  assert.equal(res.data.count, 0);
  assert.ok(before >= 0);
});

test('项目归档后禁止新增业务记录', async () => {
  let res = await admin.req(`/api/projects/${projectId}/archive`, { method: 'POST' });
  assert.equal(res.status, 200);
  res = await admin.req(`/api/projects/${projectId}/requirements`, {
    method: 'POST', body: { title: '归档后新增', status: '需求澄清', priority: 'P2', plan_date: '2027-01-01T18:00', se_name: '赵敏', se_emp_no: 'C0102', owner_name: '王宇', owner_emp_no: 'C0101', progress: '测试' },
  });
  assert.equal(res.status, 403);
  res = await admin.req(`/api/projects/${projectId}/restore`, { method: 'POST' });
  assert.equal(res.status, 200);
});

test('管理员无需加入项目即可查看全部项目数据', async () => {
  const adminClient = new Client();
  const res = await adminClient.login('lihan', 'Cann@2024');
  assert.equal(res.status, 200);
  assert.equal(res.data.user.role, 'admin');

  const list = await adminClient.req('/api/projects');
  const ids = list.data.projects.map((p) => p.id);
  assert.ok(ids.includes(projectId), '管理员应能看到未被加入的项目');

  const dash = await adminClient.req(`/api/projects/${projectId}/dashboard`);
  assert.equal(dash.status, 200, JSON.stringify(dash.data));

  const reqs = await adminClient.req(`/api/projects/${projectId}/requirements?pageSize=5`);
  assert.equal(reqs.status, 200);
});

test('项目管理员仅可见被加入的项目，且在项目内拥有管理员权限', async () => {
  const pa = new Client();
  let res = await pa.login('sunqian', 'Cann@2024');
  assert.equal(res.status, 200);
  assert.equal(res.data.user.role, 'project_admin');

  const list = await pa.req('/api/projects');
  const codes = list.data.projects.map((p) => p.code);
  assert.deepEqual(codes, ['CANN-TRAIN'], '项目管理员应只看到被加入的项目');

  res = await pa.req(`/api/projects/${projectId}/dashboard`);
  assert.equal(res.status, 403, '未加入的项目应拒绝访问');

  res = await pa.req('/api/projects/' + list.data.projects[0].id);
  assert.equal(res.data.access.isProjectAdmin, true);
  assert.equal(res.data.access.canDelete, true);
});

test('普通用户可申请加入项目，仅管理员可审批并即时生效', async () => {
  const applicant = new Client();
  let res = await applicant.login('zhengnan', 'Cann@2024');
  assert.equal(res.status, 200);
  assert.equal(res.data.user.role, 'user');

  const avail = await applicant.req('/api/applications/available-projects');
  assert.ok(avail.data.projects.some((p) => p.id === projectId), '测试项目应出现在可申请列表');

  res = await applicant.req(`/api/projects/${projectId}/requirements?pageSize=5`);
  assert.equal(res.status, 403, '申请前不应能访问项目数据');

  res = await applicant.req('/api/applications', { method: 'POST', body: { project_id: projectId, reason: '自动化测试申请' } });
  assert.equal(res.status, 201, JSON.stringify(res.data));

  res = await applicant.req('/api/applications', { method: 'POST', body: { project_id: projectId } });
  assert.equal(res.status, 409, '重复申请应被拒绝');

  const mine = await applicant.req('/api/applications/mine');
  const appId = mine.data.applications.find((a) => a.project_id === projectId).id;
  assert.ok(appId);

  res = await worker.req(`/api/applications/${appId}/approve`, { method: 'POST', body: { preset: 'view' } });
  assert.equal(res.status, 403, '普通用户不能审批加入申请');

  res = await admin.req(`/api/applications/${appId}/approve`, { method: 'POST', body: { preset: 'view', note: '自动化测试通过' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));

  res = await applicant.req('/api/projects');
  assert.ok(res.data.projects.some((p) => p.id === projectId), '审批通过后应出现在项目列表');

  res = await applicant.req(`/api/projects/${projectId}/requirements?pageSize=5`);
  assert.equal(res.status, 200);
});

test('角色调整支持项目管理员', async () => {
  const users = await admin.req('/api/admin/users?keyword=周杰');
  const zhou = users.data.users.find((u) => u.emp_no === 'C0106');
  assert.ok(zhou);
  let res = await admin.req(`/api/admin/users/${zhou.id}/role`, { method: 'POST', body: { role: 'project_admin' } });
  assert.equal(res.status, 200);
  const after = await admin.req('/api/admin/users?keyword=周杰');
  assert.equal(after.data.users.find((u) => u.id === zhou.id).role, 'project_admin');
  res = await admin.req(`/api/admin/users/${zhou.id}/role`, { method: 'POST', body: { role: 'user' } });
  assert.equal(res.status, 200);
});

test('周报导出仅限超管/管理员/项目管理员，项目内管理员也不行', async () => {
  const created = await admin.req(`/api/projects/${projectId}/reports`, {
    method: 'POST', body: { start: '2026-11-16', end: '2026-11-22', summary: '权限测试周报' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const reportId = created.data.id;

  // 普通用户：连周报列表和下载都应拒绝
  for (const path of [`/reports`, `/reports/${reportId}/download?format=pdf`, `/reports/${reportId}/download?format=xlsx`]) {
    const res = await worker.req(`/api/projects/${projectId}${path}`, { raw: true });
    assert.equal(res.status, 403, `${path} 应拒绝普通用户`);
  }

  // 普通用户被设为项目内管理员后依然不能下载
  const members = await admin.req(`/api/projects/${projectId}/members`);
  const wy = members.data.members.find((m) => m.emp_no === 'C0101');
  assert.ok(wy, '王宇应是测试项目成员');
  const promoted = await admin.req(`/api/projects/${projectId}/members/${wy.id}`, {
    method: 'PATCH', body: { role_in_project: 'admin' },
  });
  assert.equal(promoted.status, 200, JSON.stringify(promoted.data));
  const res2 = await worker.req(`/api/projects/${projectId}/reports/${reportId}/download?format=pdf`, { raw: true });
  assert.equal(res2.status, 403, '项目内管理员不应获得周报导出权限');
  await admin.req(`/api/projects/${projectId}/members/${wy.id}`, { method: 'PATCH', body: { role_in_project: 'member' } });

  // 管理员可以下载 PDF 与 Excel
  const adminClient = new Client();
  await adminClient.login('lihan', 'Cann@2024');
  const pdf = await adminClient.req(`/api/projects/${projectId}/reports/${reportId}/download?format=pdf`, { raw: true });
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-type') || '', /pdf/);
  const xlsx = await adminClient.req(`/api/projects/${projectId}/reports/${reportId}/download?format=xlsx`, { raw: true });
  assert.equal(xlsx.status, 200);
  assert.match(xlsx.headers.get('content-type') || '', /spreadsheetml/);
});
