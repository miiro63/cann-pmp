(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, fmtDateTime, fmtDate } = U;

  const CHART_COLORS = ['#1d4ed8', '#0d9488', '#d97706', '#7c3aed', '#be185d', '#0ea5e9', '#64748b'];
  const MS_TONE = { done: '#0d9488', delay: '#cf2b2b', planned: '#1d4ed8' };

  // 前端预览不引第三方图表库，直接用内联 SVG，保证与 PDF 版式同源
  function svgDonut(items, size) {
    const total = items.reduce((a, b) => a + (b.value || 0), 0);
    const r = 56; const cx = size / 2; const cy = size / 2;
    if (!total) {
      return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="18"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="11" fill="#94a3b8">无数据</text></svg>`;
    }
    let angle = -Math.PI / 2;
    const arcs = items.filter((i) => i.value > 0).map((item, idx) => {
      const frac = item.value / total;
      const a2 = angle + frac * Math.PI * 2;
      const large = frac > 0.5 ? 1 : 0;
      const x1 = cx + r * Math.cos(angle); const y1 = cy + r * Math.sin(angle);
      const x2 = cx + r * Math.cos(a2); const y2 = cy + r * Math.sin(a2);
      angle = a2;
      return `<path d="M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}" fill="none" stroke="${CHART_COLORS[idx % CHART_COLORS.length]}" stroke-width="18"/>`;
    }).join('');
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${arcs}
      <text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="17" font-weight="700" fill="#0f172a">${total}</text>
      <text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="9" fill="#64748b">周期内新增</text></svg>`;
  }

  function svgLegend(items) {
    const total = items.reduce((a, b) => a + (b.value || 0), 0) || 1;
    return `<div class="rp-legend">${items.map((i, idx) => `<div class="rp-lg-row">
      <i style="background:${CHART_COLORS[idx % CHART_COLORS.length]}"></i>
      <span class="rp-lg-name">${esc(i.name)}</span>
      <span class="rp-lg-val">${i.value}</span>
      <span class="rp-lg-pct">${Math.round((i.value / total) * 100)}%</span></div>`).join('')}</div>`;
  }

  function svgBars(items, width, height) {
    const max = Math.max(1, ...items.map((i) => i.value || 0));
    const bw = Math.min(46, (width - 20) / Math.max(1, items.length) - 12);
    const bars = items.map((item, idx) => {
      const h = Math.max(2, Math.round(((item.value || 0) / max) * (height - 30)));
      const x = 14 + idx * ((width - 20) / Math.max(1, items.length));
      const y = height - 20 - h;
      return `<rect x="${x.toFixed(1)}" y="${y}" width="${bw.toFixed(1)}" height="${h}" rx="3" fill="${CHART_COLORS[idx % CHART_COLORS.length]}"/>
        <text x="${(x + bw / 2).toFixed(1)}" y="${y - 4}" text-anchor="middle" font-size="9" font-weight="700" fill="#334155">${item.value}</text>
        <text x="${(x + bw / 2).toFixed(1)}" y="${height - 6}" text-anchor="middle" font-size="8.5" fill="#64748b">${esc(item.name)}</text>`;
    }).join('');
    return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${bars}</svg>`;
  }

  function timelineHtml(list) {
    if (!list || !list.length) return '<div class="rp-note">尚未维护关键时间节点，可在「项目总览」添加</div>';
    return `<div class="rp-timeline">${list.map((m) => `<div class="rp-tl-item">
      <span class="rp-tl-dot" style="background:${MS_TONE[m.status] || '#94a3b8'}"></span>
      <div class="rp-tl-date">${esc(m.happen_date)}</div>
      <div><b>${esc(m.title)}</b>
        <span class="rp-tl-badge" style="color:${MS_TONE[m.status] || '#64748b'};border-color:${MS_TONE[m.status] || '#cbd5e1'}">${esc(m.status_label || '')}</span>
        ${m.owner_name ? `<span class="rp-tl-owner">${esc(m.owner_name)}</span>` : ''}
        ${m.note ? `<div class="rp-tl-note">${esc(m.note)}</div>` : ''}
      </div></div>`).join('')}</div>`;
  }

  function matrixHtml(matrix) {
    if (!matrix || !matrix.rows.length) return '<div class="rp-note">项目暂无成员</div>';
    const roles = matrix.roles || [];
    return `<table class="rp-table rp-matrix"><thead><tr><th>成员</th><th>工号</th><th>部门</th>
      ${roles.map((r) => `<th class="mx-role">${esc(r)}</th>`).join('')}<th class="mx-num">在办</th><th class="mx-num">超期</th></tr></thead>
      <tbody>${matrix.rows.map((r) => `<tr>
        <td class="mx-name"><b>${esc(r.name)}</b>${r.is_lead ? '<span class="mx-lead">负责人</span>' : ''}</td>
        <td class="mono">${esc(r.emp_no)}</td>
        <td>${esc(r.department || '—')}</td>
        ${roles.map((role) => (r.role_label === role ? '<td class="mx-yes">●</td>' : '<td class="mx-no">·</td>')).join('')}
        <td class="mx-num">${r.unfinished}</td>
        <td class="mx-num${r.overdue ? ' warn' : ''}">${r.overdue}</td></tr>`).join('')}</tbody></table>
      <div class="rp-tiny">● 表示该成员在本项目中承担该角色；「在办」为当前未闭环记录数（需求 / 事务 / 问题 / 回溯改进），仅用于协作分工参考。</div>`;
  }

  function previewHtml(r) {
    const o = r.overall;
    const table = (heads, rows) => rows.length
      ? `<table class="rp-table"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`
      : '<div class="rp-note">本期无相关记录</div>';

    const charts = r.charts || {};
    const completion = charts.completion || [];
    const moduleBars = charts.moduleBars || [];
    const riskBars = charts.riskBars || [];
    const milestones = r.milestones || [];
    const nextMilestones = milestones.filter((m) => m.happen_date >= r.period.start);
    const kpi = [
      ['新增需求', o.newReq], ['完成需求', o.doneReq], ['未完成需求', o.unfinishedReq],
      ['新增事务', o.newTxn], ['关闭事务', o.closedTxn], ['新增问题', o.newIssue],
      ['关闭问题', o.closedIssue], ['完成回溯改进', o.doneImp],
    ];
    const nextRows = [
      ...r.nextWeek.requirements.map((i) => ['需求', i.title, i.owner_name, fmtDate(i.plan_date)]),
      ...r.nextWeek.transactions.map((i) => ['事务', i.title, i.owner_name, fmtDate(i.plan_date)]),
      ...r.nextWeek.improvements.map((i) => ['回溯改进', i.title, i.owner_name, fmtDate(i.plan_date)]),
    ];
    const trainingRows = [...r.trainings.planned, ...r.trainings.completed]
      .map((t) => [t.title, t.trainer_name, fmtDate(t.train_time), t.status]);

    return `<div class="report-preview">
      <div class="flex" style="justify-content:space-between"><div><div class="tiny" style="letter-spacing:2px;color:#1d4ed8;font-weight:600">CANN PROJECT WEEKLY REPORT</div>
        <div style="font-size:18px;font-weight:650;margin-top:2px">${esc(r.project.name)} · 研发周报</div></div>
        <div class="tiny muted" style="text-align:right">周期：${esc(r.period.start)} ~ ${esc(r.period.end)}<br>生成：${fmtDateTime(r.generatedAt)}</div></div>
      <div class="divider"></div>

      <h4>一、项目目标</h4>
      ${r.goal ? `<div class="rp-goal">${esc(r.goal)}</div>` : '<div class="rp-note">项目目标尚未填写，可在「项目总览」补充</div>'}

      <h4>二、一句话进展（本周总结）</h4>
      ${r.manual?.summary ? `<div class="rp-one-line">${esc(r.manual.summary)}</div>` : '<div class="rp-note">本周总结未填写</div>'}

      <h4>三、关键风险</h4>
      <div class="rp-note">当前超期任务 <b>${r.risks.overdueTotal}</b> 项，高风险问题 <b>${r.risks.highRisk}</b> 项。</div>
      ${r.manual?.risks ? `<div class="rp-manual">${esc(r.manual.risks)}</div>` : ''}
      ${table(['模块', '事项', '责任人', '计划时间'], r.risks.items.map((i) => [i.module, i.title, i.owner, fmtDate(i.plan_date)]))}

      <h4>四、事项时间轴</h4>
      ${timelineHtml(milestones)}

      <h4>五、下周工作安排</h4>
      ${table(['模块', '事项', '责任人', '计划时间'], nextRows)}
      ${r.manual?.next ? `<div class="rp-manual">${esc(r.manual.next)}</div>` : ''}
      ${nextMilestones.length ? `<div class="rp-tiny">近期关键节点：${nextMilestones.slice(0, 6).map((m) => `${esc(m.happen_date)} ${esc(m.title)}`).join('　|　')}</div>` : ''}

      <h4>六、数据图表</h4>
      <div class="rp-charts">
        <div class="rp-chart-box" style="flex:0 0 150px;text-align:center">
          <div class="rp-chart-title">周期内事项完成情况</div>
          ${svgDonut(completion, 128)}
          ${svgLegend(completion)}
        </div>
        <div class="rp-chart-box" style="flex:1 1 auto;min-width:0">
          <div class="rp-chart-title">各模块闭环数量</div>
          <div class="rp-tiny">单位：项</div>
          ${svgBars(moduleBars, 250, 122)}
        </div>
        <div class="rp-chart-box" style="flex:0 0 132px">
          <div class="rp-chart-title">风险态势</div>
          <div class="rp-tiny">单位：项</div>
          ${svgBars(riskBars, 112, 122)}
        </div>
      </div>
      <div class="rp-kpis">${kpi.map(([l, v]) => `<div class="rp-kpi"><b>${v}</b><span>${l}</span></div>`).join('')}</div>

      <h4>七、其他详细事项</h4>
      <div class="rp-tiny">需求：新增 ${r.requirements.newList.length} 项，状态变化 ${r.requirements.changedCount} 项，新增进展 ${r.requirements.progressCount} 条，交付 ${r.requirements.delivered.length} 项，逾期 ${r.requirements.overdue.length} 项。</div>
      ${table(['需求概述', '优先级', '状态', '责任人', '计划交付'], r.requirements.newList.map((i) => [i.title, i.priority, i.status, i.owner_name, fmtDate(i.plan_date)]))}
      <div class="rp-tiny">事务：新增 ${r.transactions.newList.length} 项，进展更新 ${r.transactions.progressCount} 条，关闭 ${r.transactions.closed.length} 项，逾期 ${r.transactions.overdue.length} 项。</div>
      ${table(['事项概述', '优先级', '责任人', '计划完成'], r.transactions.newList.map((i) => [i.title, i.priority, i.owner_name, fmtDate(i.plan_date)]))}
      <div class="rp-tiny">问题：新增现场问题 ${r.issues.newField} 项，新增实验室问题 ${r.issues.newLab} 项，关闭 ${r.issues.closed} 项，当前高风险 ${r.issues.highRisk.length} 项，挂起 ${r.issues.suspended} 项，逾期 ${r.issues.overdue.length} 项。</div>
      ${table(['高风险问题', '责任人', '客户', '计划解决'], r.issues.highRisk.map((i) => [i.title, i.owner_name, i.customer, fmtDate(i.plan_date)]))}
      <div class="rp-tiny">回溯改进：新增 ${r.improvements.newCount} 项，完成 ${r.improvements.doneCount} 项，未完成 ${r.improvements.unfinished} 项，逾期 ${r.improvements.overdue.length} 项。</div>
      <div class="rp-tiny">培训：本期安排 ${r.trainings.planned.length} 场，完成 ${r.trainings.completed.length} 场。</div>
      ${table(['培训主题', '培训人', '培训时间', '状态'], trainingRows)}

      <h4>八、项目人员矩阵</h4>
      ${matrixHtml(r.memberMatrix)}
    </div>`;
  }

  async function render(root) {
    const pid = App.state.projectId;
    const access = App.state.access || {};
    const canReport = !!access.canReport;
    const canDownload = !!access.canReportDownload;
    root.innerHTML = `<div class="page">
      <div class="page-head">
        <div class="ph-main"><div class="crumb">数据分析 · <b>${esc(App.state.project?.name || '')}</b></div><h1>项目周报</h1>
          <p>按北京时间自然周统计，自动汇总项目目标、关键风险、事项时间轴、下周安排与人员角色矩阵</p></div>
        <div class="ph-actions">
          ${canReport ? `<button class="btn btn-primary" id="gen-report">${icon('plus')}生成周报</button>` : ''}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3>历史周报</h3><span class="ch-sub">支持再次查看与下载 PDF / Excel</span></div>
        <div id="report-list">${U.skeletonTable(5)}</div>
      </div>
    </div>`;

    async function loadList() {
      const box = root.querySelector('#report-list');
      try {
        const data = await App.api.get(`/projects/${pid}/reports`);
        box.innerHTML = data.reports.length ? data.reports.map((r) => `<div class="report-card">
          <div class="report-ico">${icon('log')}</div>
          <div class="report-main">
            <div class="report-title">${esc(App.state.project.name)} · 周报 v${r.version}</div>
            <div class="report-meta">${esc(r.period_start)} ~ ${esc(r.period_end)} · 生成人 ${esc(r.generated_by_name || '—')} · ${fmtDateTime(r.generated_at)}</div>
          </div>
          <div class="report-actions">
            ${canDownload ? `<button class="btn btn-sm" data-pdf="${r.id}">${icon('download')}PDF</button>
            <button class="btn btn-sm" data-xlsx="${r.id}">${icon('download')}Excel</button>` : ''}
          </div>
        </div>`).join('') : U.emptyState('暂无历史周报', '点击右上角「生成周报」创建第一期周报', canReport ? '<button class="btn btn-primary btn-sm" id="empty-gen">生成周报</button>' : '', 'log');
        const eg = box.querySelector('#empty-gen');
        if (eg) eg.onclick = () => root.querySelector('#gen-report').click();
        box.querySelectorAll('[data-pdf]').forEach((b) => { b.onclick = () => download(b.dataset.pdf, 'pdf'); });
        box.querySelectorAll('[data-xlsx]').forEach((b) => { b.onclick = () => download(b.dataset.xlsx, 'xlsx'); });
      } catch (e) {
        box.innerHTML = U.emptyState(canReport ? '暂无历史周报' : '没有查看周报的权限', canReport ? '点击右上角「生成周报」创建第一期周报' : '请联系项目管理员授予「生成周报」权限', '', 'log');
      }
    }

    async function download(id, format) {
      if (!canDownload) return U.toast('仅超级管理员、管理员与项目管理员可下载周报文件', 'error');
      U.toast(`正在生成 ${format.toUpperCase()} 文件，较大的周期可能需要十几秒…`);
      const safeName = `${App.state.project?.name || '项目'}-周报-${id.slice(0, 6)}.${format}`;
      try {
        await U.fetchDownload(`/api/projects/${pid}/reports/${id}/download?format=${format}`, safeName);
      } catch (e) {
        U.toast(e.message, 'error');
      }
    }

    const genBtn = root.querySelector('#gen-report');
    if (genBtn) genBtn.onclick = async () => {
      let def = { start: '', end: '' };
      try { def = await App.api.get(`/projects/${pid}/reports/default-period`); } catch { /* ignore */ }
      const modal = U.modal({
        title: '生成项目周报', wide: true, sub: '默认上一个完整自然周（北京时间），支持自定义周期',
        body: `<div class="toolbar" style="padding:0 0 12px;border:0">
          <div class="seg" id="period-preset">
            <button data-preset="last" class="active">上一完整自然周</button>
            <button data-preset="this">本周</button>
            <button data-preset="custom">自定义</button>
          </div>
          <div class="flex" style="margin-left:auto"><input type="date" class="input" id="r-start" style="width:145px;height:32px" value="${def.start}"> <span class="tiny muted">至</span>
            <input type="date" class="input" id="r-end" style="width:145px;height:32px" value="${def.end}"></div>
        </div>
        <div id="preview-box" style="margin-bottom:12px"></div>
        <div class="form-grid">
          <div class="field full"><label>一句话进展（本周总结）<span class="hint">选填，置于周报第二章</span></label><textarea class="textarea" id="r-summary" maxlength="1000" placeholder="一句话概括本周整体进展与关键结论"></textarea></div>
          <div class="field"><label>关键风险说明</label><textarea class="textarea" id="r-risks" maxlength="800" placeholder="列出当前主要风险与影响"></textarea></div>
          <div class="field"><label>下周工作安排</label><textarea class="textarea" id="r-next" maxlength="800" placeholder="列出下周重点安排"></textarea></div>
        </div>`,
        footer: `<button class="btn" data-x="close">取消</button>
          <button class="btn" data-x="preview">预览统计</button>
          <button class="btn btn-primary" data-x="save">保存周报</button>
          ${canDownload ? '<button class="btn btn-primary" data-x="save-pdf">保存并下载 PDF</button>' : ''}`,
        onMount: (node, close) => {
          const start = node.querySelector('#r-start');
          const end = node.querySelector('#r-end');
          const saveBtn = node.querySelector('[data-x="save"]');
          const pdfBtn = node.querySelector('[data-x="save-pdf"]');

          node.querySelector('[data-x="close"]').onclick = close;
          node.querySelectorAll('#period-preset [data-preset]').forEach((b) => {
            b.onclick = () => {
              node.querySelectorAll('#period-preset button').forEach((x) => x.classList.remove('active'));
              b.classList.add('active');
              const now = new Date(Date.now() + 8 * 3600 * 1000);
              const day = now.getUTCDay();
              const monday = new Date(now); monday.setUTCDate(monday.getUTCDate() - ((day + 6) % 7));
              const fmt = (d) => d.toISOString().slice(0, 10);
              if (b.dataset.preset === 'last') {
                start.value = fmt(new Date(monday.getTime() - 7 * 86400000));
                end.value = fmt(new Date(monday.getTime() - 86400000));
              } else if (b.dataset.preset === 'this') {
                start.value = fmt(monday);
                end.value = fmt(new Date(now.getTime() - 86400000)) < fmt(monday) ? fmt(monday) : fmt(new Date(now));
              }
            };
          });
          const payload = () => ({
            start: start.value, end: end.value,
            summary: node.querySelector('#r-summary').value.trim(),
            risks: node.querySelector('#r-risks').value.trim(),
            next: node.querySelector('#r-next').value.trim(),
          });
          const previewBox = node.querySelector('#preview-box');
          node.querySelector('[data-x="preview"]').onclick = async () => {
            const p = payload();
            if (!p.start || !p.end) return U.toast('请选择统计周期', 'error');
            previewBox.innerHTML = U.skeletonTable(6);
            try {
              const res = await App.api.post(`/projects/${pid}/reports/preview`, p);
              // 预览接口不返回图表聚合，按同一口径在前端补算，保持与 PDF 一致
              if (res.report && !res.report.charts) res.report.charts = localCharts(res.report);
              previewBox.innerHTML = previewHtml(res.report);
            } catch (e) { previewBox.innerHTML = `<div class="auth-alert">${esc(e.message)}</div>`; }
          };
          const save = async (download) => {
            const p = payload();
            if (!p.start || !p.end) return U.toast('请选择统计周期', 'error');
            saveBtn.disabled = true; if (pdfBtn) pdfBtn.disabled = true;
            try {
              const res = await App.api.post(`/projects/${pid}/reports`, p);
              U.toast(`周报 v${res.version} 已保存`);
              close();
              await loadList();
              if (download) download(res.id, 'pdf');
            } catch (e) {
              U.toast(e.message, 'error');
              saveBtn.disabled = false; if (pdfBtn) pdfBtn.disabled = false;
            }
          };
          saveBtn.onclick = () => save(false);
          if (pdfBtn) pdfBtn.onclick = () => save(true);
        },
      });
    };

    await loadList();
  }

  /** 预览接口只回原始统计，这里按 export.js / reportCharts 的口径补算图表数据 */
  function localCharts(r) {
    const o = r.overall || {};
    const is = r.issues || {};
    const doneTotal = (o.doneReq || 0) + (o.closedTxn || 0) + (o.closedIssue || 0) + (o.doneImp || 0);
    const newTotal = (o.newReq || 0) + (o.newTxn || 0) + (o.newIssue || 0) + (o.newImp || 0);
    return {
      completion: [
        { name: '已闭环', value: doneTotal },
        { name: '仍在推进', value: Math.max(0, newTotal - doneTotal) },
      ],
      moduleBars: [
        { name: '关键需求', value: o.doneReq || 0 },
        { name: '事务跟踪', value: o.closedTxn || 0 },
        { name: '问题', value: o.closedIssue || 0 },
        { name: '回溯改进', value: o.doneImp || 0 },
      ],
      riskBars: [
        { name: '高风险', value: (is.highRisk || []).length },
        { name: '超期事项', value: r.risks?.overdueTotal || 0 },
        { name: '挂起事项', value: is.suspended || 0 },
      ],
    };
  }

  App.views = App.views || {};
  App.views.reports = render;
})();
