(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, fmtDateTime } = U;

  const TYPES = {
    assign: { label: '新任务分配', ico: 'req', tone: 'b-blue' },
    owner_change: { label: '责任人变更', ico: 'users', tone: 'b-amber' },
    progress: { label: '进展更新', ico: 'improve', tone: 'b-violet' },
    issue_new: { label: '问题新增', ico: 'issue', tone: 'b-red' },
    status_change: { label: '状态变更', ico: 'task', tone: 'b-teal' },
    due_soon: { label: '即将到期', ico: 'clock', tone: 'b-amber' },
    overdue: { label: '任务超期', ico: 'alert', tone: 'b-red' },
    approval: { label: '注册审批', ico: 'users', tone: 'b-blue' },
    project_apply: { label: '项目申请', ico: 'project', tone: 'b-teal' },
    permission: { label: '权限变更', ico: 'settings', tone: 'b-gray' },
    member: { label: '成员变更', ico: 'users', tone: 'b-gray' },
    training: { label: '培训安排', ico: 'train', tone: 'b-teal' },
    update: { label: '记录更新', ico: 'edit', tone: 'b-gray' },
  };

  async function render(root) {
    const state = App.state.notifState || (App.state.notifState = { unread: false, type: '', page: 1 });
    root.innerHTML = `<div class="page">
      <div class="page-head">
        <div class="ph-main">
          <div class="crumb">消息中心 · <b>${esc(App.state.project?.name || '全部项目')}</b></div>
          <h1>站内通知</h1>
          <p>任务分配、状态变更、到期与超期提醒、审批与权限变更通知</p>
        </div>
        <div class="ph-actions">
          <button class="btn" id="read-all">${icon('check')}全部标记已读</button>
        </div>
      </div>
      <div class="notif-layout">
        <div class="card">
          <div class="tabs" id="notif-tabs">
            <button class="tab ${!state.unread ? 'active' : ''}" data-unread="0">全部通知</button>
            <button class="tab ${state.unread ? 'active' : ''}" data-unread="1">未读通知<span class="cnt" id="unread-cnt">0</span></button>
          </div>
          <div class="toolbar" style="padding:10px 14px">
            <select class="select" id="type-filter" style="min-width:160px">
              <option value="">全部通知类型</option>
              ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${state.type === k ? 'selected' : ''}>${v.label}</option>`).join('')}
            </select>
            <span class="tiny muted" style="margin-left:auto">通知保留近 15 条/页</span>
          </div>
          <div id="notif-list">${U.skeletonTable(6)}</div>
          <div id="notif-pager"></div>
        </div>
        <div class="notif-side">
          <div class="card side-card">
            <div class="tiny muted">通知概览</div>
            <div style="font-size:22px;font-weight:650;margin-top:6px">${App.state.unreadCount || 0}<span class="small muted" style="font-size:12px"> 条未读</span></div>
            <div class="side-nav" id="quick-types">
              ${Object.entries(TYPES).slice(0, 6).map(([k, v]) => `<button data-type="${k}"><span class="badge ${v.tone} plain" style="width:20px;height:18px;justify-content:center;padding:0">·</span>${v.label}<span class="cnt">›</span></button>`).join('')}
            </div>
          </div>
          <div class="card side-card mt12">
            <div class="tiny muted">通知渠道</div>
            <div class="small mt8" style="color:#334155;line-height:1.8">当前版本已启用站内通知。邮件、企业微信、钉钉渠道已预留扩展接口，可在项目设置中按通知类型配置。</div>
          </div>
        </div>
      </div>
    </div>`;

    root.querySelectorAll('[data-unread]').forEach((t) => {
      t.onclick = () => { state.unread = t.dataset.unread === '1'; state.page = 1; render(root); };
    });
    root.querySelector('#type-filter').onchange = (e) => { state.type = e.target.value; state.page = 1; render(root); };
    root.querySelector('#read-all').onclick = async () => {
      try {
        await App.api.post('/notifications/read-all');
        U.toast('已全部标记为已读');
        await App.loadUnread();
        render(root);
      } catch (e) { U.toast(e.message, 'error'); }
    };
    root.querySelectorAll('#quick-types [data-type]').forEach((b) => {
      b.onclick = () => { state.type = b.dataset.type; state.unread = false; state.page = 1; render(root); };
    });

    let data;
    try { data = await App.api.get('/notifications', { projectId: App.state.projectId, unread: state.unread ? 1 : '', type: state.type, page: state.page }); }
    catch (e) { root.querySelector('#notif-list').innerHTML = U.emptyState('无法加载通知', e.message); return; }

    const list = root.querySelector('#notif-list');
    list.innerHTML = data.items.length ? data.items.map((n) => {
      const t = TYPES[n.type] || { label: n.type, ico: 'bell', tone: 'b-gray' };
      return `<div class="notif-item ${n.is_read ? '' : 'unread'}" data-id="${n.id}" data-type="${esc(n.type || '')}" data-module="${esc(n.module || '')}" data-record="${esc(n.record_id || '')}">
        <div class="notif-ico ${t.tone}" style="background:currentColor"><span style="color:#fff;display:grid;place-items:center;width:100%;height:100%">${icon(t.ico)}</span></div>
        <div class="notif-main">
          <div class="notif-title">${n.is_read ? '' : '<span class="un-dot"></span>'}${esc(n.title)}</div>
          <div class="notif-desc">${esc(n.content || '')}</div>
          <div class="notif-meta"><span>${esc(t.label)}</span><span>${esc(n.project_name || '系统')}</span><span>${fmtDateTime(n.created_at)}</span>${n.is_read ? '' : '<span style="color:#1d4ed8">未读</span>'}</div>
        </div>
      </div>`;
    }).join('') : U.emptyState(state.unread ? '没有未读通知' : '暂无通知', '新的任务与预警消息会出现在这里', '', 'bell');

    root.querySelector('#unread-cnt').textContent = App.state.unreadCount || 0;
    list.querySelectorAll('.notif-item').forEach((item) => {
      item.onclick = async () => {
        try {
          await App.api.post(`/notifications/${item.dataset.id}/read`);
          await App.loadUnread();
          item.classList.remove('unread');
          const dot = item.querySelector('.un-dot'); if (dot) dot.remove();

          const target = App.resolveNotifTarget(item.dataset);
          if (!target) return;
          if (target.hash) { location.hash = target.hash; return; }
          App.ui.openDetail(App.MODULES[target.module], target.recordId, { onChanged: () => render(root) });
        } catch (e) { U.toast(e.message, 'error'); }
      };
    });

    const pager = App.ui.renderPagination({ page: data.page, pageSize: data.pageSize, total: data.total, totalPages: data.totalPages }, ({ page }) => { state.page = page; render(root); });
    root.querySelector('#notif-pager').appendChild(pager);
  }

  App.views = App.views || {};
  App.views.notifications = render;
})();
