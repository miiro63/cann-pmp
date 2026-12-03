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
