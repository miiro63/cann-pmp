(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, fmtDateTime, fmtDate } = U;

  const CHART_COLORS = ['#1d4ed8', '#0d9488', '#d97706', '#7c3aed', '#be185d', '#0ea5e9', '#64748b'];
  const CN_NO = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

  /** 周报板块清单：与服务端 REPORT_SECTIONS 一一对应 */
  const SECTIONS = [
    { key: 'goal', title: '项目目标' },
    { key: 'summary', title: '一句话进展' },
    { key: 'timeline', title: '关键事件' },
    { key: 'charts', title: '数据图表' },
    { key: 'risks', title: '关键风险' },
    { key: 'details', title: '其他详细事项' },
    { key: 'next', title: '下周工作安排' },
    { key: 'matrix', title: '项目人员矩阵' },
  ];
  const TITLE = Object.fromEntries(SECTIONS.map((s) => [s.key, s.title]));
  const DEFAULT_ORDER = SECTIONS.map((s) => s.key);

  /** 负责人展示兜底：历史快照里可能残留用户 UUID，直接显示不可读，统一置空 */
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function personName(v) {
    const s = String(v == null ? '' : v).trim();
    return !s || UUID_RE.test(s) ? '' : s;
  }

  function normalizeLayout(raw, r) {
    const base = {
      order: DEFAULT_ORDER.slice(),
      hidden: [],
      texts: {
        goal: r.goal || '',
        summary: (r.manual && r.manual.summary) || '',
        riskLine: r.riskSentence || '',
        risks: (r.manual && r.manual.risks) || '',
        next: (r.manual && r.manual.next) || '',
      },
    };
    if (!raw || typeof raw !== 'object') return base;
    const order = Array.isArray(raw.order) ? raw.order.filter((k) => DEFAULT_ORDER.includes(k)) : [];
    for (const k of DEFAULT_ORDER) if (!order.includes(k)) order.push(k);
    const hidden = Array.isArray(raw.hidden) ? raw.hidden.filter((k) => DEFAULT_ORDER.includes(k)) : [];
    const texts = {};
    for (const k of Object.keys(base.texts)) {
      const v = raw.texts && raw.texts[k];
      texts[k] = typeof v === 'string' ? v : base.texts[k];
    }
    return { order, hidden, texts };
  }

  // ---------- 内联 SVG（与 PDF 同一套画法） ----------
  function svgDonut(items, size) {
    const total = items.reduce((a, b) => a + (b.value || 0), 0);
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

  function svgStacked(statusChart, width, height) {
    const cats = (statusChart && statusChart.categories) || [];
    const series = (statusChart && statusChart.series) || [];
    if (!cats.length || !series.length) return '<div class="rp-note">暂无状态数据</div>';
    const totals = cats.map((_, ci) => series.reduce((a, s) => a + (s.values[ci] || 0), 0));
    const max = Math.max(1, ...totals);
    const baseY = height - 26;
    const plotH = baseY - 16;
    // 柱子按「首尾贴边、等距分布」排：第一根贴左、最后一根贴右，柱图整体正好铺满整列宽度
    const pad = 10;
    const slot = (width - pad * 2) / cats.length;
    const bw = Math.max(16, Math.min(44, slot * 0.5));
    const step = cats.length > 1 ? (width - pad * 2 - bw) / (cats.length - 1) : 0;
    const bars = cats.map((cat, ci) => {
      const x = cats.length > 1 ? pad + ci * step : (width - bw) / 2;
      let y = baseY;
      const segs = series.map((s, si) => {
        const v = s.values[ci] || 0;
        if (!v) return '';
        const h = (v / max) * plotH;
        y -= h;
        return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" fill="${s.color || CHART_COLORS[si % CHART_COLORS.length]}"/>`;
      }).join('');
      return `${segs}
        <text x="${(x + bw / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-size="9" font-weight="700" fill="#334155">${totals[ci]}</text>
        <text x="${(x + bw / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="8.5" fill="#64748b">${esc(cat)}</text>`;
    }).join('');
    return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" style="display:block;width:100%;height:${height}px">${bars}</svg>`;
  }

  /** 业务状态图例：一种业务一行，写明业务名与各状态数量
   *  条目按行内流排：短名整体不折行；长名（如「需求分析与版本接纳」）在「与 / 和 / 及」之后切段，
   *  窄列里只在此断行，不会把词拆散（与导出侧 statusItem 同一套口径） */
  function statusLegend(statusChart) {
    const groups = (statusChart && statusChart.groups) || [];
    if (!groups.length) return '';
    const item = (i) => {
      const chars = Array.from(String(i.name == null ? '' : i.name));
      let parts;
      if (chars.length >= 8) {
        let cut = chars.findIndex((c, idx) => idx >= 3 && (c === '与' || c === '和' || c === '及' || c === '、'));
        cut = cut >= 3 ? cut + 1 : 5;
        parts = [chars.slice(0, cut).join(''), chars.slice(cut).join('')];
      } else {
        parts = [chars.join('')];
      }
      const sw = `<i style="background:${i.color}"></i>`;
      // 数字跟第一段走（放在上面一行），第二段只留文字并缩进一个色块宽度，首字与第一段首字对齐
      const lines = parts.map((t, k) => `<span class="rp-sl-np${k ? ' rp-sl-l2' : ''}">${k === 0 ? sw : ''}${esc(t)}${k === 0 ? ` <em>${i.value}</em>` : ''}</span>`);
      return `<span class="rp-sl-it${parts.length > 1 ? ' rp-sl-multi' : ''}">${lines.join('')}</span>`;
    };
    return `<div class="rp-sl-rows">${groups.map((g) => `<div class="rp-sl-row">
      <b>${esc(g.label)}</b>
      <span class="rp-sl-items">${g.items.map(item).join('')}</span>
    </div>`).join('')}</div>`;
  }

  /** 多行横向箭头时间轴：一行 = 一个关键子项目 */
  function timelineHtml(timeline) {
    const tracks = (timeline && timeline.tracks) || [];
    if (!tracks.length) return '<div class="rp-note">尚未维护关键事件，可在「项目总览」按子项目添加</div>';
    const rows = tracks.map((t) => {
      const n = t.items.length;
      const pts = t.items.map((m, i) => {
        const owner = personName(m.owner_name);
        return `<div class="tl-pt is-${m.status}${m.is_key ? ' is-key' : ''}" title="${esc(`${m.happen_date} ${m.title}${owner ? `（${owner}）` : ''}${m.is_key ? ' · 关键节点' : ''}`)}">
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

  function moduleCards(charts) {
    return `<div class="rp-mod-cards">${(charts.modules || []).map((m) => `<div class="rp-mod">
      <div class="rp-mod-top"><span>${esc(m.label)}</span><em>完成率 ${m.completion}%</em></div>
      <div class="rp-mod-num">${m.total}<small>项</small></div>
      <div class="rp-mod-subs">${m.subs.map(([l, v]) => `<span>${esc(l)} <b>${v}</b></span>`).join('')}</div>
    </div>`).join('')}</div>`;
  }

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

  // ---------- 板块内容 ----------
  function tableHtml(heads, rows, emptyTip) {
    return rows.length
      ? `<table class="rp-table"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`
      : `<div class="rp-note">${esc(emptyTip || '本期无相关记录')}</div>`;
  }

  /**
   * 单个板块内容。editable=true 时，文字段落渲染为 textarea（编辑页用）。
   */
  function sectionBody(key, r, opts = {}) {
    const layout = opts.layout || null;
    const editable = !!opts.editable;
    const texts = layout ? layout.texts : {};
    const charts = r.charts || {};

    if (key === 'goal') {
      if (editable) return `<textarea class="rpe-ta rpe-ta-goal" data-text="goal" rows="3" placeholder="填写项目目标，建议写清「时间 + 交付物 + 衡量指标」">${esc(texts.goal)}</textarea>`;
      return r.goal ? `<div class="rp-goal">${esc(r.goal)}</div>` : '<div class="rp-note">项目目标尚未填写，可在「项目总览」补充</div>';
    }

    if (key === 'summary') {
      if (editable) return `<textarea class="rpe-ta" data-text="summary" rows="2" placeholder="一句话概括本周整体进展与关键结论">${esc(texts.summary)}</textarea>`;
      return r.manual?.summary ? `<div class="rp-one-line">${esc(r.manual.summary)}</div>` : '<div class="rp-note">本周总结未填写</div>';
    }

    if (key === 'timeline') return timelineHtml(r.timeline);

    if (key === 'charts') {
      return `${moduleCards(charts)}
        ${alertCards(charts)}
        <div class="rp-charts">
          <div class="rp-chart-box rp-cb-main">
            <div>
              <div class="rp-chart-title">业务状态分布</div>
              <div class="rp-tiny">每种业务一行图例；关键需求的澄清 / 分析 / 评审 / 接纳合并为「需求分析与版本接纳」</div>
              <div class="rp-split">
                <div class="rp-split-chart" data-rp-split="1"></div>
                <div class="rp-split-legend">${statusLegend(charts.statusChart)}</div>
              </div>
            </div>
          </div>
          <div class="rp-chart-box rp-cb-side">
            <div>
              <div class="rp-chart-title">优先级与风险分布</div>
              <div style="text-align:center">${svgDonut(charts.priority || [], 92)}</div>
              ${svgLegend(charts.priority || [])}
            </div>
            <div>
              <div class="rp-chart-title" style="margin-top:4px">问题风险分布</div>
              ${riskBars(charts.riskDist)}
            </div>
          </div>
        </div>`;
    }

    // 关键风险只保留一句话，完整清单落在「其他详细事项 · 风险明细」
    if (key === 'risks') {
      if (editable) {
        return `<textarea class="rpe-ta rpe-ta-risk" data-text="riskLine" rows="2" placeholder="用一句话概括本期最关键的风险">${esc(texts.riskLine)}</textarea>
          <div class="rp-tiny">完整清单（超期 ${r.risks.overdueTotal} 项 · 高风险问题 ${r.risks.highRisk} 项 · 挂起 ${r.issues.suspended} 项）见「其他详细事项 · 风险明细」</div>`;
      }
      return `<div class="rp-risk-line">${esc(r.riskSentence || '本期无超期事项与未闭环高风险问题，整体风险可控。')}</div>`;
    }

    if (key === 'details') {
      return `<div class="rp-sub-title">风险明细（超期事项与未闭环高风险问题，共 ${r.risks.items.length} 项）</div>
        ${tableHtml(['模块', '事项', '责任人', '计划时间'], r.risks.items.map((i) => [i.module, i.title, i.owner, fmtDate(i.plan_date)]))}
        <div class="rp-tiny">需求：新增 ${r.requirements.newList.length} 项，状态变化 ${r.requirements.changedCount} 项，新增进展 ${r.requirements.progressCount} 条，交付 ${r.requirements.delivered.length} 项，逾期 ${r.requirements.overdue.length} 项。</div>
        ${tableHtml(['需求概述', '优先级', '状态', '责任人', '计划交付', '实际交付', '落地版本'], r.requirements.newList.map((i) => [i.title, i.priority, i.status, personName(i.owner_name), fmtDate(i.plan_date), fmtDate(i.actual_date), i.landing_version || '']))}
        <div class="rp-tiny">事务：新增 ${r.transactions.newList.length} 项，进展更新 ${r.transactions.progressCount} 条，关闭 ${r.transactions.closed.length} 项，逾期 ${r.transactions.overdue.length} 项。</div>
        ${tableHtml(['事项概述', '优先级', '责任人', '计划完成'], r.transactions.newList.map((i) => [i.title, i.priority, personName(i.owner_name), fmtDate(i.plan_date)]))}
        <div class="rp-tiny">问题：新增现场问题 ${r.issues.newField} 项，新增实验室问题 ${r.issues.newLab} 项，关闭 ${r.issues.closed} 项，当前高风险 ${r.issues.highRisk.length} 项，挂起 ${r.issues.suspended} 项，逾期 ${r.issues.overdue.length} 项。</div>
        ${tableHtml(['高风险问题', '责任人', '客户', '计划解决'], r.issues.highRisk.map((i) => [i.title, personName(i.owner_name), i.customer, fmtDate(i.plan_date)]))}
        <div class="rp-tiny">回溯改进：新增 ${r.improvements.newCount} 项，完成 ${r.improvements.doneCount} 项，未完成 ${r.improvements.unfinished} 项，逾期 ${r.improvements.overdue.length} 项。</div>
        <div class="rp-tiny">培训：本期安排 ${r.trainings.planned.length} 场，完成 ${r.trainings.completed.length} 场。</div>
        ${tableHtml(['培训主题', '培训人', '培训时间', '状态'], [...r.trainings.planned, ...r.trainings.completed].map((t) => [t.title, t.trainer_name, fmtDate(t.train_time), t.status]))}`;
    }

    if (key === 'next') {
      const nextRows = [
        ...r.nextWeek.requirements.map((i) => ['需求', i.title, personName(i.owner_name), fmtDate(i.plan_date)]),
        ...r.nextWeek.transactions.map((i) => ['事务', i.title, personName(i.owner_name), fmtDate(i.plan_date)]),
        ...r.nextWeek.improvements.map((i) => ['回溯改进', i.title, personName(i.owner_name), fmtDate(i.plan_date)]),
      ];
      const milestones = (r.milestones || []).filter((m) => m.happen_date >= r.period.start);
      return `${editable
        ? `<textarea class="rpe-ta" data-text="next" rows="2" placeholder="补充下周重点安排（表格为系统按计划时间自动汇总）">${esc(texts.next)}</textarea>`
        : (r.manual?.next ? `<div class="rp-manual">${esc(r.manual.next)}</div>` : '')}
        ${tableHtml(['模块', '事项', '责任人', '计划时间'], nextRows, '下周暂无计划内事项')}
        ${milestones.length ? `<div class="rp-tiny">近期关键节点：${milestones.slice(0, 6).map((m) => `${esc(m.happen_date)} ${esc(m.title)}`).join('　|　')}</div>` : ''}`;
    }

    if (key === 'matrix') return matrixHtml(r.memberMatrix);
    return '';
  }

  // 标题日期用 mm/dd-mm/dd（与 PDF / 邮件 / Excel 导出一致）
  function periodLabel(p) {
    const f = (d) => { const m = String(d || '').match(/^\d{4}-(\d{2})-(\d{2})$/); return m ? `${m[1]}/${m[2]}` : String(d || ''); };
    return p && p.start && p.end ? `（${f(p.start)}-${f(p.end)}）` : '';
  }

  function docHead(r, extra = '') {
    const meta = `统计周期 ${esc(r.period.start)} 至 ${esc(r.period.end)}（北京时间）　｜　项目编号：${esc(r.project.code || '—')}　｜　项目负责人：${esc(r.project.owner_name || '—')}　｜　生成时间：${fmtDateTime(r.generatedAt)}${extra ? `　｜　${extra}` : ''}`;
    return `<div class="rp-doc-head">
      <h2>${esc(r.project.name)}周报${periodLabel(r.period)}</h2>
      <div class="rp-doc-meta">${meta}</div>
    </div>`;
  }

  /** 业务状态分布：柱图按容器实际可用宽度渲染（SVG 宽度不会随 CSS 缩放，固定像素会留白或溢出）
   *  监听容器尺寸变化重画：窗口缩放 / 侧栏折叠后柱图要跟着铺满左列，不能停在旧宽度留一条空白
   *  宽度取 clientWidth（布局像素）：getBoundingClientRect 在浏览器缩放（Ctrl +/-）下返回的是缩放后的
   *  视觉宽度，用它算会把 SVG 越画越小、柱子缩在左边；另补两帧重画，覆盖「挂载瞬间容器还没参与布局」 */
  function mountSplitChart(scope, statusChart) {
    scope.querySelectorAll('.rp-split-chart[data-rp-split]').forEach((box) => {
      const draw = () => {
        const w = Math.max(200, Math.round(box.clientWidth - 2));
        if (box.dataset.rpW === String(w)) return;
        box.dataset.rpW = String(w);
        box.innerHTML = svgStacked(statusChart, w, 310);
      };
      draw();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => { draw(); requestAnimationFrame(draw); });
      }
      if (typeof ResizeObserver === 'undefined') return;
      if (box._rpRO) box._rpRO.disconnect();
      box._rpRO = new ResizeObserver(draw);
      box._rpRO.observe(box);
    });
  }

  function previewHtml(r) {
    const layout = normalizeLayout(r.layout, r);
    const visible = layout.order.filter((k) => !layout.hidden.includes(k));
    return `${docHead(r)}
      ${visible.map((k, i) => `<h4>${CN_NO[i] || i + 1}、${TITLE[k]}</h4>${sectionBody(k, r)}`).join('')}`;
  }

  /** 预览框写入 HTML 后，按容器宽度补画柱图 */
  function mountPreview(scope, report) {
    mountSplitChart(scope, (report && report.charts && report.charts.statusChart) || {});
  }

  // ---------- 周报编辑页 ----------
  async function renderEditor(root, id) {
    const pid = App.state.projectId;
    root.innerHTML = `<div class="page"><div class="card">${U.skeletonTable(8)}</div></div>`;

    let meta;
    let r;
    try {
      const res = await App.api.get(`/projects/${pid}/reports/${id}`);
      meta = res.report;
      r = meta.stats;
      r.project = r.project || { name: App.state.project?.name || '' };
    } catch (e) {
      root.innerHTML = `<div class="page"><div class="card">${U.emptyState('无法打开周报', e.message, '<button class="btn" onclick="location.hash=\'#/reports\'">返回列表</button>', 'log')}</div></div>`;
      return;
    }

    let layout = normalizeLayout(meta.layout || r.layout, r);

    root.innerHTML = `<div class="page rpe-page">
      <div class="rpe-bar">
        <div class="rpe-bar-main">
          <div class="crumb"><a href="#/reports">项目周报</a> · <b>编辑</b></div>
          <div class="rpe-bar-title">${esc(r.project.name)}周报 <span>v${meta.version}</span></div>
          <div class="rpe-bar-meta">${esc(meta.period_start)} ~ ${esc(meta.period_end)} · 直接修改文字；板块标题右侧可上移 / 下移 / 隐藏；导出的 PDF / Excel / PNG 长图 / 邮件与本页一致</div>
        </div>
        <div class="rpe-bar-actions">
          <button class="btn btn-sm" id="rpe-back">返回列表</button>
          <button class="btn btn-sm" id="rpe-reset">恢复默认</button>
          <button class="btn btn-sm" id="rpe-save">保存</button>
          <button class="btn btn-sm" id="rpe-xlsx">导出 Excel</button>
          <button class="btn btn-sm" id="rpe-png">导出 PNG 长图</button>
          <button class="btn btn-sm" id="rpe-eml" title="生成 .eml 邮件文件，用 Outlook 打开后可填写收件人并直接发送">邮件导出</button>
          <button class="btn btn-sm btn-primary" id="rpe-pdf">导出 PDF</button>
        </div>
      </div>
      <div class="rpe-doc" id="rpe-doc"></div>
    </div>`;

    const doc = root.querySelector('#rpe-doc');
    const canDownload = !!App.state.access?.canReportDownload;

    function renderDoc() {
      const visible = layout.order.filter((k) => !layout.hidden.includes(k));
      const hidden = layout.order.filter((k) => layout.hidden.includes(k));
      doc.innerHTML = `${docHead(r, `版本：v${meta.version}`)}
        ${visible.map((k, i) => `<section class="rpe-sec" data-key="${k}">
          <div class="rpe-sec-head">
            <span class="rpe-no">${CN_NO[i] || i + 1}</span>
            <span class="rpe-sec-title">${TITLE[k]}</span>
            <span class="rpe-sec-tools">
              <button type="button" data-move="up" title="上移" ${i === 0 ? 'disabled' : ''}>↑</button>
              <button type="button" data-move="down" title="下移" ${i === visible.length - 1 ? 'disabled' : ''}>↓</button>
              <button type="button" data-hide="1" title="隐藏该板块">隐藏</button>
            </span>
          </div>
          <div class="rpe-sec-body">${sectionBody(k, r, { editable: true, layout })}</div>
        </section>`).join('')}
        ${hidden.length ? `<div class="rpe-hidden"><b>已隐藏板块</b>${hidden.map((k) => `<button type="button" class="btn btn-sm" data-restore="${k}">${TITLE[k]} · 恢复</button>`).join('')}<span class="tiny muted">恢复后排在末尾，可用 ↑↓ 调整位置</span></div>` : ''}
        <div class="rpe-foot">共 ${visible.length} 个板块 · 修改仅作用于本份周报，不影响项目数据。</div>`;
      bindDoc();
      mountSplitChart(doc, (r.charts && r.charts.statusChart) || {});
    }

    function bindDoc() {
      doc.querySelectorAll('.rpe-sec').forEach((sec) => {
        const key = sec.dataset.key;
        const up = sec.querySelector('[data-move="up"]');
        const down = sec.querySelector('[data-move="down"]');
        const hide = sec.querySelector('[data-hide]');
        if (up) up.onclick = () => move(key, -1);
        if (down) down.onclick = () => move(key, 1);
        if (hide) hide.onclick = () => { layout.hidden.push(key); renderDoc(); };
      });
      doc.querySelectorAll('[data-restore]').forEach((btn) => {
        btn.onclick = () => {
          const key = btn.dataset.restore;
          layout.hidden = layout.hidden.filter((k) => k !== key);
          layout.order = [...layout.order.filter((k) => k !== key), key];
          renderDoc();
        };
      });
      doc.querySelectorAll('.rpe-ta').forEach((ta) => {
        const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.max(40, ta.scrollHeight)}px`; };
        grow();
        ta.oninput = () => { layout.texts[ta.dataset.text] = ta.value; grow(); };
      });
    }

    function move(key, dir) {
      const visible = layout.order.filter((k) => !layout.hidden.includes(k));
      const i = visible.indexOf(key);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= visible.length) return;
      [visible[i], visible[j]] = [visible[j], visible[i]];
      layout.order = [...visible, ...layout.order.filter((k) => layout.hidden.includes(k))];
      renderDoc();
    }

    async function saveLayout(silent) {
      const res = await App.api.patch(`/projects/${pid}/reports/${id}`, {
        layout: { order: layout.order, hidden: layout.hidden, texts: layout.texts },
      });
      layout = normalizeLayout(res.layout, r);
      if (!silent) U.toast('周报已保存');
      return true;
    }

    async function exportAs(format, opts = {}) {
      if (!canDownload) return U.toast('仅超级管理员、管理员与项目管理员可下载周报文件', 'error');
      try {
        await saveLayout(true);
        const q = `format=${format}${opts.mode ? `&mode=${opts.mode}` : ''}`;
        const suffix = opts.nameSuffix || format.toUpperCase();
        U.toast(`正在生成 ${suffix} 文件，请稍候…`);
        await U.fetchDownload(`/api/projects/${pid}/reports/${id}/download?${q}`,
          `${r.project.name}周报-${r.period.start}${opts.fileSuffix || ''}.${format}`);
      } catch (e) {
        U.toast(e.message, 'error');
      }
    }

    // 邮件导出：让用户在「文字版 / 全图片版」之间选择
    function openEmlPicker() {
      const m = U.modal({
        title: '邮件导出',
        sub: '生成可直接用 Outlook 打开的 .eml 文件，收件人留空，填写后即可发送',
        body: `
          <div class="mail-pick">
            <button type="button" class="mail-pick-card" data-eml="html">
              <span class="mail-pick-ico">文</span>
              <span class="mail-pick-main">
                <b>文字版</b>
                <span>周报正文为可选中文字 + 表格，仅在关键事件与数据图表处内嵌图片（推荐，便于转发与复制内容）。</span>
              </span>
            </button>
            <button type="button" class="mail-pick-card" data-eml="image">
              <span class="mail-pick-ico">图</span>
              <span class="mail-pick-main">
                <b>全图片版</b>
                <span>整份周报按板块渲染为多张图片嵌入正文，版式与网页完全一致，不受收件人邮件客户端字体影响。</span>
              </span>
            </button>
          </div>`,
        footer: `<button class="btn" data-x="close">取消</button>`,
        onMount(node, close) {
          node.querySelectorAll('[data-eml]').forEach((b) => {
            b.onclick = () => {
              const isImg = b.dataset.eml === 'image';
              close();
              exportAs('eml', isImg
                ? { mode: 'image', nameSuffix: '全图片版邮件', fileSuffix: '-邮件-全图片版' }
                : { nameSuffix: '文字版邮件', fileSuffix: '-邮件-文字版' });
            };
          });
        },
      });
    }

    root.querySelector('#rpe-back').onclick = () => { location.hash = '#/reports'; };
    root.querySelector('#rpe-save').onclick = async () => {
      try { await saveLayout(false); } catch (e) { U.toast(e.message, 'error'); }
    };
    root.querySelector('#rpe-pdf').onclick = () => exportAs('pdf');
    root.querySelector('#rpe-xlsx').onclick = () => exportAs('xlsx');
    root.querySelector('#rpe-png').onclick = () => exportAs('png');
    root.querySelector('#rpe-eml').onclick = openEmlPicker;
    if (!canDownload) {
      root.querySelector('#rpe-pdf').disabled = true;
      root.querySelector('#rpe-xlsx').disabled = true;
      root.querySelector('#rpe-png').disabled = true;
      root.querySelector('#rpe-eml').disabled = true;
      root.querySelector('#rpe-pdf').title = '仅超级管理员、管理员与项目管理员可导出';
    }
    root.querySelector('#rpe-reset').onclick = async () => {
      const ok = await U.confirmDialog({
        title: '恢复默认版式', message: '将恢复默认板块顺序、显示全部板块，并把文字恢复为周报生成时的内容。',
        confirmText: '恢复默认', danger: true,
      });
      if (!ok) return;
      layout = normalizeLayout(null, r);
      renderDoc();
      U.toast('已恢复默认版式，记得点保存');
    };

    renderDoc();
  }

  // ---------- 周报列表 ----------
  async function render(root, params) {
    if (params && params._seg && params._seg[1] === 'edit' && params._seg[2]) {
      return renderEditor(root, params._seg[2]);
    }
    const pid = App.state.projectId;
    const access = App.state.access || {};
    const canReport = !!access.canReport;
    const canDownload = !!access.canReportDownload;
    root.innerHTML = `<div class="page">
      <div class="page-head">
        <div class="ph-main"><div class="crumb">数据分析 · <b>${esc(App.state.project?.name || '')}</b></div><h1>项目周报</h1>
          <p>按北京时间自然周统计，自动汇总项目目标、关键事件、数据图表、关键风险与人员角色矩阵</p></div>
        <div class="ph-actions">
          ${canReport ? `<button class="btn btn-primary" id="gen-report">${icon('plus')}生成周报</button>` : ''}
        </div>
      </div>
      <div class="card">
        <div class="card-head"><h3>历史周报</h3><span class="ch-sub">点「导出周报」进入编辑页，可调整文字、板块顺序与取舍后导出 PDF / Excel / PNG 长图 / 邮件（.eml）</span></div>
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
            <div class="report-title">${esc(App.state.project.name)}周报 v${r.version}</div>
            <div class="report-meta">${esc(r.period_start)} ~ ${esc(r.period_end)} · 生成人 ${esc(r.generated_by_name || '—')} · ${fmtDateTime(r.generated_at)}</div>
          </div>
          <div class="report-actions">
            ${canReport || canDownload ? `<button class="btn btn-sm btn-primary" data-edit="${r.id}">${icon('edit')}导出周报</button>` : ''}
          </div>
        </div>`).join('') : U.emptyState('暂无历史周报', '点击右上角「生成周报」创建第一期周报', canReport ? '<button class="btn btn-primary btn-sm" id="empty-gen">生成周报</button>' : '', 'log');
        const eg = box.querySelector('#empty-gen');
        if (eg) eg.onclick = () => root.querySelector('#gen-report').click();
        box.querySelectorAll('[data-edit]').forEach((b) => {
          b.onclick = () => { location.hash = `#/reports/edit/${b.dataset.edit}`; };
        });
      } catch (e) {
        box.innerHTML = U.emptyState(canReport ? '暂无历史周报' : '没有查看周报的权限', canReport ? '点击右上角「生成周报」创建第一期周报' : '请联系项目管理员授予「生成周报」权限', '', 'log');
      }
    }

    const genBtn = root.querySelector('#gen-report');
    if (genBtn) genBtn.onclick = async () => {
      let def = { start: '', end: '' };
      try { def = await App.api.get(`/projects/${pid}/reports/default-period`); } catch { /* ignore */ }
      U.modal({
        title: '生成项目周报', wide: true, sub: '默认上一个完整自然周（北京时间）；生成后可进入编辑页调整版式再导出',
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
          <div class="field full"><label>一句话进展<span class="hint">选填，默认置于周报第二章</span></label><textarea class="textarea" id="r-summary" maxlength="1000" placeholder="一句话概括本周整体进展与关键结论"></textarea></div>
          <div class="field"><label>关键风险说明</label><textarea class="textarea" id="r-risks" maxlength="800" placeholder="列出当前主要风险与影响"></textarea></div>
          <div class="field"><label>下周工作安排</label><textarea class="textarea" id="r-next" maxlength="800" placeholder="列出下周重点安排"></textarea></div>
        </div>`,
        footer: `<button class="btn" data-x="close">取消</button>
          <button class="btn" data-x="preview">预览统计</button>
          <button class="btn" data-x="save">仅保存</button>
          <button class="btn btn-primary" data-x="save-edit">保存并进入编辑</button>`,
        onMount: (node, close) => {
          const start = node.querySelector('#r-start');
          const end = node.querySelector('#r-end');
          const saveBtn = node.querySelector('[data-x="save"]');
          const editBtn = node.querySelector('[data-x="save-edit"]');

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
              previewBox.className = 'report-preview';
              previewBox.innerHTML = previewHtml(res.report);
              mountPreview(previewBox, res.report);
            } catch (e) {
              previewBox.className = '';
              previewBox.innerHTML = `<div class="auth-alert">${esc(e.message)}</div>`;
            }
          };
          const save = async (enterEditor) => {
            const p = payload();
            if (!p.start || !p.end) return U.toast('请选择统计周期', 'error');
            saveBtn.disabled = true; editBtn.disabled = true;
            try {
              const res = await App.api.post(`/projects/${pid}/reports`, p);
              U.toast(`周报 v${res.version} 已保存`);
              close();
              await loadList();
              if (enterEditor) location.hash = `#/reports/edit/${res.id}`;
            } catch (e) {
              U.toast(e.message, 'error');
              saveBtn.disabled = false; editBtn.disabled = false;
            }
          };
          saveBtn.onclick = () => save(false);
          editBtn.onclick = () => save(true);
        },
      });
    };

    await loadList();
  }

  App.views = App.views || {};
  App.views.reports = render;
})();
