(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, fmtDate, fmtDateTime, statusBadge, priorityBadge, riskBadge, alertBadge, personCell, avatar } = U;

  const PERSON_KEYS = {
    owner: ['owner_name', 'owner_emp_no'],
    se: ['se_name', 'se_emp_no'],
    lab_owner: ['lab_owner_name', 'lab_owner_emp_no'],
    site_tracker: ['site_tracker_name', 'site_tracker_emp_no'],
    trainer: ['trainer_name', 'trainer_emp_no'],
  };

  function cell(conf, key, item) {
    switch (key) {
      case 'title': {
        // 问题列表已单独拆出「DTS 单号」列，标题下方只保留客户信息，避免同一信息出现两次
        if (conf.key === 'issues') {
          const extra = `<div class="t-sub">${item.customer ? esc(item.customer) : '—'}</div>`;
          return `<div class="t-title" data-act="detail" data-id="${item.id}">${esc(item.title)}</div>${extra}`;
        }
        const sub = item.description || item.detail || '';
        return `<div class="t-title" data-act="detail" data-id="${item.id}">${esc(item.title)}</div><div class="t-sub">${esc(sub)}</div>`;
      }
      case 'dts_no': {
        if (!item.dts_no) return '<span class="t-mute">—</span>';
        return `<span class="dts-chip" title="${esc(item.dts_no)}">${esc(item.dts_no)}</span>`;
      }
      case 'status': return statusBadge(item.status);
      case 'priority': return `${priorityBadge(item.priority || 'P2')}`;
      case 'risk': return riskBadge(item.risk || '中');
      case 'owner': return personCell(item.owner_name, item.owner_emp_no);
      case 'lab': return personCell(item.lab_owner_name, item.lab_owner_emp_no);
      case 'site': return personCell(item.site_tracker_name, item.site_tracker_emp_no);
      case 'trainer': return personCell(item.trainer_name, item.trainer_emp_no);
      case 'component': return item.component ? `<span class="t-mute">${esc(item.component)}</span>` : '<span class="t-mute">—</span>';
      case 'category': return `<span class="badge b-gray plain">${esc(item.category || '—')}</span>`;
      case 'customer': return `<span class="t-mute">${esc(item.customer || '—')}</span>`;
      case 'plan': return `<div class="t-mono">${fmtDate(item[conf.dateKey])}</div>${alertBadge(item.alert)}`;
      case 'actual': return item.actual_date ? `<div class="t-mono">${fmtDate(item.actual_date)}</div>` : '<span class="t-mute">—</span>';
      case 'version': return item.landing_version ? `<div class="t-ellip" title="${esc(item.landing_version)}">${esc(item.landing_version)}</div>` : '<span class="t-mute">—</span>';
      case 'created': return `<div class="t-mono">${fmtDate(item.created_at)}</div>`;
      case 'train_time': return `<div class="t-mono">${fmtDateTime(item.train_time)}</div>${alertBadge(item.alert)}`;
      case 'links': return `<div class="flex" style="gap:4px">
        ${item.material_url ? `<a class="link-chip" href="${esc(item.material_url)}" target="_blank" rel="noopener noreferrer">${icon('download')}材料</a>` : ''}
        ${item.video_url ? `<a class="link-chip" href="${esc(item.video_url)}" target="_blank" rel="noopener noreferrer">${icon('eye')}录屏</a>` : ''}
        ${!item.material_url && !item.video_url ? '<span class="t-mute">—</span>' : ''}</div>`;
      case 'actions': return `<div class="t-actions">
        <button class="icon-btn" title="查看详情" data-act="detail" data-id="${item.id}">${icon('eye')}</button>
        ${item._canEdit ? `<button class="icon-btn" title="编辑" data-act="edit" data-id="${item.id}">${icon('edit')}</button>` : ''}
        ${item._canDelete ? `<button class="icon-btn" title="删除" data-act="delete" data-id="${item.id}">${icon('trash')}</button>` : ''}
      </div>`;
      default: return esc(item[key] ?? '—');
    }
  }

  const HEAD_LABELS = {
    title: '概述', dts_no: 'DTS 单号', status: '状态', priority: '优先级', risk: '风险等级', owner: '当前责任人', lab: '实验室责任人',
    site: '现场跟踪人', trainer: '培训人', component: '责任组件', category: '类别', customer: '客户', plan: '计划时间',
    actual: '实际交付', version: '落地版本',
    created: '提出时间', train_time: '培训时间', links: '归档链接', actions: '',
  };

  function renderTable(conf, items, opts) {
    const { sort, order, tabs, showTab } = opts;
    // 总览视图额外插入「所属 Tab」列，可就地改归属（跨 Tab 调整不用进详情）
    const headTab = showTab ? '<th style="width:132px">所属 Tab</th>' : '';
    const cellTab = (item) => (showTab
      ? `<td><select class="select mini" data-assign="${item.id}">
          ${(tabs || []).map((t) => `<option value="${esc(t.name)}" ${item.data_type === t.name ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
          <option value="" ${!item.data_type ? 'selected' : ''}>未归类</option>
        </select></td>`
      : '');
    const head = conf.columns.map((key) => {
      const sortKey = key === 'plan' ? conf.dateKey : key === 'actual' ? 'actual_date' : key === 'train_time' ? 'train_time' : key === 'created' ? 'created_at' : key === 'owner' ? null : null;
      const sorted = sortKey && sort === sortKey;
      return `<th class="${sortKey ? 'sortable' : ''} ${sorted ? 'sorted' : ''}" ${sortKey ? `data-sort="${sortKey}"` : ''} style="${key === 'actions' ? 'width:96px;text-align:right' : ''}">
        ${HEAD_LABELS[key]}${sortKey ? `<span class="s-ico">${sorted ? (order === 'asc' ? '▲' : '▼') : '↕'}</span>` : ''}</th>`;
    }).join('');
    const body = items.map((item) => `<tr data-id="${item.id}">
      ${showTab ? cellTab(item) : ''}
      ${conf.columns.map((key) => `<td style="${key === 'actions' ? 'text-align:right' : ''}">${cell(conf, key, item)}</td>`).join('')}
    </tr>`).join('');
    return `<div class="table-wrap"><table class="data"><thead><tr>${headTab}${head}</tr></thead><tbody>${body}</tbody></table></div>`;
  }

  function renderPagination(pagination, onChange) {
    const { page, pageSize, total, totalPages } = pagination;
    const pages = [];
    const push = (p) => pages.push(`<button class="pg-btn ${p === page ? 'active' : ''}" data-page="${p}" ${p === page ? 'disabled' : ''}>${p}</button>`);
    if (totalPages <= 7) for (let p = 1; p <= totalPages; p++) push(p);
    else {
      push(1);
      if (page > 3) pages.push('<span class="t-mute">…</span>');
      for (let p = Math.max(2, page - 1); p <= Math.min(totalPages - 1, page + 1); p++) push(p);
      if (page < totalPages - 2) pages.push('<span class="t-mute">…</span>');
      push(totalPages);
    }
    const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
    const to = Math.min(total, page * pageSize);
    const node = document.createElement('div');
    node.className = 'pager';
    node.innerHTML = `<div class="pg-info">共 <b>${total}</b> 条 · 当前 ${from}-${to}</div>
      <div class="pg-btns">
        <button class="pg-btn" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>上一页</button>
        ${pages.join('')}
        <button class="pg-btn" data-page="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>下一页</button>
      </div>
      <select class="select mini" data-size>${[20, 50, 100].map((n) => `<option value="${n}" ${n === pageSize ? 'selected' : ''}>${n} 条/页</option>`).join('')}</select>`;
    node.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-page]');
      if (btn && !btn.disabled) onChange({ page: Number(btn.dataset.page), pageSize });
    });
    node.querySelector('[data-size]').addEventListener('change', (e) => onChange({ page: 1, pageSize: Number(e.target.value) }));
    return node;
  }

  // ---------------- form ----------------
  function personMarkup(field, record) {
    const prefix = field.prefix;
    const nameKey = `${prefix}_name`;
    const empKey = `${prefix}_emp_no`;
    const name = record ? record[nameKey] || '' : '';
    const emp = record ? record[empKey] || '' : '';
    return `<div class="person-input" data-person="${prefix}">
      <input class="input" name="${nameKey}" value="${esc(name)}" placeholder="姓名" maxlength="32" autocomplete="off">
      <input class="input" name="${empKey}" value="${esc(emp)}" placeholder="工号" maxlength="20" autocomplete="off" data-lookup>
      <div class="lookup-note" data-note></div>
    </div>`;
  }

  function control(field, record, conf) {
    const value = record ? record[field.key] : '';
    const req = field.required ? '<span class="req">*</span>' : '';
    const hint = field.hint ? `<span class="hint">${esc(field.hint)}</span>` : '';
    let input = '';
    switch (field.type) {
      case 'textarea':
        input = `<textarea class="textarea" name="${field.key}" maxlength="${field.max || 512}" placeholder="${esc(field.placeholder || '')}">${esc(value || '')}</textarea>
          <div class="char-count" data-count="${field.key}">${String(value || '').length}/${field.max || 512}</div>`;
        break;
      case 'select': {
        const options = (field.options || []).map((o) => (typeof o === 'string' ? { value: o, label: o } : o));
        input = `<select class="input" name="${field.key}">${options.map((o) => `<option value="${esc(o.value)}" ${String(value) === String(o.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
        break;
      }
      case 'datetime':
        input = `<input class="input" type="datetime-local" name="${field.key}" value="${value ? U.toLocalInput(value) : ''}">`;
        break;
      case 'date':
        input = `<input class="input" type="date" name="${field.key}" value="${value ? U.toLocalDate(value) : ''}">`;
        break;
      case 'tab': {
        // 可配置 Tab：所属数据类型
        const tabs = (App.state.tabs || {})[field.module || (conf && conf.key)] || [];
        const list = tabs.map((t) => t.name);
        const cur = value || (list[0] || '');
        input = list.length
          ? `<select class="input" name="${field.key}">${list.map((n) => `<option value="${esc(n)}" ${cur === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`
          : `<input class="input" name="${field.key}" value="${esc(value || '')}" maxlength="24" placeholder="未配置 Tab，可留空">`;
        break;
      }
      case 'person':
        input = personMarkup(field, record);
        break;
      case 'url':
        input = `<input class="input" name="${field.key}" value="${esc(value || '')}" placeholder="${esc(field.placeholder || 'https://')}" maxlength="512">`;
        break;
      default:
        input = `<input class="input" name="${field.key}" value="${esc(value || '')}" maxlength="${field.max || 128}" placeholder="${esc(field.placeholder || '')}">`;
    }
    return `<div class="field ${field.full ? 'full' : ''}" data-field="${field.key}">
      <label>${esc(field.label)}${req}${hint}</label>${input}</div>`;
  }

  function buildForm(conf, record, mode, defaults = {}) {
    const merged = { ...defaults, ...(record || {}) };
    const groups = [];
    for (const f of conf.fields) {
      if (mode === 'edit' && f.createOnly) continue;
      if (mode === 'edit' && conf.lockedFields && conf.lockedFields.includes(f.key) && !App.state.access?.isProjectAdmin) continue;
      if (!groups.includes(f.group)) groups.push(f.group);
    }
    return groups.map((g) => `<div class="form-section">${esc(g)}</div><div class="form-grid">
      ${conf.fields.filter((f) => f.group === g && !(mode === 'edit' && (f.createOnly || (conf.lockedFields || []).includes(f.key) && !App.state.access?.isProjectAdmin)))
        .map((f) => control(f, merged, conf)).join('')}
    </div>`).join('');
  }

  const FIELD_LABELS = { title: '概述', status: '状态', priority: '优先级', risk: '风险等级', plan_date: '计划时间', owner: '责任人' };

  function formDrawer(conf, opts) {
    const { record = null, mode = 'create', defaults = {}, onSaved } = opts;
    const isEdit = mode === 'edit';
    const drawer = document.createElement('div');
    drawer.className = 'drawer';
    drawer.innerHTML = `
      <div class="drawer-head">
        <div class="dh-main">
          <div class="dh-kicker">${esc(conf.label)} · ${isEdit ? '编辑记录' : '新增记录'}</div>
          <h2>${isEdit ? esc(record.title) : `新增${esc(conf.one)}`}</h2>
        </div>
        <button class="icon-btn dh-close" data-x="close">${icon('close')}</button>
      </div>
      <div class="drawer-body">
        <form id="entity-form" novalidate>
          <div class="form-error" style="display:none;background:#fdecec;border:1px solid #f7cfcf;color:#c92a2a;border-radius:8px;padding:8px 11px;font-size:12px;margin-bottom:12px"></div>
          ${buildForm(conf, record, mode, defaults)}
        </form>
      </div>
      <div class="drawer-foot">
        <button class="btn btn-ghost" data-x="close">取消</button>
        <button class="btn btn-primary" data-x="save">${isEdit ? '保存修改' : `创建${esc(conf.one)}`}</button>
      </div>`;
    const mask = document.createElement('div');
    mask.className = 'drawer-mask';
    document.body.append(mask, drawer);

    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const close = () => {
      document.removeEventListener('keydown', onKey);
      mask.remove(); drawer.remove();
    };
    mask.onclick = close;
    drawer.querySelectorAll('[data-x="close"]').forEach((b) => { b.onclick = close; });
    document.addEventListener('keydown', onKey);

    const form = drawer.querySelector('#entity-form');
    const errorBox = drawer.querySelector('.form-error');

    if (conf.key === 'issues') {
      const statusSel = drawer.querySelector('[name="status"]');
      if (statusSel) {
        const hint = U.el('<div class="tiny" style="display:none;margin-top:4px;color:#b45309;background:#fffbeb;border:1px solid #fde68a;border-radius:6px;padding:6px 8px">状态将变更为「关闭」，建议同步补充「实际解决时间」与「问题根因」，便于后续追溯。</div>');
        statusSel.closest('.field').appendChild(hint);
        const refresh = () => { hint.style.display = statusSel.value === '关闭' ? 'block' : 'none'; };
        statusSel.addEventListener('change', refresh);
        refresh();
      }
    }

    drawer.querySelectorAll('textarea[maxlength]').forEach((ta) => {
      const counter = drawer.querySelector(`[data-count="${ta.name}"]`);
      const update = () => {
        const max = Number(ta.getAttribute('maxlength'));
        counter.textContent = `${ta.value.length}/${max}`;
        counter.classList.toggle('over', ta.value.length > max);
      };
      ta.addEventListener('input', update);
      update();
    });

    // 工号联动
    const lookup = async (empInput, note) => {
      const emp = empInput.value.trim();
      if (!emp) { note.textContent = ''; return; }
      try {
        const res = await App.api.get('/users/lookup', { emp });
        const nameInput = empInput.closest('.person-input').querySelector('input:not([data-lookup])');
        if (res.found) {
          if (!nameInput.value.trim()) nameInput.value = res.user.name;
          note.className = 'lookup-note';
          note.innerHTML = `${icon('check')} 已关联系统用户：${esc(res.user.name)} · ${esc(res.user.department || '')}`;
        } else {
          note.className = 'lookup-note miss';
          note.textContent = '系统用户库未找到该工号，将按手工录入人员保存';
        }
      } catch { /* ignore */ }
    };
    drawer.querySelectorAll('[data-person]').forEach((wrap) => {
      const empInput = wrap.querySelector('[data-lookup]');
      const note = wrap.querySelector('[data-note]');
      let timer = null;
      empInput.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => { if (empInput.value.trim().length >= 2) lookup(empInput, note); }, 450);
      });
      empInput.addEventListener('blur', () => { if (empInput.value.trim()) lookup(empInput, note); });
    });

    if (record) {
      drawer.querySelectorAll('[data-person]').forEach(async (wrap) => {
        const prefix = wrap.dataset.person;
        const emp = record[`${prefix}_emp_no`];
        if (emp) lookup(wrap.querySelector('[data-lookup]'), wrap.querySelector('[data-note]'));
      });
    }

    const collect = () => {
      const data = {};
      const fd = new FormData(form);
      for (const [k, v] of fd.entries()) data[k] = typeof v === 'string' ? v.trim() : v;
      // include disabled/hidden selects default
      conf.fields.forEach((f) => { if (!(f.key in data) && f.type === 'select' && drawer.querySelector(`[name="${f.key}"]`)) data[f.key] = drawer.querySelector(`[name="${f.key}"]`).value; });
      for (const f of conf.fields) {
        if (f.type === 'person') {
          if (!data[`${f.prefix}_name`] && data[`${f.prefix}_emp_no`]) data[`${f.prefix}_name`] = '';
        }
      }
      return data;
    };

    const validate = (data) => {
      const errors = [];
      form.querySelectorAll('.input.err, .textarea.err').forEach((n) => n.classList.remove('err'));
      form.querySelectorAll('.f-err').forEach((n) => n.remove());
      const put = (name, msg) => {
        const input = form.querySelector(`[name="${name}"]`);
        const holder = input ? input.closest('.field') : null;
        if (input) input.classList.add('err');
        if (holder) holder.appendChild(U.el(`<div class="f-err">${esc(msg)}</div>`));
      };
      for (const f of conf.fields) {
        if (isEdit && f.createOnly) continue;
        if (isEdit && conf.lockedFields && conf.lockedFields.includes(f.key) && !App.state.access?.isProjectAdmin) continue;
        if (f.type === 'person') {
          if (f.required && !data[`${f.prefix}_name`] && !data[`${f.prefix}_emp_no`]) errors.push({ name: `${f.prefix}_name`, msg: `请填写${f.label}` });
          if (f.required && !data[`${f.prefix}_emp_no`]) errors.push({ name: `${f.prefix}_emp_no`, msg: '请填写工号' });
        } else if (f.required && !String(data[f.key] || '').trim()) {
          errors.push({ name: f.key, msg: `请填写${f.label}` });
        }
        if (f.max && String(data[f.key] || '').length > f.max) errors.push({ name: f.key, msg: `${f.label}不能超过 ${f.max} 字符` });
      }
      if (conf.key === 'transactions' && !data.lab_owner_emp_no && !data.site_tracker_emp_no) {
        errors.push({ name: 'lab_owner_emp_no', msg: '实验室责任人与现场跟踪人至少填写一项' });
      }
      ['jdc_url', 'issue_url', 'material_url', 'video_url'].forEach((k) => {
        if (data[k] && !/^https?:\/\//i.test(data[k])) errors.push({ name: k, msg: '链接需以 http:// 或 https:// 开头' });
      });
      errors.slice(0, 6).forEach((e) => put(e.name, e.msg));
      return errors;
    };

    drawer.querySelector('[data-x="save"]').onclick = async () => {
      const data = collect();
      const errors = validate(data);
      if (errors.length) {
        errorBox.style.display = 'block';
        errorBox.textContent = `请检查 ${errors.length} 处填写项`;
        return;
      }
      errorBox.style.display = 'none';
      const btn = drawer.querySelector('[data-x="save"]');
      btn.disabled = true;
      btn.textContent = '保存中…';
      try {
        const base = `/projects/${App.state.projectId}/${conf.key}`;
        if (isEdit) await App.api.patch(`${base}/${record.id}`, data);
        else await App.api.post(base, data);
        U.toast(isEdit ? '修改已保存' : `${conf.one}已创建`);
        close();
        if (onSaved) onSaved();
      } catch (e) {
        errorBox.style.display = 'block';
        errorBox.textContent = e.message;
        btn.disabled = false;
        btn.textContent = isEdit ? '保存修改' : `创建${conf.one}`;
      }
    };
  }

  // ---------------- detail ----------------
  function groupHistory(history) {
    const groups = [];
    const map = new Map();
    for (const h of history) {
      const key = `${h.created_at}|${h.action}|${h.user_id || ''}`;
      if (!map.has(key)) {
        const g = { created_at: h.created_at, action: h.action, user_name: h.user_name, note: h.note, items: [] };
        map.set(key, g);
        groups.push(g);
      }
      const g = map.get(key);
      if (h.field) g.items.push(h);
      if (h.note && !g.note) g.note = h.note;
    }
    return groups;
  }

  const ACTION_TEXT = { create: '创建记录', update: '更新字段', status: '状态变更', owner: '责任人调整', progress: '提交进展', delete: '删除记录', status_note: '状态说明' };

  function detailValue(conf, f, record) {
    if (f.type === 'person') {
      if (f.key === 'submitter_name') return personCell(record.submitter_name, record.submitter_emp_no);
      const keys = PERSON_KEYS[f.key] || [f.key, `${f.key}_emp_no`];
      return personCell(record[keys[0]], record[keys[1]]);
    }
    if (f.type === 'status') return statusBadge(record.status);
    if (f.type === 'priority') return priorityBadge(record.priority);
    if (f.type === 'risk') return riskBadge(record.risk);
    if (f.type === 'category') return record.category === 'lab' ? '<span class="badge b-teal">实验室问题</span>' : '<span class="badge b-blue">现场问题</span>';
    if (f.type === 'datetime') return record[f.key] ? `<span class="t-mono">${fmtDateTime(record[f.key])}</span>` : '<span class="t-mute">—</span>';
    if (f.type === 'date') return record[f.key] ? `<span class="t-mono">${fmtDate(record[f.key])}</span>` : '<span class="t-mute">—</span>';
    if (f.type === 'link') {
      const url = record[f.key];
      if (!url) return '<span class="t-mute">—</span>';
      return `<a class="link-chip" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('export')}${esc(f.label)}</a>`;
    }
    const val = record[f.key];
    if (val === null || val === undefined || val === '') return '<span class="v empty-v">未填写</span>';
    return esc(val);
  }

  async function openDetail(conf, recordId, opts = {}) {
    const mask = document.createElement('div');
    mask.className = 'drawer-mask';
    const drawer = document.createElement('div');
    drawer.className = 'drawer';
    drawer.innerHTML = `<div class="drawer-head"><div class="dh-main"><div class="dh-kicker">加载中…</div><h2>正在读取详情</h2></div>
      <button class="icon-btn" data-x="close">${icon('close')}</button></div>
      <div class="drawer-body">${U.skeletonTable(8)}</div>`;
    document.body.append(mask, drawer);
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const close = () => {
      document.removeEventListener('keydown', onKey);
      mask.remove(); drawer.remove();
      if (opts.onClose) opts.onClose();
    };
    mask.onclick = close;
    drawer.querySelector('[data-x="close"]').onclick = close;
    document.addEventListener('keydown', onKey);

    let data;
    try {
      data = await App.api.get(`/projects/${App.state.projectId}/${conf.key}/${recordId}`);
    } catch (e) {
      drawer.querySelector('.drawer-body').innerHTML = U.emptyState('无法加载详情', e.message);
      return;
    }
    const r = data.record;
    const perms = data.permissions;
    const alert = r.alert;
    const badges = [
      statusBadge(r.status),
      conf.key === 'issues' ? riskBadge(r.risk) : `<span class="prio ${esc(r.priority || 'P2')}">${esc(r.priority || 'P2')}</span>`,
      alert && alert.level !== 'done' && alert.level !== 'none' ? `<span class="badge ${alert.level === 'overdue' ? 'b-red' : alert.level === 'soon' ? 'b-amber' : 'b-gray'} plain">${esc(alert.text)}</span>` : '',
    ].join('');

    const sections = conf.detail.map((sec) => `<div class="section">
      <div class="section-head">${esc(sec.title)}</div>
      <div class="section-body"><div class="kv-grid">
        ${sec.fields.map((f) => `<div class="kv ${f.full ? 'kv-full' : ''}"><div class="k">${esc(f.label)}</div><div class="v ${f.full ? 'long' : ''}">${detailValue(conf, f, r)}</div></div>`).join('')}
      </div></div></div>`).join('');

    let progressHtml = '';
    if (conf.hasProgress) {
      progressHtml = `<div class="section">
        <div class="section-head">${icon('clock')}${esc(conf.progressTitle)}<span class="sh-sub">${data.progress.length} 条记录</span></div>
        <div class="section-body">
          ${perms.canEdit ? `<div class="pg-add">
            <div style="flex:1"><textarea class="textarea" id="new-progress" maxlength="512" placeholder="填写本次进展（不超过 512 字符），提交后将追加到进展历史，不覆盖历史内容"></textarea>
            <div class="counter" id="progress-count">0/512</div></div>
            <button class="btn btn-primary btn-sm" id="add-progress" style="height:34px">${icon('plus')}提交进展</button>
          </div>` : ''}
          ${data.progress.length ? `<div class="progress-list">${data.progress.map((p) => `<div class="pg-item">
            <div class="pg-dot"></div>
            <div><div class="pg-content">${esc(p.content)}</div><div class="pg-meta">${esc(p.user_name || '—')} · ${fmtDateTime(p.created_at)}</div></div>
          </div>`).join('')}</div>` : '<div class="flow-empty">暂无进展记录</div>'}
        </div></div>`;
    }

    const groups = groupHistory(data.history);
    const timeline = `<div class="section">
      <div class="section-head">${icon('log')}历史时间线<span class="sh-sub">${data.history.length} 条变更</span></div>
      <div class="section-body">
        ${groups.length ? `<div class="timeline">${groups.map((g) => `<div class="tl-item ${g.action}">
          <div class="tl-head"><b>${esc(g.user_name || '系统')}</b> ${esc(ACTION_TEXT[g.action] || g.action)}<span class="tl-time">${fmtDateTime(g.created_at)}</span></div>
          ${g.note && g.action !== 'status_note' && !g.items.length ? `<div class="tl-note">${esc(g.note)}</div>` : ''}
          ${g.items.length ? `<div class="tl-diffs">${g.items.map((h) => {
            const long = String(h.old_value || '').length > 60 || String(h.new_value || '').length > 60;
            return `<div class="tl-diff ${long ? 'long' : ''}"><span class="f">${esc(h.field_label)}</span>
              ${h.old_value ? `<span class="old">${esc(h.old_value)}</span><span class="arr">→</span>` : ''}
              <span class="new">${esc(h.new_value || '空')}</span></div>`;
          }).join('')}</div>` : ''}
          ${g.note && g.items.length ? `<div class="tl-note">${esc(g.note)}</div>` : ''}
        </div>`).join('')}</div>` : '<div class="flow-empty">暂无历史记录</div>'}
      </div></div>`;

    drawer.innerHTML = `
      <div class="drawer-head">
        <div class="dh-main">
          <div class="dh-kicker">${esc(conf.label)} <span>·</span> <span>${esc(r.id.slice(0, 8))}</span></div>
          <h2>${esc(r.title)}</h2>
          <div class="dh-badges">${badges}</div>
        </div>
        <button class="icon-btn dh-close" data-x="close">${icon('close')}</button>
      </div>
      <div class="drawer-body">${sections}${progressHtml}${timeline}</div>
      <div class="drawer-foot">
        <div class="left"><span class="tiny muted">提交人 ${esc(r.submitter_name || '—')} · ${fmtDateTime(r.created_at)}</span></div>
        ${perms.canDelete ? `<button class="btn btn-danger" data-x="del">${icon('trash')}删除</button>` : ''}
        ${perms.canEdit ? `<button class="btn btn-primary" data-x="edit">${icon('edit')}编辑</button>` : ''}
      </div>`;
    drawer.querySelector('[data-x="close"]').onclick = close;

    const editBtn = drawer.querySelector('[data-x="edit"]');
    if (editBtn) editBtn.onclick = () => {
      formDrawer(conf, {
        record: r, mode: 'edit',
        onSaved: () => { close(); if (opts.onChanged) opts.onChanged(); },
      });
    };
    const delBtn = drawer.querySelector('[data-x="del"]');
    if (delBtn) delBtn.onclick = async () => {
      const ok = await U.confirmDialog({
        title: `删除${conf.one}`, message: `确认删除「${r.title}」？`, detail: '删除采用软删除，记录将不再出现在列表中，但审计日志与历史记录会保留。',
        confirmText: '确认删除', danger: true,
      });
      if (!ok) return;
      try {
        await App.api.del(`/projects/${App.state.projectId}/${conf.key}/${r.id}`);
        U.toast(`${conf.one}已删除`);
        close();
        if (opts.onChanged) opts.onChanged();
      } catch (e) { U.toast(e.message, 'error'); }
    };

    const progBox = drawer.querySelector('#new-progress');
    if (progBox) {
      const counter = drawer.querySelector('#progress-count');
      progBox.addEventListener('input', () => { counter.textContent = `${progBox.value.length}/512`; });
      drawer.querySelector('#add-progress').onclick = async () => {
        const content = progBox.value.trim();
        if (!content) return U.toast('请填写进展内容', 'error');
        if (content.length > 512) return U.toast('进展内容不能超过 512 字符', 'error');
        const btn = drawer.querySelector('#add-progress');
        btn.disabled = true;
        try {
          await App.api.post(`/projects/${App.state.projectId}/${conf.key}/${r.id}/progress`, { content });
          U.toast('进展已提交');
          close();
          openDetail(conf, recordId, opts);
          if (opts.onChanged) opts.onChanged();
        } catch (e) {
          U.toast(e.message, 'error');
          btn.disabled = false;
        }
      };
    }
  }

  // ---------------- kanban ----------------
  function kanbanCard(conf, item, canEdit) {
    const ownerName = item.owner_name || item.lab_owner_name || item.trainer_name || '';
    const ownerEmp = item.owner_emp_no || item.lab_owner_emp_no || item.trainer_emp_no || '';
    const alert = item.alert;
    const alertCls = alert && alert.level === 'overdue' ? 'color:#c92a2a' : alert && alert.level === 'soon' ? 'color:#b45309' : 'color:#94a3b8';
    return `<div class="kb-card ${canEdit ? '' : 'no-drag'}" draggable="${canEdit ? 'true' : 'false'}" data-id="${item.id}">
      <div class="kc-top">
        ${conf.key === 'issues' ? riskBadge(item.risk) : `<span class="prio ${esc(item.priority)}">${esc(item.priority)}</span>`}
        <span class="badge b-gray plain tiny" style="margin-left:auto">${esc(conf.key === 'issues' ? (item.category === 'lab' ? '实验室' : '现场') : item.component || '—')}</span>
      </div>
      <div class="kc-title">${esc(item.title)}</div>
      <div class="kc-meta">
        <span class="t-person">${avatar(ownerName, 'sm')}<span class="nm">${esc(ownerName || '—')}</span></span>
        <span class="spacer"></span>
        <span class="t-mono tiny">${fmtDate(item[conf.dateKey])}</span>
      </div>
      <div class="kc-alert" style="${alertCls}">${alert ? esc(alert.text) : ''}</div>
    </div>`;
  }

  function renderKanban(conf, items, canEdit, onMove, onOpen) {
    const wrap = document.createElement('div');
    wrap.className = 'kanban';
    const color = App.KANBAN_COLORS;
    wrap.innerHTML = conf.kanban.map((status) => {
      const list = items.filter((i) => i.status === status);
      return `<div class="kb-col" data-status="${esc(status)}">
        <div class="kb-head"><span class="kb-dot" style="background:${color[status] || '#94a3b8'}"></span>${esc(status)}<span class="kb-cnt">${list.length}</span></div>
        <div class="kb-list" data-drop="${esc(status)}">${list.map((i) => kanbanCard(conf, i, canEdit)).join('') || '<div class="kb-empty">暂无记录</div>'}</div>
      </div>`;
    }).join('');

    let dragId = null;
    wrap.addEventListener('click', (e) => {
      const card = e.target.closest('.kb-card');
      if (card && !card.classList.contains('dragging')) onOpen(card.dataset.id);
    });
    wrap.addEventListener('dragstart', (e) => {
      const card = e.target.closest('.kb-card');
      if (!card || !canEdit) { e.preventDefault(); return; }
      dragId = card.dataset.id;
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragId);
    });
    wrap.addEventListener('dragend', () => {
      wrap.querySelectorAll('.kb-card').forEach((c) => c.classList.remove('dragging'));
      wrap.querySelectorAll('.kb-list').forEach((l) => l.classList.remove('dragover'));
    });
    wrap.querySelectorAll('.kb-list').forEach((list) => {
      list.addEventListener('dragover', (e) => { if (!canEdit) return; e.preventDefault(); list.classList.add('dragover'); });
      list.addEventListener('dragleave', () => list.classList.remove('dragover'));
      list.addEventListener('drop', (e) => {
        e.preventDefault();
        list.classList.remove('dragover');
        if (!dragId) return;
        const status = list.dataset.drop;
        const card = wrap.querySelector(`.kb-card[data-id="${dragId}"]`);
        const oldStatus = card ? card.closest('.kb-col').dataset.status : null;
        if (oldStatus === status) return;
        if (!canEdit) { U.toast('您没有修改该记录状态的权限', 'error'); return; }
        onMove(dragId, status);
        dragId = null;
      });
    });
    return wrap;
  }

  App.ui = { renderTable, renderPagination, formDrawer, openDetail, renderKanban, groupHistory, buildForm };
})();
