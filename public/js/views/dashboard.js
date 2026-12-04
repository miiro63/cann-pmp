(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, fmtDateTime, fmtDate, personCell } = U;

  const PALETTE = ['#1d4ed8', '#0ea5e9', '#0d9488', '#7c3aed', '#d97706', '#059669', '#64748b', '#be185d'];
  const MODULE_LABEL = { requirements: '关键需求', transactions: '事务跟踪', issues: '问题', improvements: '回溯改进', trainings: '培训' };

  function chart(el, option) {
    if (!el) return null;
    const inst = echarts.init(el, null, { renderer: 'canvas' });
    inst.setOption(option);
    App.charts.push(inst);
    return inst;
  }

  function kpiCard(key, m, title) {
    const meta = [];
    if (key === 'requirements') {
      meta.push(`已交付 <b>${m.delivered}</b>`, `关闭 <b>${m.closed}</b>`, `P0/P1 <b>${m.p0p1}</b>`);
    } else if (key === 'transactions') {
      meta.push(`关闭 <b>${m.done}</b>`, `挂起 <b>${m.suspended}</b>`, `超期 <b style="color:#c92a2a">${m.overdue}</b>`);
    } else if (key === 'issues') {
      meta.push(`关闭 <b>${m.done}</b>`, `高风险 <b style="color:#c92a2a">${m.highRisk}</b>`, `超期 <b style="color:#c92a2a">${m.overdue}</b>`);
    } else if (key === 'improvements') {
      meta.push(`完成 <b>${m.done}</b>`, `未完成 <b>${m.unfinished}</b>`, `超期 <b style="color:#c92a2a">${m.overdue}</b>`);
    } else {
      meta.push(`已完成 <b>${m.done}</b>`, `待开始 <b>${m.planned}</b>`);
    }
    return `<div class="card kpi ${m.completion >= 60 ? 'ok' : m.unfinished > m.done ? '' : 'warn'}" data-nav="${key}">
      <div class="k-corner"></div>
      <div class="k-top"><span class="k-icon">${icon(key === 'requirements' ? 'req' : key === 'transactions' ? 'task' : key === 'issues' ? 'issue' : key === 'improvements' ? 'improve' : 'train')}</span>${title}<span style="margin-left:auto;font-size:11px">查看 ${icon('chevron')}</span></div>
      <div class="k-num">${m.total}<small>项</small><span style="margin-left:auto;font-size:12px;color:#64748b">完成率 ${U.pct(m.completion)}</span></div>
      <div class="k-meta">${meta.join('')}</div>
      <div class="k-bar"><i style="width:${Math.max(2, m.completion)}%"></i></div>
    </div>`;
  }

  // ---------- 项目目标 / 关键事件 ----------
  function goalHtml(goal) {
    if (!goal) return '<div class="goal-text is-empty">尚未填写项目目标。项目管理员可在右上角补充目标，填写后会同步出现在周报首章。</div>';
    return `<div class="goal-text">${esc(goal)}</div>`;
  }

  /** 节点状态 → 徽章配色（管理列表用） */
  const MS_BADGE = { done: 'b-green', doing: 'b-blue', risk: 'b-red', delay: 'b-amber', planned: 'b-gray' };

  /**
   * 多行横向箭头时间轴：一行 = 一个关键子项目（轨道），轨道上等距排布节点，
   * 节点上方为事件简述、下方为日期。等距而非真实间隔，保证文字不互相压盖。
   * 点的样式由 CSS 按 .tl-pt.is-<status> 控制：完成=绿实心、进行中=蓝环带芯、
   * 高风险=红实心带叹号、延期=橙空心、计划中=灰蓝空心；关键节点另插小红旗。
   */
  function timelineHtml(timeline) {
    const tracks = timeline?.tracks || [];
    if (!tracks.length) {
      return U.emptyState('尚未维护关键事件', '按关键子项目添加节点，每个子项目会独占一行时间轴，并自动写入周报', '', 'calendar');
    }
    const rows = tracks.map((t) => {
      const n = t.items.length;
      const pts = t.items.map((m, i) => {
        return `<div class="tl-pt is-${m.status}${m.is_key ? ' is-key' : ''}" title="${esc(`${m.happen_date} ${m.title}${m.owner_name ? ` · ${m.owner_name}` : ''}${m.note ? `\n${m.note}` : ''}`)}">
          <div class="tl-pt-name"><span>${esc(m.title)}</span></div>
          <i class="tl-pt-dot">${m.is_key ? '<i class="tl-flag"></i>' : ''}</i>
          <div class="tl-pt-date">${esc(String(m.happen_date).slice(5))}</div>
        </div>`;
      }).join('');
      const wide = n > 6 ? ` style="min-width:${n * 104}px"` : '';
      const meta = [`${n} 个节点`];
      if (t.key) meta.push(`${t.key} 关键`);
      if (t.doing) meta.push(`${t.doing} 进行中`);
      if (t.risk) meta.push(`<em>${t.risk} 风险</em>`);
      if (t.delay) meta.push(`<em>${t.delay} 延期</em>`);
      return `<div class="tl-track">
        <div class="tl-track-name" title="${esc(t.track)}">
          <b>${esc(t.track)}</b>
          <span>${meta.join(' · ')}</span>
        </div>
        <div class="tl-rail"><div class="tl-rail-inner"${wide}>
          <i class="tl-line"></i><i class="tl-arrow"></i>
          ${pts}
        </div></div>
      </div>`;
    }).join('');
    return `<div class="tl-tracks">${rows}</div>
      <div class="tl-legend">
        <span><i class="lg-dot done"></i>已完成</span>
        <span><i class="lg-dot doing"></i>进行中</span>
        <span><i class="lg-dot planned"></i>计划中</span>
        <span><i class="lg-dot delay"></i>已延期</span>
        <span><i class="lg-dot risk">!</i>高风险</span>
        <span><i class="lg-flag"></i>关键节点</span>
        <span class="tiny muted">共 ${timeline.total || 0} 个节点 · ${tracks.length} 个关键子项目</span>
      </div>`;
  }

  /** 项目人员矩阵：角色只占一列，角色可就地编辑（数据口径为项目人员名册） */
  function matrixHtml(matrix, canEdit) {
    if (!matrix || !matrix.rows.length) return U.emptyState('项目人员名册为空', '在「项目设置 · 项目人员名册」中登记姓名 / 工号 / 角色，或用「人员管理」Sheet 批量导入', '', 'users');
    const roster = matrix.source === 'roster';
    return `<div class="mx-wrap"><table class="mx-table">
      <thead><tr><th>${roster ? '项目人员' : '成员'}</th><th>工号</th><th>部门</th><th>项目角色</th><th class="mx-num">在办</th><th class="mx-num">超期</th></tr></thead>
      <tbody>${matrix.rows.map((r) => `<tr>
        <td class="mx-name"><b>${esc(r.name)}</b>${r.is_lead ? '<span class="mx-lead">负责人</span>' : ''}${roster && !r.user_id ? '<span class="mx-nouser" title="名册人员，未关联系统账号">名册</span>' : ''}</td>
        <td class="t-mono">${esc(r.emp_no)}</td>
        <td>${esc(r.department || '—')}</td>
        <td>${canEdit
          ? `<button class="mx-role-btn${r.role_label ? '' : ' is-empty'}" data-role-set="${r.source === 'person' ? r.person_id : r.member_id}" data-role-src="${r.source || 'member'}" data-name="${esc(r.name)}" data-role="${esc(r.role_label || '')}">${esc(r.role_label || '未分配')}${icon('edit')}</button>`
          : (r.role_label ? esc(r.role_label) : '<span class="t-mute">未分配</span>')}</td>
        <td class="mx-num">${r.unfinished}</td>
        <td class="mx-num ${r.overdue ? 'warn' : ''}">${r.overdue}</td>
      </tr>`).join('')}</tbody>
    </table></div>
    <div class="tiny muted mt8">「在办」为当前未闭环记录数（需求 / 事务 / 问题 / 回溯改进），仅用于协作分工参考，不作为考核依据。${canEdit ? ' 点击角色可直接调整。' : ''}${roster ? '' : ' 当前按系统成员展示，维护「项目人员名册」后将切换为名册口径。'}</div>`;
  }

  function bindPlanActions(root, pid, plan, canEditPlan) {
    const body = root.querySelector('#dash-body');
    const refresh = () => render(root);

    const openGoalEditor = () => {
      U.modal({
        title: '编辑项目目标', sub: '目标会展示在项目总览顶部，并作为周报第一章输出',
        body: `<div class="field"><label>项目目标</label>
          <textarea class="textarea" id="goal-input" rows="7" maxlength="2000" placeholder="例如：2027 年 Q1 完成 8.2 版本发布，训练吞吐相对 8.1 提升 20%，覆盖三大客户场景">${esc(plan.goal || '')}</textarea>
          <div class="tiny muted mt8">建议写清「时间 + 交付物 + 衡量指标」，便于周报对外汇报。最多 2000 字。</div></div>`,
        footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">保存目标</button>',
        onMount: (node, close) => {
          const ta = node.querySelector('#goal-input');
          ta.focus();
          node.querySelector('[data-x="close"]').onclick = close;
          node.querySelector('[data-x="ok"]').onclick = async () => {
            try {
              await App.api.put(`/projects/${pid}/goal`, { goal: ta.value.trim() });
              U.toast('项目目标已保存'); close(); refresh();
            } catch (e) { U.toast(e.message, 'error'); }
          };
        },
      });
    };

    const goalView = body.querySelector('#goal-view');
    if (goalView && canEditPlan) {
      goalView.style.cursor = 'pointer';
      goalView.title = '点击编辑项目目标';
      goalView.onclick = openGoalEditor;
    }
    body.querySelectorAll('#goal-inline-edit, #btn-goal').forEach((b) => { if (b) b.onclick = openGoalEditor; });

    const milestoneForm = (record) => {
      const isEdit = !!record;
      const trackOptions = [...new Set([
        ...(plan.timeline?.tracks || []).map((t) => t.track),
        '项目主线',
      ])];
      U.modal({
        title: isEdit ? '编辑关键事件节点' : '添加关键事件节点',
        sub: '同一「关键子项目」的节点会画在同一行时间轴上',
        body: `<div class="form-grid">
          <div class="field full"><label>关键子项目<span class="hint">同一子项目占一行时间轴</span></label>
            <input class="input" id="ms-track" maxlength="40" value="${esc(record?.track || '')}" placeholder="如：通信库优化 / 算子融合 / 版本发布" autocomplete="off">
            <div class="tiny muted">${trackOptions.length ? `已有 ${trackOptions.length} 个子项目，点右侧箭头或直接输入即可选择` : '暂无历史子项目，直接输入即可'}</div></div>
          <div class="field full"><label>节点名称<span class="req">*</span></label><input class="input" id="ms-title" maxlength="80" value="${esc(record?.title || '')}" placeholder="如：需求冻结 / 版本转测 / 正式发布"></div>
          <div class="field"><label>节点日期<span class="req">*</span></label><input class="input" type="date" id="ms-date" value="${esc(record?.happen_date || '')}"></div>
          <div class="field"><label>节点状态</label><select class="select" id="ms-status">
            <option value="planned" ${!record || record.status === 'planned' ? 'selected' : ''}>计划中（空心点）</option>
            <option value="doing" ${record?.status === 'doing' ? 'selected' : ''}>进行中（蓝环带芯）</option>
            <option value="done" ${record?.status === 'done' ? 'selected' : ''}>已完成（绿点）</option>
            <option value="risk" ${record?.status === 'risk' ? 'selected' : ''}>高风险（红色叹号点）</option>
            <option value="delay" ${record?.status === 'delay' ? 'selected' : ''}>已延期（橙圈）</option>
          </select></div>
          <div class="field"><label>关键节点<span class="hint">时间轴上插小红旗</span></label>
            <label class="ms-key-toggle"><input type="checkbox" id="ms-key" ${record?.is_key ? 'checked' : ''}><span>标记为关键节点</span></label>
          </div>
          <div class="field"><label>负责人</label><input class="input" id="ms-owner" maxlength="32" value="${esc(record?.owner_name || '')}" placeholder="姓名"></div>
          <div class="field"><label>负责人工号</label><input class="input" id="ms-emp" maxlength="32" value="${esc(record?.owner_emp_no || '')}" placeholder="选填"></div>
          <div class="field full"><label>备注</label><textarea class="textarea" id="ms-note" maxlength="300" placeholder="选填，如交付物或验收口径">${esc(record?.note || '')}</textarea></div>
        </div>`,
        footer: `<button class="btn" data-x="close">取消</button>${isEdit ? '<button class="btn btn-danger" data-x="del">删除</button>' : ''}<button class="btn btn-primary" data-x="ok">${isEdit ? '保存' : '添加'}</button>`,
        onMount: (node, close) => {
          node.querySelector('[data-x="close"]').onclick = close;
          // 关键子项目：可输入下拉（弹层样式与「节点状态」一致），替代浏览器原生 datalist 弹层
          const trackInput = node.querySelector('#ms-track');
          U.combobox(trackInput, {
            options: trackOptions,
            onPick: () => { if (!record) { const t = node.querySelector('#ms-title'); if (t) t.focus(); } },
          });
          const del = node.querySelector('[data-x="del"]');
          if (del) del.onclick = async () => {
            const ok = await U.confirmDialog({ title: '删除时间节点', message: `确认删除「${record.title}」？`, danger: true, confirmText: '确认删除' });
            if (!ok) return;
            try { await App.api.del(`/projects/${pid}/milestones/${record.id}`); U.toast('节点已删除'); close(); refresh(); }
            catch (e) { U.toast(e.message, 'error'); }
          };
          node.querySelector('[data-x="ok"]').onclick = async () => {
            const payload = {
              track: node.querySelector('#ms-track').value.trim(),
              title: node.querySelector('#ms-title').value.trim(),
              happen_date: node.querySelector('#ms-date').value,
              status: node.querySelector('#ms-status').value,
              is_key: node.querySelector('#ms-key').checked ? 1 : 0,
              owner_name: node.querySelector('#ms-owner').value.trim(),
              owner_emp_no: node.querySelector('#ms-emp').value.trim(),
              note: node.querySelector('#ms-note').value.trim(),
            };
            if (!payload.title) return U.toast('请填写节点名称', 'error');
            if (!payload.happen_date) return U.toast('请选择节点日期', 'error');
            try {
              if (isEdit) await App.api.patch(`/projects/${pid}/milestones/${record.id}`, payload);
              else await App.api.post(`/projects/${pid}/milestones`, payload);
              U.toast(isEdit ? '节点已更新' : '节点已添加'); close(); refresh();
            } catch (e) { U.toast(e.message, 'error'); }
          };
        },
      });
    };

    const addBtn = body.querySelector('#ms-add');
    if (addBtn) addBtn.onclick = () => milestoneForm(null);
    const manageBtn = body.querySelector('#ms-manage');
    if (manageBtn) manageBtn.onclick = () => {
      U.modal({
        title: '管理关键事件', sub: `共 ${plan.milestones.length} 个节点，点击行可编辑`, wide: true,
        body: plan.milestones.length ? `<div class="table-wrap"><table class="data">
          <thead><tr><th>关键子项目</th><th>日期</th><th>节点事项</th><th>状态</th><th>负责人</th><th style="text-align:right">操作</th></tr></thead>
          <tbody>${plan.milestones.map((n) => `<tr>
            <td><span class="badge b-gray plain">${esc(n.track)}</span></td>
            <td><span class="t-mono">${esc(n.happen_date)}</span></td>
            <td><div class="t-title" style="cursor:default">${n.is_key ? '<i class="ms-key-mark" title="关键节点"></i>' : ''}${esc(n.title)}</div>${n.note ? `<div class="t-sub">${esc(n.note)}</div>` : ''}</td>
            <td><span class="badge ${MS_BADGE[n.status] || 'b-gray'} plain">${esc(n.status_label)}</span></td>
            <td>${n.owner_name ? personCell(n.owner_name, n.owner_emp_no) : '<span class="t-mute">—</span>'}</td>
            <td style="text-align:right"><button class="btn btn-sm" data-ms-edit="${n.id}">编辑</button></td>
          </tr>`).join('')}</tbody></table></div>` : U.emptyState('暂无时间节点', '点击「添加节点」维护第一个关键时间点', '', 'calendar'),
        footer: '<button class="btn" data-x="close">关闭</button><button class="btn btn-primary" data-x="add">添加节点</button>',
        onMount: (node, close) => {
          node.querySelector('[data-x="close"]').onclick = close;
          node.querySelector('[data-x="add"]').onclick = () => { close(); milestoneForm(null); };
          node.querySelectorAll('[data-ms-edit]').forEach((b) => {
            b.onclick = () => { const rec = plan.milestones.find((x) => x.id === b.dataset.msEdit); close(); milestoneForm(rec); };
          });
        },
      });
    };

    // 人员矩阵：就地调整项目角色（名册行走名册接口，成员回落到成员接口；服务端再次校验）
    const openRolePicker = (btn) => {
      const rowId = btn.dataset.roleSet;
      const src = btn.dataset.roleSrc || 'member';
      const who = btn.dataset.name;
      const current = btn.dataset.role;
      const roles = plan.roles || [];
      if (!roles.length) {
        U.toast('本项目还没有配置角色，请先到「项目设置 · 成员与权限」添加', 'error');
        return;
      }
      U.modal({
        title: `调整「${who}」的项目角色`, sub: '用于明确分工，会同步到周报的人员矩阵',
        body: `<div class="role-picker">
          <label class="rp-item"><input type="radio" name="rp-role" value="" ${!current ? 'checked' : ''}><span>未分配</span></label>
          ${roles.map((r) => `<label class="rp-item"><input type="radio" name="rp-role" value="${esc(r.name)}" ${current === r.name ? 'checked' : ''}><span>${esc(r.name)}</span></label>`).join('')}
        </div>`,
        footer: '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">保存</button>',
        onMount: (node, close) => {
          node.querySelector('[data-x="close"]').onclick = close;
          node.querySelector('[data-x="ok"]').onclick = async () => {
            const picked = node.querySelector('input[name="rp-role"]:checked');
            const label = picked ? picked.value : '';
            try {
              if (src === 'person') await App.api.patch(`/projects/${pid}/people/${rowId}`, { role_label: label });
              else await App.api.patch(`/projects/${pid}/members/${rowId}`, { role_label: label });
              U.toast('项目角色已更新'); close(); refresh();
            } catch (e) { U.toast(e.message, 'error'); }
          };
        },
      });
    };
    body.querySelectorAll('[data-role-set]').forEach((b) => { b.onclick = () => openRolePicker(b); });
  }

  async function render(root) {
    const pid = App.state.projectId;
    const acc = App.state.access || {};
    const mods = acc.modules || {};
    const active = App.state.project?.status !== 'archived';
    // 整包导入：任一模块有「新增」权限或本项目管理员即可（服务端按 Sheet 逐个再校验）
    const canImportAny = active && (acc.isProjectAdmin || Object.keys(mods).some((k) => mods[k]?.create));
    // 整包导出：任一模块有导出权限（服务端按 Sheet 过滤，人员名册仅项目管理员）
    const canExportAny = acc.canExport || acc.isSuper || acc.isProjectAdmin;
    root.innerHTML = `<div class="page">
      <div class="page-head">
        <div class="ph-main">
          <div class="crumb">项目总览 · <b>${esc(App.state.project?.code || '')}</b></div>
          <h1>${esc(App.state.project?.name || '项目总览')}</h1>
          <p>汇总关键需求、事务、问题、回溯改进的运行情况，数据实时来自业务数据库</p>
        </div>
        <div class="ph-actions">
          ${canImportAny ? `<button class="btn" id="btn-import">${icon('upload')}表格导入</button>` : ''}
          ${canExportAny ? `<button class="btn" id="btn-export-all">${icon('download')}导出项目数据</button>` : ''}
          ${App.state.access?.isProjectAdmin ? `<button class="btn" id="btn-goal">${icon('edit')}编辑目标</button>` : ''}
          ${App.state.access?.isProjectAdmin ? `<button class="btn" id="btn-ms">${icon('calendar')}关键事件</button>` : ''}
          ${App.state.access?.isProjectAdmin ? `<button class="btn" id="btn-scan">${icon('alert')}执行预警扫描</button>` : ''}
          ${App.state.access?.canReport ? `<button class="btn btn-primary" id="btn-report">${icon('log')}生成项目周报</button>` : ''}
        </div>
      </div>
      <div id="dash-body">${U.skeletonTable(10)}</div>
    </div>`;

    const importBtn = root.querySelector('#btn-import');
    if (importBtn) importBtn.onclick = () => App.ui.importDialog(null, () => render(root), {
      title: '整包导入项目数据',
      sub: '一个文件多个 Sheet：关键需求 / 事务跟踪 / 问题列表 / 培训 / 负向改进 / 人员管理；先预览再入库，坏行自动跳过',
      hint: ' · 想在现有数据上改？<a href="#" id="imp-exp">先导出当前项目数据</a>，改完再导入（导入按新增处理，注意重复）',
    });
    const exportBtn = root.querySelector('#btn-export-all');
    if (exportBtn) exportBtn.onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try { await App.ui.exportProjectData(); } catch (err) { U.toast(err.message, 'error'); } finally { btn.disabled = false; }
    };

    const reportBtn = root.querySelector('#btn-report');
    if (reportBtn) reportBtn.onclick = () => { location.hash = '#/reports'; };
    const scanBtn = root.querySelector('#btn-scan');
    if (scanBtn) scanBtn.onclick = async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const res = await App.api.post(`/projects/${pid}/alerts/scan`);
        U.toast(`扫描完成：新增预警 ${res.created} 条，发送通知 ${res.notified} 条`);
        App.loadUnread();
      } catch (err) { U.toast(err.message, 'error'); }
      btn.disabled = false;
    };

    let data;
    try { data = await App.api.get(`/projects/${pid}/dashboard`); }
    catch (e) {
      root.querySelector('#dash-body').innerHTML = U.emptyState('无法加载项目大盘', e.message);
      return;
    }
    const m = data.metrics;
    const alerts = data.alerts;
    const canReport = !!App.state.access?.canReport;
    const projPlan = data.plan || { goal: '', milestones: [], roles: [] };
    const canEditPlan = !!data.canEditGoal;

    const body = root.querySelector('#dash-body');
    body.innerHTML = `
      <div class="card goal-card" id="goal-card">
        <div class="card-head">
          <h3>项目目标</h3>
          <span class="ch-sub">${esc(App.state.project?.name || '')}${projPlan.start_date || projPlan.end_date ? ` · ${esc(projPlan.start_date || '未设置')} ~ ${esc(projPlan.end_date || '未设置')}` : ''}</span>
          <div class="ch-actions">${canEditPlan ? `<button class="goal-edit-btn" id="goal-inline-edit">${icon('edit')}编辑</button>` : ''}</div>
        </div>
        <div class="card-body">
          <div id="goal-view">${goalHtml(projPlan.goal)}</div>
          <div class="goal-meta">
            <span>${projPlan.goal_updated_at ? `最近更新：${fmtDateTime(projPlan.goal_updated_at)}` : '尚未填写项目目标'}</span>
            ${canEditPlan ? '<span class="tiny muted">· 仅超级管理员、管理员与本项目管理员可编辑</span>' : ''}
          </div>
        </div>
      </div>

      <div class="card mt12" id="timeline-card">
        <div class="card-head"><h3>关键事件</h3><span class="ch-sub">按关键子项目分轨 · 共 ${projPlan.timeline?.total || 0} 个节点 / ${projPlan.timeline?.tracks?.length || 0} 条轨道</span>
          <div class="ch-actions">
            ${canEditPlan ? `<button class="btn btn-sm" id="ms-add">${icon('plus')}添加节点</button>` : ''}
            ${canEditPlan ? `<button class="btn btn-sm btn-ghost" id="ms-manage">管理节点</button>` : ''}
          </div></div>
        <div class="card-body" id="timeline-body">${timelineHtml(projPlan.timeline)}</div>
      </div>

      <div class="kpi-grid mt12">
        ${kpiCard('requirements', m.requirements, '关键需求')}
        ${kpiCard('transactions', m.transactions, '事务跟踪')}
        ${kpiCard('issues', m.issues, '问题列表')}
        ${kpiCard('improvements', m.improvements, '回溯改进')}
      </div>

      <div class="alert-grid">
        <div class="card alert-card" data-alert="soon">
          <div class="a-ico alert-amber">${icon('clock')}</div>
          <div><div class="a-num">${alerts.soon}</div><div class="a-label">即将到期（${data.soonDays} 天内）</div></div>
          <span class="a-arrow">${icon('chevron')}</span>
        </div>
        <div class="card alert-card" data-alert="overdue">
          <div class="a-ico alert-red">${icon('alert')}</div>
          <div><div class="a-num">${alerts.overdue}</div><div class="a-label">已超期未闭环</div></div>
          <span class="a-arrow">${icon('chevron')}</span>
        </div>
        <div class="card alert-card" data-alert="high">
          <div class="a-ico alert-red">${icon('issue')}</div>
          <div><div class="a-num">${alerts.highRisk}</div><div class="a-label">高风险未关闭问题</div></div>
          <span class="a-arrow">${icon('chevron')}</span>
        </div>
        <div class="card alert-card" data-alert="suspended">
          <div class="a-ico alert-gray">${icon('clock')}</div>
          <div><div class="a-num">${alerts.suspended}</div><div class="a-label">当前挂起事项</div></div>
          <span class="a-arrow">${icon('chevron')}</span>
        </div>
      </div>

      <div class="grid-2 mt12">
        <div class="card">
          <div class="card-head"><h3>业务状态分布</h3><span class="ch-sub">每种业务单独一行图例</span>
            <div class="ch-actions"><span class="tiny muted">悬停查看各状态数量</span></div></div>
          <div class="card-body">
            <div id="chart-status" class="chart"></div>
            <div class="bs-legend" id="status-legend"></div>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><h3>优先级与风险分布</h3><span class="ch-sub">需求 / 事务优先级 · 问题风险</span></div>
          <div class="card-body">
            <div style="display:flex;gap:6px;align-items:center;height:268px">
              <div id="chart-priority" style="flex:1;height:268px"></div>
              <div style="width:132px;flex:0 0 auto;display:flex;flex-direction:column;justify-content:center" id="risk-list"></div>
            </div>
          </div>
        </div>
      </div>

      <div class="grid-2 mt12">
        <div class="card">
          <div class="card-head"><h3>近 8 周交付趋势</h3><span class="ch-sub">新增与完成对比（按北京时间自然周）</span></div>
          <div class="card-body"><div id="chart-trend" class="chart"></div></div>
        </div>
        <div class="card">
          <div class="card-head"><h3>人员工作量 TOP</h3><span class="ch-sub">主责任口径</span>
            <div class="ch-actions"><a class="tiny" href="#/workload">查看全部</a></div></div>
          <div class="card-body"><div id="chart-workload" class="chart"></div></div>
        </div>
      </div>

      <div class="card mt12" id="matrix-card">
        <div class="card-head"><h3>项目人员矩阵</h3><span class="ch-sub">${data.memberMatrix?.source === 'roster' ? '名册分工与当前在办负载' : '成员分工与当前在办负载'}</span>
          <div class="ch-actions"><a class="tiny" href="${App.state.access?.isProjectAdmin ? '#/people' : '#/settings'}">${App.state.access?.isProjectAdmin ? '维护人员名册' : '查看成员与角色'}</a></div></div>
        <div class="card-body">${matrixHtml(data.memberMatrix, !!data.canEditRole)}</div>
      </div>

      <div class="grid-2 mt12">
        <div class="card">
          <div class="card-head"><h3>待处理事项</h3><span class="ch-sub">临期与超期优先</span>
            <div class="ch-actions"><button class="btn btn-sm btn-ghost" id="all-alerts">全部预警</button></div></div>
          <div class="card-body" id="upcoming">${U.skeletonTable(4)}</div>
        </div>
        <div class="card">
          <div class="card-head"><h3>近期项目动态</h3><span class="ch-sub">最新 12 条变更</span></div>
          <div class="card-body" id="recent">${U.skeletonTable(4)}</div>
        </div>
      </div>
    `;

    // KPI click
    // 项目目标与时间轴的编辑入口（仅三类管理角色可见，服务端会再次校验）
    bindPlanActions(root, pid, projPlan, canEditPlan);
    const msBtn = root.querySelector('#btn-ms');
    if (msBtn) msBtn.onclick = () => { const b = body.querySelector('#ms-manage'); if (b) b.click(); };

    body.querySelectorAll('[data-nav]').forEach((node) => {
      node.onclick = () => { location.hash = `#/${node.dataset.nav}`; };
    });

    // status chart：口径由服务端统一给出（关键需求除开发中/已交付外合并为「需求分析与版本接纳」），
    // 图例按业务逐行渲染在图表下方，说明每条柱子属于哪种业务、各状态多少
    const sc = data.statusChart || { categories: [], series: [], groups: [] };
    chart(body.querySelector('#chart-status'), {
      // 悬停只列出「当前这根柱子所属业务」自己的状态；series 是跨业务合并的状态集合，
      // 直接用默认 axis tooltip 会把其他业务的状态（多为 0）一起带出来
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: '#fff',
        borderColor: '#d8dee9',
        borderWidth: 1,
        padding: [8, 10],
        textStyle: { color: '#1f2937', fontSize: 12 },
        extraCssText: 'border-radius:6px;box-shadow:0 2px 6px rgba(15,23,42,.08),0 12px 28px -10px rgba(15,23,42,.28);',
        formatter: (params) => {
          const list = Array.isArray(params) ? params : [params];
          const g = sc.groups[list.length ? list[0].dataIndex : -1];
          if (!g) return '';
          const rows = g.items.map((i) => `<div style="display:flex;align-items:center;gap:8px;line-height:21px">
            <i style="width:9px;height:9px;border-radius:2px;background:${i.color};flex:0 0 auto"></i>
            <span style="flex:1">${esc(i.name)}</span><b style="font-weight:600">${i.value}</b></div>`).join('');
          const total = `<div style="display:flex;align-items:center;gap:8px;line-height:21px;margin-top:4px;padding-top:4px;border-top:1px solid #e5eaf2">
            <i style="width:9px;flex:0 0 auto"></i><span style="flex:1">合计</span><b style="font-weight:600">${g.total}</b></div>`;
          return `<div style="font-weight:600;margin-bottom:2px">${esc(g.label)}</div>${rows}${total}`;
        },
      },
      grid: { left: 6, right: 12, top: 14, bottom: 6, containLabel: true },
      xAxis: { type: 'category', data: sc.categories, axisLine: { lineStyle: { color: '#e5eaf2' } }, axisTick: { show: false }, axisLabel: { color: '#64748b', fontSize: 10.5 } },
      yAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { color: '#eef2f8' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
      series: sc.series.map((s, i) => ({
        name: s.name, type: 'bar', stack: 'total', barWidth: 26,
        itemStyle: { color: s.color || PALETTE[i % PALETTE.length] },
        data: s.values,
      })),
    });
    body.querySelector('#status-legend').innerHTML = sc.groups.map((g) => `<div class="bs-row">
      <b>${esc(g.label)}</b>
      <span class="bs-items">${g.items.map((i) => `<span><i style="background:${i.color}"></i>${esc(i.name)} <em>${i.value}</em></span>`).join('')}</span>
    </div>`).join('');

    chart(body.querySelector('#chart-priority'), {
      tooltip: { trigger: 'item' },
      series: [{
        type: 'pie', radius: ['52%', '74%'], center: ['50%', '48%'], avoidLabelOverlap: true,
        itemStyle: { borderColor: '#fff', borderWidth: 3 },
        label: { formatter: '{b}\n{d}%', fontSize: 10, color: '#475569' },
        labelLine: { length: 8, length2: 8 },
        data: data.priorityDist.map((p) => ({
          name: p.name, value: p.value,
          itemStyle: { color: { P0: '#cf2b2b', P1: '#d97706', P2: '#1d4ed8', P3: '#94a3b8' }[p.name] || '#94a3b8' },
        })),
      }],
    });

    const riskTotal = data.riskDist.reduce((s, r) => s + r.value, 0);
    body.querySelector('#risk-list').innerHTML = `
      <div class="tiny muted" style="margin-bottom:8px">问题风险分布（${riskTotal}）</div>
      ${['高', '中', '低'].map((r) => {
        const v = data.riskDist.find((x) => x.name === r)?.value || 0;
        const color = r === '高' ? '#dc2626' : r === '中' ? '#d97706' : '#059669';
        return `<div style="margin-bottom:10px"><div class="flex tiny" style="justify-content:space-between;margin-bottom:3px"><span style="color:#475569">${r}风险</span><b style="color:${color}">${v}</b></div>
          <div style="height:5px;background:#eef2f8;border-radius:3px"><i style="display:block;height:100%;width:${riskTotal ? Math.round((v / riskTotal) * 100) : 0}%;background:${color};border-radius:3px"></i></div></div>`;
      }).join('')}
      <div class="divider" style="margin:6px 0"></div>
      <div class="tiny muted">挂起事项 <b style="color:#b45309">${alerts.suspended}</b> 项</div>`;

    chart(body.querySelector('#chart-trend'), {
      tooltip: { trigger: 'axis' },
      legend: { bottom: 0, itemWidth: 9, itemHeight: 9, textStyle: { fontSize: 10.5, color: '#64748b' } },
      grid: { left: 6, right: 14, top: 14, bottom: 40, containLabel: true },
      xAxis: { type: 'category', boundaryGap: false, data: data.trend.map((t) => t.week), axisLine: { lineStyle: { color: '#e5eaf2' } }, axisTick: { show: false }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
      yAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { color: '#eef2f8' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
      series: [
        { name: '新增需求', type: 'line', smooth: true, symbolSize: 4, data: data.trend.map((t) => t.newReq), itemStyle: { color: '#1d4ed8' }, areaStyle: { color: 'rgba(29,78,216,.08)' } },
        { name: '交付需求', type: 'line', smooth: true, symbolSize: 4, data: data.trend.map((t) => t.doneReq), itemStyle: { color: '#0d9488' } },
        { name: '新增问题', type: 'line', smooth: true, symbolSize: 4, data: data.trend.map((t) => t.newIssue), itemStyle: { color: '#d97706' } },
        { name: '关闭问题', type: 'line', smooth: true, symbolSize: 4, data: data.trend.map((t) => t.doneIssue), itemStyle: { color: '#7c3aed' } },
      ],
    });

    const wl = data.workloadTop.slice(0, 7).reverse();
    chart(body.querySelector('#chart-workload'), {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { bottom: 0, itemWidth: 9, itemHeight: 9, textStyle: { fontSize: 10, color: '#64748b' } },
      grid: { left: 6, right: 16, top: 8, bottom: 40, containLabel: true },
      xAxis: { type: 'category', data: wl.map((w) => w.name), axisLine: { lineStyle: { color: '#e5eaf2' } }, axisTick: { show: false }, axisLabel: { color: '#64748b', fontSize: 10.5 } },
      yAxis: { type: 'value', minInterval: 1, splitLine: { lineStyle: { color: '#eef2f8' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
      series: [
        { name: '未完成', type: 'bar', stack: 'x', barWidth: 16, data: wl.map((w) => w.total - w.done), itemStyle: { color: '#bfdbfe', borderRadius: [0, 0, 0, 0] } },
        { name: '已完成', type: 'bar', stack: 'x', data: wl.map((w) => w.done), itemStyle: { color: '#1d4ed8', borderRadius: [3, 3, 0, 0] } },
      ],
    });

    // upcoming
    const up = await App.api.get(`/projects/${pid}/alerts`);
    App.state.alertItems = up.items;
    const renderUpcoming = (list, limit = 7) => {
      if (!list.length) return '<div class="flow-empty">当前没有临期或超期事项</div>';
      return `<div class="list-flow">${list.slice(0, limit).map((i) => `
        <div class="flow-item" data-open="${i.module}" data-id="${i.id}">
          <span class="badge ${i.alert.level === 'overdue' ? 'b-red' : 'b-amber'} plain">${esc(i.module_label)}</span>
          <div class="f-main">
            <div class="f-title" data-open="${i.module}" data-id="${i.id}">${esc(i.title)}</div>
            <div class="f-meta"><span>${esc(i.owner_name || '未指派')}</span><span>${fmtDate(i.plan_date)}</span></div>
          </div>
          <span class="alert-tag ${i.alert.level}">${esc(i.alert.text)}</span>
        </div>`).join('')}</div>`;
    };
    body.querySelector('#upcoming').innerHTML = renderUpcoming(up.items);
    body.querySelector('#upcoming').addEventListener('click', (e) => {
      const node = e.target.closest('[data-open]');
      if (node) openRecord(node.dataset.open, node.dataset.id);
    });
    body.querySelector('#all-alerts').onclick = () => showAlerts(up.items);

    body.querySelectorAll('[data-alert]').forEach((node) => {
      node.onclick = () => {
        const kind = node.dataset.alert;
        if (kind === 'high') { location.hash = '#/issues'; return; }
        if (kind === 'suspended') { showSuspended(); return; }
        showAlerts(up.items.filter((i) => (kind === 'soon' ? i.alert.level === 'soon' : i.alert.level === 'overdue')));
      };
    });

    function showSuspended() {
      const items = [];
      for (const [key, label] of Object.entries(MODULE_LABEL)) {
        if (['requirements', 'trainings'].includes(key)) continue;
        // 采用当前大盘数据不可得明细，跳转列表筛选
      }
      location.hash = '#/transactions?status=' + encodeURIComponent('挂起');
    }

    function showAlerts(items) {
      U.modal({
        title: '预警事项', sub: `共 ${items.length} 项临期 / 超期业务记录`, wide: true,
        body: items.length ? `<div class="list-flow">${items.map((i) => `<div class="flow-item" data-open="${i.module}" data-id="${i.id}" style="cursor:pointer">
          <span class="badge ${i.alert.level === 'overdue' ? 'b-red' : 'b-amber'} plain">${esc(i.module_label)}</span>
          <div class="f-main"><div class="f-title">${esc(i.title)}</div>
          <div class="f-meta"><span>${esc(i.owner_name || '未指派')}</span><span>计划 ${fmtDate(i.plan_date)}</span><span>${esc(i.status)}</span></div></div>
          <span class="alert-tag ${i.alert.level}">${esc(i.alert.text)}</span></div>`).join('')}</div>`
          : U.emptyState('暂无预警事项', '所有业务记录均在计划时间内'),
        footer: '<button class="btn" data-x="close">关闭</button>',
        onMount: (node, close) => {
          node.querySelector('[data-x="close"]').onclick = close;
          node.querySelectorAll('[data-open]').forEach((n) => { n.onclick = () => { close(); openRecord(n.dataset.open, n.dataset.id); }; });
        },
      });
    }

    // recent
    const moduleMap = { requirements: 'requirements', transactions: 'transactions', issues: 'issues', improvements: 'improvements', trainings: 'trainings' };
    const actionText = { create: '创建', update: '更新', status: '变更状态', owner: '调整责任人', progress: '提交进展', delete: '删除' };
    const fieldLabels = { status: '状态', priority: '优先级', plan_date: '计划时间', owner_emp_no: '责任人', se_emp_no: '需求分析SE', component: '责任组件', title: '概述', risk: '风险等级', progress: '进展' };
    body.querySelector('#recent').innerHTML = data.recent.length ? `<div>${data.recent.filter((h) => h.action !== 'status_note').map((h) => `
      <div class="recent-item">
        <span class="r-dot"></span>
        <div><div class="r-text"><b>${esc(h.user_name || '系统')}</b> ${actionText[h.action] || h.action}了 ${MODULE_LABEL[h.module] || h.module}「${esc(h.record_title || '已删除记录')}」${h.field ? ` · ${esc(fieldLabels[h.field] || h.field)}` : ''}</div>
        <div class="r-time">${fmtDateTime(h.created_at)}</div></div>
      </div>`).join('')}</div>` : '<div class="flow-empty">暂无项目动态</div>';

    function openRecord(module, id) {
      const conf = App.MODULES[module];
      if (!conf) return;
      App.ui.openDetail(conf, id, { onChanged: () => render(root) });
    }
  }

  App.views = App.views || {};
  App.views.dashboard = render;
})();
