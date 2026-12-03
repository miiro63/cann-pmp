(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, fmtDateTime, fmtDate } = U;

  const CHART_COLORS = ['#1d4ed8', '#0d9488', '#d97706', '#7c3aed', '#be185d', '#0ea5e9', '#64748b'];

  /** 负责人展示兜底：历史快照里可能残留用户 UUID，直接显示不可读，统一置空 */
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function personName(v) {
    const s = String(v == null ? '' : v).trim();
    return !s || UUID_RE.test(s) ? '' : s;
  }

  /** 人工风险说明与「一句话」是否重复（忽略空白与标点） */
  function dupRisk(r) {
    const norm = (v) => String(v || '').replace(/[\s。；;，,、.!！？?]/g, '');
    const manual = r.manual && r.manual.risks;
    if (!manual) return true;
    return norm(manual) === norm(r.riskSentence);
  }
  // 时间轴节点五态样式由 CSS 的 .tl-pt.is-<status> 统一控制（完成/进行中/计划中/已延期/高风险）

  // 前端预览不引第三方图表库，直接用内联 SVG，保证与 PDF 版式同源
  function svgDonut(items, size) {
    const total = items.reduce((a, b) => a + (b.value || 0), 0);
    // 半径按画布自适应：环外径 = r + stroke/2 必须小于 size/2，否则会被 viewBox 裁掉
    const stroke = Math.max(10, Math.round(size * 0.12));
    const r = Math.round(size / 2 - stroke / 2 - 2);
    const cx = size / 2; const cy = size / 2;
    if (!total) {
      return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="${stroke}"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="11" fill="#94a3b8">无数据</text></svg>`;
    }
    let angle = -Math.PI / 2;
    const arcs = items.filter((i) => i.value > 0).map((item, idx) => {
      const frac = item.value / total;
      const a2 = angle + frac * Math.PI * 2;
      const large = frac > 0.5 ? 1 : 0;
      const x1 = cx + r * Math.cos(angle); const y1 = cy + r * Math.sin(angle);
      const x2 = cx + r * Math.cos(a2); const y2 = cy + r * Math.sin(a2);
      angle = a2;
      return `<path d="M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}" fill="none" stroke="${CHART_COLORS[idx % CHART_COLORS.length]}" stroke-width="${stroke}"/>`;
    }).join('');
    const numSize = Math.max(12, Math.round(size * 0.19));
    const labelSize = Math.max(7, Math.round(size * 0.085));
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${arcs}
      <text x="${cx}" y="${cy - 1}" text-anchor="middle" font-size="${numSize}" font-weight="700" fill="#0f172a">${total}</text>
      <text x="${cx}" y="${cy + numSize * 0.9}" text-anchor="middle" font-size="${labelSize}" fill="#64748b">周期内新增</text></svg>`;
  }

  function svgLegend(items) {
    const total = items.reduce((a, b) => a + (b.value || 0), 0) || 1;
    return `<div class="rp-legend">${items.map((i, idx) => `<div class="rp-lg-row">
      <i style="background:${CHART_COLORS[idx % CHART_COLORS.length]}"></i>
      <span class="rp-lg-name">${esc(i.name)}</span>
      <span class="rp-lg-val">${i.value}</span>
      <span class="rp-lg-pct">${Math.round((i.value / total) * 100)}%</span></div>`).join('')}</div>`;
  }

  /** 堆叠柱：按模块拆分当前状态，与大盘口径一致 */
  function svgStacked(statusChart, width, height) {
    const cats = (statusChart && statusChart.categories) || [];
    const series = (statusChart && statusChart.series) || [];
    if (!cats.length || !series.length) return '<div class="rp-note">暂无状态数据</div>';
    const totals = cats.map((_, ci) => series.reduce((a, s) => a + (s.values[ci] || 0), 0));
    const max = Math.max(1, ...totals);
    const baseY = height - 26;
    const plotH = baseY - 16;
    const slot = (width - 20) / cats.length;
    const bw = Math.min(30, slot - 16);
    const bars = cats.map((cat, ci) => {
      const x = 12 + ci * slot + (slot - bw) / 2;
      let y = baseY;
      const segs = series.map((s, si) => {
        const v = s.values[ci] || 0;
        if (!v) return '';
        const h = (v / max) * plotH;
        y -= h;
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="${CHART_COLORS[si % CHART_COLORS.length]}"/>`;
      }).join('');
      return `${segs}
        <text x="${(x + bw / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="#334155">${totals[ci]}</text>
        <text x="${(x + bw / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="8.5" fill="#64748b">${esc(cat)}</text>`;
    }).join('');
    return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="display:block">${bars}</svg>
      <div class="rp-stack-legend">${series.map((s, si) => `<span><i style="background:${CHART_COLORS[si % CHART_COLORS.length]}"></i>${esc(s.name)}</span>`).join('')}</div>`;
  }

  /** 多行横向箭头时间轴：一行 = 一个关键子项目 */
  function timelineHtml(timeline) {
    const tracks = (timeline && timeline.tracks) || [];
    if (!tracks.length) return '<div class="rp-note">尚未维护关键时间节点，可在「项目总览」按子项目添加</div>';
    const rows = tracks.map((t) => {
      const n = t.items.length;
      const pts = t.items.map((m, i) => {
        const pos = n <= 1 ? 50 : 6 + (i * 88) / (n - 1);
        const owner = personName(m.owner_name);
        return `<div class="tl-pt is-${m.status}${m.is_key ? ' is-key' : ''}" style="left:${pos.toFixed(2)}%" title="${esc(`${m.happen_date} ${m.title}${owner ? `（${owner}）` : ''}${m.is_key ? ' · 关键节点' : ''}`)}">
          <div class="tl-pt-name" title="${esc(m.title)}"><span>${esc(m.title)}</span></div>
          <i class="tl-pt-dot">${m.is_key ? '<i class="tl-flag"></i>' : ''}</i>
          <div class="tl-pt-date">${esc(String(m.happen_date).slice(5))}</div>
        </div>`;
      }).join('');
      const wide = n > 6 ? ` style="min-width:${n * 100}px"` : '';
      return `<div class="tl-track">
        <div class="tl-track-name"><b>${esc(t.track)}</b><span>${n} 个节点${t.key ? ` · ${t.key} 关键` : ''}${t.delay ? ` · <em>${t.delay} 延期</em>` : ''}</span></div>
        <div class="tl-rail"><div class="tl-rail-inner"${wide}>
          <i class="tl-line"></i><i class="tl-arrow"></i>${pts}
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
        <span><i class="lg-flag"></i>关键节点</span></div>`;
  }

  /** 人员矩阵：角色只占一列 */
  function matrixHtml(matrix) {
    if (!matrix || !matrix.rows.length) return '<div class="rp-note">项目暂无成员</div>';
    return `<table class="rp-table rp-matrix"><thead><tr><th>成员</th><th>工号</th><th>部门</th><th>项目角色</th></tr></thead>
      <tbody>${matrix.rows.map((r) => `<tr>
        <td class="mx-name"><b>${esc(r.name)}</b>${r.is_lead ? '<span class="mx-lead">负责人</span>' : ''}</td>
        <td class="t-mono">${esc(r.emp_no)}</td>
        <td>${esc(r.department || '—')}</td>
        <td>${r.role_label ? esc(r.role_label) : '<span class="t-mute">未分配</span>'}</td>
      </tr>`).join('')}</tbody></table>
      <div class="rp-tiny">项目角色由项目管理员、管理员或超级管理员在「项目设置 · 成员与权限」中维护，用于明确分工，不作为工作量考核依据。</div>`;
  }

  /** 模块概览卡（与大盘 KPI 卡同口径） */
  function moduleCards(charts) {
    return `<div class="rp-mod-cards">${(charts.modules || []).map((m) => `<div class="rp-mod">
      <div class="rp-mod-top"><span>${esc(m.label)}</span><em>完成率 ${m.completion}%</em></div>
      <div class="rp-mod-num">${m.total}<small>项</small></div>
      <div class="rp-mod-subs">${m.subs.map(([l, v]) => `<span>${esc(l)} <b>${v}</b></span>`).join('')}</div>
    </div>`).join('')}</div>`;
  }

  /** 告警卡 */
  function alertCards(charts) {
    const a = charts.alerts || {};
    const list = [
      ['即将到期', a.soon || 0, `${charts.soonDays ?? 7} 天内`, '#d97706'],
      ['已超期未闭环', a.overdue || 0, '需尽快处理', '#cf2b2b'],
      ['高风险未关闭', a.highRisk || 0, '问题列表', '#cf2b2b'],
      ['当前挂起事项', a.suspended || 0, '等待决策', '#64748b'],
    ];
    return `<div class="rp-alert-cards">${list.map(([label, num, note, tone]) => `<div class="rp-alert">
      <b style="color:${tone}">${num}</b><span>${esc(label)}</span><em>${esc(note)}</em>
    </div>`).join('')}</div>`;
  }

  /** 风险等级分布横条 */
  function riskBars(dist) {
    const total = (dist || []).reduce((a, b) => a + b.value, 0) || 1;
    if (!dist || !dist.length) return '<div class="rp-note">暂无问题风险数据</div>';
    const tone = { 高: '#cf2b2b', 中: '#d97706', 低: '#0d9488' };
    return `<div class="rp-risk-bars">${dist.map((d) => `<div class="rb-row">
      <span class="rb-name">${esc(d.name)}风险</span>
      <span class="rb-track"><i style="width:${Math.round((d.value / total) * 100)}%;background:${tone[d.name] || '#64748b'}"></i></span>
      <span class="rb-val">${d.value}</span>
    </div>`).join('')}</div>`;
  }

  function previewHtml(r) {
    const table = (heads, rows) => rows.length
      ? `<table class="rp-table"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`
      : '<div class="rp-note">本期无相关记录</div>';

    const charts = r.charts || {};
    const riskSum = (r.risks && r.risks.summary) || { items: [], total: 0, rest: 0 };
    const milestones = r.milestones || [];
    const nextMilestones = milestones.filter((m) => m.happen_date >= r.period.start);
    const nextRows = [
      ...r.nextWeek.requirements.map((i) => ['需求', i.title, personName(i.owner_name), fmtDate(i.plan_date)]),
      ...r.nextWeek.transactions.map((i) => ['事务', i.title, personName(i.owner_name), fmtDate(i.plan_date)]),
      ...r.nextWeek.improvements.map((i) => ['回溯改进', i.title, personName(i.owner_name), fmtDate(i.plan_date)]),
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

      <h4>三、数据图表</h4>
      <div class="rp-chart-title">模块概览</div>
      ${moduleCards(charts)}
      ${alertCards(charts)}
      <div class="rp-charts" style="margin-top:8px">
        <div class="rp-chart-box" style="flex:1 1 auto;min-width:0">
          <div class="rp-chart-title">业务状态分布</div>
          <div class="rp-tiny">按模块拆分当前状态</div>
          ${svgStacked(charts.statusChart, 330, 150)}
        </div>
        <div class="rp-chart-box" style="flex:0 0 200px">
          <div class="rp-chart-title">优先级与风险分布</div>
          <div style="text-align:center">${svgDonut(charts.priority || [], 96)}</div>
          ${svgLegend(charts.priority || [])}
          <div class="rp-chart-title" style="margin-top:5px">问题风险分布</div>
          ${riskBars(charts.riskDist)}
        </div>
      </div>

      <h4>四、关键风险</h4>
      <div class="rp-risk-line">${esc(r.riskSentence || '本期无超期事项与未闭环高风险问题，整体风险可控。')}</div>
      ${dupRisk(r) ? '' : `<div class="rp-manual">${esc(r.manual.risks)}</div>`}
      ${riskSum.items.length ? `<ul class="rp-risk-list">${riskSum.items.map((x) => `<li class="${x.level}">${esc(x.title)}<span class="rk-meta">${esc(x.owner ? `${x.owner} · ` : '')}${x.level === 'high' ? '高风险未闭环' : `超期 ${x.days} 天`}</span></li>`).join('')}</ul>` : ''}
      <div class="rp-tiny">超期 ${r.risks.overdueTotal} 项 · 高风险问题 ${r.risks.highRisk} 项 · 挂起 ${r.issues.suspended} 项${riskSum.rest ? ` · 其余 ${riskSum.rest} 项见「七、其他详细事项」风险明细` : ''}</div>

      <h4>五、事项时间轴</h4>
      ${timelineHtml(r.timeline)}

      <h4>六、下周工作安排</h4>
      ${table(['模块', '事项', '责任人', '计划时间'], nextRows)}
      ${r.manual?.next ? `<div class="rp-manual">${esc(r.manual.next)}</div>` : ''}
      ${nextMilestones.length ? `<div class="rp-tiny">近期关键节点：${nextMilestones.slice(0, 6).map((m) => `${esc(m.happen_date)} ${esc(m.title)}`).join('　|　')}</div>` : ''}

      <h4>七、其他详细事项</h4>
      <div class="rp-sub-title">风险明细（超期事项与未闭环高风险问题，共 ${r.risks.items.length} 项）</div>
      ${table(['模块', '事项', '责任人', '计划时间'], r.risks.items.map((i) => [i.module, i.title, i.owner, fmtDate(i.plan_date)]))}
      <div class="rp-tiny">需求：新增 ${r.requirements.newList.length} 项，状态变化 ${r.requirements.changedCount} 项，新增进展 ${r.requirements.progressCount} 条，交付 ${r.requirements.delivered.length} 项，逾期 ${r.requirements.overdue.length} 项。</div>
      ${table(['需求概述', '优先级', '状态', '责任人', '计划交付'], r.requirements.newList.map((i) => [i.title, i.priority, i.status, personName(i.owner_name), fmtDate(i.plan_date)]))}
      <div class="rp-tiny">事务：新增 ${r.transactions.newList.length} 项，进展更新 ${r.transactions.progressCount} 条，关闭 ${r.transactions.closed.length} 项，逾期 ${r.transactions.overdue.length} 项。</div>
      ${table(['事项概述', '优先级', '责任人', '计划完成'], r.transactions.newList.map((i) => [i.title, i.priority, personName(i.owner_name), fmtDate(i.plan_date)]))}
      <div class="rp-tiny">问题：新增现场问题 ${r.issues.newField} 项，新增实验室问题 ${r.issues.newLab} 项，关闭 ${r.issues.closed} 项，当前高风险 ${r.issues.highRisk.length} 项，挂起 ${r.issues.suspended} 项，逾期 ${r.issues.overdue.length} 项。</div>
      ${table(['高风险问题', '责任人', '客户', '计划解决'], r.issues.highRisk.map((i) => [i.title, personName(i.owner_name), i.customer, fmtDate(i.plan_date)]))}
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
        <div class="form-grid">          <div class="field full"><label>一句话进展（本周总结）<span class="hint">选填，置于周报第二章</span></label><textarea class="textarea" id="r-summary" maxlength="1000" placeholder="一句话概括本周整体进展与关键结论"></textarea></div>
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
              // 加 report-preview 让内容在框内滚动，避免弹窗被整份周报拉长
              previewBox.className = 'report-preview';
              previewBox.innerHTML = previewHtml(res.report);
            } catch (e) { previewBox.className = ''; previewBox.innerHTML = `<div class="auth-alert">${esc(e.message)}</div>`; }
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

  App.views = App.views || {};
  App.views.reports = render;
})();
