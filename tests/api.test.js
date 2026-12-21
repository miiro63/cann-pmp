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
      status: '迭代开发', priority: 'P1', se_name: '赵敏', se_emp_no: 'C0102',
      owner_name: '王宇', owner_emp_no: 'C0101', component: '通信库',
      plan_date: new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10) + 'T18:00',
      actual_date: '2026-12-18T10:30', landing_version: 'CANN 8.0.RC1（适配验证）',
      progress: '初始进展',
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  requirementId = res.data.record.id;
  assert.equal(res.data.record.landing_version, 'CANN 8.0.RC1（适配验证）');
  assert.ok(res.data.record.actual_date, '实际交付时间应落库');

  res = await worker.login('wangyu', 'Cann@2024');
  assert.equal(res.status, 200);

  res = await worker.req(`/api/projects/${projectId}/requirements/${requirementId}`, { method: 'PATCH', body: { title: '越权修改标题' } });
  assert.equal(res.status, 403);

  res = await worker.req(`/api/projects/${projectId}/requirements/${requirementId}`, { method: 'DELETE' });
  assert.equal(res.status, 403);
});

test('关键需求落地版本最长 256 字符，实际交付时间 / 落地版本会带进周报新增需求列表', async () => {
  let res = await admin.req(`/api/projects/${projectId}/requirements/${requirementId}`, { method: 'PATCH', body: { landing_version: 'V'.repeat(256) } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  res = await admin.req(`/api/projects/${projectId}/requirements/${requirementId}`, { method: 'PATCH', body: { landing_version: 'V'.repeat(257) } });
  assert.equal(res.status, 400);

  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  res = await admin.req(`/api/projects/${projectId}/reports/preview`, { method: 'POST', body: { start: today, end: today } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const mine = (res.data.report.requirements.newList || []).find((x) => x.title === '自动化测试需求：训练吞吐优化');
  assert.ok(mine, '本周新建的需求应出现在周报新增列表');
  assert.ok('landing_version' in mine && 'actual_date' in mine, '周报新增列表应带实际交付时间与落地版本');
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

test('周报邮件导出：.eml 收发件人为空、主题【请阅】、正文与网页一致且图表内嵌', async () => {
  const def = await admin.req(`/api/projects/${projectId}/reports/default-period`);
  assert.equal(def.status, 200);
  const created = await admin.req(`/api/projects/${projectId}/reports`, {
    method: 'POST', body: { start: def.data.start, end: def.data.end, summary: '邮件导出测试周报' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const reportId = created.data.id;

  const res = await admin.req(`/api/projects/${projectId}/reports/${reportId}/download?format=eml`, { raw: true });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') || '', /message\/rfc822/);
  assert.match(res.headers.get('content-disposition') || '', /\.eml/);
  const raw = Buffer.from(await res.arrayBuffer());
  const text = raw.toString('utf8');
  const head = text.slice(0, text.indexOf('\r\n\r\n'));

  // 头：收发件人留空；带 X-Unsent，Outlook 打开即为可发送的邮件；主题按 RFC 2047 编码
  assert.match(head, /^From: *\r?$/m, '发件人应为空');
  assert.match(head, /^To: *\r?$/m, '收件人应为空');
  assert.match(head, /^X-Unsent: 1\r?$/m, '应带 X-Unsent，Outlook 打开即可填收件人直接发送');
  assert.match(head, /^MIME-Version: 1\.0\r?$/m);
  assert.match(head, /Content-Type: multipart\/related; type="text\/html"; boundary="[^"]+"/);
  const subjMatch = head.match(/^Subject: ([\s\S]*?)\r?\n(?=[A-Za-z-]+:)/m);
  assert.ok(subjMatch, '应有 Subject 头');
  const subject = subjMatch[1].split(/\r?\n /).map((w) => Buffer.from(w.replace(/=\?UTF-8\?B\?|\?=/g, ''), 'base64').toString('utf8')).join('');
  // 标题日期格式：mm/dd-mm/dd
  assert.match(subject, /^【请阅】.+周报（\d{2}\/\d{2}-\d{2}\/\d{2}）$/);
  const mmdd = (d) => `${d.slice(5, 7)}/${d.slice(8, 10)}`;
  assert.ok(subject.includes(`${mmdd(def.data.start)}-${mmdd(def.data.end)}`), '主题应包含统计周期（mm/dd-mm/dd）');

  // 内嵌图片：时间轴与图表各一张 PNG，用 CID 引用
  assert.equal((text.match(/Content-ID: <timeline@cann-pmp>/g) || []).length, 1, '应有时间轴图片');
  assert.equal((text.match(/Content-ID: <charts@cann-pmp>/g) || []).length, 1, '应有图表图片');
  assert.ok(text.includes('Content-Type: image/png'), '图片应为 PNG（Outlook 不渲染 SVG）');

  // 正文 HTML：与网页周报同一套内容与板块，且不含 SVG
  const boundary = head.match(/boundary="([^"]+)"/)[1];
  const htmlPart = text.split(`--${boundary}`).find((p) => /Content-Type: text\/html/.test(p));
  assert.ok(htmlPart, '应有 text/html 正文段');
  const b64 = htmlPart.split(/\r?\n\r?\n/).slice(1).join('\r\n\r\n').replace(/\s+/g, '');
  const html = Buffer.from(b64, 'base64').toString('utf8');
  assert.ok(!/<svg/i.test(html), '邮件正文不应含 SVG');
  assert.match(html, /cid:timeline@cann-pmp/);
  assert.match(html, /cid:charts@cann-pmp/);
  assert.ok(html.includes('自动化测试项目'), '正文应包含项目名');
  assert.ok(html.includes('邮件导出测试周报'), '正文应包含一句话进展');
  for (const sec of ['项目目标', '关键事件', '数据图表', '关键风险', '其他详细事项', '下周工作安排']) {
    assert.ok(html.includes(sec), `正文应包含板块：${sec}`);
  }
  assert.ok(html.includes('本报告由 CANN 项目管理平台自动生成'), '应有页脚');
  assert.ok(html.includes('display: block'), '应附加邮件兼容降级样式');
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
    method: 'POST', body: { title: '归档后新增', status: '需求分析', priority: 'P2', plan_date: '2027-01-01T18:00', se_name: '赵敏', se_emp_no: 'C0102', owner_name: '王宇', owner_emp_no: 'C0101', progress: '测试' },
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
  for (const path of [`/reports`, `/reports/${reportId}/download?format=pdf`, `/reports/${reportId}/download?format=xlsx`, `/reports/${reportId}/download?format=eml`]) {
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

// ---------------- 项目目标 / 关键时间节点 / 项目角色 / DTS 单号 / 周报新章节 ----------------

test('超级管理员可以修改用户姓名、工号与部门，工号冲突与非超管被拒绝', async () => {
  const users = await admin.req('/api/admin/users?keyword=王宇');
  const wangyu = users.data.users.find((u) => u.emp_no === 'C0101');
  assert.ok(wangyu);

  // 非超管（普通管理员）不允许修改
  const mgr = new Client();
  await mgr.login('lihan', 'Cann@2024');
  let res = await mgr.req(`/api/admin/users/${wangyu.id}/profile`, {
    method: 'PATCH', body: { name: '王宇', emp_no: 'C0101', department: '昇腾软件部' },
  });
  assert.equal(res.status, 403);

  // 工号与他人冲突
  res = await admin.req(`/api/admin/users/${wangyu.id}/profile`, {
    method: 'PATCH', body: { name: '王宇', emp_no: 'C0002', department: '昇腾软件部' },
  });
  assert.equal(res.status, 409);

  // 正常修改
  res = await admin.req(`/api/admin/users/${wangyu.id}/profile`, {
    method: 'PATCH', body: { name: '王宇', emp_no: 'C0101', department: '昇腾软件部（测试）' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const after = await admin.req('/api/admin/users?keyword=C0101');
  const row = after.data.users.find((u) => u.id === wangyu.id);
  assert.equal(row.department, '昇腾软件部（测试）');

  // 还原部门
  await admin.req(`/api/admin/users/${wangyu.id}/profile`, {
    method: 'PATCH', body: { name: '王宇', emp_no: 'C0101', department: '昇腾软件部' },
  });
});

test('超级管理员可直接新增用户：无需审批立即启用，非超管与非法入参被拒绝', async () => {
  const suffix = String(Date.now()).slice(-6);
  const uname = `a${suffix}`; // 用户名上限 10 位，留出拼接后缀的余量
  const emp = `AUTO-${suffix}`;

  // 非超管（管理员）不能直接新增
  const mgr = new Client();
  await mgr.login('lihan', 'Cann@2024');
  let res = await mgr.req('/api/admin/users', {
    method: 'POST', body: { username: uname, password: 'Cann@2024', name: '自动化新增', emp_no: emp, department: '测试部' },
  });
  assert.equal(res.status, 403);

  // 密码过短
  res = await admin.req('/api/admin/users', {
    method: 'POST', body: { username: uname, password: '123', name: '自动化新增', emp_no: emp, department: '测试部' },
  });
  assert.equal(res.status, 400);

  // 正常创建：直接 active，可登录
  res = await admin.req('/api/admin/users', {
    method: 'POST', body: { username: uname, password: 'Cann@2024', name: '自动化新增', emp_no: emp, department: '测试部', role: 'project_admin' },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.user.status, 'active');
  assert.equal(res.data.user.role, 'project_admin');

  const created = new Client();
  const login = await created.login(uname, 'Cann@2024');
  assert.equal(login.status, 200, '新建账号应无需审批即可登录');
  assert.equal(login.data.user.emp_no, emp);

  // 用户名与工号唯一
  res = await admin.req('/api/admin/users', {
    method: 'POST', body: { username: uname, password: 'Cann@2024', name: '重复', emp_no: `${emp}-B`, department: '测试部' },
  });
  assert.equal(res.status, 409);
  res = await admin.req('/api/admin/users', {
    method: 'POST', body: { username: `${uname}b`, password: 'Cann@2024', name: '重复', emp_no: emp, department: '测试部' },
  });
  assert.equal(res.status, 409);

  // 不允许直接创建超级管理员：传入非法角色时回落为普通用户
  res = await admin.req('/api/admin/users', {
    method: 'POST', body: { username: `${uname}c`, password: 'Cann@2024', name: '越权', emp_no: `${emp}-C`, department: '测试部', role: 'super_admin' },
  });
  assert.equal(res.status, 201);
  assert.equal(res.data.user.role, 'user');

  // 清理：先禁用，避免测试账号可登录；物理删除由 npm run clean:test-data 按工号 AUTO- 前缀统一处理
  const list = await admin.req(`/api/admin/users?keyword=${uname}`);
  for (const u of list.data.users) {
    if (u.status === 'active') await admin.req(`/api/admin/users/${u.id}/toggle`, { method: 'POST' });
  }
});

test('项目目标仅超管/管理员/项目管理员可编辑，且项目管理员限本项目', async () => {
  const pa = new Client();
  await pa.login('sunqian', 'Cann@2024');

  let res = await worker.req(`/api/projects/${projectId}/goal`, { method: 'PUT', body: { goal: '普通用户写入' } });
  assert.equal(res.status, 403);

  res = await admin.req(`/api/projects/${projectId}/goal`, { method: 'PUT', body: { goal: '自动化测试项目目标：完成接口联调与权限校验' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));

  const dash = await admin.req(`/api/projects/${projectId}/dashboard`);
  assert.equal(dash.status, 200);
  assert.match(dash.data.plan.goal || '', /自动化测试项目目标/);
  assert.equal(dash.data.canEditGoal, true);

  // 项目管理员对自己的项目有权限、对未加入的项目没有
  res = await pa.req(`/api/projects/${projectId}/goal`, { method: 'PUT', body: { goal: '越权写入' } });
  assert.equal(res.status, 403);
  const own = await pa.req('/api/projects');
  const ownProject = own.data.projects[0];
  // 演示项目可能已有真实目标，写入前先记下原值，断言完原样写回，避免污染演示数据
  const originalGoal = ownProject.goal || '';
  res = await pa.req(`/api/projects/${ownProject.id}/goal`, { method: 'PUT', body: { goal: '项目管理员写入的目标' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const restore = await pa.req(`/api/projects/${ownProject.id}/goal`, { method: 'PUT', body: { goal: originalGoal } });
  assert.equal(restore.status, 200, '还原演示项目目标应成功');
});

test('关键时间节点支持多节点增删改与展示态降级', async () => {
  let res = await worker.req(`/api/projects/${projectId}/milestones`, { method: 'POST', body: { title: '越权新增', happen_date: '2026-12-01' } });
  assert.equal(res.status, 403);

  res = await admin.req(`/api/projects/${projectId}/milestones`, {
    method: 'POST', body: { title: '接口联调完成', happen_date: '2027-06-30', status: 'planned', owner_name: '王宇', owner_emp_no: 'C0101', note: '自动化测试节点' },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const first = res.data.milestone.id;

  res = await admin.req(`/api/projects/${projectId}/milestones`, { method: 'POST', body: { title: '版本发布', happen_date: '2027-09-30' } });
  assert.equal(res.status, 201);
  const second = res.data.milestone.id;

  res = await admin.req(`/api/projects/${projectId}/milestones`, { method: 'POST', body: { title: '非法日期', happen_date: '2027/9/30' } });
  assert.equal(res.status, 400);

  res = await admin.req(`/api/projects/${projectId}/milestones/${first}`, { method: 'PATCH', body: { status: 'done' } });
  assert.equal(res.status, 200);
  assert.equal(res.data.milestone.status, 'done');

  const list = await admin.req(`/api/projects/${projectId}/milestones`);
  assert.equal(list.status, 200);
  assert.equal(list.data.milestones.length, 2);
  assert.ok(list.data.canEdit);

  const dash = await admin.req(`/api/projects/${projectId}/dashboard`);
  assert.equal(dash.data.plan.milestones.length, 2, '大盘应带出时间轴节点');
  assert.equal(dash.data.canEditTimeline, true);

  // 大盘同时给出按关键子项目分组的多行时间轴
  assert.ok(dash.data.plan.timeline && Array.isArray(dash.data.plan.timeline.tracks), '大盘应带出分组时间轴');
  assert.ok(dash.data.plan.timeline.tracks.length >= 1);
  assert.equal(dash.data.plan.timeline.total, 2);

  res = await admin.req(`/api/projects/${projectId}/milestones/${second}`, { method: 'DELETE' });
  assert.equal(res.status, 200);
  const left = await admin.req(`/api/projects/${projectId}/milestones`);
  assert.equal(left.data.milestones.length, 1);
});

test('项目角色配置与成员角色分配，项目管理员可移除成员但受保护规则约束', async () => {
  const pa = new Client();
  await pa.login('sunqian', 'Cann@2024');

  let res = await admin.req(`/api/projects/${projectId}/roles`);
  assert.equal(res.status, 200);
  const defaults = res.data.roles.map((r) => r.name);
  assert.ok(defaults.includes('项目经理') && defaults.includes('开发'), '应初始化默认角色');

  res = await worker.req(`/api/projects/${projectId}/roles`, { method: 'PUT', body: { roles: ['开发'] } });
  assert.equal(res.status, 403);

  res = await admin.req(`/api/projects/${projectId}/roles`, { method: 'PUT', body: { roles: ['项目经理', '开发', '测试', '运维'] } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.roles.map((r) => r.name), ['项目经理', '开发', '测试', '运维']);

  // 给成员设置项目角色
  const members = await admin.req(`/api/projects/${projectId}/members`);
  const wy = members.data.members.find((m) => m.emp_no === 'C0101');
  res = await admin.req(`/api/projects/${projectId}/members/${wy.id}`, { method: 'PATCH', body: { role_label: '测试' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const after = await admin.req(`/api/projects/${projectId}/members`);
  assert.equal(after.data.members.find((m) => m.id === wy.id).role_label, '测试');

  // 项目管理员不能移除自己、也不能移除项目负责人
  const own = await pa.req('/api/projects');
  const ownId = own.data.projects[0].id;
  const ownMembers = await pa.req(`/api/projects/${ownId}/members`);
  const self = ownMembers.data.members.find((m) => m.emp_no === 'C0105');
  assert.ok(self, '孙倩应是项目成员');
  res = await pa.req(`/api/projects/${ownId}/members/${self.id}`, { method: 'DELETE' });
  assert.equal(res.status, 400, '项目管理员不能移除自己');
  const owner = ownMembers.data.members.find((m) => m.role_in_project === 'admin' && m.emp_no !== 'C0105');
  if (owner) {
    res = await pa.req(`/api/projects/${ownId}/members/${owner.id}`, { method: 'DELETE' });
    assert.equal(res.status, 403, '项目管理员不能移除项目内其他管理员');
  }

  // 普通成员不能移除他人
  res = await worker.req(`/api/projects/${projectId}/members/${wy.id}`, { method: 'DELETE' });
  assert.equal(res.status, 403);

  // 超管可以移除成员，且可指定加入时的项目角色
  const before = await admin.req(`/api/projects/${projectId}/members`);
  const target = before.data.members.find((m) => m.emp_no !== 'C0101');
  assert.ok(target, '测试项目应有多名成员以便验证移除');
  res = await admin.req(`/api/projects/${projectId}/members/${target.id}`, { method: 'PATCH', body: { role_label: '运维' } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  res = await admin.req(`/api/projects/${projectId}/members/${target.id}`, { method: 'DELETE' });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  const gone = await admin.req(`/api/projects/${projectId}/members`);
  assert.ok(!gone.data.members.some((m) => m.id === target.id), '被移除的成员不应再出现');

  // 重新加入时可通过 role_label 直接指定角色
  res = await admin.req(`/api/projects/${projectId}/members`, { method: 'POST', body: { user_id: target.user_id, role_label: '运维' } });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const added = (await admin.req(`/api/projects/${projectId}/members`)).data.members.find((m) => m.user_id === target.user_id);
  assert.equal(added.role_label, '运维');
});

test('问题列表返回独立 DTS 单号字段', async () => {
  const cols = await admin.req(`/api/projects/${projectId}/issues?pageSize=3`);
  assert.equal(cols.status, 200);
  const created = await admin.req(`/api/projects/${projectId}/issues`, {
    method: 'POST',
    body: {
      title: '自动化测试问题', category: 'field', status: '开启', risk: '中',
      customer: '测试客户', dts_no: 'DTS-2026-9999', occurred_date: '2026-11-18',
      owner_name: '王宇', owner_emp_no: 'C0101',
      plan_date: '2027-03-01T18:00', description: 'DTS 字段回归',
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const list = await admin.req(`/api/projects/${projectId}/issues?keyword=DTS-2026-9999&pageSize=5`);
  assert.equal(list.status, 200);
  const hit = list.data.items.find((i) => i.dts_no === 'DTS-2026-9999');
  assert.ok(hit, '问题记录应带 dts_no 字段且可检索');
  await admin.req(`/api/projects/${projectId}/issues/${hit.id}`, { method: 'DELETE' });
});

test('周报包含目标/时间轴/人员矩阵，且不再呈现人员工作量', async () => {
  const created = await admin.req(`/api/projects/${projectId}/reports`, {
    method: 'POST',
    body: { start: '2026-11-16', end: '2026-11-22', summary: '一句话进展：本周完成接口联调', risks: '依赖组件交付延期', next: '下周完成灰度验证' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const reportId = created.data.id;

  const detail = await admin.req(`/api/projects/${projectId}/reports/${reportId}`);
  const r = detail.data.report.stats;
  assert.match(r.goal || '', /自动化测试项目目标/);
  assert.ok(Array.isArray(r.milestones) && r.milestones.length >= 1, '周报应包含关键事件');
  assert.ok(r.memberMatrix && r.memberMatrix.rows.length >= 1, '周报应包含项目人员矩阵');
  assert.ok(r.memberMatrix.roles.includes('测试'), '矩阵列应来自项目角色配置');
  assert.match(detail.data.report.summary || '', /一句话进展/, '人工填写的一句话进展应落库');
  assert.equal(r.manual?.summary, '一句话进展：本周完成接口联调');

  // Excel 章节顺序校验
  const xlsx = await admin.req(`/api/projects/${projectId}/reports/${reportId}/download?format=xlsx`, { raw: true });
  assert.equal(xlsx.status, 200);
  const buf = Buffer.from(await xlsx.arrayBuffer());
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.worksheets[0];
  const texts = [];
  ws.eachRow((row) => row.eachCell({ includeEmpty: false }, (c) => texts.push(String(c.value ?? ''))));
  const joined = texts.join('\n');
  // 新顺序：时间轴紧跟一句话进展，图表其后；下周安排放在人员矩阵之前
  const order = ['项目目标', '一句话进展', '关键事件', '数据图表', '关键风险', '其他详细事项', '下周工作安排', '项目人员矩阵'];
  let last = -1;
  for (const name of order) {
    const idx = joined.indexOf(name);
    assert.ok(idx > last, `章节「${name}」缺失或顺序错误`);
    last = idx;
  }
  assert.ok(!/人员工作量/.test(joined), '周报不应再呈现人员工作量');
});


test('关键时间节点按子项目分轨，多条轨道独立返回', async () => {
  const create = (track, title, date) => admin.req(`/api/projects/${projectId}/milestones`, {
    method: 'POST', body: { track, title, happen_date: date, status: 'planned' },
  });
  let res = await create('通信库优化', '性能达标', '2027-07-10');
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.milestone.track, '通信库优化');
  const trackA = res.data.milestone.id;
  res = await create('算子融合', '首批算子上线', '2027-08-15');
  assert.equal(res.status, 201);
  const trackB = res.data.milestone.id;

  const dash = await admin.req(`/api/projects/${projectId}/dashboard`);
  const names = dash.data.plan.timeline.tracks.map((t) => t.track);
  assert.ok(names.includes('通信库优化') && names.includes('算子融合'), JSON.stringify(names));
  const g = dash.data.plan.timeline.tracks.find((t) => t.track === '通信库优化');
  assert.equal(g.items[0].title, '性能达标');
  assert.ok(g.start_date && g.end_date);

  // 未指定子项目的节点归入默认轨道
  res = await admin.req(`/api/projects/${projectId}/milestones`, { method: 'POST', body: { title: '无轨节点', happen_date: '2027-09-01' } });
  assert.equal(res.status, 201);
  const flatId = res.data.milestone.id;
  const dash2 = await admin.req(`/api/projects/${projectId}/dashboard`);
  const def = dash2.data.plan.timeline.tracks.find((t) => t.track === '项目主线');
  assert.ok(def && def.items.some((i) => i.title === '无轨节点'), '未填子项目应归入项目主线');

  for (const id of [trackA, trackB, flatId]) {
    await admin.req(`/api/projects/${projectId}/milestones/${id}`, { method: 'DELETE' });
  }
});

test('时间节点支持进行中/高风险状态与关键节点标记', async () => {
  let res = await admin.req(`/api/projects/${projectId}/milestones`, {
    method: 'POST',
    body: { track: '状态验证', title: '进行中节点', happen_date: '2027-10-10', status: 'doing', is_key: 1 },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  const doingId = res.data.milestone.id;
  assert.equal(res.data.milestone.status, 'doing');
  assert.equal(res.data.milestone.is_key, 1, '关键节点标记应落库');

  res = await admin.req(`/api/projects/${projectId}/milestones`, {
    method: 'POST', body: { track: '状态验证', title: '高风险节点', happen_date: '2027-10-20', status: 'risk' },
  });
  assert.equal(res.status, 201);
  const riskId = res.data.milestone.id;

  const dash = await admin.req(`/api/projects/${projectId}/dashboard`);
  const tr = dash.data.plan.timeline.tracks.find((t) => t.track === '状态验证');
  assert.ok(tr, '应出现新轨道');
  assert.equal(tr.doing, 1, '轨道应统计进行中节点数');
  assert.equal(tr.risk, 1, '轨道应统计高风险节点数');
  assert.equal(tr.key, 1, '轨道应统计关键节点数');
  const doingNode = tr.items.find((i) => i.id === doingId);
  assert.equal(doingNode.status_label, '进行中');
  assert.equal(doingNode.is_key, 1);

  // 计划中且日期已过 → 自动降级为延期；进行中不因日期被改写
  res = await admin.req(`/api/projects/${projectId}/milestones`, {
    method: 'POST', body: { track: '状态验证', title: '过期计划节点', happen_date: '2020-01-01', status: 'planned' },
  });
  const pastId = res.data.milestone.id;
  const dash2 = await admin.req(`/api/projects/${projectId}/dashboard`);
  const past = dash2.data.plan.timeline.tracks.find((t) => t.track === '状态验证')
    .items.find((i) => i.id === pastId);
  assert.equal(past.status, 'delay', '过期未完成应展示为延期');

  // 取消关键标记
  res = await admin.req(`/api/projects/${projectId}/milestones/${doingId}`, { method: 'PATCH', body: { is_key: 0 } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.milestone.is_key, 0);

  for (const id of [doingId, riskId, pastId]) {
    await admin.req(`/api/projects/${projectId}/milestones/${id}`, { method: 'DELETE' });
  }
});

test('关键风险概述最多 5 条，且未闭环高风险优先于超期事项', async () => {
  const created = await admin.req(`/api/projects/${projectId}/reports`, {
    method: 'POST',
    body: { start: '2026-11-16', end: '2026-11-22', summary: '概述排序验证', risks: '', next: '' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const r = created.data.report;
  const sum = r.risks.summary;
  assert.ok(sum && Array.isArray(sum.items), '应返回风险概述列表');
  assert.ok(sum.items.length <= 5, `概述不超过 5 条，实际 ${sum.items.length}`);
  assert.equal(sum.total, sum.items.length + sum.rest, '总数 = 展示数 + 其余数');
  // 高风险项必须排在超期项之前
  const firstOverdue = sum.items.findIndex((x) => x.level === 'overdue');
  if (firstOverdue > -1) {
    assert.ok(sum.items.slice(firstOverdue).every((x) => x.level === 'overdue'), '高风险项应整体排在超期项之前');
  }
  for (const it of sum.items) {
    assert.ok(it.text && it.text.length > 0, '每条概述应有可读文案');
    assert.ok(['high', 'overdue', 'delay', 'risk'].includes(it.level));
  }
  await admin.req(`/api/projects/${projectId}/reports/${created.data.id}`, { method: 'DELETE' });
});

test('大盘人员矩阵用单列角色，并附带在办与超期数量', async () => {
  const dash = await admin.req(`/api/projects/${projectId}/dashboard`);
  assert.equal(dash.data.canEditRole, true);
  const mx = dash.data.memberMatrix;
  assert.ok(mx && Array.isArray(mx.rows) && mx.rows.length >= 1, '大盘应包含人员矩阵');
  assert.ok(['roster', 'members'].includes(mx.source), '矩阵应标明数据口径');
  for (const row of mx.rows) {
    assert.ok('role_label' in row, '每行应带单个 role_label 字段');
    assert.ok('unfinished' in row && 'overdue' in row, '大盘矩阵应带在办/超期数量');
    // 名册行走 person_id，成员回落行走 member_id，两种都必须能定位到具体行以便就地改角色
    const rowId = row.source === 'person' ? row.person_id : row.member_id;
    assert.ok(rowId, '应带行 id 以便就地改角色');
  }
  // 项目管理员可以直接改角色：名册行走名册接口，成员行走行成员接口
  const pa = new Client();
  await pa.login('sunqian', 'Cann@2024');
  const own = await pa.req('/api/projects');
  const ownId = own.data.projects[0].id;
  const ownDash = await pa.req(`/api/projects/${ownId}/dashboard`);
  const target = ownDash.data.memberMatrix.rows.find((r) => r.emp_no !== 'C0105');
  if (target) {
    const isPerson = target.source === 'person';
    const rowId = isPerson ? target.person_id : target.member_id;
    const url = isPerson ? `/api/projects/${ownId}/people/${rowId}` : `/api/projects/${ownId}/members/${rowId}`;
    const before = target.role_label || '';
    const res = await pa.req(url, { method: 'PATCH', body: { role_label: '开发' } });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    const after = await pa.req(`/api/projects/${ownId}/dashboard`);
    const hit = after.data.memberMatrix.rows.find((r) => (isPerson ? r.person_id : r.member_id) === rowId);
    assert.equal(hit.role_label, '开发');
    // 还原演示项目里原本的角色，避免测试污染演示数据
    await pa.req(url, { method: 'PATCH', body: { role_label: before } });
  }
});

test('周报关键风险用一句话前置，图表与大盘同源，矩阵只保留角色列', async () => {
  const created = await admin.req(`/api/projects/${projectId}/reports`, {
    method: 'POST',
    body: {
      start: '2026-11-16', end: '2026-11-22',
      summary: '一句话进展：本周完成接口联调',
      risks: '依赖组件交付延期。第二句补充说明。',
      next: '下周完成灰度验证',
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const reportId = created.data.id;

  const detail = await admin.req(`/api/projects/${projectId}/reports/${reportId}`);
  const r = detail.data.report.stats;

  // 一句话取人工填写的第一句
  assert.equal(r.riskSentence, '依赖组件交付延期', JSON.stringify(r.riskSentence));

  // 图表与大盘同源
  assert.ok(r.charts && Array.isArray(r.charts.modules) && r.charts.modules.length === 4, '应带 4 张模块卡');
  const m = r.charts.modules.find((x) => x.key === 'requirements');
  assert.ok('total' in m && 'completion' in m && Array.isArray(m.subs), '模块卡应含总量/完成率/细分');
  // 状态分布：按业务分组，关键需求按 需求分析 / 版本接纳 / 迭代开发 / 版本交付 / 验收落地 五态直出
  const sc = r.charts.statusChart;
  assert.ok(sc && Array.isArray(sc.groups) && sc.groups.length >= 1, '状态分布应按业务分组');
  assert.deepEqual(sc.categories, sc.groups.map((g) => g.label), '柱状图分类应与业务分组一致');
  const reqGroup = sc.groups.find((g) => g.key === 'requirements');
  if (reqGroup) {
    const names = reqGroup.items.map((i) => i.name);
    const REQ_FIVE = ['需求分析', '版本接纳', '迭代开发', '版本交付', '验收落地'];
    for (const name of names) {
      assert.ok(REQ_FIVE.includes(name), `关键需求不应出现旧状态名「${name}」`);
    }
    assert.ok(reqGroup.items.every((i) => i.color && i.value > 0), '每条图例都应带颜色与数量');
    assert.equal(reqGroup.items.reduce((a, i) => a + i.value, 0), reqGroup.total);
  }
  assert.ok(sc.series.every((s1) => s1.values.length === sc.groups.length), '每个状态系列应对齐业务数量');
  assert.ok(r.charts.alerts && 'soon' in r.charts.alerts);
  assert.ok(Array.isArray(r.charts.priority) && Array.isArray(r.charts.riskDist));

  // 时间轴按轨道分组
  assert.ok(Array.isArray(r.timeline.tracks), '周报应带分组时间轴');

  // 矩阵只有一列角色
  const mx = r.memberMatrix;
  assert.ok(mx.rows.every((row) => typeof row.role_label === 'string'), '矩阵每行只带单个角色');
  assert.ok(mx.roles.every((x) => typeof x === 'string'), 'roles 是可选项清单而非列集合');

  // Excel：一句话在风险表之前，且不再有「●」角色打点
  const xlsx = await admin.req(`/api/projects/${projectId}/reports/${reportId}/download?format=xlsx`, { raw: true });
  assert.equal(xlsx.status, 200);
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await xlsx.arrayBuffer()));
  const ws = wb.worksheets[0];
  const flat = [];
  ws.eachRow((row) => row.eachCell({ includeEmpty: false }, (c) => flat.push(String(c.value ?? ''))));
  const text = flat.join('\n');
  assert.ok(text.indexOf('依赖组件交付延期') > -1, 'Excel 应包含一句话风险');
  // 一句话落在「四、关键风险」章内；完整明细表移到「七、其他详细事项」开头
  const iRisk = text.indexOf('关键风险');
  const iSentence = text.indexOf('依赖组件交付延期');
  assert.ok(iSentence > iRisk, '一句话应出现在关键风险章内');
  const iOther = text.indexOf('其他详细事项');
  const iDetail = text.indexOf('风险明细');
  assert.ok(iDetail > iOther, '风险明细表应落在第七章「其他详细事项」内');
  assert.ok(text.indexOf('数据图表') < iRisk, '数据图表应排在关键风险之前');
  // 时间轴与图表在 Excel 里以图片形式呈现，不再是文字表格
  assert.ok(ws.getImages().length >= 2, `Excel 应内嵌关键事件与数据图表两张图，实际 ${ws.getImages().length}`);
  // 概述条数上限 5
  assert.ok(Array.isArray(r.risks.summary.items), '应返回风险概述列表');
  assert.ok(r.risks.summary.items.length <= 5, `风险概述不超过 5 条，实际 ${r.risks.summary.items.length}`);
  assert.ok(r.risks.summary.total >= r.risks.summary.items.length, '概述总数应覆盖展示条数');
  assert.ok(!text.includes('●'), '矩阵不应再用 ● 打点');
  assert.ok(text.includes('项目角色'), '矩阵应有项目角色列');
});

test('周报编辑页：可保存板块顺序、隐藏板块与文字，并同步到导出文件', async () => {
  const created = await admin.req(`/api/projects/${projectId}/reports`, {
    method: 'POST',
    body: { start: '2026-11-16', end: '2026-11-22', summary: '编辑前的一句话', risks: '', next: '' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const reportId = created.data.id;

  const detail = await admin.req(`/api/projects/${projectId}/reports/${reportId}`);
  const r = detail.data.report.stats;
  assert.ok(r.layout && r.layout.order.length === 8, '周报应带默认板块顺序');
  assert.equal(r.layout.order[0], 'goal');

  // 把「下周工作安排」提到最前，隐藏图表与矩阵，并改写一句话进展
  const saved = await admin.req(`/api/projects/${projectId}/reports/${reportId}`, {
    method: 'PATCH',
    body: {
      layout: {
        order: ['next', 'goal', 'summary', 'timeline', 'risks', 'details', 'charts', 'matrix'],
        hidden: ['charts', 'matrix'],
        texts: { summary: '编辑后的一句话进展', risks: '', riskLine: '一句话风险（编辑页改写）', next: '', goal: '' },
      },
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.deepEqual(saved.data.layout.hidden, ['charts', 'matrix']);
  assert.equal(saved.data.layout.order[0], 'next');

  const after = await admin.req(`/api/projects/${projectId}/reports/${reportId}`);
  assert.equal(after.data.report.summary, '编辑后的一句话进展', '文字修改应回写周报主表');
  assert.equal(after.data.report.layout.order[0], 'next', '顺序持久化');

  const xlsx = await admin.req(`/api/projects/${projectId}/reports/${reportId}/download?format=xlsx`, { raw: true });
  assert.equal(xlsx.status, 200);
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await xlsx.arrayBuffer()));
  const ws = wb.worksheets[0];
  const flat = [];
  ws.eachRow((row) => row.eachCell({ includeEmpty: false }, (c) => flat.push(String(c.value ?? ''))));
  const text = flat.join('\n');
  assert.ok(text.indexOf('编辑后的一句话进展') > -1, 'Excel 应输出编辑后的文字');
  assert.ok(text.indexOf('一句话风险（编辑页改写）') > -1, '一句话风险应可单独编辑');
  assert.ok(text.indexOf('下周工作安排') < text.indexOf('项目目标'), '板块顺序应按编辑页保存的顺序输出');
  assert.ok(!text.includes('数据图表'), '隐藏的「数据图表」不应出现在导出文件');
  assert.ok(!text.includes('项目人员矩阵'), '隐藏的「项目人员矩阵」不应出现在导出文件');
  assert.ok(text.indexOf('研发周报') === -1, '标题应改为「项目名 周报」');

  const pdf = await admin.req(`/api/projects/${projectId}/reports/${reportId}/download?format=pdf`, { raw: true });
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-type') || '', /pdf/);

  // PNG 长图：一张图、无分页
  const png = await admin.req(`/api/projects/${projectId}/reports/${reportId}/download?format=png`, { raw: true });
  assert.equal(png.status, 200, 'PNG 长图应可下载');
  assert.match(png.headers.get('content-type') || '', /image\/png/);
  const pngBuf = Buffer.from(await png.arrayBuffer());
  assert.equal(pngBuf.slice(1, 4).toString(), 'PNG', '返回的应是 PNG 文件');
  const pngW = pngBuf.readUInt32BE(16);
  const pngH = pngBuf.readUInt32BE(20);
  assert.ok(pngW > 800 && pngH > pngW, `长图应是一张竖长图，实际 ${pngW}x${pngH}`);

  await admin.req(`/api/projects/${projectId}/reports/${reportId}`, { method: 'DELETE' });
});

// ---------------- 可配置 Tab 与表格导入 ----------------
test('项目人员名册：只维护姓名 / 工号 / 角色，与系统账号解耦', async () => {
  const res = await admin.req(`/api/projects/${projectId}/people`);
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.data.people), '应返回人员数组');
  // 名册首次访问时按项目成员铺底
  assert.ok(res.data.people.length > 0, '首次访问应从项目成员铺入名册');
  assert.ok(res.data.roleOptions.includes('开发'));

  const created = await admin.req(`/api/projects/${projectId}/people`, {
    method: 'POST', body: { name: '外部协作李工', emp_no: 'OUT-TEST-1', role_label: '测试' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.person.emp_no, 'OUT-TEST-1');
  assert.equal(created.data.person.user_id, null, '名册人员不应绑定不存在的系统账号');

  // 同一工号重复提交按更新处理，不产生重复记录
  const again = await admin.req(`/api/projects/${projectId}/people`, {
    method: 'POST', body: { name: '外部协作李工', emp_no: 'OUT-TEST-1', role_label: '开发' },
  });
  assert.equal(again.status, 200);
  const list = await admin.req(`/api/projects/${projectId}/people`);
  assert.equal(list.data.people.filter((p) => p.emp_no === 'OUT-TEST-1').length, 1);
  assert.equal(list.data.people.find((p) => p.emp_no === 'OUT-TEST-1').role_label, '开发');

  const del = await admin.req(`/api/projects/${projectId}/people/${created.data.person.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
});

test('可配置 Tab：配置需求 / 事务的 Tab，记录按数据类型归类且总览可见全部', async () => {
  // 问题模块自带现场 / 实验室两个默认 Tab
  const issueTabs = await admin.req(`/api/projects/${projectId}/tabs?module=issues`);
  assert.equal(issueTabs.status, 200);
  assert.deepEqual(issueTabs.data.tabs.map((t) => t.name), ['现场问题', '实验室问题']);

  let res = await admin.req(`/api/projects/${projectId}/tabs`, { method: 'PUT', body: { module: 'requirements', tabs: ['版本需求', '客户定制'] } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.deepEqual(res.data.tabs.map((t) => t.name), ['版本需求', '客户定制']);
  res = await admin.req(`/api/projects/${projectId}/tabs`, { method: 'PUT', body: { module: 'transactions', tabs: ['现场协同', '内部事务'] } });
  assert.equal(res.status, 200);

  // 未指定数据类型时落到第一个 Tab
  const created = await admin.req(`/api/projects/${projectId}/requirements`, {
    method: 'POST',
    body: { title: 'Tab 归类测试需求', status: '需求分析', priority: 'P2', se_name: '王宇', se_emp_no: 'C0101', owner_name: '赵敏', owner_emp_no: 'C0102', plan_date: '2026-12-30' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  assert.equal(created.data.record.data_type, '版本需求', '未指定时应归入第一个 Tab');
  const rid = created.data.record.id;

  const tabView = await admin.req(`/api/projects/${projectId}/requirements?tab=${encodeURIComponent('版本需求')}`);
  assert.equal(tabView.status, 200);
  assert.ok(tabView.data.items.some((i) => i.id === rid), 'Tab 视图应包含该记录');
  assert.ok(tabView.data.tabs.find((t) => t.name === '版本需求').count >= 1);

  const otherView = await admin.req(`/api/projects/${projectId}/requirements?tab=${encodeURIComponent('客户定制')}`);
  assert.ok(!otherView.data.items.some((i) => i.id === rid), '其他 Tab 不应包含该记录');

  const overview = await admin.req(`/api/projects/${projectId}/requirements?tab=__overview`);
  assert.ok(overview.data.items.some((i) => i.id === rid), '总览应包含全部数据');

  // 总览里就地改归属
  const assign = await admin.req(`/api/projects/${projectId}/tabs/assign`, { method: 'PATCH', body: { module: 'requirements', record_id: rid, data_type: '客户定制' } });
  assert.equal(assign.status, 200);
  const moved = await admin.req(`/api/projects/${projectId}/requirements?tab=${encodeURIComponent('客户定制')}`);
  assert.ok(moved.data.items.some((i) => i.id === rid), '改归属后应出现在新 Tab');

  // 仍有数据的 Tab 不允许删除
  const bad = await admin.req(`/api/projects/${projectId}/tabs`, { method: 'PUT', body: { module: 'requirements', tabs: ['版本需求'] } });
  assert.equal(bad.status, 400);
  assert.match(bad.data.error, /还有 1 条数据/);
});

test('表格导入：下载模板、解析预览、确认导入，人员管理只进名册', async () => {
  const tpl = await admin.req(`/api/projects/${projectId}/import/template`, { raw: true });
  assert.equal(tpl.status, 200);
  const buf = Buffer.from(await tpl.arrayBuffer());
  assert.equal(buf.slice(0, 2).toString(), 'PK', '模板应是 xlsx（zip）');
  assert.ok(buf.length > 3000);

  // xlsx 二进制直接走原生 fetch，避免 JSON 封装改动响应体
  const native = await fetch(`${base}/api/projects/${projectId}/import/parse`, {
    method: 'POST',
    headers: { Cookie: admin.cookie, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    body: buf,
  });
  const preview = await native.json();
  assert.equal(native.status, 200, JSON.stringify(preview).slice(0, 300));
  const labels = preview.sheets.map((s) => s.label);
  assert.deepEqual(labels, ['关键需求', '事务跟踪', '问题列表', '培训', '负向改进', '人员管理'], '6 个 Sheet 都应识别');
  assert.ok(preview.total.rows >= 6, '模板包含样例行');
  assert.equal(preview.total.invalid, 0, '模板样例行不应有错误');

  // 改一个标题，避免重复导入后名称混淆；同时校验错误行只跳过不阻断
  const reqSheet = preview.sheets.find((s) => s.module === 'requirements');
  reqSheet.rows[0].data.title = '导入测试需求-自动化';
  const issueSheet = preview.sheets.find((s) => s.module === 'issues');
  issueSheet.rows.push({ rowNumber: 99, action: 'error', errors: ['构造的错误行'], data: { title: '坏行' } });
  const peopleSheet = preview.sheets.find((s) => s.module === 'people');
  peopleSheet.rows[0].data.name = '导入测试人员';
  peopleSheet.rows[0].data.emp_no = 'IMP-TEST-9';
  peopleSheet.rows[0].data.role_label = '测试';

  const commit = await admin.req(`/api/projects/${projectId}/import/commit`, { method: 'POST', body: { preview } });
  assert.equal(commit.status, 200, JSON.stringify(commit.data));
  assert.ok(commit.data.created['关键需求'] >= 1);
  assert.ok(commit.data.created['负向改进'] >= 1);
  assert.equal(commit.data.created['问题列表'], issueSheet.rows.filter((r) => r.action !== 'error').length, '错误行应被跳过，其余正常导入');
  assert.equal(commit.data.updated['人员管理'] + commit.data.created['人员管理'], 1);

  const reqs = await admin.req(`/api/projects/${projectId}/requirements?tab=__overview`);
  assert.ok(reqs.data.items.some((i) => i.title === '导入测试需求-自动化'), '导入的需求应能查到');
  const people = await admin.req(`/api/projects/${projectId}/people`);
  const imported = people.data.people.find((p) => p.emp_no === 'IMP-TEST-9');
  assert.ok(imported, '人员管理 Sheet 应写入项目名册');
  assert.equal(imported.name, '导入测试人员');
  assert.equal(imported.role_label, '测试');

  // 人员管理不创建系统账号
  const users = await admin.req('/api/admin/users?keyword=IMP-TEST-9');
  assert.equal((users.data.users || []).length, 0, '人员管理不应创建系统账号');

  // 未识别的 Sheet 会被忽略并提示
  const unknown = await fetch(`${base}/api/projects/${projectId}/import/parse`, {
    method: 'POST',
    headers: { Cookie: admin.cookie, 'Content-Type': 'application/octet-stream' },
    body: Buffer.from('not an xlsx'),
  });
  assert.equal(unknown.status, 400, '非法文件应返回 400');
});

test('整包导出：项目总览导出全项目数据（多 Sheet），导出文件可原样回灌预览', async () => {
  const res = await admin.req(`/api/projects/${projectId}/import/export`, { raw: true });
  assert.equal(res.status, 200);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.slice(0, 2).toString(), 'PK', '导出应是 xlsx（zip）');

  // 导出内容与库内数据对账：每个业务 Sheet 的行数 = 该模块未删除记录数
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const names = wb.worksheets.map((w) => w.name);
  for (const n of ['关键需求', '事务跟踪', '问题列表', '培训', '负向改进', '人员管理', '填写说明']) {
    assert.ok(names.includes(n), `导出应包含 Sheet「${n}」，实际：${names.join('/')}`);
  }
  const countOf = async (module, path) => {
    const r = await admin.req(`/api/projects/${projectId}/${path}?tab=__overview&pageSize=200`);
    return (r.data.items || []).length;
  };
  const expect = {
    关键需求: await countOf('requirements', 'requirements'),
    事务跟踪: await countOf('transactions', 'transactions'),
    问题列表: await countOf('issues', 'issues'),
    培训: await countOf('trainings', 'trainings'),
    负向改进: await countOf('improvements', 'improvements'),
  };
  for (const [sheet, n] of Object.entries(expect)) {
    const ws = wb.getWorksheet(sheet);
    assert.equal(ws.rowCount - 1, n, `Sheet「${sheet}」行数应等于库内记录数`);
  }
  const peopleWs = wb.getWorksheet('人员管理');
  const people = await admin.req(`/api/projects/${projectId}/people`);
  assert.equal(peopleWs.rowCount - 1, people.data.people.length, '人员 Sheet 行数应等于名册人数');

  // 表头与导入模板一致，保证「导出 → 修改 → 再导入」闭环
  const tplRes = await admin.req(`/api/projects/${projectId}/import/template`, { raw: true });
  const tplWb = new ExcelJS.Workbook();
  await tplWb.xlsx.load(Buffer.from(await tplRes.arrayBuffer()));
  for (const sheet of ['关键需求', '事务跟踪', '问题列表', '培训', '负向改进', '人员管理']) {
    const a = wb.getWorksheet(sheet).getRow(1).values.slice(1).join('|');
    const b = tplWb.getWorksheet(sheet).getRow(1).values.slice(1).join('|');
    assert.equal(a, b, `Sheet「${sheet}」表头应与导入模板一致`);
  }

  // 导出文件原样回灌预览：应全部可导入，且说明页不算「未识别工作表」
  const native = await fetch(`${base}/api/projects/${projectId}/import/parse`, {
    method: 'POST',
    headers: { Cookie: admin.cookie, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
    body: buf,
  });
  const preview = await native.json();
  assert.equal(native.status, 200, JSON.stringify(preview).slice(0, 400));
  assert.equal(preview.total.invalid, 0, `导出文件回灌不应有错误行：${JSON.stringify(preview.sheets.map((s) => [s.label, s.rows.filter((r) => r.action === 'error').map((r) => r.errors)]))}`);
  assert.ok(preview.total.rows >= 6, '回灌预览应识别到全部数据行');
  assert.deepEqual(preview.unknown || [], [], '填写说明页不应算未识别工作表');
  // 人员按工号判定为「更新」，业务行一律「新增」
  const peopleSheet = preview.sheets.find((s) => s.module === 'people');
  assert.ok(peopleSheet.rows.every((r) => r.action === 'update'), '名册人员回灌应判定为更新');
});

test('清理：自动化测试项目按业务规则归档，不进入活跃项目列表', async () => {
  // 项目含业务数据时删除接口只会归档（防误删保护），因此这里断言的是归档规则生效
  const list = await admin.req('/api/projects');
  const all = list.data.projects || [];
  const activeAuto = all.filter((p) => p.code.startsWith('AUTO-') && p.status !== 'archived');
  for (const p of activeAuto) {
    const res = await admin.req(`/api/projects/${p.id}`, { method: 'DELETE' });
    assert.equal(res.status, 200, `归档 ${p.code} 应成功`);
    assert.ok(res.data.archived || res.data.deleted, '含业务数据的项目应转为归档而非物理删除');
  }
  const after = await admin.req('/api/projects');
  const stillActive = (after.data.projects || []).filter((p) => p.code.startsWith('AUTO-') && p.status !== 'archived');
  assert.equal(stillActive.length, 0, '自动化测试项目不应停留在活跃状态');
});
