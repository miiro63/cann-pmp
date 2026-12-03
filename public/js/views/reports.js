(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon, fmtDateTime, fmtDate } = U;

  function previewHtml(r) {
    const o = r.overall;
    const table = (heads, rows) => rows.length
      ? `<table class="rp-table"><thead><tr>${heads.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`
      : '<div class="rp-note">本期无相关记录</div>';
    return `<div class="report-preview">
      <div class="flex" style="justify-content:space-between"><div><div class="tiny" style="letter-spacing:2px;color:#1d4ed8;font-weight:600">CANN PROJECT WEEKLY REPORT</div>
        <div style="font-size:18px;font-weight:650;margin-top:2px">${esc(r.project.name)} · 研发周报</div></div>
        <div class="tiny muted" style="text-align:right">周期：${esc(r.period.start)} ~ ${esc(r.period.end)}<br>生成：${fmtDateTime(r.generatedAt)}</div></div>
      <div class="divider"></div>
      <h4>一、项目总体情况</h4>
      <div class="rp-kpis">
        <div class="rp-kpi"><b>${o.newReq}</b><span>新增需求</span></div>
        <div class="rp-kpi"><b>${o.doneReq}</b><span>完成需求</span></div>
        <div class="rp-kpi"><b>${o.unfinishedReq}</b><span>未完成需求</span></div>
        <div class="rp-kpi"><b>${o.newTxn}</b><span>新增事务</span></div>
        <div class="rp-kpi"><b>${o.closedTxn}</b><span>关闭事务</span></div>
        <div class="rp-kpi"><b>${o.newIssue}</b><span>新增问题</span></div>
        <div class="rp-kpi"><b>${o.closedIssue}</b><span>关闭问题</span></div>
        <div class="rp-kpi"><b>${o.doneImp}</b><span>完成回溯改进</span></div>
      </div>
      <h4>二、需求进展</h4>
      <div class="rp-note">新增 ${r.requirements.newList.length} 项，状态变化 ${r.requirements.changedCount} 项，新增进展 ${r.requirements.progressCount} 条，交付 ${r.requirements.delivered.length} 项，逾期 ${r.requirements.overdue.length} 项。</div>
      ${table(['需求概述', '优先级', '状态', '责任人', '计划交付'], r.requirements.newList.map((i) => [i.title, i.priority, i.status, i.owner_name, fmtDate(i.plan_date)]))}
      <h4>三、事务进展</h4>
      <div class="rp-note">新增 ${r.transactions.newList.length} 项，进展 ${r.transactions.progressCount} 条，关闭 ${r.transactions.closed.length} 项，逾期 ${r.transactions.overdue.length} 项。</div>
      ${table(['事项概述', '优先级', '责任人', '计划完成'], r.transactions.newList.map((i) => [i.title, i.priority, i.owner_name, fmtDate(i.plan_date)]))}
      <h4>四、问题处理</h4>
      <div class="rp-note">新增现场问题 ${r.issues.newField} 项、实验室问题 ${r.issues.newLab} 项，关闭 ${r.issues.closed} 项，高风险 ${r.issues.highRisk.length} 项，挂起 ${r.issues.suspended} 项，逾期 ${r.issues.overdue.length} 项。</div>
      ${table(['高风险问题', '责任人', '客户', '计划解决'], r.issues.highRisk.map((i) => [i.title, i.owner_name, i.customer, fmtDate(i.plan_date)]))}
      <h4>五、回溯改进</h4>
      <div class="rp-note">新增 ${r.improvements.newCount} 项，完成 ${r.improvements.doneCount} 项，未完成 ${r.improvements.unfinished} 项，逾期 ${r.improvements.overdue.length} 项。</div>
      <h4>六、培训情况</h4>
      ${table(['培训主题', '培训人', '培训时间', '状态'], [...r.trainings.planned, ...r.trainings.completed].map((t) => [t.title, t.trainer_name, fmtDate(t.train_time), t.status]))}
      <h4>七、超期及风险情况</h4>
      <div class="rp-note">当前超期任务 ${r.risks.overdueTotal} 项，高风险问题 ${r.risks.highRisk} 项。</div>
      ${table(['模块', '事项', '责任人', '计划时间'], r.risks.items.map((i) => [i.module, i.title, i.owner, fmtDate(i.plan_date)]))}
      <h4>八、人员工作量</h4>
      ${table(['人员', '本周新增', '本周完成', '当前未完成', '超期'], r.workload.map((w) => [w.name, w.weekNew, w.weekDone, w.unfinished, w.overdue]))}
      <h4>九、下周重点工作</h4>
      ${table(['模块', '事项', '责任人', '计划时间'], [
        ...r.nextWeek.requirements.map((i) => ['需求', i.title, i.owner_name, fmtDate(i.plan_date)]),
        ...r.nextWeek.transactions.map((i) => ['事务', i.title, i.owner_name, fmtDate(i.plan_date)]),
        ...r.nextWeek.improvements.map((i) => ['回溯改进', i.title, i.owner_name, fmtDate(i.plan_date)]),
      ])}
      ${r.manual?.summary ? `<h4>十、本周总结</h4><div class="rp-manual">${esc(r.manual.summary)}</div>` : ''}
      ${r.manual?.risks ? `<h4>十一、当前风险</h4><div class="rp-manual">${esc(r.manual.risks)}</div>` : ''}
      ${r.manual?.next ? `<h4>十二、下周重点工作安排</h4><div class="rp-manual">${esc(r.manual.next)}</div>` : ''}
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
          <p>按北京时间自然周统计，自动汇总需求、事务、问题、回溯改进、风险与人员工作量</p></div>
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
          <div class="field full"><label>本周总结<span class="hint">选填，将写入周报</span></label><textarea class="textarea" id="r-summary" maxlength="1000" placeholder="概述本周整体进展与关键结论"></textarea></div>
          <div class="field"><label>当前风险</label><textarea class="textarea" id="r-risks" maxlength="800" placeholder="列出当前主要风险与影响"></textarea></div>
          <div class="field"><label>下周重点工作</label><textarea class="textarea" id="r-next" maxlength="800" placeholder="列出下周重点安排"></textarea></div>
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

  App.views = App.views || {};
  App.views.reports = render;
})();
