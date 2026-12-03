'use strict';
const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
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

// ---------- Excel 统一样式：微软雅黑 + 清雅蓝灰表头 ----------
const EXCEL_FONT = '微软雅黑';
const HEADER_FILL = 'FFE8EEF7'; // 淡蓝灰：比纯白有层次，又不像深蓝那么压人
const HEADER_TEXT = 'FF1F3A5F';
const TITLE_TEXT = 'FF1E293B';
const SUBTLE_TEXT = 'FF64748B';
const BORDER_STRONG = 'FFC9D6E6';
const BORDER_SOFT = 'FFE1E8F0';
const ZEBRA_FILL = 'FFF7F9FC';
const SECTION_FILL = 'FFF1F5FA';

// ExcelJS 对新行/单元格默认使用 Calibri，因此按表整体铺字体最稳，其余样式（加粗、字号、颜色）保留。
function applyFont(ws) {
  ws.eachRow((row) => {
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.font = { ...(cell.font || {}), name: EXCEL_FONT, family: 2 };
    });
  });
}

function headerCellStyle(cell) {
  cell.font = { name: EXCEL_FONT, bold: true, size: 11, color: { argb: HEADER_TEXT } };
  cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
  cell.border = {
    top: { style: 'thin', color: { argb: BORDER_STRONG } }, left: { style: 'thin', color: { argb: BORDER_STRONG } },
    bottom: { style: 'thin', color: { argb: BORDER_STRONG } }, right: { style: 'thin', color: { argb: BORDER_STRONG } },
  };
}

function bodyCellStyle(cell, zebra) {
  cell.font = { name: EXCEL_FONT, size: 10 };
  cell.alignment = { vertical: 'middle', wrapText: true };
  cell.border = {
    top: { style: 'thin', color: { argb: BORDER_SOFT } }, left: { style: 'thin', color: { argb: BORDER_SOFT } },
    bottom: { style: 'thin', color: { argb: BORDER_SOFT } }, right: { style: 'thin', color: { argb: BORDER_SOFT } },
  };
  if (zebra) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA_FILL } };
}

async function exportExcel(module, items, projectName, label) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CANN 项目管理平台';
  const ws = wb.addWorksheet(label.slice(0, 28), { views: [{ state: 'frozen', ySplit: 2 }] });
  const columns = exportColumns(module);
  ws.mergeCells(1, 1, 1, columns.length);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `${projectName} · ${label}导出（${fmtDateTime(nowISO())}）`;
  titleCell.font = { name: EXCEL_FONT, bold: true, size: 14, color: { argb: TITLE_TEXT } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  ws.getRow(1).height = 28;

  const header = ws.addRow(columns.map(([, name]) => name));
  header.height = 26;
  header.eachCell((cell) => headerCellStyle(cell));

  items.forEach((item, idx) => {
    const row = ws.addRow(rowValues(module, item, columns));
    row.height = 22;
    row.eachCell((cell) => bodyCellStyle(cell, idx % 2 === 1));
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
    pt.font = { name: EXCEL_FONT, bold: true, size: 13, color: { argb: TITLE_TEXT } };
    pt.alignment = { vertical: 'middle', horizontal: 'left' };
    ps.getRow(1).height = 26;
    const pHead = ps.addRow(['所属记录', '时间', '进展内容', '记录人', '记录人工号']);
    pHead.height = 24;
    pHead.eachCell((cell) => headerCellStyle(cell));
    progRows.forEach((r, idx) => {
      const row = ps.addRow(r);
      row.height = 20;
      row.eachCell((cell) => bodyCellStyle(cell, idx % 2 === 1));
    });
    [34, 18, 60, 12, 12].forEach((w, i) => { ps.getColumn(i + 1).width = w; });
    ps.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: 5 } };
  }

  for (const sheet of wb.worksheets) applyFont(sheet);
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

async function weeklyReportPdf(report) {
  const outDir = path.join(__dirname, '..', '..', 'data', 'reports');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `weekly-${report.project.id.slice(0, 8)}-${report.period.start}-${report.period.end}.pdf`);
  const html = reportHtml(report, report.project.name);
  try {
    return await renderPdfAsync(html, outPath);
  } catch (err) {
    // 偶尔出现的 weasyprint 瞬时失败（字体缓存、临时目录权限）重试一次
    console.warn('[pdf] 首次生成失败，重试：', err.message);
    return renderPdfAsync(html, outPath);
  }
}

// 异步版：不阻塞事件循环，避免生成 10 秒期间整个服务（含其它接口）无响应
function renderPdfAsync(html, outPath) {
  return new Promise((resolve, reject) => {
    const tmpDir = path.join(__dirname, '..', '..', 'data', 'tmp');
    fs.mkdirSync(tmpDir, { recursive: true });
    const htmlPath = path.join(tmpDir, `${uid()}.html`);
    fs.writeFileSync(htmlPath, html, 'utf8');
    const child = spawn('python3', ['-m', 'weasyprint', '-e', 'utf-8', htmlPath, outPath]);
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d.toString(); if (stderr.length > 20000) stderr = stderr.slice(-20000); });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 180000);
    child.on('error', (e) => {
      clearTimeout(timer);
      try { fs.unlinkSync(htmlPath); } catch { /* ignore */ }
      reject(new Error(`PDF 生成失败：${e.code === 'ENOENT' ? '服务器未找到 python3' : e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      try { fs.unlinkSync(htmlPath); } catch { /* ignore */ }
      if (code === 0) return resolve(outPath);
      let hint = stderr.split('\n').filter(Boolean).slice(-2).join(' | ') || `weasyprint 退出码 ${code}`;
      if (/No module named|ModuleNotFoundError/i.test(stderr)) hint = '未安装 weasyprint，请执行 sudo pip3 install weasyprint';
      else if (/fontconfig|font/i.test(stderr)) hint = '缺少中文字体，请执行 sudo apt-get install -y fonts-noto-cjk';
      const err = new Error(`PDF 生成失败：${hint}`);
      err.detail = stderr.slice(-2000);
      reject(err);
    });
  });
}

// 周报 Excel：所有事项装进「一张」工作表，用分节标题 + 表头 + 数据行串起来。
// 列宽按全局 10 列统一，保证各分节左右对齐，打印/筛选都好看。
const REPORT_COLS = [22, 46, 16, 12, 14, 14, 14, 14, 14, 14];

async function weeklyReportExcel(report) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'CANN 项目管理平台';
  const ws = wb.addWorksheet('项目周报', {
    views: [{ state: 'frozen', ySplit: 1, zoomScale: 100 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
  });
  REPORT_COLS.forEach((w, i) => { ws.getColumn(i + 1).width = w; });

  const blank = () => {
    const row = ws.addRow([]);
    row.height = 8;
    return row;
  };

  // 报表抬头
  const titleRow = ws.addRow([`${report.project.name} · 研发周报`]);
  ws.mergeCells(titleRow.number, 1, titleRow.number, 10);
  titleRow.height = 34;
  const titleCell = titleRow.getCell(1);
  titleCell.font = { name: EXCEL_FONT, bold: true, size: 16, color: { argb: TITLE_TEXT } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };

  const metaRow = ws.addRow([`项目编号：${report.project.code || '—'}    项目负责人：${report.project.owner_name || '—'}    统计周期：${report.period.start} ~ ${report.period.end}    生成时间：${fmtDateTime(report.generatedAt)}`]);
  ws.mergeCells(metaRow.number, 1, metaRow.number, 10);
  metaRow.height = 22;
  const metaCell = metaRow.getCell(1);
  metaCell.font = { name: EXCEL_FONT, size: 10, color: { argb: SUBTLE_TEXT } };
  metaCell.alignment = { vertical: 'middle', horizontal: 'left' };

  const section = (no, name, note) => {
    blank();
    const row = ws.addRow([`${no}、${name}`]);
    ws.mergeCells(row.number, 1, row.number, 10);
    row.height = 26;
    const cell = row.getCell(1);
    cell.font = { name: EXCEL_FONT, bold: true, size: 12, color: { argb: HEADER_TEXT } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SECTION_FILL } };
    cell.border = { left: { style: 'medium', color: { argb: 'FF9DB6D6' } } };
    if (note) {
      const noteRow = ws.addRow([note]);
      ws.mergeCells(noteRow.number, 1, noteRow.number, 10);
      noteRow.height = 20;
      const nc = noteRow.getCell(1);
      nc.font = { name: EXCEL_FONT, size: 10, color: { argb: SUBTLE_TEXT } };
      nc.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    }
  };

  const table = (headers, rows, emptyTip) => {
    const headRow = ws.addRow(headers);
    headRow.height = 24;
    headRow.eachCell((c) => headerCellStyle(c));
    if (!rows.length) {
      const row = ws.addRow([emptyTip || '本期无相关记录']);
      ws.mergeCells(row.number, 1, row.number, headers.length);
      row.height = 22;
      const c = row.getCell(1);
      c.font = { name: EXCEL_FONT, size: 10, italic: true, color: { argb: 'FF94A3B8' } };
      c.alignment = { vertical: 'middle', horizontal: 'left' };
      return;
    }
    rows.forEach((data, idx) => {
      const row = ws.addRow(data);
      row.height = 22;
      row.eachCell((c) => bodyCellStyle(c, idx % 2 === 1));
    });
  };

  const o = report.overall;
  // 一、总体情况：2 行 KPI 网格，比竖排更省版面
  section('一', '项目总体情况');
  const kpiHead = ws.addRow(['新增需求', '完成需求', '当前未完成', '新增事务', '关闭事务', '新增问题', '关闭问题', '完成回溯', '当前超期', '高风险问题']);
  kpiHead.height = 24;
  kpiHead.eachCell((c) => headerCellStyle(c));
  const kpiRow = ws.addRow([o.newReq, o.doneReq, o.unfinishedReq, o.newTxn, o.closedTxn, o.newIssue, o.closedIssue, o.doneImp, report.risks.overdueTotal, report.risks.highRisk]);
  kpiRow.height = 24;
  kpiRow.eachCell((c, i) => {
    bodyCellStyle(c, false);
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    c.font = { name: EXCEL_FONT, size: 12, bold: true, color: { argb: i >= 8 ? 'FFB4541E' : TITLE_TEXT } };
  });

  const { requirements: rq, transactions: tx, issues: is, improvements: im, trainings: tr, risks, workload, nextWeek, manual } = report;

  section('二', '需求进展', `本周新增 ${rq.newList.length} 项，状态变化 ${rq.changedCount} 项，新增进展 ${rq.progressCount} 条，交付 ${rq.delivered.length} 项，逾期 ${rq.overdue.length} 项。`);
  table(['需求概述', '优先级', '状态', '责任人', '计划交付'], rq.newList.map((i) => [i.title, i.priority, i.status, i.owner_name, fmtDate(i.plan_date)]));

  section('三', '事务进展', `本周新增 ${tx.newList.length} 项，进展更新 ${tx.progressCount} 条，关闭 ${tx.closed.length} 项，逾期 ${tx.overdue.length} 项。`);
  table(['事项概述', '优先级', '责任人', '计划完成'], tx.newList.map((i) => [i.title, i.priority, i.owner_name, fmtDate(i.plan_date)]));

  section('四', '问题处理', `新增现场问题 ${is.newField} 项，新增实验室问题 ${is.newLab} 项，关闭 ${is.closed} 项，当前高风险 ${is.highRisk.length} 项，挂起 ${is.suspended} 项，逾期 ${is.overdue.length} 项。`);
  table(['高风险问题', '责任人', '客户', '计划解决'], is.highRisk.map((i) => [i.title, i.owner_name, i.customer, fmtDate(i.plan_date)]));

  section('五', '回溯改进', `本周新增 ${im.newCount} 项，完成 ${im.doneCount} 项，未完成 ${im.unfinished} 项，逾期 ${im.overdue.length} 项。`);
  table(['改进事项', '责任人', '计划完成'], (im.unfinishedList || im.overdue || []).map((i) => [i.title, i.owner_name, fmtDate(i.plan_date)]),
    '本期无未完成的改进项');

  section('六', '培训情况');
  const trainRows = new Map();
  tr.completed.forEach((t) => trainRows.set(`${t.title}|${fmtDate(t.train_time)}`, [t.title, t.trainer_name, fmtDate(t.train_time), '已完成']));
  tr.planned.forEach((t) => {
    const key = `${t.title}|${fmtDate(t.train_time)}`;
    if (!trainRows.has(key)) trainRows.set(key, [t.title, t.trainer_name, fmtDate(t.train_time), t.status || '计划中']);
  });
  table(['培训主题', '培训人', '培训时间', '状态'], [...trainRows.values()]);

  section('七', '超期及风险情况', `当前超期任务 ${risks.overdueTotal} 项，高风险问题 ${risks.highRisk} 项。`);
  table(['模块', '事项', '责任人', '计划时间'], risks.items.map((i) => [i.module, i.title, i.owner, fmtDate(i.plan_date)]));

  section('八', '人员工作量');
  table(['人员', '本周新增', '本周完成', '当前未完成', '超期'], workload.map((w) => [w.name, w.weekNew, w.weekDone, w.unfinished, w.overdue]));

  section('九', '下周重点工作');
  table(['模块', '事项', '责任人', '计划时间'], [
    ...nextWeek.requirements.map((i) => ['需求', i.title, i.owner_name, fmtDate(i.plan_date)]),
    ...nextWeek.transactions.map((i) => ['事务', i.title, i.owner_name, fmtDate(i.plan_date)]),
    ...nextWeek.improvements.map((i) => ['回溯改进', i.title, i.owner_name, fmtDate(i.plan_date)]),
  ]);

  const manualBlock = (no, name, text) => {
    if (!text) return;
    section(no, name);
    const row = ws.addRow([text]);
    ws.mergeCells(row.number, 1, row.number, 10);
    row.height = Math.max(40, Math.min(180, Math.ceil(String(text).length / 52) * 20));
    const c = row.getCell(1);
    c.font = { name: EXCEL_FONT, size: 10.5 };
    c.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
    c.border = { left: { style: 'thin', color: { argb: BORDER_SOFT } }, right: { style: 'thin', color: { argb: BORDER_SOFT } }, top: { style: 'thin', color: { argb: BORDER_SOFT } }, bottom: { style: 'thin', color: { argb: BORDER_SOFT } } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ZEBRA_FILL } };
  };
  manualBlock('十', '本周总结', manual && manual.summary);
  manualBlock('十一', '当前风险', manual && manual.risks);
  manualBlock('十二', '下周重点工作安排', manual && manual.next);

  blank();
  const foot = ws.addRow(['本报告由 CANN 项目管理平台自动生成，统计数据来源于平台业务数据库，统计口径为北京时间自然周（周一至周日）。']);
  ws.mergeCells(foot.number, 1, foot.number, 10);
  foot.height = 20;
  const fc = foot.getCell(1);
  fc.font = { name: EXCEL_FONT, size: 9, color: { argb: 'FF94A3B8' } };
  fc.alignment = { vertical: 'middle', horizontal: 'left' };

  applyFont(ws);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { exportExcel, exportCsv, weeklyReportPdf, weeklyReportExcel, reportHtml, fmtDateTime, fmtDate };
