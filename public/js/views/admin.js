(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, fmtDateTime, fmtDate, personCell, avatar } = U;

  const ROLE_LABEL = { super_admin: '超级管理员', admin: '管理员', project_admin: '项目管理员', user: '普通用户' };
  const STATUS_LABEL = { pending: '待审批', active: '已启用', disabled: '已禁用', rejected: '已拒绝' };
  const STATUS_TONE = { pending: 'b-amber', active: 'b-green', disabled: 'b-gray', rejected: 'b-red' };
  const ACTION_LABEL = {
    create: '新增记录', update: '修改记录', delete: '删除记录', progress: '提交进展', export: '导出数据',
    report_generate: '生成周报', report_download: '下载周报', login: '登录', logout: '登出', register: '注册',
    password: '修改密码', user_approve: '审批通过', user_reject: '拒绝注册', user_toggle: '启停账号', role_change: '调整角色',
    user_create: '新增用户', user_profile: '修改用户资料',
    project_create: '创建项目', project_update: '修改项目', project_archive: '归档项目', project_restore: '恢复项目',
    project_delete: '删除项目', member_add: '添加成员', member_remove: '移除成员', member_perm: '配置成员权限',
    application_submit: '提交项目申请', application_approve: '通过项目申请', application_reject: '拒绝项目申请',
    module_perm: '配置模块权限', settings_update: '修改项目配置', alert_scan: '执行预警扫描', log_delete: '删除审计日志',
  };
  const PERMS = [
    ['perm_view', '查看全部数据'], ['perm_create', '新增'], ['perm_edit', '修改'], ['perm_delete', '删除'],
    ['perm_export', '导出'], ['perm_workload', '查看人员统计'], ['perm_dashboard', '查看大盘'],
    ['perm_report', '生成周报'], ['perm_notify', '配置通知'], ['perm_alert', '配置预警'],
  ];

  // ---------------- 用户管理 ----------------
  async function users(root) {
    const state = App.state.userAdmin || (App.state.userAdmin = { status: '', keyword: '', page: 1 });
    const isSuper = App.state.user.role === 'super_admin';
    root.innerHTML = `<div class="page">
      <div class="page-head">
        <div class="ph-main"><div class="crumb">系统管理</div><h1>用户管理与审批</h1><p>审批注册申请、启停账号并配置系统角色，所有操作均记录审计日志</p></div>
        <div class="ph-actions">${isSuper ? `<button class="btn btn-primary" id="user-create">${icon('plus')}新增用户</button>` : ''}</div>
      </div>
      <div class="card">
        <div class="toolbar">
          <div class="tb-search">${icon('search')}<input id="user-kw" placeholder="搜索姓名、用户名、工号或部门" value="${esc(state.keyword)}"></div>
          <select class="select" id="user-status">
            <option value="">全部状态</option>
            <option value="pending" ${state.status === 'pending' ? 'selected' : ''}>待审批</option>
            <option value="active" ${state.status === 'active' ? 'selected' : ''}>已启用</option>
            <option value="disabled" ${state.status === 'disabled' ? 'selected' : ''}>已禁用</option>
            <option value="rejected" ${state.status === 'rejected' ? 'selected' : ''}>已拒绝</option>
          </select>
        </div>
        <div id="user-table">${U.skeletonTable(6)}</div>
      </div>
    </div>`;

    const kw = root.querySelector('#user-kw');
    kw.oninput = U.debounce(() => { state.keyword = kw.value.trim(); load(); }, 350);
    root.querySelector('#user-status').onchange = (e) => { state.status = e.target.value; load(); };

    const createBtn = root.querySelector('#user-create');
    if (createBtn) createBtn.onclick = () => {
      U.modal({
        title: '新增用户', sub: '超级管理员直接开通，无需注册审批，创建后账号立即可登录',
        body: `<div class="form-grid">
            <div class="field"><label>用户名<span class="req">*</span></label><input class="input" id="nu-username" maxlength="10" placeholder="3-10 位字母、数字或下划线" autocomplete="off"></div>
            <div class="field"><label>密码<span class="req">*</span></label><input class="input" id="nu-password" type="password" placeholder="至少 8 位" autocomplete="new-password"></div>
            <div class="field"><label>姓名<span class="req">*</span></label><input class="input" id="nu-name" maxlength="32" placeholder="真实姓名"></div>
            <div class="field"><label>工号<span class="req">*</span></label><input class="input" id="nu-emp" maxlength="20" placeholder="2-20 位字母、数字或短横线"></div>
            <div class="field"><label>部门<span class="req">*</span></label><input class="input" id="nu-dept" maxlength="64" placeholder="如：计算产品部"></div>
            <div class="field"><label>系统角色</label><select class="select" id="nu-role">
              <option value="user" selected>普通用户</option>
              <option value="project_admin">项目管理员</option>
              <option value="admin">管理员</option>
            </select></div>
          </div>
          <div class="small muted mt8">账号创建后状态为「已启用」，可直接登录；如需限制其可见项目，请在对应项目的「成员与权限」里添加。</div>`,
        footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">创建并启用</button>',
        onMount: (node, close) => {
          node.querySelector('[data-x="close"]').onclick = close;
          node.querySelector('[data-x="ok"]').onclick = async () => {
            const payload = {
              username: node.querySelector('#nu-username').value.trim(),
              password: node.querySelector('#nu-password').value,
              name: node.querySelector('#nu-name').value.trim(),
              emp_no: node.querySelector('#nu-emp').value.trim(),
              department: node.querySelector('#nu-dept').value.trim(),
              role: node.querySelector('#nu-role').value,
            };
            if (!payload.username) return U.toast('请填写用户名', 'error');
            if (payload.password.length < 8) return U.toast('密码至少 8 位', 'error');
            if (!payload.name) return U.toast('请填写姓名', 'error');
            if (!payload.emp_no) return U.toast('请填写工号', 'error');
            if (!payload.department) return U.toast('请填写部门', 'error');
            try {
              await App.api.post('/admin/users', payload);
              U.toast(`已创建用户 ${payload.name}（${payload.emp_no}），账号已启用`);
              close();
              // 新账号不在当前筛选结果里时清掉筛选，避免「创建成功但列表看不到」
              state.status = ''; state.keyword = '';
              const sel = root.querySelector('#user-status'); if (sel) sel.value = '';
              kw.value = '';
              load();
            } catch (e) { U.toast(e.message, 'error'); }
          };
        },
      });
    };

    async function load() {
      const box = root.querySelector('#user-table');
      box.innerHTML = U.skeletonTable(5);
      let data;
      try { data = await App.api.get('/admin/users', { status: state.status, keyword: state.keyword }); }
      catch (e) { box.innerHTML = U.emptyState('加载失败', e.message); return; }
      const pending = data.users.filter((u) => u.status === 'pending').length;
      const isSuper = App.state.user.role === 'super_admin';
      box.innerHTML = `<div class="table-wrap"><table class="data">
        <thead><tr><th>用户</th><th>工号</th><th>部门</th><th>角色</th><th>状态</th><th>注册时间</th><th style="text-align:right">操作</th></tr></thead>
        <tbody>${data.users.map((u) => `<tr>
          <td><div class="t-person">${avatar(u.name, 'sm')}<div><div class="nm">${esc(u.name)}</div><div class="emp">@${esc(u.username)}</div></div></div></td>
          <td><span class="t-mono">${esc(u.emp_no)}</span></td>
          <td><span class="t-mute">${esc(u.department || '—')}</span></td>
          <td><span class="badge ${u.role === 'super_admin' ? 'b-violet' : u.role === 'admin' ? 'b-blue' : u.role === 'project_admin' ? 'b-teal' : 'b-gray'} plain">${ROLE_LABEL[u.role]}</span></td>
          <td><span class="badge ${STATUS_TONE[u.status]}">${STATUS_LABEL[u.status]}</span></td>
          <td><span class="t-mono">${fmtDate(u.created_at)}</span></td>
          <td style="text-align:right">
            ${u.status === 'pending' ? `<button class="btn btn-sm btn-primary" data-approve="${u.id}">审批通过</button>
              <button class="btn btn-sm" data-reject="${u.id}">拒绝</button>` : ''}
            ${u.status === 'active' && u.role !== 'super_admin' ? `<button class="btn btn-sm" data-toggle="${u.id}">禁用</button>` : ''}
            ${u.status === 'disabled' ? `<button class="btn btn-sm" data-toggle="${u.id}">启用</button>` : ''}
            ${isSuper ? `<button class="btn btn-sm btn-ghost" data-profile="${u.id}" title="修改姓名、工号、部门">${icon('edit')}资料</button>` : ''}
            ${u.role !== 'super_admin' && isSuper ? `<button class="btn btn-sm btn-ghost" data-role="${u.id}" data-current="${u.role}">调整角色</button>` : ''}
          </td>
        </tr>`).join('')}</tbody></table></div>
        <div class="pager"><span class="pg-info">共 ${data.users.length} 个用户${pending ? ` · 待审批 ${pending} 人` : ''}${isSuper ? ' · 超级管理员可修正姓名 / 工号 / 部门，历史业务记录会同步更新' : ''}</span></div>`;

      box.querySelectorAll('[data-profile]').forEach((b) => {
        b.onclick = () => {
          const u = data.users.find((x) => x.id === b.dataset.profile);
          U.modal({
            title: `修改用户资料 · ${u.name}`, sub: '仅超级管理员可操作，保存后业务记录中的姓名与工号会同步更新',
            body: `<div class="form-grid">
              <div class="field"><label>姓名<span class="req">*</span></label><input class="input" id="pf-name" maxlength="32" value="${esc(u.name)}"></div>
              <div class="field"><label>工号<span class="req">*</span></label><input class="input" id="pf-emp" maxlength="32" value="${esc(u.emp_no)}"></div>
              <div class="field full"><label>部门</label><input class="input" id="pf-dept" maxlength="64" value="${esc(u.department || '')}" placeholder="如：计算产品部"></div>
              <div class="field full"><label>用户名</label><input class="input" value="${esc(u.username)}" disabled>
                <div class="tiny muted">用户名是登录账号，不支持修改，避免已登录会话与外部对接失效。</div></div>
            </div>
            ${u.role === 'super_admin' ? '<div class="auth-alert warn" style="margin-top:12px">注意：该账号是超级管理员，修改工号后请确认其他管理人已知悉。</div>' : ''}`,
            footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">保存资料</button>',
            onMount: (node, close) => {
              node.querySelector('[data-x="close"]').onclick = close;
              node.querySelector('[data-x="ok"]').onclick = async () => {
                const payload = {
                  name: node.querySelector('#pf-name').value.trim(),
                  emp_no: node.querySelector('#pf-emp').value.trim(),
                  department: node.querySelector('#pf-dept').value.trim(),
                };
                if (!payload.name) return U.toast('姓名不能为空', 'error');
                if (!payload.emp_no) return U.toast('工号不能为空', 'error');
                const ok = await U.confirmDialog({
                  title: '确认修改用户资料',
                  message: `将「${u.name}（${u.emp_no}）」更新为「${payload.name}（${payload.emp_no}）」？`,
                  detail: '该用户的业务记录、进展记录、项目负责人字段会一并同步为新姓名与新工号。',
                  confirmText: '确认修改',
                });
                if (!ok) return;
                try {
                  await App.api.patch(`/admin/users/${u.id}/profile`, payload);
                  U.toast('用户资料已更新'); close(); load();
                  // 改的是自己时刷新顶部显示
                  if (u.id === App.state.user.id) { try { const me = await App.api.get('/auth/me'); App.state.user = me.user; } catch { /* ignore */ } }
                } catch (e) { U.toast(e.message, 'error'); }
              };
            },
          });
        };
      });

      box.querySelectorAll('[data-approve]').forEach((b) => {
        b.onclick = async () => {
          try { await App.api.post(`/admin/users/${b.dataset.approve}/approve`); U.toast('已审批通过'); load(); }
          catch (e) { U.toast(e.message, 'error'); }
        };
      });
      box.querySelectorAll('[data-reject]').forEach((b) => {
        b.onclick = () => {
          U.modal({
            title: '拒绝注册申请', sub: '拒绝原因将通过站内通知发送给申请人',
            body: `<div class="field"><label>拒绝原因</label><textarea class="textarea" id="reject-reason" maxlength="200" placeholder="请说明拒绝原因（选填）"></textarea></div>`,
            footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-danger" data-x="ok">确认拒绝</button>',
            onMount: (node, close) => {
              node.querySelector('[data-x="close"]').onclick = close;
              node.querySelector('[data-x="ok"]').onclick = async () => {
                try {
                  await App.api.post(`/admin/users/${b.dataset.reject}/reject`, { reason: node.querySelector('#reject-reason').value.trim() });
                  U.toast('已拒绝该注册申请');
                  close(); load();
                } catch (e) { U.toast(e.message, 'error'); }
              };
            },
          });
        };
      });
      box.querySelectorAll('[data-toggle]').forEach((b) => {
        b.onclick = async () => {
          try { const r = await App.api.post(`/admin/users/${b.dataset.toggle}/toggle`); U.toast(r.status === 'active' ? '账号已启用' : '账号已禁用'); load(); }
          catch (e) { U.toast(e.message, 'error'); }
        };
      });
      box.querySelectorAll('[data-role]').forEach((b) => {
        b.onclick = () => {
          U.modal({
            title: '调整系统角色', sub: '不同角色决定项目可见范围与数据权限',
            body: `<div class="field"><label>角色</label><select class="select" id="role-select">
              <option value="user" ${b.dataset.current === 'user' ? 'selected' : ''}>普通用户 · 仅可见被加入项目中与本人相关的记录</option>
              <option value="project_admin" ${b.dataset.current === 'project_admin' ? 'selected' : ''}>项目管理员 · 可见并管理被加入项目，其他项目不可见</option>
              <option value="admin" ${b.dataset.current === 'admin' ? 'selected' : ''}>管理员 · 可见全部项目数据</option></select></div>
              <div class="small muted mt8">超级管理员始终可见全部项目；角色调整立即生效并通过站内通知告知该用户。</div>`,
            footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">确认调整</button>',
            onMount: (node, close) => {
              node.querySelector('[data-x="close"]').onclick = close;
              node.querySelector('[data-x="ok"]').onclick = async () => {
                try {
                  await App.api.post(`/admin/users/${b.dataset.role}/role`, { role: node.querySelector('#role-select').value });
                  U.toast('角色已调整'); close(); load();
                } catch (e) { U.toast(e.message, 'error'); }
              };
            },
          });
        };
      });
    }
    await load();
  }

  // ---------------- 审计日志 ----------------
  async function audit(root) {
    const state = App.state.auditState || (App.state.auditState = { keyword: '', module: '', action: '', from: '', to: '', page: 1, pageSize: 20 });
    const modules = [['', '全部模块'], ['requirements', '关键需求'], ['transactions', '事务跟踪'], ['issues', '问题列表'], ['improvements', '回溯改进'], ['trainings', '培训记录'], ['projects', '项目管理'], ['users', '用户管理'], ['reports', '周报'], ['audit', '日志']];
    const actions = [['', '全部操作'], ['create', '新增'], ['update', '修改'], ['delete', '删除'], ['progress', '进展'], ['export', '导出'], ['report_generate', '生成周报'], ['login', '登录'], ['user_approve', '审批用户'], ['project_create', '创建项目'], ['log_delete', '删除日志']];
    root.innerHTML = `<div class="page">
      <div class="page-head"><div class="ph-main"><div class="crumb">系统管理 · 仅超级管理员可见</div><h1>全局操作日志</h1>
        <p>记录注册、登录、项目操作、业务增删改、导出、周报与权限变更等关键事件，日志默认不可修改</p></div></div>
      <div class="card">
        <div class="toolbar">
          <div class="tb-search">${icon('search')}<input id="audit-kw" placeholder="搜索描述、操作人或记录ID" value="${esc(state.keyword)}"></div>
          <select class="select" id="audit-module">${modules.map(([v, l]) => `<option value="${v}" ${state.module === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <select class="select" id="audit-action">${actions.map(([v, l]) => `<option value="${v}" ${state.action === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <div class="flex"><input type="date" class="input" id="audit-from" style="width:140px;height:32px" value="${esc(state.from)}"><span class="tiny muted">至</span><input type="date" class="input" id="audit-to" style="width:140px;height:32px" value="${esc(state.to)}"></div>
        </div>
        <div id="audit-table">${U.skeletonTable(8)}</div>
        <div id="audit-pager"></div>
      </div>
    </div>`;

    const kw = root.querySelector('#audit-kw');
    kw.oninput = U.debounce(() => { state.keyword = kw.value.trim(); state.page = 1; load(); }, 400);
    ['module', 'action'].forEach((k) => {
      root.querySelector(`#audit-${k}`).onchange = (e) => { state[k] = e.target.value; state.page = 1; load(); };
    });
    ['from', 'to'].forEach((k) => {
      root.querySelector(`#audit-${k}`).onchange = (e) => { state[k] = e.target.value; state.page = 1; load(); };
    });

    async function load() {
      const box = root.querySelector('#audit-table');
      box.innerHTML = U.skeletonTable(6);
      let data;
      try { data = await App.api.get('/audit-logs', state); }
      catch (e) { box.innerHTML = U.emptyState('加载失败', e.message); return; }
      box.innerHTML = data.items.length ? `<div class="table-wrap"><table class="data">
        <thead><tr><th>时间</th><th>操作人</th><th>操作</th><th>模块</th><th>操作描述</th><th>结果</th><th style="text-align:right">操作</th></tr></thead>
        <tbody>${data.items.map((l) => `<tr>
          <td><span class="t-mono">${fmtDateTime(l.created_at)}</span></td>
          <td>${personCell(l.user_name, l.user_emp_no)}</td>
          <td><span class="badge b-gray plain">${esc(ACTION_LABEL[l.action] || l.action)}</span></td>
          <td><span class="t-mute">${esc(l.module || '—')}</span></td>
          <td style="max-width:420px"><div style="font-size:12px;color:#334155;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(l.description)}">${esc(l.description)}</div></td>
          <td><span class="badge ${l.result === 'success' ? 'b-green' : 'b-red'} plain">${l.result === 'success' ? '成功' : '失败'}</span></td>
          <td style="text-align:right">
            <button class="icon-btn" data-view="${l.id}" title="查看详情">${icon('eye')}</button>
            ${App.state.user.role === 'super_admin' ? `<button class="icon-btn" data-del="${l.id}" title="删除日志">${icon('trash')}</button>` : ''}
          </td></tr>`).join('')}</tbody></table></div>`
        : U.emptyState('暂无操作日志', '调整筛选条件后再试', '', 'log');
      const pr = root.querySelector('#audit-pager');
      pr.innerHTML = '';
      pr.appendChild(App.ui.renderPagination(data, ({ page, pageSize }) => { state.page = page; state.pageSize = pageSize; load(); }));

      box.querySelectorAll('[data-view]').forEach((b) => {
        b.onclick = () => {
          const log = data.items.find((i) => i.id === b.dataset.view);
          const pretty = (s) => { try { return JSON.stringify(JSON.parse(s), null, 2); } catch { return s || ''; } };
          U.modal({
            title: '操作日志详情', wide: true,
            body: `<div class="kv-grid two">
              <div class="kv"><div class="k">操作时间</div><div class="v">${fmtDateTime(log.created_at)}</div></div>
              <div class="kv"><div class="k">操作人</div><div class="v">${esc(log.user_name)}（${esc(log.user_emp_no)}）</div></div>
              <div class="kv"><div class="k">操作类型</div><div class="v">${esc(log.action)}</div></div>
              <div class="kv"><div class="k">结果</div><div class="v">${log.result === 'success' ? '成功' : '失败'}</div></div>
              <div class="kv"><div class="k">模块</div><div class="v">${esc(log.module || '—')}</div></div>
              <div class="kv"><div class="k">业务记录</div><div class="v t-mono">${esc(log.record_id || '—')}</div></div>
              <div class="kv kv-full"><div class="k">操作描述</div><div class="v">${esc(log.description)}</div></div>
              <div class="kv kv-full"><div class="k">修改前数据</div><pre style="background:#f8fafd;border:1px solid #eef2f8;border-radius:6px;padding:8px;font-size:11px;overflow:auto;margin:0">${esc(pretty(log.before_data) || '—')}</pre></div>
              <div class="kv kv-full"><div class="k">修改后数据</div><pre style="background:#f8fafd;border:1px solid #eef2f8;border-radius:6px;padding:8px;font-size:11px;overflow:auto;margin:0">${esc(pretty(log.after_data) || '—')}</pre></div>
            </div>`,
            footer: '<button class="btn" data-x="close">关闭</button>',
            onMount: (node, close) => { node.querySelector('[data-x="close"]').onclick = close; },
          });
        };
      });
      box.querySelectorAll('[data-del]').forEach((b) => {
        b.onclick = async () => {
          const ok = await U.confirmDialog({ title: '删除审计日志', message: '删除日志会生成一条独立的删除审计事件，确认继续？', detail: '该操作不可恢复，请确保已完成备份。', danger: true, confirmText: '确认删除' });
          if (!ok) return;
          try { await App.api.del(`/audit-logs/${b.dataset.del}`); U.toast('日志已删除，删除事件已记录'); load(); }
          catch (e) { U.toast(e.message, 'error'); }
        };
      });
    }
    await load();
  }

  // ---------------- 项目设置 ----------------
  // opts.tab：由路由显式指定的页签（项目人员页复用本渲染逻辑）。未指定时用 App.state.settingsTab，
  // 该状态只在页内切换时写入，路由进入时会被重置为第一个页签，避免「从项目人员进来还停在人员名册」。
  async function settings(root, opts) {
    const tab = (opts && opts.tab) || App.state.settingsTab || 'info';
    const pid = App.state.projectId;
    const project = App.state.project;
    const access = App.state.access || {};
    root.innerHTML = `<div class="page">
      <div class="page-head"><div class="ph-main"><div class="crumb">项目配置 · <b>${esc(project?.code || '')}</b></div><h1>项目设置</h1>
        <p>维护项目基础信息、成员权限、预警与通知规则</p></div>
        <div class="ph-actions"><span class="badge ${project?.status === 'archived' ? 'b-gray' : 'b-green'}">${project?.status === 'archived' ? '已归档（只读）' : '进行中'}</span></div>
      </div>
      <div class="settings-grid">
        <div class="card setting-nav">
          <button data-tab="info" class="${tab === 'info' ? 'active' : ''}">${icon('project')}项目信息</button>
          <button data-tab="members" class="${tab === 'members' ? 'active' : ''}">${icon('users')}成员与权限</button>
          <button data-tab="people" class="${tab === 'people' ? 'active' : ''}">${icon('users')}项目人员名册</button>
          <button data-tab="tabs" class="${tab === 'tabs' ? 'active' : ''}">${icon('task')}业务 Tab 配置</button>
          <button data-tab="alerts" class="${tab === 'alerts' ? 'active' : ''}">${icon('alert')}预警与通知</button>
          ${App.state.user.role === 'super_admin' ? `<button data-tab="projects" class="${tab === 'projects' ? 'active' : ''}">${icon('settings')}项目管理</button>` : ''}
        </div>
        <div id="settings-body">${U.skeletonTable(8)}</div>
      </div>
    </div>`;
    root.querySelectorAll('[data-tab]').forEach((b) => {
      b.onclick = () => { App.state.settingsTab = b.dataset.tab; App.views.settings(root); };
    });
    const body = root.querySelector('#settings-body');
    if (tab === 'info') await renderInfo(body);
    else if (tab === 'members') await renderMembers(body);
    else if (tab === 'people') await renderPeople(body);
    else if (tab === 'tabs') await renderTabs(body);
    else if (tab === 'alerts') await renderAlerts(body);
    else await renderProjects(body);

    async function renderInfo(box) {
      box.innerHTML = `<div class="card">
        <div class="card-head"><h3>项目基础信息</h3><span class="ch-sub">项目编号建议唯一，用于周报与导出文件命名</span></div>
        <div class="card-body">
          <div class="form-grid">
            <div class="field full"><label>项目名称<span class="req">*</span></label><input class="input" id="p-name" value="${esc(project.name)}" maxlength="80"></div>
            <div class="field"><label>项目编号</label><input class="input" id="p-code" value="${esc(project.code || '')}" maxlength="32"></div>
            <div class="field"><label>项目负责人</label>
              <div class="person-input"><input class="input" id="p-owner-name" value="${esc(project.owner_name || '')}" placeholder="姓名"><input class="input" id="p-owner-emp" value="${esc(project.owner_emp_no || '')}" placeholder="工号"></div></div>
            <div class="field"><label>开始时间</label><input class="input" type="date" id="p-start" value="${esc(project.start_date || '')}"></div>
            <div class="field"><label>预计结束时间</label><input class="input" type="date" id="p-end" value="${esc(project.end_date || '')}"></div>
            <div class="field full"><label>项目描述</label><textarea class="textarea" id="p-desc" maxlength="500">${esc(project.description || '')}</textarea></div>
          </div>
          <div class="divider"></div>
          <div class="flex">
            ${project.status === 'archived'
              ? `<button class="btn btn-primary" id="p-restore">恢复项目</button>`
              : `<button class="btn" id="p-archive">归档项目</button>`}
            <span class="tiny muted">归档后项目数据变为只读，普通用户不能新增业务记录；超级管理员可恢复。</span>
            <div class="spacer"></div>
            <button class="btn btn-primary" id="p-save">保存项目信息</button>
          </div>
        </div>
      </div>`;
      box.querySelector('#p-save').onclick = async () => {
        try {
          await App.api.patch(`/projects/${pid}`, {
            name: box.querySelector('#p-name').value.trim(),
            code: box.querySelector('#p-code').value.trim(),
            owner_name: box.querySelector('#p-owner-name').value.trim(),
            owner_emp_no: box.querySelector('#p-owner-emp').value.trim(),
            start_date: box.querySelector('#p-start').value,
            end_date: box.querySelector('#p-end').value,
            description: box.querySelector('#p-desc').value.trim(),
          });
          U.toast('项目信息已保存');
          await App.refreshProjects();
          App.views.settings(root);
        } catch (e) { U.toast(e.message, 'error'); }
      };
      const archive = box.querySelector('#p-archive');
      if (archive) archive.onclick = async () => {
        const ok = await U.confirmDialog({ title: '归档项目', message: `确认归档「${project.name}」？`, detail: '归档后业务数据只读，可在需要时恢复。', confirmText: '确认归档' });
        if (!ok) return;
        try { await App.api.post(`/projects/${pid}/archive`); U.toast('项目已归档'); await App.refreshProjects(); App.views.settings(root); } catch (e) { U.toast(e.message, 'error'); }
      };
      const restore = box.querySelector('#p-restore');
      if (restore) restore.onclick = async () => {
        try { await App.api.post(`/projects/${pid}/restore`); U.toast('项目已恢复'); await App.refreshProjects(); App.views.settings(root); } catch (e) { U.toast(e.message, 'error'); }
      };
    }

    async function renderMembers(box) {
      let data;
      try {
        data = await App.api.get(`/projects/${pid}/members`);
        const cfg = await App.api.get(`/projects/${pid}/settings`);
        App.state.modulePerms = cfg.modulePermissions || [];
      }
      catch (e) { box.innerHTML = U.emptyState('无法加载成员', e.message); return; }
      const roles = data.roles || [];
      const roleNames = roles.map((r) => r.name);
      const shortPerms = [['perm_view', '全量'], ['perm_create', '新增'], ['perm_edit', '修改'], ['perm_delete', '删除'], ['perm_export', '导出'], ['perm_workload', '统计'], ['perm_dashboard', '大盘'], ['perm_report', '周报'], ['perm_notify', '通知'], ['perm_alert', '预警']];
      const canManage = !!data.canManage;
      // 按项目角色分组展示，一眼看出「谁在承担什么职责」
      const grouped = roleNames.map((name) => ({ name, list: data.members.filter((m) => m.role_label === name) }));
      const unassigned = data.members.filter((m) => !m.role_label);

      box.innerHTML = `<div class="card">
        <div class="card-head"><h3>项目角色配置</h3><span class="ch-sub">项目管理员可自定义角色，用于人员矩阵与周报分组</span>
          <div class="ch-actions"><button class="btn btn-sm" id="save-roles">${icon('check')}保存角色</button></div></div>
        <div class="card-body">
          <div class="role-chips" id="role-chips">
            ${roleNames.map((name) => `<span class="role-chip">${esc(name)}
              <span class="rc-count">${data.members.filter((m) => m.role_label === name).length}</span>
              <button type="button" data-role-del="${esc(name)}" title="删除角色">${icon('close')}</button></span>`).join('')}
            <span class="role-add"><input class="input" id="new-role" placeholder="新增角色名称" maxlength="24"><button class="btn btn-sm" id="add-role">${icon('plus')}添加</button></span>
          </div>
          <div class="tiny muted mt8">删除角色不会移除成员，只会把这些成员的职责置空；仍有成员在用的角色会被自动保留。</div>
        </div>
      </div>

      <div class="card mt12">
        <div class="card-head"><h3>项目成员</h3><span class="ch-sub">共 ${data.members.length} 人 · 已分配角色 ${data.members.filter((m) => m.role_label).length} 人</span>
          <div class="ch-actions">${canManage ? `<button class="btn btn-sm btn-primary" id="add-member">${icon('plus')}添加成员</button>` : ''}</div></div>
        <div class="table-wrap"><table class="data">
          <thead><tr><th>成员</th><th>项目角色</th><th>身份</th>${shortPerms.map(([, l]) => `<th class="num" style="width:44px">${l}</th>`).join('')}<th style="text-align:right;width:150px">操作</th></tr></thead>
          <tbody>${data.members.map((m) => `<tr>
            <td><div class="t-person">${avatar(m.name, 'sm')}<div><div class="nm">${esc(m.name)}</div><div class="emp">${esc(m.emp_no)} · ${esc(m.department || '—')}</div></div></div></td>
            <td>${m.role_label ? `<span class="badge b-blue plain">${esc(m.role_label)}</span>` : '<span class="t-mute">未分配</span>'}</td>
            <td><span class="badge ${m.role_in_project === 'admin' ? 'b-violet' : 'b-gray'} plain">${m.role_in_project === 'admin' ? '项目内管理员' : '成员'}</span>
              ${m.role !== 'user' ? `<div class="tiny muted" style="margin-top:2px">系统角色：${ROLE_LABEL[m.role] || m.role}</div>` : ''}</td>
            ${shortPerms.map(([k]) => `<td style="text-align:center">${m[k] ? `<span style="color:#0f8f68;font-weight:600">✓</span>` : '<span style="color:#cbd5e1">—</span>'}</td>`).join('')}
            <td style="text-align:right"><div class="flex" style="justify-content:flex-end;gap:2px">
              ${canManage ? `<button class="btn btn-sm" data-role-set="${m.id}">角色</button>` : ''}
              <button class="btn btn-sm" data-edit="${m.id}">权限</button>
              ${m.user_id !== App.state.user.id && m.role !== 'super_admin' && canManage ? `<button class="btn btn-sm btn-ghost" data-remove="${m.id}" data-name="${esc(m.name)}">移除</button>` : ''}
            </div></td></tr>`).join('')}</tbody></table></div>
        <div class="pager"><span class="pg-info">普通用户默认仅可查看本人负责 / 参与 / 提交的记录；项目管理员可配置角色与业务权限、移除成员</span></div>
      </div>`;

      // 角色名编辑（本地暂存，点保存一次性提交）
      let draftRoles = [...roleNames];
      const chipsBox = box.querySelector('#role-chips');
      const renderChips = () => {
        chipsBox.innerHTML = `${draftRoles.map((name) => `<span class="role-chip">${esc(name)}
            <span class="rc-count">${data.members.filter((m) => m.role_label === name).length}</span>
            <button type="button" data-role-del="${esc(name)}" title="删除角色">${icon('close')}</button></span>`).join('')}
          <span class="role-add"><input class="input" id="new-role" placeholder="新增角色名称" maxlength="24"><button class="btn btn-sm" id="add-role">${icon('plus')}添加</button></span>`;
        bindChips();
      };
      const bindChips = () => {
        chipsBox.querySelectorAll('[data-role-del]').forEach((b) => {
          b.onclick = () => { draftRoles = draftRoles.filter((n) => n !== b.dataset.roleDel); renderChips(); };
        });
        const input = chipsBox.querySelector('#new-role');
        const add = () => {
          const v = input.value.trim();
          if (!v) return;
          if (draftRoles.includes(v)) return U.toast('角色已存在', 'error');
          draftRoles.push(v);
          renderChips();
        };
        chipsBox.querySelector('#add-role').onclick = add;
        input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
      };
      bindChips();
      box.querySelector('#save-roles').onclick = async () => {
        try {
          const res = await App.api.put(`/projects/${pid}/roles`, { roles: draftRoles });
          U.toast(`角色已保存（当前 ${res.roles.length} 个）`);
          renderMembers(box);
        } catch (e) { U.toast(e.message, 'error'); }
      };

      box.querySelectorAll('[data-role-set]').forEach((b) => {
        b.onclick = () => {
          const m = data.members.find((x) => x.id === b.dataset.roleSet);
          U.modal({
            title: `设置项目角色 · ${m.name}`, sub: '角色用于人员矩阵与周报分组，不影响系统权限',
            body: `<div class="field"><label>项目角色</label><select class="select" id="rl-select">
              <option value="">未分配</option>
              ${roleNames.map((n) => `<option value="${esc(n)}" ${m.role_label === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
            </select></div>
            <div class="small muted mt8">若下拉框里没有合适角色，请先在「项目角色配置」中新增。</div>`,
            footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">保存</button>',
            onMount: (node, close) => {
              node.querySelector('[data-x="close"]').onclick = close;
              node.querySelector('[data-x="ok"]').onclick = async () => {
                try {
                  await App.api.patch(`/projects/${pid}/members/${m.id}`, { role_label: node.querySelector('#rl-select').value });
                  U.toast('项目角色已更新'); close(); renderMembers(box);
                } catch (e) { U.toast(e.message, 'error'); }
              };
            },
          });
        };
      });

      const addMemberBtn = box.querySelector('#add-member');
      if (addMemberBtn) addMemberBtn.onclick = () => {
        U.modal({
          title: '添加项目成员', sub: '添加后可进一步配置项目角色与权限',
          body: `<div class="field"><label>选择用户</label><select class="select" id="member-user">${data.candidates.map((c) => `<option value="${c.id}">${esc(c.name)}（${esc(c.emp_no)} · ${esc(c.department)}）</option>`).join('')}</select></div>
            <div class="field" style="margin-top:12px"><label>项目角色</label><select class="select" id="member-role-label">
              <option value="">暂不分配</option>
              ${roleNames.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join('')}
            </select></div>
            <div class="small muted mt8">若无候选用户，请先在「用户管理」中审批注册申请。</div>`,
          footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">添加</button>',
          onMount: (node, close) => {
            node.querySelector('[data-x="close"]').onclick = close;
            node.querySelector('[data-x="ok"]').onclick = async () => {
              try {
                await App.api.post(`/projects/${pid}/members`, {
                  user_id: node.querySelector('#member-user').value,
                  role_label: node.querySelector('#member-role-label').value,
                });
                U.toast('成员已添加'); close(); renderMembers(box);
              } catch (e) { U.toast(e.message, 'error'); }
            };
          },
        });
      };

      box.querySelectorAll('[data-remove]').forEach((b) => {
        b.onclick = async () => {
          const ok = await U.confirmDialog({ title: '移除项目成员', message: `确认将「${b.dataset.name}」移出项目？`, detail: '该成员将立即失去本项目全部数据访问权限，其项目角色与模块权限一并清除。', danger: true, confirmText: '确认移除' });
          if (!ok) return;
          try { await App.api.del(`/projects/${pid}/members/${b.dataset.remove}`); U.toast('成员已移除'); renderMembers(box); } catch (e) { U.toast(e.message, 'error'); }
        };
      });

      box.querySelectorAll('[data-edit]').forEach((b) => {
        b.onclick = () => {
          const m = data.members.find((x) => x.id === b.dataset.edit);
          const modal = U.modal({
            title: `配置权限 · ${m.name}`, wide: true,
            body: `<div class="form-section">项目级操作权限</div>
              <div class="form-grid" style="grid-template-columns:repeat(2,1fr)">
                ${PERMS.map(([k, l]) => `<label class="check-row"><input type="checkbox" data-perm="${k}" ${m[k] ? 'checked' : ''}>${l}</label>`).join('')}
              </div>
              ${App.state.user.role === 'super_admin' ? `<div class="field mt12"><label>项目角色</label><select class="select" id="member-role" style="max-width:220px">
                <option value="member" ${m.role_in_project === 'member' ? 'selected' : ''}>成员</option>
                <option value="admin" ${m.role_in_project === 'admin' ? 'selected' : ''}>项目内管理员</option></select></div>` : ''}
              <div class="form-section">模块级权限（不配置则继承项目级权限）</div>
              <table class="matrix"><thead><tr><th>模块</th><th>查看</th><th>新增</th><th>修改</th><th>删除</th></tr></thead><tbody>
                ${Object.entries(App.MODULES).map(([key, conf]) => {
                  const mp = (App.state.modulePerms || []).find((x) => x.user_id === m.user_id && x.module === key) || {};
                  return `<tr><td>${conf.label}</td>
                    <td><input type="checkbox" data-mp="${key}" data-act="can_view" ${mp.can_view ? 'checked' : ''}></td>
                    <td><input type="checkbox" data-mp="${key}" data-act="can_create" ${mp.can_create ? 'checked' : ''}></td>
                    <td><input type="checkbox" data-mp="${key}" data-act="can_edit" ${mp.can_edit ? 'checked' : ''}></td>
                    <td><input type="checkbox" data-mp="${key}" data-act="can_delete" ${mp.can_delete ? 'checked' : ''}></td>
                  </tr>`;
                }).join('')}
              </tbody></table>
              <div class="small muted mt8">提示：模块权限保存后立即生效；清空所有勾选将导致该成员无法查看对应模块。</div>`,
            footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">保存权限</button>',
            onMount: (node, close) => {
              node.querySelector('[data-x="close"]').onclick = close;
              node.querySelector('[data-x="ok"]').onclick = async () => {
                try {
                  const payload = {};
                  PERMS.forEach(([k]) => { payload[k] = node.querySelector(`[data-perm="${k}"]`).checked; });
                  const roleSel = node.querySelector('#member-role');
                  if (roleSel) payload.role_in_project = roleSel.value;
                  await App.api.patch(`/projects/${pid}/members/${m.id}`, payload);
                  for (const key of Object.keys(App.MODULES)) {
                    const mp = {};
                    ['can_view', 'can_create', 'can_edit', 'can_delete'].forEach((act) => {
                      const cb = node.querySelector(`[data-mp="${key}"][data-act="${act}"]`);
                      mp[act] = cb.checked;
                    });
                    if (mp.can_view || mp.can_create || mp.can_edit || mp.can_delete) {
                      await App.api.put(`/projects/${pid}/module-permissions`, { user_id: m.user_id, module: key, ...mp });
                    }
                  }
                  U.toast('权限已保存'); close(); renderMembers(box);
                } catch (e) { U.toast(e.message, 'error'); }
              };
            },
          });
        };
      });
    }

    // 项目人员名册：只维护姓名 / 工号 / 角色，和系统账号是两回事
    async function renderPeople(box) {
      const data = await App.api.get(`/projects/${pid}/people`);
      const canEdit = !!data.canEdit;
      box.innerHTML = `<div class="card">
        <div class="card-head"><h3>项目人员名册</h3>
          <span class="ch-sub">共 ${data.people.length} 人 · 只维护姓名 / 工号 / 角色，不涉及系统登录账号</span>
          <div class="ch-actions">${canEdit ? `<button class="btn btn-sm btn-primary" id="pp-add">${icon('plus')}新增人员</button>` : ''}
            <button class="btn btn-sm" id="pp-import">${icon('download')}表格导入</button></div></div>
        <div class="card-body" id="pp-body">${data.people.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>姓名</th><th>工号</th><th>角色</th><th>系统账号</th><th style="text-align:right">操作</th></tr></thead>
          <tbody>${data.people.map((p) => `<tr>
            <td><div class="t-person">${avatar(p.name, 'sm')}<div class="nm">${esc(p.name)}</div></div></td>
            <td><span class="t-mono">${esc(p.emp_no)}</span></td>
            <td><span class="badge b-blue plain">${esc(p.role_label || '未分配')}</span></td>
            <td>${p.linked_username ? `<span class="tiny muted">@${esc(p.linked_username)}</span>` : '<span class="t-mute tiny">仅名册</span>'}</td>
            <td style="text-align:right">${canEdit ? `<button class="btn btn-sm btn-ghost" data-pedit="${p.id}">${icon('edit')}编辑</button>
              <button class="btn btn-sm btn-ghost" data-pdel="${p.id}">移除</button>` : ''}</td>
          </tr>`).join('')}</tbody></table></div>` : U.emptyState('名册为空', '新增人员或通过表格导入维护项目人员')}</div>
      </div>`;
      const reload = () => App.views.settings(root);
      box.querySelector('#pp-import').onclick = () => App.ui.importDialog({ key: 'people' }, reload);
      const openForm = (p) => U.modal({
        title: p ? `编辑人员 · ${p.name}` : '新增项目人员',
        sub: '工号是唯一标识，同一项目内不能重复；与系统用户账号无关',
        body: `<div class="form-grid">
          <div class="field"><label>姓名<span class="req">*</span></label><input class="input" id="pp-name" maxlength="32" value="${esc(p?.name || '')}"></div>
          <div class="field"><label>工号<span class="req">*</span></label><input class="input" id="pp-emp" maxlength="32" value="${esc(p?.emp_no || '')}" ${p ? 'disabled' : ''}></div>
          <div class="field full"><label>角色</label><select class="input" id="pp-role">
            <option value="">未分配</option>
            ${(data.roleOptions || []).map((r) => `<option value="${esc(r)}" ${p?.role_label === r ? 'selected' : ''}>${esc(r)}</option>`).join('')}
          </select></div></div>`,
        footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">保存</button>',
        onMount: (node, close) => {
          node.querySelector('[data-x="close"]').onclick = close;
          node.querySelector('[data-x="ok"]').onclick = async () => {
            const payload = { name: node.querySelector('#pp-name').value.trim(), role_label: node.querySelector('#pp-role').value };
            if (!payload.name) return U.toast('姓名不能为空', 'error');
            try {
              if (p) await App.api.patch(`/projects/${pid}/people/${p.id}`, payload);
              else {
                payload.emp_no = node.querySelector('#pp-emp').value.trim();
                if (!payload.emp_no) return U.toast('工号不能为空', 'error');
                await App.api.post(`/projects/${pid}/people`, payload);
              }
              U.toast('已保存'); close(); reload();
            } catch (e) { U.toast(e.message, 'error'); }
          };
        },
      });
      const add = box.querySelector('#pp-add');
      if (add) add.onclick = () => openForm(null);
      box.querySelectorAll('[data-pedit]').forEach((b) => { b.onclick = () => openForm(data.people.find((p) => p.id === b.dataset.pedit)); });
      box.querySelectorAll('[data-pdel]').forEach((b) => {
        b.onclick = async () => {
          const p = data.people.find((x) => x.id === b.dataset.pdel);
          const ok = await U.confirmDialog({ title: '移出名册', message: `确认把「${p.name}（${p.emp_no}）」移出项目名册？`, detail: '已录入的业务记录不会受影响，只是后续下拉框里不再出现。', danger: true, confirmText: '确认移出' });
          if (!ok) return;
          try { await App.api.del(`/projects/${pid}/people/${p.id}`); U.toast('已移出'); reload(); } catch (e) { U.toast(e.message, 'error'); }
        };
      });
    }

    // 业务 Tab 配置：需求 / 事务 / 问题三个场景分别配置
    const TAB_SCENES = [
      { key: 'requirements', label: '关键需求' },
      { key: 'transactions', label: '事务跟踪' },
      { key: 'issues', label: '问题列表' },
    ];
    async function renderTabs(box) {
      const all = await Promise.all(TAB_SCENES.map((s) => App.api.get(`/projects/${pid}/tabs`, { module: s.key }).catch(() => ({ tabs: [] }))));
      box.innerHTML = `<div class="card">
        <div class="card-head"><h3>业务 Tab 配置</h3><span class="ch-sub">每个 Tab 对应一种数据类型；总览 Tab 固定在最前</span></div>
        <div class="card-body">${TAB_SCENES.map((s, i) => `<div style="margin-bottom:14px">
          <div class="flex" style="margin-bottom:6px"><b>${esc(s.label)}</b>
            <span class="tiny muted">${(all[i].tabs || []).length} 个 Tab</span>
            <div class="spacer"></div>
            <button class="btn btn-sm" data-edit-tabs="${s.key}">${icon('settings')}配置</button></div>
          <div class="perm-chips">${(all[i].tabs || []).map((t) => `<span class="perm-chip on">${esc(t.name)} · ${t.count || 0}</span>`).join('') || '<span class="tiny muted">未配置 Tab，记录统一在总览查看</span>'}</div>
        </div>`).join('')}
          <div class="tiny muted">问题列表的「现场问题 / 实验室问题」已作为默认 Tab 迁移；需求与事务可自行新增，如按客户、按组件、按阶段拆分。</div>
        </div></div>`;
      box.querySelectorAll('[data-edit-tabs]').forEach((b) => {
        b.onclick = () => App.ui.tabConfigDialog({ key: b.dataset.editTabs, label: TAB_SCENES.find((s) => s.key === b.dataset.editTabs).label }, () => App.views.settings(root));
      });
    }

    async function renderAlerts(box) {
      let data;
      try { data = await App.api.get(`/projects/${pid}/settings`); }
      catch (e) { box.innerHTML = U.emptyState('无法加载配置', e.message + '（需要项目管理员权限）'); return; }
      App.state.modulePerms = data.modulePermissions;
      const st = data.settings;
      const rules = data.rules;
      const ruleLabels = {
        assign: ['新任务分配', '创建或指派任务时通知责任人'], owner_change: ['责任人变更', '责任人调整时通知相关人'],
        progress: ['进展更新', '提交进展时通知相关责任人'], issue_new: ['问题新增', '登记新问题时通知责任人'],
        status_change: ['状态变更', '业务状态变化时通知相关人'], due_soon: ['到期提醒', '按提前天数发送临期提醒'],
        overdue: ['超期提醒', '超期后按频率持续提醒'], approval: ['注册审批', '注册审批结果通知申请人'],
        permission: ['权限变更', '角色与项目权限调整通知'], member: ['成员变更', '项目成员增删通知'], training: ['培训安排', '培训计划与完成通知'],
      };
      box.innerHTML = `<div class="card">
        <div class="card-head"><h3>预警规则</h3><span class="ch-sub">统一作用于需求、事务、问题与回溯改进</span></div>
        <div class="card-body">
          <div class="form-grid">
            <div class="field"><label>临期阈值（天）</label><input class="input" type="number" id="s-soon" min="1" max="60" value="${st.soon_days}">
              <div class="tiny muted">计划时间在该天数以内视为「即将到期」</div></div>
            <div class="field"><label>提前提醒天数</label><input class="input" id="s-days" value="${esc(st.remind_days)}" placeholder="7,3,1,0">
              <div class="tiny muted">多个天数用英文逗号分隔，0 表示到期当天</div></div>
          </div>
          <div class="divider"></div>
          <div class="form-section">通知对象</div>
          <div class="form-grid">
            <label class="check-row"><input type="checkbox" id="s-assignee" ${st.notify_assignee ? 'checked' : ''}>通知责任人</label>
            <label class="check-row"><input type="checkbox" id="s-submitter" ${st.notify_submitter ? 'checked' : ''}>通知提交人</label>
            <label class="check-row"><input type="checkbox" id="s-owner" ${st.notify_owner ? 'checked' : ''}>通知项目负责人</label>
            <label class="check-row"><input type="checkbox" id="s-unfinished" ${st.notify_unfinished_only ? 'checked' : ''}>仅通知未完成事项</label>
            <label class="check-row"><input type="checkbox" id="s-repeat" ${st.remind_repeat ? 'checked' : ''}>超期后每日重复提醒</label>
          </div>
          <div class="divider"></div>
          <div class="form-section">通知类型</div>
          <div id="rule-list">${Object.entries(ruleLabels).map(([type, [name, desc]]) => {
            const r = rules.find((x) => x.type === type);
            return `<div class="rule-row"><div><div class="r-name">${name}</div><div class="r-desc">${desc}</div></div>
              <label class="switch"><input type="checkbox" data-rule="${type}" ${!r || r.enabled ? 'checked' : ''}><span></span></label></div>`;
          }).join('')}</div>
          <div class="flex mt12"><span class="tiny muted">定时任务每 30 分钟执行一次预警扫描，同一记录同一天只生成一次提醒，避免重复通知。</span>
            <div class="spacer"></div><button class="btn btn-primary" id="s-save">保存配置</button></div>
        </div>
      </div>`;
      box.querySelector('#s-save').onclick = async () => {
        try {
          await App.api.put(`/projects/${pid}/settings`, {
            soon_days: Number(box.querySelector('#s-soon').value),
            remind_days: box.querySelector('#s-days').value,
            remind_repeat: box.querySelector('#s-repeat').checked,
            notify_assignee: box.querySelector('#s-assignee').checked,
            notify_submitter: box.querySelector('#s-submitter').checked,
            notify_owner: box.querySelector('#s-owner').checked,
            notify_unfinished_only: box.querySelector('#s-unfinished').checked,
            rules: [...box.querySelectorAll('[data-rule]')].map((cb) => ({ type: cb.dataset.rule, enabled: cb.checked })),
          });
          U.toast('预警与通知配置已保存');
        } catch (e) { U.toast(e.message, 'error'); }
      };
    }

    async function renderProjects(box) {
      let data;
      try { data = await App.api.get('/projects'); }
      catch (e) { box.innerHTML = U.emptyState('无法加载项目', e.message); return; }
      box.innerHTML = `<div class="card">
        <div class="card-head"><h3>全部项目</h3><span class="ch-sub">共 ${data.projects.length} 个 · 项目间数据完全隔离</span>
          <div class="ch-actions"><button class="btn btn-sm btn-primary" id="new-project">${icon('plus')}新增项目</button></div></div>
        <div class="table-wrap"><table class="data">
          <thead><tr><th>项目</th><th>编号</th><th>负责人</th><th>成员</th><th>状态</th><th>周期</th><th style="text-align:right">操作</th></tr></thead>
          <tbody>${data.projects.map((p) => `<tr>
            <td><div class="t-title" style="cursor:default">${esc(p.name)}</div><div class="t-sub">${esc(p.description || '')}</div></td>
            <td><span class="t-mono">${esc(p.code || '—')}</span></td>
            <td>${personCell(p.owner_name, p.owner_emp_no)}</td>
            <td><span class="t-mute">${p.member_count || 0} 人</span></td>
            <td><span class="badge ${p.status === 'archived' ? 'b-gray' : 'b-green'}">${p.status === 'archived' ? '已归档' : '进行中'}</span></td>
            <td><span class="tiny muted">${esc(p.start_date || '—')} ~ ${esc(p.end_date || '—')}</span></td>
            <td style="text-align:right">
              ${p.id !== pid ? `<button class="btn btn-sm" data-switch="${p.id}">切换</button>` : '<span class="tiny muted">当前项目</span>'}
              ${p.status === 'archived' ? `<button class="btn btn-sm btn-ghost" data-restore="${p.id}">恢复</button>` : `<button class="btn btn-sm btn-ghost" data-archive="${p.id}">归档</button>`}
            </td></tr>`).join('')}</tbody></table></div>
      </div>`;

      box.querySelector('#new-project').onclick = () => {
        U.modal({
          title: '新增项目', sub: '项目编号建议唯一，用于导出与周报命名',
          body: `<div class="form-grid">
            <div class="field full"><label>项目名称<span class="req">*</span></label><input class="input" id="np-name" maxlength="80"></div>
            <div class="field"><label>项目编号</label><input class="input" id="np-code" placeholder="如 CANN-TRAIN" maxlength="32"></div>
            <div class="field"><label>项目负责人</label><div class="person-input"><input class="input" id="np-owner" placeholder="姓名"><input class="input" id="np-emp" placeholder="工号"></div></div>
            <div class="field"><label>开始时间</label><input class="input" type="date" id="np-start"></div>
            <div class="field"><label>预计结束</label><input class="input" type="date" id="np-end"></div>
            <div class="field full"><label>项目描述</label><textarea class="textarea" id="np-desc" maxlength="500"></textarea></div>
          </div>`,
          footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">创建项目</button>',
          onMount: (node, close) => {
            node.querySelector('[data-x="close"]').onclick = close;
            node.querySelector('[data-x="ok"]').onclick = async () => {
              try {
                await App.api.post('/projects', {
                  name: node.querySelector('#np-name').value.trim(), code: node.querySelector('#np-code').value.trim(),
                  owner_name: node.querySelector('#np-owner').value.trim(), owner_emp_no: node.querySelector('#np-emp').value.trim(),
                  start_date: node.querySelector('#np-start').value, end_date: node.querySelector('#np-end').value,
                  description: node.querySelector('#np-desc').value.trim(),
                });
                U.toast('项目已创建'); close(); await App.refreshProjects(); App.views.settings(root);
              } catch (e) { U.toast(e.message, 'error'); }
            };
          },
        });
      };
      box.querySelectorAll('[data-switch]').forEach((b) => {
        b.onclick = () => App.switchProject(b.dataset.switch);
      });
      box.querySelectorAll('[data-archive]').forEach((b) => {
        b.onclick = async () => {
          try { await App.api.post(`/projects/${b.dataset.archive}/archive`); U.toast('项目已归档'); await App.refreshProjects(); App.views.settings(root); } catch (e) { U.toast(e.message, 'error'); }
        };
      });
      box.querySelectorAll('[data-restore]').forEach((b) => {
        b.onclick = async () => {
          try { await App.api.post(`/projects/${b.dataset.restore}/restore`); U.toast('项目已恢复'); await App.refreshProjects(); App.views.settings(root); } catch (e) { U.toast(e.message, 'error'); }
        };
      });
    }
  }

  App.views = App.views || {};
  App.views.users = users;
  // 独立的项目人员名册页：复用设置页里的渲染逻辑，保证两处口径一致。
  // 显式传 tab，不写 App.state.settingsTab——否则从本页回到「项目设置」会停在名册而不是第一个页签。
  async function people(root) {
    return settings(root, { tab: 'people' });
  }
  App.views.people = people;
  App.views.audit = audit;
  App.views.settings = settings;
})();
