(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, fmtDateTime } = U;

  const STATUS = {
    pending: { label: '待审批', tone: 'b-amber' },
    approved: { label: '已通过', tone: 'b-green' },
    rejected: { label: '已拒绝', tone: 'b-red' },
  };
  const PRESETS = [
    ['edit', '协作成员（查看 + 新增/修改 + 导出）'],
    ['view', '只读成员（仅查看数据）'],
    ['full', '核心成员（含删除权限）'],
  ];

  async function render(root) {
    const state = App.state.appState || (App.state.appState = { tab: App.state.user?.role === 'user' ? 'mine' : 'review', status: 'pending' });
    const isReviewer = ['super_admin', 'admin'].includes(App.state.user?.role) || App.state.access?.isProjectAdmin;
    if (state.tab === 'review' && !isReviewer) state.tab = 'mine';

    root.innerHTML = `<div class="page">
      <div class="page-head">
        <div class="ph-main">
          <div class="crumb">项目协作 · <b>${esc(App.state.project?.name || '全部项目')}</b></div>
          <h1>项目申请</h1>
          <p>普通用户可申请加入项目；管理员与项目管理员在此审批加入申请，通过后即获得对应项目权限</p>
        </div>
        <div class="ph-actions">
          <button class="btn" id="ap-refresh">刷新</button>
        </div>
      </div>
      <div class="card">
        <div class="tabs" id="ap-tabs">
          <button class="tab ${state.tab === 'mine' ? 'active' : ''}" data-tab="mine">我的申请</button>
          ${isReviewer ? `<button class="tab ${state.tab === 'review' ? 'active' : ''}" data-tab="review">申请审批<span class="cnt" id="ap-pending">0</span></button>` : ''}
        </div>
        <div id="ap-body">${U.skeletonTable(4)}</div>
      </div>
    </div>`;

    root.querySelector('#ap-refresh').onclick = () => render(root);
    root.querySelectorAll('#ap-tabs [data-tab]').forEach((b) => {
      b.onclick = () => { state.tab = b.dataset.tab; render(root); };
    });

    const body = root.querySelector('#ap-body');
    if (isReviewer) {
      try {
        const r = await App.api.get('/applications', { status: 'pending' });
        const badge = root.querySelector('#ap-pending');
        if (badge) badge.textContent = r.pending || 0;
      } catch { /* ignore */ }
    }
    if (state.tab === 'mine') await renderMine(body, root);
    else await renderReview(body, root, state);
  }

  // ---------------- 我的申请 ----------------
  async function renderMine(body, root) {
    let mine, avail;
    try {
      [mine, avail] = await Promise.all([
        App.api.get('/applications/mine'),
        App.api.get('/applications/available-projects'),
      ]);
    } catch (e) { body.innerHTML = U.emptyState('加载失败', e.message); return; }

    const list = mine.applications || [];
    body.innerHTML = `
      <div style="padding:14px 16px 4px">
        <div class="card-head" style="padding:0;border:0"><h3>可申请的项目</h3>
          <span class="ch-sub">共 ${avail.projects.length} 个可直接申请</span></div>
      </div>
      <div style="padding:0 16px 14px">
        ${avail.projects.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>项目</th><th>编号</th><th>负责人</th><th>成员数</th><th style="text-align:right">操作</th></tr></thead>
          <tbody>${avail.projects.map((p) => `<tr>
            <td><div class="nm" style="font-weight:550">${esc(p.name)}</div><div class="tiny muted" style="margin-top:2px">${esc((p.description || '').slice(0, 46))}</div></td>
            <td><span class="t-mono">${esc(p.code || '-')}</span></td>
            <td><span class="t-mute">${esc(p.owner_name || '-')}</span></td>
            <td><span class="t-mono">${p.member_count}</span></td>
            <td style="text-align:right">${avail.canApply
              ? (p.applied ? '<span class="badge b-amber plain">审批中</span>'
                : `<button class="btn btn-sm btn-primary" data-apply="${p.id}" data-name="${esc(p.name)}">申请加入</button>`)
              : '<span class="tiny muted">管理员默认可见</span>'}</td>
          </tr>`).join('')}</tbody></table></div>`
            : U.emptyState('暂无可申请的项目', '你已加入全部在研项目，或没有新的项目开放申请')}
      </div>
      <div style="padding:6px 16px 4px;border-top:1px solid #eef2f8">
        <div class="card-head" style="padding:0;border:0"><h3>我的申请记录</h3>
          <span class="ch-sub">共 ${list.length} 条</span></div>
      </div>
      <div style="padding:0 16px 16px">
        ${list.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>项目</th><th>理由</th><th>状态</th><th>提交时间</th><th>审批意见</th><th style="text-align:right">操作</th></tr></thead>
          <tbody>${list.map((a) => `<tr>
            <td><div class="nm">${esc(a.project_name)}</div><div class="tiny muted">${esc(a.project_code || '')}</div></td>
            <td><span class="t-mute" style="display:inline-block;max-width:260px;white-space:normal">${esc(a.reason || '-')}</span></td>
            <td><span class="badge ${(STATUS[a.status] || STATUS.pending).tone}">${(STATUS[a.status] || STATUS.pending).label}</span></td>
            <td><span class="t-mono">${fmtDateTime(a.created_at)}</span></td>
            <td><span class="t-mute">${esc(a.review_note || (a.reviewer_name ? a.reviewer_name + ' 已处理' : '-'))}</span></td>
            <td style="text-align:right">${a.status === 'pending' ? `<button class="btn btn-sm btn-ghost" data-cancel="${a.id}">撤回</button>` : ''}</td>
          </tr>`).join('')}</tbody></table></div>`
            : U.emptyState('还没有提交过申请', '在上方选择项目并填写理由即可提交')}
      </div>`;

    body.querySelectorAll('[data-apply]').forEach((b) => { b.onclick = () => openApply(b, root); });
    body.querySelectorAll('[data-cancel]').forEach((b) => {
      b.onclick = async () => {
        const ok = await U.confirmDialog({ title: '撤回申请', message: '确认撤回该项目的加入申请？', confirmText: '确认撤回' });
        if (!ok) return;
        try { await App.api.del(`/applications/${b.dataset.cancel}`); U.toast('已撤回申请'); render(root); }
        catch (e) { U.toast(e.message, 'error'); }
      };
    });
  }

  function openApply(btn, root) {
    U.modal({
      title: '申请加入项目',
      sub: `目标项目：${btn.dataset.name}`,
      body: `<div class="field"><label>申请理由<span class="hint">选填，最多 300 字</span></label>
        <textarea class="textarea" id="ap-reason" maxlength="300" placeholder="简要说明需要访问该项目的原因，便于审批人判断"></textarea></div>
        <div class="tiny muted mt8">提交后将通知超级管理员、管理员及该项目的项目管理员。</div>`,
      footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">提交申请</button>',
      onMount: (node, close) => {
        node.querySelector('[data-x="close"]').onclick = close;
        node.querySelector('[data-x="ok"]').onclick = async () => {
          try {
            await App.api.post('/applications', { project_id: btn.dataset.apply, reason: node.querySelector('#ap-reason').value.trim() });
            U.toast('申请已提交，等待审批');
            close(); render(root);
          } catch (e) { U.toast(e.message, 'error'); }
        };
      },
    });
  }

  // ---------------- 申请审批 ----------------
  async function renderReview(body, root, state) {
    let data;
    try { data = await App.api.get('/applications', { status: '' }); }
    catch (e) { body.innerHTML = U.emptyState('加载失败', e.message); return; }
    const pend = root.querySelector('#ap-pending');
    if (pend) pend.textContent = data.pending || 0;

    const rows = (data.applications || []).filter((a) => (state.status === 'all' ? true : a.status === state.status));
    const tabs = [['pending', '待审批'], ['approved', '已通过'], ['rejected', '已拒绝'], ['all', '全部']];

    body.innerHTML = `
      <div class="toolbar" style="padding:12px 16px">
        ${tabs.map(([k, l]) => `<button class="btn btn-sm ${state.status === k ? 'btn-primary' : ''}" data-status="${k}">${l}${
          k === 'pending' && data.pending ? ` <span class="badge b-amber plain" style="margin-left:4px">${data.pending}</span>` : ''}</button>`).join('')}
        <span class="tiny muted" style="margin-left:auto">审批通过后申请人立即成为项目成员</span>
      </div>
      <div style="padding:0 16px 16px">
        ${rows.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>申请人</th><th>工号 / 部门</th><th>申请项目</th><th>申请理由</th><th>状态</th><th>提交时间</th><th style="text-align:right">操作</th></tr></thead>
          <tbody>${rows.map((a) => `<tr>
            <td><div class="t-person">${U.avatar(a.user_name, 'sm')}<div><div class="nm">${esc(a.user_name)}</div><div class="emp">@${esc(a.user_username)}</div></div></div></td>
            <td><span class="t-mono">${esc(a.user_emp_no)}</span><div class="tiny muted">${esc(a.user_department || '')}</div></td>
            <td><div class="nm">${esc(a.project_name)}</div><div class="tiny muted">${esc(a.project_code || '')}</div></td>
            <td><span class="t-mute" style="display:inline-block;max-width:230px;white-space:normal">${esc(a.reason || '-')}</span></td>
            <td><span class="badge ${(STATUS[a.status] || STATUS.pending).tone}">${(STATUS[a.status] || STATUS.pending).label}</span></td>
            <td><span class="t-mono">${fmtDateTime(a.created_at)}</span></td>
            <td style="text-align:right">
              ${a.status === 'pending' ? `<button class="btn btn-sm btn-primary" data-approve="${a.id}" data-name="${esc(a.user_name)}" data-project="${esc(a.project_name)}">${icon('check')}通过</button>
                <button class="btn btn-sm" data-reject="${a.id}" data-name="${esc(a.user_name)}">拒绝</button>`
                : `<span class="tiny muted">${esc(a.reviewer_name || '-')}${a.review_note ? ' · ' + esc(a.review_note) : ''}</span>`}
            </td>
          </tr>`).join('')}</tbody></table></div>`
            : U.emptyState('暂无申请记录', '申请人提交加入申请后会出现在这里')}
      </div>`;

    body.querySelectorAll('[data-status]').forEach((b) => {
      b.onclick = () => { state.status = b.dataset.status; renderReview(body, root, state); };
    });

    body.querySelectorAll('[data-approve]').forEach((b) => {
      b.onclick = () => {
        U.modal({
          title: '通过加入申请',
          sub: `${b.dataset.name} → ${b.dataset.project}`,
          body: `<div class="field"><label>授权范围</label><select class="select" id="ap-preset">
              ${PRESETS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}
            </select></div>
            <div class="field"><label>审批备注<span class="hint">选填</span></label><input class="input" id="ap-note" maxlength="200" placeholder="如：先加入只读，后续按需调整"></div>`,
          footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">确认通过</button>',
          onMount: (node, close) => {
            node.querySelector('[data-x="close"]').onclick = close;
            node.querySelector('[data-x="ok"]').onclick = async () => {
              try {
                await App.api.post(`/applications/${b.dataset.approve}/approve`, {
                  preset: node.querySelector('#ap-preset').value,
                  note: node.querySelector('#ap-note').value.trim(),
                });
                U.toast('已通过，申请人已加入项目');
                close();
                if (b.dataset.project === App.state.project?.name) {
                  // 本项目成员可能变化，刷新当前访问权限
                  try { const p = await App.api.get(`/projects/${App.state.projectId}`); App.state.access = p.access; } catch { /* ignore */ }
                }
                renderReview(body, root, state);
              } catch (e) { U.toast(e.message, 'error'); }
            };
          },
        });
      };
    });

    body.querySelectorAll('[data-reject]').forEach((b) => {
      b.onclick = () => {
        U.modal({
          title: '拒绝加入申请',
          sub: `申请人：${b.dataset.name}`,
          body: `<div class="field"><label>拒绝原因<span class="hint">将通过站内通知发送给申请人</span></label>
            <textarea class="textarea" id="ap-reject-note" maxlength="200" placeholder="请说明拒绝原因"></textarea></div>`,
          footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-danger" data-x="ok">确认拒绝</button>',
          onMount: (node, close) => {
            node.querySelector('[data-x="close"]').onclick = close;
            node.querySelector('[data-x="ok"]').onclick = async () => {
              try {
                await App.api.post(`/applications/${b.dataset.reject}/reject`, { note: node.querySelector('#ap-reject-note').value.trim() });
                U.toast('已拒绝该申请');
                close(); renderReview(body, root, state);
              } catch (e) { U.toast(e.message, 'error'); }
            };
          },
        });
      };
    });
  }

  App.views = App.views || {};
  App.views.applications = render;
})();
