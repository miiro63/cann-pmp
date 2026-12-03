'use strict';
const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { db, nowISO, uid } = require('../db');
const { exportColumns } = require('./business');

function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  return `${bj.getUTCFullYear()}-${String(bj.getUTCMonth() + 1).padStart(2, '0')}-${String(bj.getUTCDate()).padStart(2, '0')} ${String(bj.getUTCHours()).padStart(2, '0')}:${String(bj.getUTCMinutes()).padStart(2, '0')}`;
}

function fmtDate(iso) {
  if (!iso) return '';
  return fmtDateTime(iso).slice(0, 10);
}

// 任何以 _date / _at / _time 结尾的字段都按北京时间格式化，避免新增字段时漏改。
const DATE_KEY = /(_date|_at|_time)$/;

function rowValues(module, item, columns) {
  return columns.map(([key]) => {
    if (key === 'category_label') return item.category === 'lab' ? '实验室问题' : '现场问题';
    const val = item[key];
    if (DATE_KEY.test(key)) return fmtDateTime(val);
    return val === null || val === undefined ? '' : val;
  });
}

// requirements / transactions 有独立的进展历史表，导出时作为第二张表附上。
const PROGRESS_TABLE = {
  requirements: { table: 'requirement_progress', fk: 'requirement_id' },
  transactions: { table: 'transaction_progress', fk: 'transaction_id' },
};

function progressSheetData(module, items) {
  const conf = PROGRESS_TABLE[module];
  if (!conf || !items.length) return null;
  const titleOf = new Map(items.map((i) => [i.id, i.title]));
  // 分段查询，避免记录数超过 SQLite 绑定变量上限（默认 999）
  const rows = [];
  for (let i = 0; i < items.length; i += 400) {
    const ids = items.slice(i, i + 400).map((it) => it.id);
    const ph = ids.map(() => '?').join(',');
    rows.push(...db.prepare(
      `SELECT ${conf.fk} AS record_id, content, user_name, user_emp_no, created_at
       FROM ${conf.table} WHERE ${conf.fk} IN (${ph}) ORDER BY created_at ASC`
    ).all(...ids));
  }
  if (!rows.length) return null;
  rows.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  return rows.map((r) => [titleOf.get(r.record_id) || '', fmtDateTime(r.created_at), r.content || '', r.user_name || '', r.user_emp_no || '']);
}

async function exportExcel(module, items, projectName, label) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CANN 项目管理平台';
  const ws = wb.addWorksheet(label.slice(0, 28), { views: [{ state: 'frozen', ySplit: 2 }] });
  const columns = exportColumns(module);
  ws.mergeCells(1, 1, 1, columns.length);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `${projectName} · ${label}导出（${fmtDateTime(nowISO())}）`;
  titleCell.font = { bold: true, size: 14, color: { argb: 'FF1E293B' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(1).height = 26;

  const header = ws.addRow(columns.map(([, name]) => name));
  header.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  header.alignment = { vertical: 'middle', horizontal: 'center' };
  header.height = 24;
  header.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
    cell.border = { top: { style: 'thin', color: { argb: 'FFCBD5E1' } }, left: { style: 'thin', color: { argb: 'FFCBD5E1' } }, bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } }, right: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
  });

  items.forEach((item, idx) => {
    const row = ws.addRow(rowValues(module, item, columns));
    row.height = 22;
    row.alignment = { vertical: 'middle', wrapText: true };
    row.eachCell((cell) => {
      cell.border = { top: { style: 'thin', color: { argb: 'FFE2E8F0' } }, left: { style: 'thin', color: { argb: 'FFE2E8F0' } }, bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } }, right: { style: 'thin', color: { argb: 'FFE2E8F0' } } };
      if (idx % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    });
  });

  columns.forEach(([key], i) => {
    const maxLen = Math.max(columns[i][1].length * 2, ...items.map((it) => String(it[key] ?? '').length));
    ws.getColumn(i + 1).width = Math.min(46, Math.max(10, maxLen + 2));
  });
  ws.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: columns.length } };

  // 进展历史作为独立工作表，保证「全量导出」也包含过程记录
  const progRows = progressSheetData(module, items);
  if (progRows) {
    const ps = wb.addWorksheet('进展记录', { views: [{ state: 'frozen', ySplit: 2 }] });
    ps.mergeCells(1, 1, 1, 5);
    const pt = ps.getCell(1, 1);
    pt.value = `${projectName} · ${label}进展记录（${progRows.length} 条）`;
    pt.font = { bold: true, size: 13, color: { argb: 'FF1E293B' } };
    ps.getRow(1).height = 24;
    const pHead = ps.addRow(['所属记录', '时间', '进展内容', '记录人', '记录人工号']);
    pHead.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    pHead.alignment = { vertical: 'middle', horizontal: 'center' };
    pHead.height = 22;
    pHead.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
      cell.border = { top: { style: 'thin', color: { argb: 'FFCBD5E1' } }, left: { style: 'thin', color: { argb: 'FFCBD5E1' } }, bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } }, right: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
    });
    progRows.forEach((r, idx) => {
      const row = ps.addRow(r);
      row.height = 20;
      row.alignment = { vertical: 'middle', wrapText: true };
      row.eachCell((cell) => {
        cell.border = { top: { style: 'thin', color: { argb: 'FFE2E8F0' } }, left: { style: 'thin', color: { argb: 'FFE2E8F0' } }, bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } }, right: { style: 'thin', color: { argb: 'FFE2E8F0' } } };
        if (idx % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      });
    });
    [34, 18, 60, 12, 12].forEach((w, i) => { ps.getColumn(i + 1).width = w; });
    ps.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: 5 } };
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

function exportCsv(module, items) {
  const columns = exportColumns(module);
  const esc = (v) => {
    const s = String(v === null || v === undefined ? '' : v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map(([, name]) => esc(name)).join(',')];
  for (const item of items) lines.push(rowValues(module, item, columns).map(esc).join(','));
  return '\uFEFF' + lines.join('\r\n');
}

function sectionTable(headers, rows) {
  if (!rows.length) return '<p class="empty">本期无相关记录</p>';
  const th = headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
  const body = rows.map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(String(c ?? ''))}</td>`).join('')}</tr>`).join('');
  return `<table><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>`;
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function reportHtml(report, projectName) {
  const r = report;
  const period = `${r.period.start} 至 ${r.period.end}`;
  const kpi = [
    ['新增需求', r.overall.newReq], ['完成需求', r.overall.doneReq], ['未完成需求', r.overall.unfinishedReq],
    ['新增事务', r.overall.newTxn], ['关闭事务', r.overall.closedTxn], ['新增问题', r.overall.newIssue],
    ['关闭问题', r.overall.closedIssue], ['完成回溯改进', r.overall.doneImp],
  ];
  const workloadRows = r.workload.map((w) => [w.name, w.weekNew, w.weekDone, w.unfinished, w.overdue]);
  const riskRows = r.risks.items.map((i) => [i.module, i.title, i.owner, fmtDate(i.plan_date)]);
  const nextRows = [...r.nextWeek.requirements.map((i) => ['需求', i.title, i.owner_name, fmtDate(i.plan_date)]),
    ...r.nextWeek.transactions.map((i) => ['事务', i.title, i.owner_name, fmtDate(i.plan_date)]),
    ...r.nextWeek.improvements.map((i) => ['回溯改进', i.title, i.owner_name, fmtDate(i.plan_date)])];
  const trainingRows = [...r.trainings.planned.map((t) => [t.title, t.trainer_name, fmtDate(t.train_time), t.status]),
    ...r.trainings.completed.map((t) => [t.title, t.trainer_name, fmtDate(t.train_time), '完成'])];

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 18mm 16mm 16mm 16mm; @bottom-center { content: "第 " counter(page) " / " counter(pages) " 页"; font-size: 9pt; color: #94a3b8; } }
    body { font-family: "Noto Sans CJK SC", "Noto Sans SC", sans-serif; color: #1e293b; font-size: 9.6pt; line-height: 1.6; }
    .brand { font-size: 8.5pt; letter-spacing: 2px; color: #1d4ed8; font-weight: 700; }
    h1 { font-size: 20pt; margin: 4px 0 2px; color: #0f172a; }
    .sub { color: #64748b; font-size: 9pt; margin-bottom: 14px; }
    .meta { display: flex; gap: 20px; font-size: 8.8pt; color: #475569; border-top: 2px solid #1d4ed8; border-bottom: 1px solid #e2e8f0; padding: 8px 0; margin-bottom: 16px; }
    h2 { font-size: 12pt; margin: 18px 0 8px; padding-left: 8px; border-left: 3px solid #1d4ed8; color: #0f172a; }
    .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 6px; }
    .kpi { border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; background: #f8fafc; }
    .kpi .v { font-size: 16pt; font-weight: 700; color: #1d4ed8; }
    .kpi .l { font-size: 8.5pt; color: #64748b; }
    table { width: 100%; border-collapse: collapse; margin: 6px 0 4px; font-size: 8.6pt; }
    th { background: #eff6ff; color: #1e3a8a; text-align: left; padding: 6px 8px; border: 1px solid #dbeafe; font-weight: 600; }
    td { padding: 5px 8px; border: 1px solid #e2e8f0; vertical-align: top; }
    tr:nth-child(even) td { background: #f8fafc; }
    .empty { color: #94a3b8; font-size: 8.6pt; margin: 4px 0 10px; }
    .manual { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; margin: 6px 0; white-space: pre-wrap; }
    .foot { margin-top: 18px; padding-top: 8px; border-top: 1px solid #e2e8f0; color: #94a3b8; font-size: 8pt; }
  </style></head><body>
    <div class="brand">CANN PROJECT MANAGEMENT PLATFORM</div>
    <h1>CANN 项目研发周报</h1>
    <div class="sub">${escapeHtml(projectName)} · 统计周期 ${period}（北京时间）</div>
    <div class="meta"><span>项目编号：${escapeHtml(r.project.code || '—')}</span><span>项目负责人：${escapeHtml(r.project.owner_name || '—')}</span><span>生成时间：${fmtDateTime(r.generatedAt)}</span></div>

    <h2>一、项目总体情况</h2>
    <div class="kpis">${kpi.map(([l, v]) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('')}</div>

    <h2>二、需求进展</h2>
    <p>本周新增需求 ${r.requirements.newList.length} 项，状态变化 ${r.requirements.changedCount} 项，新增进展 ${r.requirements.progressCount} 条，交付 ${r.requirements.delivered.length} 项，逾期 ${r.requirements.overdue.length} 项。</p>
    ${sectionTable(['需求概述', '优先级', '状态', '责任人', '计划交付'], r.requirements.newList.map((i) => [i.title, i.priority, i.status, i.owner_name, fmtDate(i.plan_date)]))}

    <h2>三、事务进展</h2>
    <p>本周新增事务 ${r.transactions.newList.length} 项，进展更新 ${r.transactions.progressCount} 条，关闭 ${r.transactions.closed.length} 项，逾期 ${r.transactions.overdue.length} 项。</p>
    ${sectionTable(['事项概述', '优先级', '责任人', '计划完成'], r.transactions.newList.map((i) => [i.title, i.priority, i.owner_name, fmtDate(i.plan_date)]))}

    <h2>四、问题处理</h2>
    <p>新增现场问题 ${r.issues.newField} 项，新增实验室问题 ${r.issues.newLab} 项，关闭 ${r.issues.closed} 项，当前高风险 ${r.issues.highRisk.length} 项，挂起 ${r.issues.suspended} 项，逾期 ${r.issues.overdue.length} 项。</p>
    ${sectionTable(['高风险问题', '责任人', '客户', '计划解决'], r.issues.highRisk.map((i) => [i.title, i.owner_name, i.customer, fmtDate(i.plan_date)]))}

    <h2>五、回溯改进</h2>
    <p>本周新增 ${r.improvements.newCount} 项，完成 ${r.improvements.doneCount} 项，未完成 ${r.improvements.unfinished} 项，逾期 ${r.improvements.overdue.length} 项。</p>

    <h2>六、培训情况</h2>
    ${sectionTable(['培训主题', '培训人', '培训时间', '状态'], trainingRows)}

    <h2>七、超期及风险情况</h2>
    <p>当前超期任务 ${r.risks.overdueTotal} 项，高风险问题 ${r.risks.highRisk} 项。</p>
    ${sectionTable(['模块', '事项', '责任人', '计划时间'], riskRows)}

    <h2>八、人员工作量</h2>
    ${sectionTable(['人员', '本周新增', '本周完成', '当前未完成', '超期'], workloadRows)}

    <h2>九、下周重点工作</h2>
    ${sectionTable(['模块', '事项', '责任人', '计划时间'], nextRows)}
    ${r.manual.summary ? `<h2>十、本周总结</h2><div class="manual">${escapeHtml(r.manual.summary)}</div>` : ''}
    ${r.manual.risks ? `<h2>十一、当前风险</h2><div class="manual">${escapeHtml(r.manual.risks)}</div>` : ''}
    ${r.manual.next ? `<h2>十二、下周重点工作安排</h2><div class="manual">${escapeHtml(r.manual.next)}</div>` : ''}
    <div class="foot">本报告由 CANN 项目管理平台自动生成，统计数据来源于平台业务数据库，统计口径为北京时间自然周（周一至周日）。</div>
  </body></html>`;
}

function renderPdf(html, outPath) {
  const tmpDir = path.join(__dirname, '..', '..', 'data', 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const htmlPath = path.join(tmpDir, `${uid()}.html`);
  fs.writeFileSync(htmlPath, html, 'utf8');
  const py = spawnSync('python3', ['-m', 'weasyprint', htmlPath, outPath], { encoding: 'utf8', timeout: 120000 });
  fs.unlinkSync(htmlPath);
  if (py.status !== 0) throw new Error(`PDF 生成失败：${py.stderr || py.error}`);
  return outPath;
}

function weeklyReportPdf(report) {
  const outDir = path.join(__dirname, '..', '..', 'data', 'reports');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `weekly-${report.project.id.slice(0, 8)}-${report.period.start}-${report.period.end}.pdf`);
  return renderPdf(reportHtml(report, report.project.name), outPath);
}

async function weeklyReportExcel(report) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CANN 项目管理平台';
  const overview = wb.addWorksheet('总体情况');
  overview.mergeCells('A1:F1');
  overview.getCell('A1').value = `${report.project.name} 项目周报（${report.period.start} ~ ${report.period.end}）`;
  overview.getCell('A1').font = { size: 15, bold: true, color: { argb: 'FF0F172A' } };
  overview.getCell('A2').value = `项目编号：${report.project.code || '—'}　负责人：${report.project.owner_name || '—'}　生成时间：${fmtDateTime(report.generatedAt)}`;
  overview.getCell('A2').font = { size: 10, color: { argb: 'FF64748B' } };

  const rows = [
    ['指标', '数值'], ['新增需求', report.overall.newReq], ['完成需求', report.overall.doneReq], ['当前未完成需求', report.overall.unfinishedReq],
    ['新增事务', report.overall.newTxn], ['关闭事务', report.overall.closedTxn], ['新增问题', report.overall.newIssue],
    ['关闭问题', report.overall.closedIssue], ['完成回溯改进', report.overall.doneImp],
    ['当前超期任务', report.risks.overdueTotal], ['高风险问题', report.risks.highRisk],
  ];
  overview.addRows([]);
  rows.forEach((row, i) => {
    const r = overview.addRow(row);
    if (i === 0) {
      r.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      r.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } }; });
    }
  });
  overview.getColumn(1).width = 24; overview.getColumn(2).width = 16;

  const sheet = (name, headers, data) => {
    const ws = wb.addWorksheet(name);
    const header = ws.addRow(headers);
    header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    header.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } }; });
    data.forEach((d) => ws.addRow(d));
    headers.forEach((h, i) => { ws.getColumn(i + 1).width = Math.max(14, h.length * 2 + 6); });
  };
  sheet('需求进展', ['需求概述', '优先级', '状态', '责任人', '计划交付'], report.requirements.newList.map((i) => [i.title, i.priority, i.status, i.owner_name, fmtDate(i.plan_date)]));
  sheet('事务进展', ['事项概述', '优先级', '责任人', '计划完成'], report.transactions.newList.map((i) => [i.title, i.priority, i.owner_name, fmtDate(i.plan_date)]));
  sheet('问题处理', ['高风险问题', '责任人', '客户', '计划解决'], report.issues.highRisk.map((i) => [i.title, i.owner_name, i.customer, fmtDate(i.plan_date)]));
  sheet('超期风险', ['模块', '事项', '责任人', '计划时间'], report.risks.items.map((i) => [i.module, i.title, i.owner, fmtDate(i.plan_date)]));
  sheet('人员工作量', ['人员', '本周新增', '本周完成', '当前未完成', '超期'], report.workload.map((w) => [w.name, w.weekNew, w.weekDone, w.unfinished, w.overdue]));

  const manual = wb.addWorksheet('总结与计划');
  manual.addRow(['本周总结', report.manual.summary || '']).getCell(1).font = { bold: true };
  manual.addRow(['当前风险', report.manual.risks || '']).getCell(1).font = { bold: true };
  manual.addRow(['下周重点工作', report.manual.next || '']).getCell(1).font = { bold: true };
  manual.getColumn(1).width = 18; manual.getColumn(2).width = 90;
  manual.eachRow((r) => { r.alignment = { vertical: 'top', wrapText: true }; });

  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { exportExcel, exportCsv, weeklyReportPdf, weeklyReportExcel, reportHtml, fmtDateTime, fmtDate };
