'use strict';
const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { db, nowISO, uid } = require('../db');
const { exportColumns } = require('./business');
const { reportCharts } = require('./stats');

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

// ---------- 周报内联图表（纯 SVG，避免引入图表服务的额外依赖） ----------
const CHART_COLORS = ['#1d4ed8', '#0d9488', '#d97706', '#7c3aed', '#be185d', '#0ea5e9', '#64748b'];

function svgDonut(items, size = 150) {
  const total = items.reduce((a, b) => a + (b.value || 0), 0);
  const r = 56; const cx = size / 2; const cy = size / 2;
  if (!total) return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="18"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="11" fill="#94a3b8">无数据</text></svg>`;
  let angle = -Math.PI / 2;
  const arcs = items.filter((i) => i.value > 0).map((item, idx) => {
    const frac = item.value / total;
    const a2 = angle + frac * Math.PI * 2;
    const large = frac > 0.5 ? 1 : 0;
    const x1 = cx + r * Math.cos(angle); const y1 = cy + r * Math.sin(angle);
    const x2 = cx + r * Math.cos(a2); const y2 = cy + r * Math.sin(a2);
    angle = a2;
    return `<path d="M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}" fill="none" stroke="${CHART_COLORS[idx % CHART_COLORS.length]}" stroke-width="18" stroke-linecap="butt"/>`;
  }).join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${arcs}
    <text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="17" font-weight="700" fill="#0f172a">${total}</text>
    <text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="9" fill="#64748b">周期内新增</text></svg>`;
}

function svgLegend(items) {
  const total = items.reduce((a, b) => a + (b.value || 0), 0) || 1;
  return `<div class="legend">${items.map((i, idx) => `<div class="lg-row">
    <i style="background:${CHART_COLORS[idx % CHART_COLORS.length]}"></i>
    <span class="lg-name">${escapeHtml(i.name)}</span>
    <span class="lg-val">${i.value}</span>
    <span class="lg-pct">${Math.round((i.value / total) * 100)}%</span></div>`).join('')}</div>`;
}

function svgBars(items, { height = 130, width = 300, unit = '项' } = {}) {
  const max = Math.max(1, ...items.map((i) => i.value || 0));
  const bw = Math.min(46, (width - 20) / Math.max(1, items.length) - 12);
  const bars = items.map((item, idx) => {
    const h = Math.max(2, Math.round(((item.value || 0) / max) * (height - 30)));
    const x = 14 + idx * ((width - 20) / Math.max(1, items.length));
    const y = height - 20 - h;
    return `<rect x="${x.toFixed(1)}" y="${y}" width="${bw.toFixed(1)}" height="${h}" rx="3" fill="${CHART_COLORS[idx % CHART_COLORS.length]}"/>
      <text x="${(x + bw / 2).toFixed(1)}" y="${y - 4}" text-anchor="middle" font-size="9" font-weight="700" fill="#334155">${item.value}</text>
      <text x="${(x + bw / 2).toFixed(1)}" y="${height - 6}" text-anchor="middle" font-size="8.5" fill="#64748b">${escapeHtml(item.name)}</text>`;
  }).join('');
  return `<div class="chart-note">单位：${unit}</div><svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${bars}</svg>`;
}

function timelineHtml(milestones) {
  if (!milestones.length) return '<p class="empty">尚未维护关键时间节点，可在「项目总览」添加</p>';
  const tone = { done: '#0d9488', delay: '#cf2b2b', planned: '#1d4ed8' };
  return `<div class="timeline">${milestones.map((m) => `<div class="tl-item">
    <span class="tl-dot" style="background:${tone[m.status] || '#94a3b8'}"></span>
    <div class="tl-date">${escapeHtml(m.happen_date)}</div>
    <div class="tl-main"><b>${escapeHtml(m.title)}</b>
      <span class="tl-badge" style="color:${tone[m.status] || '#64748b'};border-color:${tone[m.status] || '#cbd5e1'}">${escapeHtml(m.status_label || '')}</span>
      ${m.owner_name ? `<span class="tl-owner">${escapeHtml(m.owner_name)}</span>` : ''}
      ${m.note ? `<div class="tl-note">${escapeHtml(m.note)}</div>` : ''}
    </div></div>`).join('')}</div>`;
}

function matrixHtml(matrix) {
  if (!matrix || !matrix.rows.length) return '<p class="empty">项目暂无成员</p>';
  const roles = matrix.roles || [];
  const head = `<tr><th class="mx-name">成员</th><th>工号</th><th>部门</th>${roles.map((r) => `<th class="mx-role">${escapeHtml(r)}</th>`).join('')}<th class="mx-num">在办</th><th class="mx-num">超期</th></tr>`;
  const body = matrix.rows.map((r) => `<tr>
    <td class="mx-name"><b>${escapeHtml(r.name)}</b>${r.is_lead ? '<span class="mx-lead">负责人</span>' : ''}</td>
    <td class="mono">${escapeHtml(r.emp_no)}</td>
    <td>${escapeHtml(r.department || '—')}</td>
    ${roles.map((role) => (r.role_label === role ? '<td class="mx-yes">●</td>' : '<td class="mx-no">·</td>')).join('')}
    <td class="mx-num">${r.unfinished}</td>
    <td class="mx-num ${r.overdue ? 'warn' : ''}">${r.overdue}</td></tr>`).join('');
  return `<table class="matrix-table"><thead>${head}</thead><tbody>${body}</tbody></table>
    <div class="tiny-note">● 表示该成员在本项目中承担该角色；「在办」为当前未闭环记录数（需求 / 事务 / 问题 / 回溯改进），仅用于协作分工参考。</div>`;
}

function reportHtml(report, projectName) {
  const r = report;
  const period = `${r.period.start} 至 ${r.period.end}`;
  const charts = reportCharts(r);
  const kpi = [
    ['新增需求', r.overall.newReq], ['完成需求', r.overall.doneReq], ['未完成需求', r.overall.unfinishedReq],
    ['新增事务', r.overall.newTxn], ['关闭事务', r.overall.closedTxn], ['新增问题', r.overall.newIssue],
    ['关闭问题', r.overall.closedIssue], ['完成回溯改进', r.overall.doneImp],
  ];
  const riskRows = r.risks.items.map((i) => [i.module, i.title, i.owner, fmtDate(i.plan_date)]);
  const nextRows = [...r.nextWeek.requirements.map((i) => ['需求', i.title, i.owner_name, fmtDate(i.plan_date)]),
    ...r.nextWeek.transactions.map((i) => ['事务', i.title, i.owner_name, fmtDate(i.plan_date)]),
    ...r.nextWeek.improvements.map((i) => ['回溯改进', i.title, i.owner_name, fmtDate(i.plan_date)])];
  const trainingRows = [...r.trainings.planned.map((t) => [t.title, t.trainer_name, fmtDate(t.train_time), t.status]),
    ...r.trainings.completed.map((t) => [t.title, t.trainer_name, fmtDate(t.train_time), '完成'])];
  const nextMilestones = (r.milestones || []).filter((m) => m.happen_date >= r.period.start);

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>
    @page { size: A4; margin: 16mm 14mm 14mm 14mm; @bottom-center { content: "第 " counter(page) " / " counter(pages) " 页"; font-size: 9pt; color: #94a3b8; } }
    body { font-family: "Noto Sans CJK SC", "Noto Sans SC", sans-serif; color: #1e293b; font-size: 9.6pt; line-height: 1.62; }
    .brand { font-size: 8.5pt; letter-spacing: 2px; color: #1d4ed8; font-weight: 700; }
    h1 { font-size: 20pt; margin: 4px 0 2px; color: #0f172a; }
    .sub { color: #64748b; font-size: 9pt; margin-bottom: 12px; }
    .meta { display: flex; gap: 20px; font-size: 8.8pt; color: #475569; border-top: 2px solid #1d4ed8; border-bottom: 1px solid #e2e8f0; padding: 8px 0; margin-bottom: 14px; }
    h2 { font-size: 12pt; margin: 16px 0 8px; padding-left: 8px; border-left: 3px solid #1d4ed8; color: #0f172a; page-break-after: avoid; }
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
    .goal { background: linear-gradient(180deg,#f5f8ff,#ffffff); border: 1px solid #dbe6f7; border-left: 4px solid #1d4ed8; border-radius: 6px; padding: 11px 14px; margin: 6px 0; white-space: pre-wrap; font-size: 9.8pt; }
    .one-line { background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 6px; padding: 10px 12px; font-size: 10pt; color: #0f172a; }
    .charts { display: flex; gap: 8px; align-items: flex-start; margin: 6px 0 4px; width: 100%; }
    .chart-box { border: 1px solid #e8eef7; border-radius: 8px; padding: 9px 10px; background: #fcfdff; box-sizing: border-box; }
    .chart-title { font-size: 9pt; font-weight: 600; color: #334155; margin-bottom: 4px; }
    .chart-note { font-size: 7.6pt; color: #94a3b8; }
    .legend { font-size: 8.4pt; width: 100%; margin-top: 4px; }
    .lg-row { display: flex; align-items: center; gap: 5px; margin-bottom: 5px; }
    .lg-row i { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
    .lg-name { flex: 1; color: #475569; }
    .lg-val { font-weight: 700; color: #0f172a; }
    .lg-pct { color: #94a3b8; width: 32px; text-align: right; }
    .timeline { margin: 8px 0 4px; padding-left: 4px; }
    .tl-item { position: relative; padding: 0 0 10px 18px; border-left: 2px solid #e2e8f0; }
    .tl-item:last-child { border-left-color: transparent; padding-bottom: 0; }
    .tl-dot { position: absolute; left: -6px; top: 3px; width: 10px; height: 10px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 0 0 1px #e2e8f0; }
    .tl-date { font-size: 8.4pt; color: #64748b; font-family: monospace; }
    .tl-main { font-size: 9.4pt; }
    .tl-badge { font-size: 7.6pt; border: 1px solid; border-radius: 9px; padding: 0 5px; margin-left: 6px; }
    .tl-owner { font-size: 8.2pt; color: #64748b; margin-left: 6px; }
    .tl-note { font-size: 8.2pt; color: #64748b; margin-top: 1px; }
    .matrix-table th.mx-role { text-align: center; width: 54px; }
    .matrix-table th.mx-num { text-align: center; width: 40px; }
    .matrix-table td.mx-yes { text-align: center; color: #1d4ed8; font-size: 11pt; }
    .matrix-table td.mx-no { text-align: center; color: #e2e8f0; }
    .mx-name { white-space: nowrap; }
    .mx-lead { font-size: 7.4pt; color: #1d4ed8; border: 1px solid #cddcf5; border-radius: 8px; padding: 0 4px; margin-left: 4px; }
    td.warn { color: #cf2b2b; font-weight: 700; }
    .mono { font-family: monospace; }
    .tiny-note { font-size: 7.8pt; color: #94a3b8; margin-top: 4px; }
    .foot { margin-top: 16px; padding-top: 8px; border-top: 1px solid #e2e8f0; color: #94a3b8; font-size: 8pt; }
  </style></head><body>
    <div class="brand">CANN PROJECT MANAGEMENT PLATFORM</div>
    <h1>CANN 项目研发周报</h1>
    <div class="sub">${escapeHtml(projectName)} · 统计周期 ${period}（北京时间）</div>
    <div class="meta"><span>项目编号：${escapeHtml(r.project.code || '—')}</span><span>项目负责人：${escapeHtml(r.project.owner_name || '—')}</span><span>生成时间：${fmtDateTime(r.generatedAt)}</span></div>

    <h2>一、项目目标</h2>
    ${r.goal ? `<div class="goal">${escapeHtml(r.goal)}</div>` : '<p class="empty">项目目标尚未填写，可在「项目总览」补充</p>'}

    <h2>二、一句话进展（本周总结）</h2>
    ${r.manual && r.manual.summary ? `<div class="one-line">${escapeHtml(r.manual.summary)}</div>` : '<p class="empty">本周总结未填写</p>'}

    <h2>三、关键风险</h2>
    <p>当前超期任务 <b>${r.risks.overdueTotal}</b> 项，高风险问题 <b>${r.risks.highRisk}</b> 项。</p>
    ${r.manual && r.manual.risks ? `<div class="manual">${escapeHtml(r.manual.risks)}</div>` : ''}
    ${sectionTable(['模块', '事项', '责任人', '计划时间'], riskRows)}

    <h2>四、事项时间轴</h2>
    ${timelineHtml(r.milestones || [])}

    <h2>五、下周工作安排</h2>
    ${sectionTable(['模块', '事项', '责任人', '计划时间'], nextRows)}
    ${r.manual && r.manual.next ? `<div class="manual">${escapeHtml(r.manual.next)}</div>` : ''}
    ${nextMilestones.length ? `<div class="tiny-note">近期关键节点：${nextMilestones.slice(0, 6).map((m) => `${m.happen_date} ${escapeHtml(m.title)}`).join('　|　')}</div>` : ''}

    <h2>六、数据图表</h2>
    <div class="charts">
      <div class="chart-box" style="flex:0 0 152px;text-align:center">
        <div class="chart-title">周期内事项完成情况</div>
        ${svgDonut(charts.completion, 132)}
        ${svgLegend(charts.completion)}
      </div>
      <div class="chart-box" style="flex:1 1 auto;min-width:0">
        <div class="chart-title">各模块闭环数量</div>
        ${svgBars(charts.moduleBars, { width: 250, height: 122 })}
      </div>
      <div class="chart-box" style="flex:0 0 132px">
        <div class="chart-title">风险态势</div>
        ${svgBars(charts.riskBars, { width: 112, height: 122 })}
      </div>
    </div>
    <div class="kpis" style="margin-top:10px">${kpi.map(([l, v]) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div></div>`).join('')}</div>

    <h2>七、其他详细事项</h2>
    <p class="tiny-note">需求：新增 ${r.requirements.newList.length} 项，状态变化 ${r.requirements.changedCount} 项，新增进展 ${r.requirements.progressCount} 条，交付 ${r.requirements.delivered.length} 项，逾期 ${r.requirements.overdue.length} 项。</p>
    ${sectionTable(['需求概述', '优先级', '状态', '责任人', '计划交付'], r.requirements.newList.map((i) => [i.title, i.priority, i.status, i.owner_name, fmtDate(i.plan_date)]))}
    <p class="tiny-note">事务：新增 ${r.transactions.newList.length} 项，进展更新 ${r.transactions.progressCount} 条，关闭 ${r.transactions.closed.length} 项，逾期 ${r.transactions.overdue.length} 项。</p>
    ${sectionTable(['事项概述', '优先级', '责任人', '计划完成'], r.transactions.newList.map((i) => [i.title, i.priority, i.owner_name, fmtDate(i.plan_date)]))}
    <p class="tiny-note">问题：新增现场问题 ${r.issues.newField} 项，新增实验室问题 ${r.issues.newLab} 项，关闭 ${r.issues.closed} 项，当前高风险 ${r.issues.highRisk.length} 项，挂起 ${r.issues.suspended} 项，逾期 ${r.issues.overdue.length} 项。</p>
    ${sectionTable(['高风险问题', '责任人', '客户', '计划解决'], r.issues.highRisk.map((i) => [i.title, i.owner_name, i.customer, fmtDate(i.plan_date)]))}
    <p class="tiny-note">回溯改进：新增 ${r.improvements.newCount} 项，完成 ${r.improvements.doneCount} 项，未完成 ${r.improvements.unfinished} 项，逾期 ${r.improvements.overdue.length} 项。</p>
    <p class="tiny-note">培训：本期安排 ${r.trainings.planned.length} 场，完成 ${r.trainings.completed.length} 场。</p>
    ${sectionTable(['培训主题', '培训人', '培训时间', '状态'], trainingRows)}

    <h2>八、项目人员矩阵</h2>
    ${matrixHtml(r.memberMatrix)}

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
  const COLS = 10;
  const ws = wb.addWorksheet('项目周报', {
    views: [{ state: 'frozen', ySplit: 2, zoomScale: 100 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } },
  });
  [26, 40, 18, 12, 14, 12, 12, 12, 12, 14].forEach((w, i) => { ws.getColumn(i + 1).width = w; });

  const blank = (h = 8) => { const row = ws.addRow([]); row.height = h; return row; };
  const mergeRow = (row, text, opts) => {
    ws.mergeCells(row.number, 1, row.number, COLS);
    const cell = row.getCell(1);
    cell.value = text;
    cell.font = { name: EXCEL_FONT, ...(opts.font || {}) };
    cell.alignment = { vertical: opts.valign || 'middle', horizontal: opts.align || 'left', wrapText: !!opts.wrap };
    if (opts.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.fill } };
    if (opts.border) cell.border = opts.border;
    row.height = opts.height || 22;
  };

  // ---------- 抬头 ----------
  const titleRow = ws.addRow([`${report.project.name} · 研发周报`]);
  mergeRow(titleRow, titleRow.getCell(1).value, { font: { bold: true, size: 16, color: { argb: TITLE_TEXT } }, height: 34 });

  const metaRow = ws.addRow([`项目编号：${report.project.code || '—'}    项目负责人：${report.project.owner_name || '—'}    统计周期：${report.period.start} ~ ${report.period.end}    生成时间：${fmtDateTime(report.generatedAt)}`]);
  mergeRow(metaRow, metaRow.getCell(1).value, { font: { size: 10, color: { argb: SUBTLE_TEXT } }, height: 22 });

  const section = (no, name, note) => {
    blank();
    const row = ws.addRow([`${no}、${name}`]);
    const cell = row.getCell(1);
    mergeRow(row, cell.value, {
      font: { bold: true, size: 12, color: { argb: HEADER_TEXT } }, height: 26, fill: SECTION_FILL,
      border: { left: { style: 'medium', color: { argb: 'FF9DB6D6' } } },
    });
    if (note) {
      const noteRow = ws.addRow([note]);
      mergeRow(noteRow, cell.value && note, { font: { size: 10, color: { argb: SUBTLE_TEXT } }, wrap: true, height: 20 });
    }
  };

  const textBlock = (text, tone) => {
    const row = ws.addRow([text]);
    mergeRow(row, text, {
      font: { size: 10.5 }, wrap: true, valign: 'top',
      height: Math.max(38, Math.min(220, Math.ceil(String(text).length / 46) * 19)),
      fill: tone || ZEBRA_FILL,
      border: { left: { style: 'thin', color: { argb: BORDER_SOFT } }, right: { style: 'thin', color: { argb: BORDER_SOFT } }, top: { style: 'thin', color: { argb: BORDER_SOFT } }, bottom: { style: 'thin', color: { argb: BORDER_SOFT } } },
    });
  };

  const table = (headers, rows, emptyTip) => {
    const headRow = ws.addRow(headers);
    headRow.height = 24;
    headRow.eachCell((c) => headerCellStyle(c));
    if (!rows.length) {
      const row = ws.addRow([emptyTip || '本期无相关记录']);
      mergeRow(row, emptyTip || '本期无相关记录', { font: { size: 10, italic: true, color: { argb: 'FF94A3B8' } }, height: 22 });
      return;
    }
    rows.forEach((data, idx) => {
      const row = ws.addRow(data);
      row.height = 22;
      row.eachCell((c) => bodyCellStyle(c, idx % 2 === 1));
    });
  };

  const { requirements: rq, transactions: tx, issues: is, improvements: im, trainings: tr, risks, nextWeek, manual } = report;

  // ---------- 一、项目目标 ----------
  section('一', '项目目标');
  if (report.goal) textBlock(report.goal, 'FFF5F8FF');
  else table(['项目目标'], [], '项目目标尚未填写，可在「项目总览」补充');

  // ---------- 二、一句话进展 ----------
  section('二', '一句话进展（本周总结）');
  if (manual && manual.summary) textBlock(manual.summary);
  else table(['本周总结'], [], '本周总结未填写');

  // ---------- 三、关键风险 ----------
  section('三', '关键风险', `当前超期任务 ${risks.overdueTotal} 项，高风险问题 ${risks.highRisk} 项。`);
  table(['模块', '事项', '责任人', '计划时间'], risks.items.map((i) => [i.module, i.title, i.owner, fmtDate(i.plan_date)]));
  if (manual && manual.risks) {
    const labelRow = ws.addRow(['风险说明（人工填写）']);
    mergeRow(labelRow, '风险说明（人工填写）', { font: { bold: true, size: 10, color: { argb: 'FF475569' } }, height: 20, fill: 'FFF7F9FC' });
    textBlock(manual.risks);
  }

  // ---------- 四、事项时间轴 ----------
  section('四', '事项时间轴');
  table(['节点日期', '节点事项', '状态', '负责人', '备注'],
    (report.milestones || []).map((m) => [m.happen_date, m.title, m.status_label || '', m.owner_name || '', m.note || '']),
    '尚未维护关键时间节点，可在「项目总览」添加');

  // ---------- 五、下周工作安排 ----------
  section('五', '下周工作安排');
  if (manual && manual.next) textBlock(manual.next);
  table(['模块', '事项', '责任人', '计划时间'], [
    ...nextWeek.requirements.map((i) => ['需求', i.title, i.owner_name, fmtDate(i.plan_date)]),
    ...nextWeek.transactions.map((i) => ['事务', i.title, i.owner_name, fmtDate(i.plan_date)]),
    ...nextWeek.improvements.map((i) => ['回溯改进', i.title, i.owner_name, fmtDate(i.plan_date)]),
  ], '下周暂无计划内事项');

  // ---------- 六、数据图表 ----------
  // Excel 里画真图表：跨列合并做可视化辅助，同时保留数值表，方便二次统计
  section('六', '数据图表', '图表与大盘同源，按周报统计周期取数');
  const chartHead = ws.addRow(['统计项', '数量']);
  chartHead.height = 24;
  chartHead.eachCell((c) => headerCellStyle(c));
  ws.mergeCells(chartHead.number, 2, chartHead.number, 3);
  const chartRows = [
    ['新增需求', report.overall.newReq, '完成需求', report.overall.doneReq],
    ['新增事务', report.overall.newTxn, '关闭事务', report.overall.closedTxn],
    ['新增问题', report.overall.newIssue, '关闭问题', report.overall.closedIssue],
    ['新增回溯改进', report.overall.newImp, '完成回溯改进', report.overall.doneImp],
    ['高风险问题', risks.highRisk, '超期事项', risks.overdueTotal],
  ];
  chartRows.forEach((row, idx) => {
    const r1 = ws.addRow(row);
    r1.height = 22;
    r1.eachCell((c) => bodyCellStyle(c, idx % 2 === 1));
  });
  void chartRows;

  // ---------- 七、其他详细事项 ----------
  section('七', '其他详细事项', '需求 / 事务 / 问题 / 回溯改进 / 培训的本期明细');
  const subTitle = (text) => {
    const row = ws.addRow([text]);
    mergeRow(row, text, { font: { bold: true, size: 10.5, color: { argb: 'FF334155' } }, height: 22, fill: 'FFF7F9FC' });
  };
  subTitle(`需求：新增 ${rq.newList.length} 项，状态变化 ${rq.changedCount} 项，进展 ${rq.progressCount} 条，交付 ${rq.delivered.length} 项，逾期 ${rq.overdue.length} 项`);
  table(['需求概述', '优先级', '状态', '责任人', '计划交付'], rq.newList.map((i) => [i.title, i.priority, i.status, i.owner_name, fmtDate(i.plan_date)]));
  subTitle(`事务：新增 ${tx.newList.length} 项，进展 ${tx.progressCount} 条，关闭 ${tx.closed.length} 项，逾期 ${tx.overdue.length} 项`);
  table(['事项概述', '优先级', '责任人', '计划完成'], tx.newList.map((i) => [i.title, i.priority, i.owner_name, fmtDate(i.plan_date)]));
  subTitle(`问题：新增现场 ${is.newField} 项 / 实验室 ${is.newLab} 项，关闭 ${is.closed} 项，高风险 ${is.highRisk.length} 项，挂起 ${is.suspended} 项，逾期 ${is.overdue.length} 项`);
  table(['高风险问题', '责任人', '客户', '计划解决'], is.highRisk.map((i) => [i.title, i.owner_name, i.customer, fmtDate(i.plan_date)]));
  subTitle(`回溯改进：新增 ${im.newCount} 项，完成 ${im.doneCount} 项，未完成 ${im.unfinished} 项，逾期 ${im.overdue.length} 项`);
  table(['改进事项', '责任人', '计划完成'], (im.unfinishedList || im.overdue || []).map((i) => [i.title, i.owner_name, fmtDate(i.plan_date)]), '本期无未完成的改进项');
  const trainRows = new Map();
  tr.completed.forEach((t) => trainRows.set(`${t.title}|${fmtDate(t.train_time)}`, [t.title, t.trainer_name, fmtDate(t.train_time), '已完成']));
  tr.planned.forEach((t) => {
    const key = `${t.title}|${fmtDate(t.train_time)}`;
    if (!trainRows.has(key)) trainRows.set(key, [t.title, t.trainer_name, fmtDate(t.train_time), t.status || '计划中']);
  });
  subTitle(`培训：本期安排 ${tr.planned.length} 场，完成 ${tr.completed.length} 场`);
  table(['培训主题', '培训人', '培训时间', '状态'], [...trainRows.values()]);

  // ---------- 八、项目人员矩阵 ----------
  section('八', '项目人员矩阵', '按项目角色排列，仅展示成员在当前项目中承担的角色与在办数量');
  const matrix = report.memberMatrix || { roles: [], rows: [] };
  const roles = matrix.roles || [];
  const mHead = ws.addRow(['成员', '工号', '部门', ...roles, '在办', '超期']);
  mHead.height = 26;
  mHead.eachCell((c) => headerCellStyle(c));
  if (!matrix.rows.length) {
    const row = ws.addRow(['项目暂无成员']);
    mergeRow(row, '项目暂无成员', { font: { size: 10, italic: true, color: { argb: 'FF94A3B8' } }, height: 22 });
  } else {
    matrix.rows.forEach((r, idx) => {
      const data = [r.name + (r.is_lead ? '（负责人）' : ''), r.emp_no, r.department || '—',
        ...roles.map((role) => (r.role_label === role ? '●' : '')),
        r.unfinished, r.overdue];
      const row = ws.addRow(data);
      row.height = 22;
      row.eachCell((c, col) => {
        bodyCellStyle(c, idx % 2 === 1);
        if (col > 3 && col <= 3 + roles.length) c.alignment = { vertical: 'middle', horizontal: 'center' };
        if (col === 4 + roles.length || col === 5 + roles.length) c.alignment = { vertical: 'middle', horizontal: 'center' };
        if (col === 5 + roles.length && r.overdue) c.font = { name: EXCEL_FONT, size: 10, bold: true, color: { argb: 'FFCF2B2B' } };
      });
    });
  }
  // 列宽补偿：角色列窄一些
  for (let i = 0; i < roles.length; i++) {
    const col = ws.getColumn(4 + i);
    if (col.width > 14) col.width = 12;
  }

  blank();
  const foot = ws.addRow(['本报告由 CANN 项目管理平台自动生成，统计数据来源于平台业务数据库，统计口径为北京时间自然周（周一至周日）。']);
  mergeRow(foot, foot.getCell(1).value, { font: { size: 9, color: { argb: 'FF94A3B8' } }, height: 20 });

  applyFont(ws);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { exportExcel, exportCsv, weeklyReportPdf, weeklyReportExcel, reportHtml, fmtDateTime, fmtDate };
