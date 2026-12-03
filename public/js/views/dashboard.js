(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, fmtDateTime, fmtDate } = U;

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

  async function render(root) {
    const pid = App.state.projectId;
    root.innerHTML = `<div class="page">
      <div class="page-head">
        <div class="ph-main">
          <div class="crumb">项目总览 · <b>${esc(App.state.project?.code || '')}</b></div>
          <h1>${esc(App.state.project?.name || '项目总览')}</h1>
          <p>汇总关键需求、事务、问题、回溯改进的运行情况，数据实时来自业务数据库</p>
        </div>
        <div class="ph-actions">
          ${App.state.access?.isProjectAdmin ? `<button class="btn" id="btn-scan">${icon('alert')}执行预警扫描</button>` : ''}
          ${(App.state.access?.canReport || App.state.access?.isProjectAdmin) ? `<button class="btn btn-primary" id="btn-report">${icon('log')}生成项目周报</button>` : ''}
        </div>
      </div>
      <div id="dash-body">${U.skeletonTable(10)}</div>
    </div>`;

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
    const canReport = App.state.access?.canReport || App.state.access?.isProjectAdmin;

    const body = root.querySelector('#dash-body');
    body.innerHTML = `
      <div class="kpi-grid">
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
          <div class="card-head"><h3>业务状态分布</h3><span class="ch-sub">按模块拆分当前状态</span>
            <div class="ch-actions"><span class="tiny muted">点击图例可筛选</span></div></div>
          <div class="card-body"><div id="chart-status" class="chart"></div></div>
        </div>
        <div class="card">
          <div class="card-head"><h3>优先级与风险分布</h3><span class="ch-sub">需求 / 事务优先级 · 问题风险</span></div>
          <div class="card-body">
            <div style="display:flex;gap:6px;align-items:center">
              <div id="chart-priority" style="flex:1;height:220px"></div>
              <div style="width:132px;flex:0 0 auto" id="risk-list"></div>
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
    body.querySelectorAll('[data-nav]').forEach((node) => {
      node.onclick = () => { location.hash = `#/${node.dataset.nav}`; };
    });

    // status chart
    const statusDist = data.statusDist;
    const statusOrder = ['需求澄清', '方案分析', '待提交JDC', '待RAT评审', 'RAT已接纳', '开发中', '已交付', '关闭', '待开始', '完成'];
    const modules = ['requirements', 'transactions', 'issues', 'improvements', 'trainings'];
    const categories = modules.map((k) => MODULE_LABEL[k]);
    const series = statusOrder.map((st, i) => ({
      name: st, type: 'bar', stack: 'total', barWidth: 22,
      itemStyle: { color: PALETTE[i % PALETTE.length], borderRadius: i === statusOrder.length - 1 ? [3, 3, 0, 0] : 0 },
      data: modules.map((k) => (statusDist[k] || []).find((x) => x.name === st)?.value || 0),
    }));
    chart(body.querySelector('#chart-status'), {
      tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
      legend: { bottom: 0, itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 10, color: '#64748b' } },
      grid: { left: 6, right: 12, top: 12, bottom: 44, containLabel: true },
      xAxis: { type: 'category', data: categories, axisLine: { lineStyle: { color: '#e5eaf2' } }, axisTick: { show: false }, axisLabel: { color: '#64748b', fontSize: 10.5 } },
      yAxis: { type: 'value', splitLine: { lineStyle: { color: '#eef2f8' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
      series,
    });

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
      yAxis: { type: 'value', splitLine: { lineStyle: { color: '#eef2f8' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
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
      yAxis: { type: 'value', splitLine: { lineStyle: { color: '#eef2f8' } }, axisLabel: { color: '#94a3b8', fontSize: 10 } },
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
