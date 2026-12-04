(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, fmtDate, fmtDateTime } = U;

  function stateFor(module) {
    if (!App.state.listState[module]) {
      App.state.listState[module] = {
        page: 1, pageSize: 20, keyword: '', sort: 'created_at', order: 'desc',
        filters: {}, advanced: {}, view: localStorage.getItem(`cann:view:${App.state.user.id}:${module}`) || 'table',
        // 可配置 Tab：'__overview' 为总览，其余为 Tab 名称
        tab: localStorage.getItem(`cann:tab:${App.state.user.id}:${module}`) || '__overview',
      };
    }
    return App.state.listState[module];
  }

  function filterChips(conf, st, options) {
    const chips = [];
    for (const f of conf.filters) {
      const val = st.filters[f.key];
      if (!val) continue;
      const opt = f.options === 'owners'
        ? (options.owners || []).find((o) => o.emp === val)
        : null;
      chips.push(`<span class="filter-tag">${esc(f.label)}：${esc(opt ? opt.name : val)}<button data-clear="${f.key}">${icon('close')}</button></span>`);
    }
    for (const a of conf.advanced) {
      if (st.advanced[`${a.key}From`] || st.advanced[`${a.key}To`]) {
        chips.push(`<span class="filter-tag">${esc(a.label)}：${esc(st.advanced[`${a.key}From`] || '不限')} ~ ${esc(st.advanced[`${a.key}To`] || '不限')}<button data-clear-a="${a.key}">${icon('close')}</button></span>`);
      }
    }
    if (st.keyword) chips.push(`<span class="filter-tag">关键词：${esc(st.keyword)}<button data-clear-k>${icon('close')}</button></span>`);
    return chips.join('');
  }

  async function render(root, conf, params = {}) {
    if (params.filters) {
      const st0 = stateFor(conf.key);
      Object.assign(st0.filters, params.filters);
      st0.page = 1;
    }
    if (params.category) {
      const st0 = stateFor(conf.key);
      st0.tab = params.category === 'lab' ? '实验室问题' : params.category === 'field' ? '现场问题' : params.category;
      st0.page = 1;
    }
    if (params.status) {
      const st0 = stateFor(conf.key);
      st0.filters.status = params.status;
      st0.page = 1;
    }
    const st = stateFor(conf.key);
    // 先按 Tab 拉一次数据，保证表单里的「数据类型」下拉有候选值
    if (conf.tabs && !(App.state.tabs || {})[conf.key]) {
      try {
        const pre = await App.api.get(`/projects/${App.state.projectId}/${conf.key}`, { page: 1, pageSize: 20 });
        App.state.tabs = { ...(App.state.tabs || {}), [conf.key]: pre.tabs || [] };
      } catch { /* 拉取失败时表单降级为自由输入 */ }
    }
    const pid = App.state.projectId;
    const access = App.state.access || {};
    const modPerm = (access.modules || {})[conf.key] || {};
    const canCreate = access.isSuper || modPerm.create;
    const canExport = access.isSuper || access.canExport;
    const canEditAny = access.isSuper || modPerm.edit;

    root.innerHTML = `<div class="page">
      <div class="page-head">
        <div class="ph-main">
          <div class="crumb">业务管理 · <b>${esc(App.state.project?.name || '')}</b></div>
          <h1>${esc(conf.label)}</h1>
          <p>${esc(conf.desc)} · ${esc(conf.defaultNote || '数据实时存储于服务端数据库')}</p>
        </div>
        <div class="ph-actions">
          ${canExport ? `<div style="position:relative">
            <button class="btn" id="btn-export">${icon('export')}导出<svg class="icon" style="width:11px;height:11px;margin-left:2px"><use href="#i-chevron"></use></svg></button>
            <div class="dropdown" id="export-menu" style="display:none;min-width:150px">
              <div class="drop-action" data-export="xlsx">${icon('download')}导出 Excel（.xlsx）</div>
              <div class="drop-action" data-export="csv">${icon('download')}导出 CSV（.csv）</div>
            </div>
          </div>` : ''}
          ${canCreate ? `<button class="btn" id="btn-import">${icon('download')}表格导入</button>` : ''}
          ${canCreate ? `<button class="btn btn-primary" id="btn-create">${icon('plus')}新增${esc(conf.one)}</button>` : ''}
        </div>
      </div>

      <div class="card">
        ${conf.tabs ? `<div class="tabs" id="tab-bar">
          <button class="tab ${st.tab === '__overview' ? 'active' : ''}" data-tab="__overview">${icon('dashboard')}总览<span class="cnt" data-cnt="__overview">—</span></button>
          ${(App.state.tabs?.[conf.key] || []).map((t) => `<button class="tab ${st.tab === t.name ? 'active' : ''}" data-tab="${esc(t.name)}">${esc(t.name)}<span class="cnt">${t.count}</span></button>`).join('')}
          <button class="tab-add" id="tab-config" title="配置 Tab">${icon('plus')}配置</button>
        </div>` : ''}
        <div class="toolbar">
          <div class="tb-search">${icon('search')}<input id="kw" placeholder="${esc(conf.searchPlaceholder)}" value="${esc(st.keyword)}"></div>
          ${conf.filters.slice(0, 3).map((f) => `<select class="select" data-filter="${f.key}" data-label="${esc(f.label)}">
            <option value="">${esc(f.label)}：全部</option>
            ${f.options === 'components'
              ? (App.state.options?.components?.[conf.key] || []).map((c) => `<option value="${esc(c)}" ${st.filters[f.key] === c ? 'selected' : ''}>${esc(c)}</option>`).join('')
              : f.options === 'owners'
                ? (App.state.options?.owners?.[conf.key] || []).map((o) => `<option value="${esc(o.emp)}" ${st.filters[f.key] === o.emp ? 'selected' : ''}>${esc(o.name)}（${esc(o.emp)}）</option>`).join('')
                : f.options.map((o) => `<option value="${esc(o)}" ${st.filters[f.key] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}
          </select>`).join('')}
          <button class="btn btn-sm" id="btn-advanced">${icon('filter')}更多筛选</button>
          <div class="tb-actions">
            <div class="seg" id="view-switch">
              <button data-view="table" class="${st.view === 'table' ? 'active' : ''}">${icon('task')}表格</button>
              <button data-view="kanban" class="${st.view === 'kanban' ? 'active' : ''}">${icon('workload')}看板</button>
            </div>
          </div>
        </div>
        <div class="advanced ${Object.keys(st.advanced).length ? '' : 'hidden'}" id="advanced-bar">
          ${conf.filters.slice(3).map((f) => `<select class="select mini" data-filter="${f.key}" data-label="${esc(f.label)}">
            <option value="">${esc(f.label)}：全部</option>
            ${f.options === 'components'
              ? (App.state.options?.components?.[conf.key] || []).map((c) => `<option value="${esc(c)}" ${st.filters[f.key] === c ? 'selected' : ''}>${esc(c)}</option>`).join('')
              : f.options === 'owners'
                ? (App.state.options?.owners?.[conf.key] || []).map((o) => `<option value="${esc(o.emp)}" ${st.filters[f.key] === o.emp ? 'selected' : ''}>${esc(o.name)}（${esc(o.emp)}）</option>`).join('')
                : f.options.map((o) => `<option value="${esc(o)}" ${st.filters[f.key] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}
          </select>`).join('')}
          <select class="select mini" data-filter="due">
            <option value="">到期状态：全部</option>
            <option value="soon" ${st.filters.due === 'soon' ? 'selected' : ''}>即将到期</option>
            <option value="overdue" ${st.filters.due === 'overdue' ? 'selected' : ''}>已超期</option>
          </select>
          ${conf.advanced.map((a) => `<div class="fld">${esc(a.label)}
            <input type="date" data-adv="${a.key}From" value="${esc(st.advanced[`${a.key}From`] || '')}"> <span class="tiny">至</span>
            <input type="date" data-adv="${a.key}To" value="${esc(st.advanced[`${a.key}To`] || '')}"></div>`).join('')}
          <div class="fld">排序
            <select class="select mini" id="sort-select">${conf.sortOptions.map((s) => `<option value="${s.key}" ${st.sort === s.key ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
            <select class="select mini" id="order-select"><option value="desc" ${st.order === 'desc' ? 'selected' : ''}>倒序</option><option value="asc" ${st.order === 'asc' ? 'selected' : ''}>正序</option></select>
          </div>
          <button class="btn btn-sm btn-ghost" id="btn-reset" style="margin-left:auto">重置筛选</button>
        </div>
        <div id="chips" class="toolbar" style="padding-top:0;border-bottom:0;${filterChips(conf, st, App.state.options || {}) ? '' : 'display:none'}">${filterChips(conf, st, App.state.options || {})}</div>

        <div id="list-body">${U.skeletonTable(8)}</div>
        <div id="pager-root"></div>
      </div>
    </div>`;

    // events
    root.querySelector('#btn-create').onclick = () => {
      const defaults = { status: conf.statuses[0], priority: 'P2' };
      if (conf.tabs && st.tab !== '__overview') defaults.data_type = st.tab;
      App.ui.formDrawer(conf, { mode: 'create', defaults, onSaved: () => load() });
    };

    const importBtn = root.querySelector('#btn-import');
    if (importBtn) importBtn.onclick = () => App.ui.importDialog(conf, () => load());

    const exportBtn = root.querySelector('#btn-export');
    if (exportBtn) {
      const menu = root.querySelector('#export-menu');
      exportBtn.onclick = (e) => { e.stopPropagation(); menu.style.display = menu.style.display === 'none' ? 'block' : 'none'; };
      document.addEventListener('click', () => { menu.style.display = 'none'; }, { once: true });
      menu.querySelectorAll('[data-export]').forEach((n) => {
        n.onclick = () => {
          const params = buildParams();
          delete params.page; delete params.pageSize;
          const url = `/api/projects/${pid}/${conf.key}/export${App.api.qs({ ...params, format: n.dataset.export })}`;
          U.download(url);
          U.toast(`正在导出 ${n.dataset.export === 'csv' ? 'CSV' : 'Excel'} 文件…`);
        };
      });
    }

    const kw = root.querySelector('#kw');
    kw.oninput = U.debounce(() => { st.keyword = kw.value.trim(); st.page = 1; load(); }, 400);
    kw.onkeydown = (e) => { if (e.key === 'Enter') { st.keyword = kw.value.trim(); st.page = 1; load(); } };

    root.querySelectorAll('[data-filter]').forEach((sel) => {
      sel.onchange = () => {
        if (sel.value) st.filters[sel.dataset.filter] = sel.value; else delete st.filters[sel.dataset.filter];
        st.page = 1;
        load();
      };
    });

    root.querySelector('#btn-advanced').onclick = () => root.querySelector('#advanced-bar').classList.toggle('hidden');
    root.querySelectorAll('[data-adv]').forEach((inp) => {
      inp.onchange = () => {
        if (inp.value) st.advanced[inp.dataset.adv] = inp.value; else delete st.advanced[inp.dataset.adv];
        st.page = 1; load();
      };
    });
    const sortSel = root.querySelector('#sort-select');
    sortSel.onchange = () => { st.sort = sortSel.value; load(); };
    root.querySelector('#order-select').onchange = (e) => { st.order = e.target.value; load(); };
    root.querySelector('#btn-reset').onclick = () => {
      st.filters = {}; st.advanced = {}; st.keyword = ''; st.page = 1; st.sort = 'created_at'; st.order = 'desc';
      render(root, conf);
    };

    root.querySelectorAll('#view-switch [data-view]').forEach((btn) => {
      btn.onclick = () => {
        st.view = btn.dataset.view;
        localStorage.setItem(`cann:view:${App.state.user.id}:${conf.key}`, st.view);
        render(root, conf, {});
      };
    });

    root.querySelectorAll('[data-clear]').forEach((b) => {
      b.onclick = () => { delete st.filters[b.dataset.clear]; st.page = 1; load(); };
    });
    root.querySelectorAll('[data-clear-a]').forEach((b) => {
      b.onclick = () => { delete st.advanced[`${b.dataset.clearA}From`]; delete st.advanced[`${b.dataset.clearA}To`]; st.page = 1; load(); };
    });
    const clearK = root.querySelector('[data-clear-k]');
    if (clearK) clearK.onclick = () => { st.keyword = ''; st.page = 1; load(); };

    const tabBar = root.querySelector('#tab-bar');
    if (tabBar) {
      tabBar.querySelectorAll('[data-tab]').forEach((t) => {
        t.onclick = () => {
          st.tab = t.dataset.tab;
          st.page = 1;
          localStorage.setItem(`cann:tab:${App.state.user.id}:${conf.key}`, st.tab);
          render(root, conf, {});
        };
      });
      const cfg = root.querySelector('#tab-config');
      if (cfg) cfg.onclick = () => App.ui.tabConfigDialog(conf, () => render(root, conf, {}));
    }

    function buildParams() {
      const params = {
        page: st.page, pageSize: st.pageSize, sort: st.sort, order: st.order,
        keyword: st.keyword || undefined, ...st.filters, ...st.advanced,
      };
      if (conf.tabs) params.tab = st.tab;
      if (st.view === 'kanban') params.all = 1;
      return params;
    }

    async function load() {
      const body = root.querySelector('#list-body');
      if (st.view === 'table') body.innerHTML = U.skeletonTable(7);
      try {
        const data = await App.api.get(`/projects/${pid}/${conf.key}`, buildParams());
        App.state.options = {
          ...(App.state.options || {}),
          components: { ...(App.state.options?.components || {}), [conf.key]: data.options.components },
          owners: { ...(App.state.options?.owners || {}), [conf.key]: data.options.owners },
        };
        renderChips(data);
        if (conf.tabs) {
          App.state.tabs = { ...(App.state.tabs || {}), [conf.key]: data.tabs || [] };
          // 当前 Tab 已被删掉时回退到总览
          if (st.tab !== '__overview' && !(data.tabs || []).some((t) => t.name === st.tab)) {
            st.tab = '__overview';
            localStorage.setItem(`cann:tab:${App.state.user.id}:${conf.key}`, st.tab);
          }
          const ov = root.querySelector('[data-cnt="__overview"]');
          if (ov) ov.textContent = data.summary.__all ?? '—';
          root.querySelectorAll('#tab-bar [data-tab]').forEach((n) => {
            if (n.dataset.tab === '__overview') return;
            const hit = (data.tabs || []).find((t) => t.name === n.dataset.tab);
            const cnt = n.querySelector('.cnt');
            if (cnt && hit) cnt.textContent = hit.count;
          });
        }
        if (st.view === 'kanban') renderKanbanView(data); else renderTableView(data);
      } catch (e) {
        body.innerHTML = U.emptyState('加载失败', e.message, '<button class="btn" onclick="location.reload()">刷新页面</button>');
        root.querySelector('#pager-root').innerHTML = '';
      }
    }

    function renderChips(data) {
      const chips = root.querySelector('#chips');
      const html = filterChips(conf, st, data.options);
      chips.innerHTML = html;
      chips.style.display = html ? '' : 'none';
      chips.querySelectorAll('[data-clear]').forEach((b) => { b.onclick = () => { delete st.filters[b.dataset.clear]; st.page = 1; load(); }; });
      chips.querySelectorAll('[data-clear-a]').forEach((b) => { b.onclick = () => { delete st.advanced[`${b.dataset.clearA}From`]; delete st.advanced[`${b.dataset.clearA}To`]; st.page = 1; load(); }; });
      const ck = chips.querySelector('[data-clear-k]');
      if (ck) ck.onclick = () => { st.keyword = ''; st.page = 1; load(); };
    }

    function markPerms(items) {
      return items.map((i) => {
        const isOwner = (() => {
          const emp = App.state.user.emp_no;
          if (conf.key === 'requirements') return i.owner_emp_no === emp || i.se_emp_no === emp;
          if (conf.key === 'transactions') return i.lab_owner_emp_no === emp || i.site_tracker_emp_no === emp;
          if (conf.key === 'trainings') return i.trainer_emp_no === emp;
          return i.owner_emp_no === emp;
        })();
        return {
          ...i,
          _canEdit: canEditAny && (access.isProjectAdmin || isOwner),
          _canDelete: access.isSuper || modPerm.delete,
        };
      });
    }

    function renderTableView(data) {
      const body = root.querySelector('#list-body');
      const items = markPerms(data.items);
      if (!items.length) {
        body.innerHTML = U.emptyState(`暂无${conf.label}记录`, st.keyword || Object.keys(st.filters).length ? '当前筛选条件下没有匹配记录，试试调整筛选条件' : `点击右上角「新增${conf.one}」创建第一条记录`, canCreate ? `<button class="btn btn-primary btn-sm" id="empty-create">${icon('plus')}新增${conf.one}</button>` : '', conf.icon);
        const ec = body.querySelector('#empty-create');
        if (ec) ec.onclick = () => root.querySelector('#btn-create').click();
      } else {
        body.innerHTML = App.ui.renderTable(conf, items, { sort: st.sort, order: st.order, tabs: conf.tabs ? (App.state.tabs?.[conf.key] || []) : null, showTab: conf.tabs && st.tab === '__overview' });
      }
      const pager = App.ui.renderPagination(data.pagination, ({ page, pageSize }) => { st.page = page; st.pageSize = pageSize; load(); });
      const pr = root.querySelector('#pager-root');
      pr.innerHTML = '';
      pr.appendChild(pager);

      body.querySelectorAll('[data-sort]').forEach((th) => {
        th.onclick = () => {
          if (st.sort === th.dataset.sort) st.order = st.order === 'desc' ? 'asc' : 'desc';
          else { st.sort = th.dataset.sort; st.order = 'desc'; }
          load();
        };
      });
      body.querySelectorAll('[data-assign]').forEach((sel) => {
        sel.onclick = (e) => e.stopPropagation();
        sel.onchange = async () => {
          try {
            await App.api.patch(`/projects/${pid}/tabs/assign`, { module: conf.key, record_id: sel.dataset.assign, data_type: sel.value });
            U.toast(sel.value ? `已归入「${sel.value}」` : '已设为未归类');
            load();
          } catch (err) { U.toast(err.message, 'error'); load(); }
        };
      });
      body.querySelectorAll('[data-act]').forEach((n) => {
        n.onclick = async (e) => {
          e.stopPropagation();
          const id = n.dataset.id;
          if (n.dataset.act === 'detail') App.ui.openDetail(conf, id, { onChanged: load });
          if (n.dataset.act === 'edit') {
            try {
              const detail = await App.api.get(`/projects/${pid}/${conf.key}/${id}`);
              App.ui.formDrawer(conf, { record: detail.record, mode: 'edit', onSaved: load });
            } catch (err) { U.toast(err.message, 'error'); }
          }
          if (n.dataset.act === 'delete') {
            const item = items.find((i) => i.id === id);
            const ok = await U.confirmDialog({ title: `删除${conf.one}`, message: `确认删除「${item.title}」？`, detail: '删除采用软删除，业务历史与审计记录会保留。', danger: true, confirmText: '确认删除' });
            if (!ok) return;
            try { await App.api.del(`/projects/${pid}/${conf.key}/${id}`); U.toast('已删除'); load(); } catch (err) { U.toast(err.message, 'error'); }
          }
        };
      });
    }

    function renderKanbanView(data) {
      const body = root.querySelector('#list-body');
      root.querySelector('#pager-root').innerHTML = `<div class="pager"><span class="pg-info">看板视图展示当前筛选条件下的全部 ${data.items.length} 条记录 · 拖动卡片可变更状态</span></div>`;
      if (!data.items.length) {
        body.innerHTML = U.emptyState('暂无记录', '调整筛选条件后再试');
        return;
      }
      const canDrag = access.isSuper || modPerm.edit;
      const board = App.ui.renderKanban(conf, data.items, canDrag, async (id, status) => {
        try {
          await App.api.patch(`/projects/${pid}/${conf.key}/${id}`, { status });
          U.toast(`状态已更新为「${status}」`);
          load();
        } catch (err) {
          U.toast(err.message, 'error');
          load();
        }
      }, (id) => App.ui.openDetail(conf, id, { onChanged: load }));
      body.innerHTML = '';
      body.appendChild(board);
    }

    await load();
  }

  App.views = App.views || {};
  App.views.list = render;
})();
