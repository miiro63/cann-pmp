(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, avatar } = U;

  const MODULE_META = [
    { key: 'requirements', label: '需求' },
    { key: 'transactions', label: '事务' },
    { key: 'issues', label: '问题' },
    { key: 'improvements', label: '回溯' },
    { key: 'trainings', label: '培训' },
  ];

  const FILTER_KEY = {
    requirements: 'owner_emp_no', transactions: 'lab_owner_emp_no', issues: 'owner_emp_no',
    improvements: 'owner_emp_no', trainings: 'trainer_emp_no',
  };

  async function render(root) {
    const pid = App.state.projectId;
    const scope = App.state.workloadScope || 'primary';
    root.innerHTML = `<div class="page">
      <div class="page-head">
        <div class="ph-main">
          <div class="crumb">分析 · <b>${esc(App.state.project?.name || '')}</b></div>
          <h1>人员工作量</h1>
          <p>按主责任 / 参与口径统计项目成员的任务分配、完成情况与超期风险</p>
        </div>
        <div class="ph-actions">
          <div class="seg" id="scope-switch">
            <button data-scope="primary" class="${scope === 'primary' ? 'active' : ''}">主责任工作量</button>
            <button data-scope="all" class="${scope === 'all' ? 'active' : ''}">参与工作量</button>
          </div>
          <select class="select" id="dept-filter"><option value="">全部部门</option></select>
        </div>
      </div>
      <div id="wl-body">${U.skeletonTable(10)}</div>
    </div>`;

    root.querySelectorAll('#scope-switch [data-scope]').forEach((btn) => {
      btn.onclick = () => { App.state.workloadScope = btn.dataset.scope; render(root); };
    });

    let data;
    try { data = await App.api.get(`/projects/${pid}/workload`, { scope, department: App.state.workloadDept || undefined }); }
    catch (e) { root.querySelector('#wl-body').innerHTML = U.emptyState('无法加载人员工作量', e.message); return; }

    App.charts.forEach((c) => c.dispose());
    App.charts = [];

    const depts = [...new Set(data.rows.map((r) => r.department))];
    const deptSel = root.querySelector('#dept-filter');
    deptSel.innerHTML = `<option value="">全部部门</option>${depts.map((d) => `<option value="${esc(d)}" ${App.state.workloadDept === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}`;
    deptSel.onchange = () => { App.state.workloadDept = deptSel.value; render(root); };

    const s = data.summary;
    root.querySelector('#wl-body').innerHTML = `
      ${data.restricted ? `<div class="card card-pad" style="margin-bottom:12px;background:#fffbeb;border-color:#fde68a;color:#92400e;font-size:12px">您当前仅可查看本人工作量。如需查看项目整体人员工作量，请联系项目管理员授予「查看人员统计」权限。</div>` : ''}
      <div class="wl-kpis">
        <div class="card wl-kpi"><div class="l">参与统计人数</div><div class="v">${s.people}<span class="small muted" style="font-size:12px"> 人</span></div><div class="s">${scope === 'primary' ? '按主责任人统计' : '含协同参与人员'}</div></div>
        <div class="card wl-kpi"><div class="l">负责任务总量</div><div class="v">${s.total}<span class="small muted" style="font-size:12px"> 项</span></div><div class="s">已完成 ${s.done} 项</div></div>
        <div class="card wl-kpi"><div class="l">整体完成率</div><div class="v" style="color:#0f8f68">${U.pct(s.avgRate)}</div><div class="s">未完成 ${s.total - s.done} 项</div></div>
        <div class="card wl-kpi"><div class="l">超期事项</div><div class="v" style="color:${s.overdue ? '#cf2b2b' : '#0f172a'}">${s.overdue}<span class="small muted" style="font-size:12px"> 项</span></div><div class="s">需重点跟进</div></div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h3>人员任务分布</h3><span class="ch-sub">已完成 / 未完成</span></div>
          <div class="card-body"><div id="wl-chart-total" class="chart"></div></div>
        </div>
        <div class="card">
          <div class="card-head"><h3>完成率与超期</h3><span class="ch-sub">按人员对比</span></div>
          <div class="card-body"><div id="wl-chart-rate" class="chart"></div></div>
        </div>
      </div>

      <div class="card mt12">
        <div class="card-head"><h3>人员工作量明细</h3><span class="ch-sub">共 ${data.rows.length} 人 · 点击模块数字可下钻查看业务记录</span></div>
        <div class="table-wrap">
          <table class="data">
            <thead><tr>
              <th>人员</th><th>部门</th>
              ${MODULE_META.map((m) => `<th class="num">${m.label}</th>`).join('')}
              <th class="num">总计</th><th class="num">未完成</th><th class="num">已完成</th><th class="num">超期</th><th class="num">挂起</th>
              <th>完成率</th><th class="num">本周新增</th><th class="num">本周完成</th>
            </tr></thead>
            <tbody>
              ${data.rows.map((r) => `<tr class="wl-row-click" data-emp="${esc(r.emp_no)}">
                <td><div class="t-person">${avatar(r.name, 'sm')}<div><div class="nm">${esc(r.name)}</div><div class="emp">${esc(r.emp_no)}</div></div></div></td>
                <td><span class="t-mute">${esc(r.department)}</span></td>
                ${MODULE_META.map((m) => {
                  const v = r.modules[m.key]?.total || 0;
                  return `<td class="num">${v ? `<button class="pg-btn" data-drill="${m.key}" data-emp="${esc(r.emp_no)}" style="border:0;background:transparent;color:#1d4ed8;padding:0 4px">${v}</button>` : '<span class="t-mute">0</span>'}</td>`;
                }).join('')}
                <td class="num"><b>${r.total}</b></td>
                <td class="num">${r.unfinished}</td>
                <td class="num" style="color:#0f8f68">${r.done}</td>
                <td class="num" style="color:${r.overdue ? '#cf2b2b' : 'inherit'};font-weight:${r.overdue ? 600 : 400}">${r.overdue}</td>
                <td class="num">${r.suspended}</td>
                <td><div class="flex" style="gap:7px"><span class="rate-bar"><i style="width:${Math.max(0, Math.min(100, r.rate))}%"></i></span><span class="tiny muted">${U.pct(r.rate)}</span></div></td>
                <td class="num">${r.weekNew}</td>
                <td class="num">${r.weekDone}</td>
              </tr>`).join('') || `<tr><td colspan="14">${U.emptyState('暂无人员工作量数据', '请先在项目中分配责任人', '', 'users')}</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const rows = data.rows.slice(0, 10);
    const chartTotal = echarts.init(root.querySelector('#wl-chart-total'));
    App.charts.push(chartTotal);
    chartTotal.setOption({
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { bottom: 0, itemWidth: 9, itemHeight: 9, textStyle: { fontSize: 10, color: '#64748b' } },
      grid: { left: 6, right: 12, top: 10, bottom: 38, containLabel: true },
      xAxis: { type: 'category', data: rows.map((r) => r.name), axisTick: { show: false }, axisLine: { lineStyle: { color: '#e5eaf2' } }, axisLabel: { fontSize: 10, color: '#64748b' } },
      yAxis: { type: 'value', splitLine: { lineStyle: { color: '#eef2f8' } }, axisLabel: { fontSize: 10, color: '#94a3b8' } },
      series: [
        { name: '已完成', type: 'bar', stack: 'a', barWidth: 16, data: rows.map((r) => r.done), itemStyle: { color: '#1d4ed8' } },
        { name: '未完成', type: 'bar', stack: 'a', data: rows.map((r) => r.unfinished), itemStyle: { color: '#bfdbfe', borderRadius: [3, 3, 0, 0] } },
      ],
    });

    const chartRate = echarts.init(root.querySelector('#wl-chart-rate'));
    App.charts.push(chartRate);
    chartRate.setOption({
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { bottom: 0, itemWidth: 9, itemHeight: 9, textStyle: { fontSize: 10, color: '#64748b' } },
      grid: { left: 6, right: 18, top: 10, bottom: 38, containLabel: true },
      xAxis: { type: 'value', max: 100, splitLine: { lineStyle: { color: '#eef2f8' } }, axisLabel: { fontSize: 10, color: '#94a3b8', formatter: '{value}%' } },
      yAxis: { type: 'category', data: rows.map((r) => r.name).reverse(), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { fontSize: 10.5, color: '#475569' } },
      series: [
        { name: '完成率', type: 'bar', barWidth: 12, data: rows.map((r) => r.rate).reverse(), itemStyle: { color: '#0d9488', borderRadius: [0, 3, 3, 0] } },
        { name: '超期数', type: 'bar', barWidth: 8, data: rows.map((r) => r.overdue).reverse(), itemStyle: { color: '#f0a1a1', borderRadius: [0, 3, 3, 0] } },
      ],
    });

    // drill down
    root.querySelectorAll('[data-drill]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const module = btn.dataset.drill;
        const conf = App.MODULES[module];
        const st = App.state.listState[module] || (App.state.listState[module] = { page: 1, pageSize: 20, keyword: '', sort: 'updated_at', order: 'desc', filters: {}, advanced: {}, view: 'table' });
        st.filters = { [FILTER_KEY[module]]: btn.dataset.emp };
        st.page = 1;
        location.hash = `#/${module}`;
      };
    });
    root.querySelectorAll('tr[data-emp]').forEach((tr) => {
      tr.onclick = () => {
        const emp = tr.dataset.emp;
        const person = data.rows.find((r) => r.emp_no === emp);
        const modules = MODULE_META.map((m) => {
          const v = person.modules[m.key];
          if (!v) return '';
          return `<tr><td>${m.label}</td><td class="num">${v.total}</td><td class="num">${v.done}</td><td class="num">${v.unfinished}</td><td class="num" style="color:${v.overdue ? '#c92a2a' : 'inherit'}">${v.overdue}</td></tr>`;
        }).join('');
        U.modal({
          title: `${person.name} · 工作量明细`, sub: `${person.emp_no} · ${person.department} · 统计口径：${scope === 'primary' ? '主责任' : '参与'}`,
          body: `<table class="rp-table"><thead><tr><th>模块</th><th class="text-right">总数</th><th class="text-right">已完成</th><th class="text-right">未完成</th><th class="text-right">超期</th></tr></thead>
            <tbody>${modules || '<tr><td colspan="5">暂无负责任务</td></tr>'}</tbody></table>
            <div class="small muted mt8">本周新增 ${person.weekNew} 项，本周完成 ${person.weekDone} 项，完成率 ${U.pct(person.rate)}。</div>`,
          footer: '<button class="btn" data-x="close">关闭</button>',
          onMount: (node, close) => { node.querySelector('[data-x="close"]').onclick = close; },
        });
      };
    });
  }

  App.views = App.views || {};
  App.views.workload = render;
})();
