(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, avatar, $ } = U;

  App.state = {
    user: null, projects: [], projectId: null, project: null, access: null,
    meta: null, unreadCount: 0, listState: {}, charts: [], options: {},
    workloadScope: 'primary', settingsTab: 'info',
  };
  App.charts = [];

  const NAV = [
    { group: '概览', items: [
      { key: 'dashboard', label: '项目总览', icon: 'dashboard', hash: '#/dashboard' },
      { key: 'notifications', label: '消息通知', icon: 'bell', hash: '#/notifications', badge: true },
    ] },
    {
      group: '业务管理', items: [
        { key: 'requirements', label: '关键需求', icon: 'req', hash: '#/requirements', module: 'requirements' },
        { key: 'transactions', label: '事务跟踪', icon: 'task', hash: '#/transactions', module: 'transactions' },
        { key: 'issues', label: '问题列表', icon: 'issue', hash: '#/issues', module: 'issues' },
        { key: 'improvements', label: '回溯改进', icon: 'improve', hash: '#/improvements', module: 'improvements' },
        { key: 'trainings', label: '培训记录', icon: 'train', hash: '#/trainings', module: 'trainings' },
      ],
    },
    {
      group: '分析', items: [
        { key: 'workload', label: '人员工作量', icon: 'workload', hash: '#/workload' },
        { key: 'reports', label: '项目周报', icon: 'log', hash: '#/reports' },
      ],
    },
  ];

  function systemNav() {
    const items = [];
    if (['super_admin', 'admin'].includes(App.state.user?.role)) items.push({ key: 'users', label: '用户管理', icon: 'users', hash: '#/users' });
    if (App.state.access?.isProjectAdmin) items.push({ key: 'settings', label: '项目设置', icon: 'settings', hash: '#/settings' });
    if (App.state.user?.role === 'super_admin') items.push({ key: 'audit', label: '操作日志', icon: 'log', hash: '#/audit' });
    return items.length ? [{ group: '系统', items }] : [];
  }

  function navItem(item, active) {
    return `<a class="nav-item ${active === item.key ? 'active' : ''}" href="${item.hash}" data-nav="${item.key}">
      ${icon(item.icon)}<span>${item.label}</span>${item.badge ? `<span class="nav-badge" style="display:none">0</span>` : ''}</a>`;
  }

  function shellHtml(content) {
    const s = App.state;
    const nav = [...NAV, ...systemNav()];
    return `<div class="app">
      <aside class="sidebar" id="sidebar">
        <div class="side-brand">
          <div class="mark">C</div>
          <div><b>CANN 项目管理</b><span>PROJECT PLATFORM</span></div>
        </div>
        <div class="side-scroll">
          ${nav.map((g) => `<div class="side-group"><div class="side-label">${g.group}</div>
            ${g.items.filter((i) => {
              if (i.module && !s.access?.modules?.[i.module]?.view) return false;
              if (i.key === 'reports' && !(s.access?.canReport || s.access?.isProjectAdmin)) return false;
              return true;
            }).map((i) => navItem(i, s.activeNav)).join('')}
          </div>`).join('')}
        </div>
        <div class="side-foot">
          <div class="side-user">
            ${avatar(s.user.name)}
            <div style="min-width:0"><div class="u-name">${esc(s.user.name)}</div><div class="u-role">${esc(s.user.role === 'super_admin' ? '超级管理员' : s.user.role === 'admin' ? '管理员' : s.user.department || '普通用户')}</div></div>
            <button class="u-more" id="side-user-menu" title="账号设置">${icon('settings')}</button>
          </div>
        </div>
      </aside>
      <div class="main">
        <header class="topbar">
          <button class="menu-btn" id="menu-btn">${icon('menu')}</button>
          <div class="project-switch" id="project-switch">
            <button class="project-btn" id="project-btn">
              <span class="p-mark">${icon('project')}</span>
              <span style="min-width:0"><span class="p-name">${esc(s.project?.name || '选择项目')}</span><span class="p-code">${esc(s.project?.code || '未选择项目')}</span></span>
              ${icon('chevron', 'chev')}
            </button>
          </div>
          <div class="global-search" id="global-search">
            ${icon('search')}
            <input id="g-search" placeholder="全局搜索需求、事务、问题…" autocomplete="off">
          </div>
          <div class="top-actions">
            <button class="icon-btn" id="btn-bell" title="消息通知">${icon('bell')}<span class="dot" id="bell-dot" style="display:none">0</span></button>
            <button class="user-menu" id="user-menu">${avatar(s.user.name)}<span><span class="u-name">${esc(s.user.name)}</span><span class="u-sub">${esc(s.user.emp_no)}</span></span>${icon('chevron')}</button>
          </div>
        </header>
        ${s.project?.status === 'archived' ? `<div style="background:#fffbeb;border-bottom:1px solid #fde68a;color:#92400e;font-size:12px;padding:8px 26px">${icon('alert')} 项目已归档，当前为只读模式：业务数据可查看与导出，新增 / 修改 / 删除操作已被服务端禁止。</div>` : ''}
        <main class="content" id="view-root">${content}</main>
      </div>
    </div>`;
  }

  function renderShell() {
    document.getElementById('root').innerHTML = shellHtml('<div class="page">' + U.skeletonTable(8) + '</div>');
    bindShell();
  }

  function bindShell() {
    const s = App.state;
    const pb = $('#project-btn');
    if (pb) {
      pb.onclick = (e) => {
        e.stopPropagation();
        const existing = document.querySelector('#project-menu');
        if (existing) { existing.remove(); return; }
        const menu = U.el(`<div class="dropdown" id="project-menu">
          <div class="dropdown-head">切换项目 · ${s.projects.length} 个</div>
          ${s.projects.map((p) => `<div class="drop-item ${p.id === s.projectId ? 'active' : ''}" data-pid="${p.id}">
            <span class="p-mark" style="width:24px;height:24px;border-radius:6px;background:${p.status === 'archived' ? '#f1f5f9' : '#eaf0ff'};color:${p.status === 'archived' ? '#64748b' : '#1d4ed8'};display:grid;place-items:center">${icon('project')}</span>
            <div style="min-width:0"><div class="d-name" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(p.name)}</div>
              <div class="d-meta">${esc(p.code || '无编号')} · ${p.status === 'archived' ? '已归档' : '进行中'}${p.member_count ? ` · ${p.member_count} 人` : ''}</div></div>
            ${p.id === s.projectId ? `<span class="d-check">${icon('check')}</span>` : ''}
          </div>`).join('')}
          ${s.access?.isProjectAdmin ? `<div class="drop-sep"></div><div class="drop-action" data-goto-settings>${icon('settings')}项目设置</div>` : ''}
        </div>`);
        pb.parentElement.appendChild(menu);
        menu.querySelectorAll('[data-pid]').forEach((n) => {
          n.onclick = () => { menu.remove(); App.switchProject(n.dataset.pid); };
        });
        const gs = menu.querySelector('[data-goto-settings]');
        if (gs) gs.onclick = () => { menu.remove(); location.hash = '#/settings'; };
      };
    }

    const bell = $('#btn-bell');
    bell.onclick = async (e) => {
      e.stopPropagation();
      const existing = document.querySelector('#notif-menu');
      if (existing) { existing.remove(); return; }
      const menu = U.el(`<div class="dropdown" id="notif-menu" style="right:0;left:auto;width:360px;padding:0;overflow:hidden">
        <div class="flex" style="padding:11px 13px;border-bottom:1px solid #eef2f8">
          <b style="font-size:12.5px">消息通知</b><span class="tiny muted">${App.state.unreadCount} 条未读</span>
          <button class="btn btn-sm btn-ghost" id="mini-read-all" style="margin-left:auto">全部已读</button>
        </div>
        <div id="mini-notif-list" style="max-height:380px;overflow:auto"><div style="padding:14px">${U.skeletonTable(3)}</div></div>
        <a href="#/notifications" class="drop-action" id="all-notif" style="justify-content:center;border-top:1px solid #eef2f8;border-radius:0">查看全部通知</a>
      </div>`);
      bell.parentElement.appendChild(menu);
      menu.onclick = (ev) => ev.stopPropagation();
      menu.querySelector('#all-notif').onclick = () => menu.remove();
      menu.querySelector('#mini-read-all').onclick = async () => {
        try { await App.api.post('/notifications/read-all'); await App.loadUnread(); menu.remove(); U.toast('已全部标记为已读'); if (App.state.activeNav === 'notifications') App.route(); } catch (err) { U.toast(err.message, 'error'); }
      };
      try {
        const data = await App.api.get('/notifications', { projectId: s.projectId, page: 1 });
        const list = menu.querySelector('#mini-notif-list');
        list.innerHTML = data.items.length ? data.items.slice(0, 6).map((n) => `<div class="notif-item ${n.is_read ? '' : 'unread'}" data-id="${n.id}" data-module="${esc(n.module || '')}" data-record="${esc(n.record_id || '')}" style="padding:10px 13px">
          <div class="notif-main"><div class="notif-title">${n.is_read ? '' : '<span class="un-dot"></span>'}${esc(n.title)}</div>
          <div class="notif-meta">${U.fmtShort(n.created_at)}</div></div></div>`).join('') : '<div class="flow-empty">暂无通知</div>';
        list.querySelectorAll('[data-id]').forEach((item) => {
          item.onclick = async () => {
            try {
              await App.api.post(`/notifications/${item.dataset.id}/read`);
              await App.loadUnread();
              menu.remove();
              if (item.dataset.module && item.dataset.record && App.MODULES[item.dataset.module]) {
                App.ui.openDetail(App.MODULES[item.dataset.module], item.dataset.record);
              } else location.hash = '#/notifications';
            } catch (err) { U.toast(err.message, 'error'); }
          };
        });
      } catch { /* ignore */ }
    };

    const um = $('#user-menu');
    um.onclick = (e) => {
      e.stopPropagation();
      const existing = document.querySelector('#user-drop');
      if (existing) { existing.remove(); return; }
      const menu = U.el(`<div class="dropdown" id="user-drop" style="right:0;left:auto;min-width:238px">
        <div style="padding:10px 10px 12px;border-bottom:1px solid #eef2f8;display:flex;gap:10px;align-items:center">
          ${avatar(App.state.user.name, 'lg')}
          <div><div style="font-size:13px;font-weight:600">${esc(App.state.user.name)}</div>
            <div class="tiny muted">${esc(App.state.user.username)} · ${esc(App.state.user.department)}</div></div>
        </div>
        <div class="drop-action" data-profile>${icon('users')}个人信息</div>
        <div class="drop-action" data-password>${icon('settings')}修改密码</div>
        <div class="drop-sep"></div>
        <div class="drop-action" data-logout style="color:#cf2b2b">${icon('close')}退出登录</div>
      </div>`);
      um.parentElement.appendChild(menu);
      menu.onclick = (ev) => ev.stopPropagation();
      menu.querySelector('[data-profile]').onclick = () => { menu.remove(); showProfile(); };
      menu.querySelector('[data-password]').onclick = () => { menu.remove(); showPassword(); };
      menu.querySelector('[data-logout]').onclick = async () => {
        try { await App.api.post('/auth/logout'); } catch { /* ignore */ }
        localStorage.removeItem('cann:has-session');
        App.state.user = null;
        location.hash = '';
        App.start();
      };
    };

    const sideMenu = $('#side-user-menu');
    if (sideMenu) sideMenu.onclick = () => showProfile();

    $('#menu-btn').onclick = () => {
      $('#sidebar').classList.add('open');
      const mask = U.el('<div class="sidebar-mask" id="side-mask"></div>');
      document.body.appendChild(mask);
      mask.onclick = () => { mask.remove(); $('#sidebar').classList.remove('open'); };
    };

    const gs = $('#g-search');
    let searchTimer = null;
    gs.oninput = () => {
      clearTimeout(searchTimer);
      const q = gs.value.trim();
      const old = document.querySelector('#search-pop');
      if (old) old.remove();
      if (!q) return;
      searchTimer = setTimeout(async () => {
        try {
          const res = await App.api.get(`/projects/${App.state.projectId}/search`, { q });
          if (!res.groups.length) return;
          const pop = U.el(`<div class="search-pop" id="search-pop">
            ${res.groups.map((g) => `<div class="search-group-title">${esc(g.label)}</div>
              ${g.items.map((i) => `<div class="search-item" data-module="${g.module}" data-id="${i.id}">
                ${esc(i.title)}<span class="s-status">${esc(i.status)}</span></div>`).join('')}`).join('')}
          </div>`);
          gs.parentElement.appendChild(pop);
          pop.querySelectorAll('.search-item').forEach((item) => {
            item.onclick = () => {
              pop.remove(); gs.value = '';
              App.ui.openDetail(App.MODULES[item.dataset.module], item.dataset.id);
            };
          });
        } catch { /* ignore */ }
      }, 300);
    };
    gs.onkeydown = (e) => { if (e.key === 'Escape') { gs.value = ''; const p = document.querySelector('#search-pop'); if (p) p.remove(); } };
  }

  function showProfile() {
    const u = App.state.user;
    U.modal({
      title: '个人信息', sub: '账号信息由管理员维护，如需变更部门或工号请联系管理员',
      body: `<div style="display:flex;gap:14px;align-items:center;margin-bottom:16px">${avatar(u.name, 'lg')}
        <div><div style="font-size:16px;font-weight:600">${esc(u.name)}</div>
        <div class="small muted">${esc(u.role === 'super_admin' ? '超级管理员' : u.role === 'admin' ? '系统管理员' : '普通用户')} · ${esc(u.department)}</div></div></div>
        <div class="kv-grid two">
          <div class="kv"><div class="k">用户名</div><div class="v">${esc(u.username)}</div></div>
          <div class="kv"><div class="k">工号</div><div class="v">${esc(u.emp_no)}</div></div>
          <div class="kv"><div class="k">部门</div><div class="v">${esc(u.department)}</div></div>
          <div class="kv"><div class="k">账号状态</div><div class="v">已启用</div></div>
        </div>
        <div class="divider"></div>
        <div class="tiny muted">登录会话有效期 12 小时，登出后服务端会话立即失效。</div>`,
      footer: '<button class="btn" data-x="close">关闭</button>',
      onMount: (node, close) => { node.querySelector('[data-x="close"]').onclick = close; },
    });
  }

  function showPassword() {
    U.modal({
      title: '修改密码', sub: '新密码至少 8 位，修改后其他设备会话将失效',
      body: `<div class="field" style="margin-bottom:12px"><label>原密码</label><input class="input" type="password" id="old-pass" autocomplete="current-password"></div>
        <div class="field" style="margin-bottom:12px"><label>新密码</label><input class="input" type="password" id="new-pass" autocomplete="new-password"></div>
        <div class="field"><label>确认新密码</label><input class="input" type="password" id="new-pass2" autocomplete="new-password"></div>
        <div class="auth-alert" id="pass-err" style="display:none;margin-top:12px"></div>`,
      footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">确认修改</button>',
      onMount: (node, close) => {
        node.querySelector('[data-x="close"]').onclick = close;
        node.querySelector('[data-x="ok"]').onclick = async () => {
          const err = node.querySelector('#pass-err');
          const p1 = node.querySelector('#new-pass').value;
          const p2 = node.querySelector('#new-pass2').value;
          if (p1 !== p2) { err.style.display = 'block'; err.textContent = '两次输入的新密码不一致'; return; }
          try {
            await App.api.post('/auth/password', { oldPassword: node.querySelector('#old-pass').value, newPassword: p1 });
            U.toast('密码已修改'); close();
          } catch (e) { err.style.display = 'block'; err.textContent = e.message; }
        };
      },
    });
  }

  App.loadUnread = async function loadUnread() {
    try {
      const res = await App.api.get('/notifications/unread-count');
      App.state.unreadCount = res.count;
      const dot = document.getElementById('bell-dot');
      if (dot) {
        dot.style.display = res.count ? 'inline-block' : 'none';
        dot.textContent = res.count > 99 ? '99+' : res.count;
      }
      const navBadge = document.querySelector('[data-nav="notifications"] .nav-badge');
      if (navBadge) {
        navBadge.textContent = res.count > 99 ? '99+' : res.count;
        navBadge.style.display = res.count ? '' : 'none';
      }
    } catch { /* ignore */ }
  };

  App.refreshProjects = async function refreshProjects() {
    const data = await App.api.get('/projects');
    App.state.projects = data.projects;
  };

  App.switchProject = async function switchProject(pid) {
    if (!pid) return;
    App.state.projectId = pid;
    localStorage.setItem('cann:project', pid);
    App.state.listState = {};
    App.state.options = {};
    App.state.settingsTab = 'info';
    try {
      const data = await App.api.get(`/projects/${pid}`);
      App.state.project = data.project;
      App.state.access = data.access;
    } catch (e) {
      U.toast(e.message, 'error');
      return;
    }
    const hash = location.hash || '#/dashboard';
    const key = hash.replace(/^#\/?/, '').split('?')[0] || 'dashboard';
    if (App.MODULES[key] && !(App.state.access?.isSuper || App.state.access?.modules?.[key]?.view)) {
      location.hash = '#/dashboard';
    } else if (location.hash) {
      await App.route();
    } else {
      location.hash = '#/dashboard';
    }
    await App.loadUnread();
  };

  const VIEW_MAP = {
    dashboard: () => App.views.dashboard,
    requirements: () => App.views.list,
    transactions: () => App.views.list,
    issues: () => App.views.list,
    improvements: () => App.views.list,
    trainings: () => App.views.list,
    workload: () => App.views.workload,
    notifications: () => App.views.notifications,
    reports: () => App.views.reports,
    users: () => App.views.users,
    audit: () => App.views.audit,
    settings: () => App.views.settings,
  };

  App.route = async function route() {
    if (!App.state.user) return;
    const hash = location.hash.replace(/^#/, '') || '/dashboard';
    const [path, qs] = hash.split('?');
    const key = (path.replace(/^\//, '') || 'dashboard').split('/')[0];
    const params = Object.fromEntries(new URLSearchParams(qs || ''));
    App.state.activeNav = key;

    const root = document.getElementById('view-root');
    if (!root) return;
    const view = VIEW_MAP[key];
    if (!view) { location.hash = '#/dashboard'; return; }

    // 权限门禁（服务端仍会再次校验）
    const mod = key;
    if (App.MODULES[mod] && !(App.state.access?.isSuper || App.state.access?.modules?.[mod]?.view)) {
      root.innerHTML = `<div class="page"><div class="card">${U.emptyState('无权访问该模块', '请联系项目管理员为该账号分配模块查看权限', '', 'issue')}</div>`;
      return;
    }
    if (key === 'users' && !['super_admin', 'admin'].includes(App.state.user.role)) { location.hash = '#/dashboard'; return; }
    if (key === 'audit' && App.state.user.role !== 'super_admin') { location.hash = '#/dashboard'; return; }
    if (key === 'settings' && !App.state.access?.isProjectAdmin) { location.hash = '#/dashboard'; return; }

    document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.nav === key));
    App.charts.forEach((c) => { try { c.dispose(); } catch { /* ignore */ } });
    App.charts = [];
    const sidebar = document.getElementById('sidebar');
    if (sidebar) sidebar.classList.remove('open');
    const mask = document.getElementById('side-mask');
    if (mask) mask.remove();
    U.$$('.dropdown').forEach((d) => d.remove());
    U.$$('.search-pop').forEach((d) => d.remove());

    if (App.MODULES[key]) await App.views.list(root, App.MODULES[key], { category: params.category, status: params.status, filters: params.owner ? { owner_emp_no: params.owner } : null });
    else await view()(root, params);
    window.scrollTo({ top: 0 });
  };

  App.start = async function start() {
    document.getElementById('root').innerHTML = '<div class="boot"><div class="boot-mark">CANN</div><div class="boot-text">正在加载工作空间…</div></div>';
    // 首次访问（本地无会话标记）直接渲染登录页，避免一次必然 401 的探测请求
    const HAD_SESSION = localStorage.getItem('cann:has-session') === '1';
    let me = null;
    if (HAD_SESSION) {
      try { me = await App.api.get('/auth/me'); }
      catch { me = null; }
    }
    if (!me) {
      localStorage.removeItem('cann:has-session');
      App.state.user = null;
      App.views.login(document.getElementById('root'), 'login');
      return;
    }
    localStorage.setItem('cann:has-session', '1');
    App.state.user = me.user;
    App.state.projects = me.allProjects
      ? me.allProjects.map((p) => ({ ...p, member_count: 0 }))
      : me.memberships.map((m) => ({ id: m.project_id, name: m.name, code: m.code, status: m.status }));
    try {
      const full = await App.api.get('/projects');
      App.state.projects = full.projects;
    } catch { /* ignore */ }

    if (!App.state.projects.length) {
      document.getElementById('root').innerHTML = `<div class="auth" style="grid-template-columns:1fr"><div class="auth-panel">
        <div class="auth-card" style="text-align:center">
          <div style="font-size:22px;font-weight:650;margin-bottom:6px">暂无可访问的项目</div>
          <div class="sub">当前账号尚未加入任何项目。请联系超级管理员创建项目或邀请您加入。</div>
          <button class="btn" id="logout-empty" style="margin-top:8px">退出登录</button>
        </div></div></div>`;
      document.getElementById('logout-empty').onclick = async () => { await App.api.post('/auth/logout'); localStorage.removeItem('cann:has-session'); App.start(); };
      return;
    }

    const saved = localStorage.getItem('cann:project');
    const target = App.state.projects.find((p) => p.id === saved) || App.state.projects.find((p) => p.status === 'active') || App.state.projects[0];
    App.state.projectId = target.id;
    try {
      const [proj, meta] = await Promise.all([
        App.api.get(`/projects/${target.id}`),
        App.api.get('/meta').catch(() => null),
      ]);
      App.state.project = proj.project;
      App.state.access = proj.access;
      App.state.meta = meta;
    } catch (e) {
      U.toast(e.message, 'error');
      return;
    }

    renderShell();
    if (!location.hash) location.hash = '#/dashboard';
    await App.route();
    App.loadUnread();
    if (!App._timer) {
      App._timer = setInterval(() => App.loadUnread(), 60000);
    }
  };

  App.onUnauthorized = () => {
    if (App.state.user) {
      localStorage.removeItem('cann:has-session');
      App.state.user = null;
      App.views.login(document.getElementById('root'), 'login');
    }
  };

  document.addEventListener('click', () => {
    U.$$('.dropdown').forEach((d) => { if (!d.closest('.project-switch') && !d.closest('.top-actions')) return; });
  });

  window.addEventListener('hashchange', () => { if (App.state.user) App.route(); });
  window.addEventListener('resize', U.debounce(() => { App.charts.forEach((c) => c.resize()); }, 180));

  const boot = async () => {
    try { await App.start(); }
    catch (e) {
      document.getElementById('root').innerHTML = `<div class="boot"><div class="boot-mark">CANN</div><div class="boot-text">加载失败：${esc(e.message)}</div></div>`;
    }
  };
  boot();
})();
