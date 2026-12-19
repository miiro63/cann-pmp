'use strict';
const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { db, nowISO, uid } = require('../db');

/**
 * Python 解释器解析：项目依赖（weasyprint / pypdfium2 / pillow）可能只装在
 * pyenv / venv / conda 的 python3 里，系统 /usr/bin/python3 未必有。
 * 直接 spawn('python3') 会随 PATH 漂移（交互 shell 有 pyenv，systemd 启动就没有），
 * 所以这里按顺序探测，选第一个能 import 依赖的解释器，并缓存结果。
 */
let _pyCache = null;
function resolvePython() {
  if (_pyCache) return _pyCache;
  const { spawnSync } = require('child_process');
  const probe = 'import pypdfium2, PIL, weasyprint';
  const envPy = process.env.CANN_PYTHON || process.env.PYTHON;
  const candidates = [
    envPy,
    // pyenv 安装的版本：没有 shim 也能直接命中
    ...(function () {
      const list = [];
      try {
        const dir = path.join(process.env.HOME || '/root', '.pyenv', 'versions');
        for (const v of fs.readdirSync(dir)) list.push(path.join(dir, v, 'bin', 'python3'));
      } catch { /* ignore */ }
      return list;
    })(),
    path.join(process.env.HOME || '/root', '.pyenv', 'shims', 'python3'),
    '/usr/local/bin/python3',
    '/usr/bin/python3',
    'python3',
  ].filter(Boolean);
  const seen = new Set();
  for (const c of candidates) {
    if (seen.has(c)) continue;
    seen.add(c);
    try {
      const r = spawnSync(c, ['-c', probe], { encoding: 'utf8', timeout: 30000 });
      if (r.status === 0) { _pyCache = c; return c; }
    } catch { /* try next */ }
  }
  _pyCache = 'python3'; // 都探测失败：退回 PATH，让实际报错暴露缺依赖
  return _pyCache;
}
const { exportColumns } = require('./business');
const { reportCharts, REPORT_SECTION_TITLE, normalizeLayout } = require('./stats');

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

/** 标题用的短日期：2026-11-30 ~ 2026-12-06 → 11/30-12/06 */
function shortPeriod(start, end) {
  const p = (d) => { const m = String(d || '').match(/^\d{4}-(\d{2})-(\d{2})$/); return m ? `${m[1]}/${m[2]}` : String(d || ''); };
  return `${p(start)}-${p(end)}`;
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

/**
 * 负责人展示兜底：历史快照里可能残留用户 UUID（而不是姓名），
 * 直接印在周报上不可读，统一显示为占位符。
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function personName(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s || UUID_RE.test(s)) return '';
  return s;
}

// ---------- 周报内联图表（纯 SVG，避免引入图表服务的额外依赖） ----------
const CHART_COLORS = ['#1d4ed8', '#0d9488', '#d97706', '#7c3aed', '#be185d', '#0ea5e9', '#64748b'];

/** 人工风险说明与「一句话」是否重复（去掉空白与标点后比较） */
function dupRisk(report) {
  const norm = (v) => String(v || '').replace(/[\s。；;，,、.!！？?]/g, '');
  const manual = report.manual && report.manual.risks;
  if (!manual) return true;
  return norm(manual) === norm(report.riskSentence);
}

function svgDonut(items, size = 150) {
  const total = items.reduce((a, b) => a + (b.value || 0), 0);
  // 半径按画布自适应：环外径 = r + stroke/2 必须小于 size/2，否则会被 viewBox 裁掉
  const stroke = Math.max(10, Math.round(size * 0.12));
  const r = Math.round(size / 2 - stroke / 2 - 2);
  const cx = size / 2; const cy = size / 2;
  if (!total) return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#e2e8f0" stroke-width="${stroke}"/><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="11" fill="#94a3b8">无数据</text></svg>`;
  let angle = -Math.PI / 2;
  const arcs = items.filter((i) => i.value > 0).map((item, idx) => {
    const frac = item.value / total;
    const a2 = angle + frac * Math.PI * 2;
    const large = frac > 0.5 ? 1 : 0;
    const x1 = cx + r * Math.cos(angle); const y1 = cy + r * Math.sin(angle);
    const x2 = cx + r * Math.cos(a2); const y2 = cy + r * Math.sin(a2);
    angle = a2;
    return `<path d="M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}" fill="none" stroke="${CHART_COLORS[idx % CHART_COLORS.length]}" stroke-width="${stroke}" stroke-linecap="butt"/>`;
  }).join('');
  const numSize = Math.max(12, Math.round(size * 0.19));
  const labelSize = Math.max(7, Math.round(size * 0.085));
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${arcs}
    <text x="${cx}" y="${cy - 1}" text-anchor="middle" font-size="${numSize}" font-weight="700" fill="#0f172a">${total}</text>
    <text x="${cx}" y="${cy + numSize * 0.9}" text-anchor="middle" font-size="${labelSize}" fill="#64748b">周期内新增</text></svg>`;
}

function svgLegend(items) {
  const total = items.reduce((a, b) => a + (b.value || 0), 0) || 1;
  return `<div class="legend">${items.map((i, idx) => `<div class="lg-row">
    <i style="background:${CHART_COLORS[idx % CHART_COLORS.length]}"></i>
    <span class="lg-name">${escapeHtml(i.name)}</span>
    <span class="lg-val">${i.value}</span>
    <span class="lg-pct">${Math.round((i.value / total) * 100)}%</span></div>`).join('')}</div>`;
}

/** 折行：超过一行容量时均分成两行（8+1 这种断法很难看），再长则省略 */
function wrapTwo(text, per = 10) {
  const s = String(text || '');
  if (s.length <= per) return [s];
  const half = Math.ceil(s.length / 2);
  const head = s.slice(0, half);
  const tail = s.slice(half, half + per);
  return [head, s.length > half + per ? `${tail}…` : tail];
}

// 时间轴节点配色：完成=绿实心、进行中=蓝环带芯、高风险=红实心带叹号、延期=橙空心、计划中=灰蓝空心
const MS_TONE = { done: '#0f8f68', doing: '#1d4ed8', risk: '#cf2b2b', delay: '#d97706', planned: '#93a9c8' };
const FLAG_COLOR = '#e11d48';

/**
 * 多行横向箭头时间轴：一条轨道 = 一个关键子项目，线上等距排布节点，
 * 点上方为事件简述、下方为日期。等距而非按真实间隔，保证文字不重叠。
 *
 * @param {{ tracks?: any[], total?: number }} timeline
 * @param {{ width?: number }} [opts] 可用宽度（正文栏宽，默认 688）
 */
function svgTimeline(timeline, opts = {}) {
  const tracks = timeline?.tracks || [];
  if (!tracks.length) return '<p class="empty">尚未维护关键事件，可在「项目总览」按子项目添加</p>';
  // 版面宽度：时间轴 SVG 撑满正文栏（正文 1000px 时整条铺满，不再只用 688px 留半边空白）
  const W = opts.width || 688;
  const S = W / 688;       // 字号 / 圆点 / 间距按宽度等比放大
  const ROW = Math.round(72 * Math.max(1, S));   // 行高随字号放大，文字不挤
  const x0 = 134 * S;      // 左侧轨道名占的宽度
  // 右侧留出半个节点文字的宽度：最后一列文字以节点为居中锚点绘制，
  // 不留会让「8.2 版本正式发布」这类右端节点文字被裁掉
  const x1 = W - 9.6 * S * 5.5;   // 约 ≡ 5.5 个汉字宽（= 半行文字）
  const AXIS = 46;         // 轴线 y（相对行顶）
  const FS_NAME = 9.8 * S;
  const FS_NODE = 9.6 * S;
  const FS_DATE = 8.6 * S;

  /** 关键节点的小红旗：插在圆点正上方，旗杆底部顶到圆点，不压事件文字 */
  const flag = (cx) => `<g transform="translate(${cx.toFixed(1)}, ${AXIS - 12})">
      <line x1="0" y1="0" x2="0" y2="${7.4 * Math.min(1.6, Math.max(1, S))}" stroke="${FLAG_COLOR}" stroke-width="1.2" stroke-linecap="round"/>
      <path d="M 0.6 0.2 L ${8 * Math.min(1.6, Math.max(1, S))} ${2.4 * Math.min(1.6, Math.max(1, S))} L 0.6 ${4.6 * Math.min(1.6, Math.max(1, S))} Z" fill="${FLAG_COLOR}"/>
    </g>`;

  const blocks = tracks.map((t) => {
    const items = t.items || [];
    const n = items.length;
    const cxOf = (i) => (n <= 1 ? (x0 + x1) / 2 : x0 + (i * (x1 - x0)) / (n - 1));
    const label = wrapTwo(t.track, Math.max(6, Math.round(6 * S)));
    const head = label.map((line, i) => `<text x="0" y="${AXIS - 1 * S + i * 11.5 * S}" font-size="${FS_NAME.toFixed(1)}" fill="#334155" font-weight="600">${escapeHtml(line)}</text>`).join('');

    const nodes = items.map((m, i) => {
      const cx = cxOf(i);
      const tone = MS_TONE[m.status] || MS_TONE.planned;
      const lines = wrapTwo(m.title, Math.max(10, Math.round(10 * S)));
      const texts = lines.map((line, li) => `<text x="${cx.toFixed(1)}" y="${21 + li * 12 * S}" text-anchor="middle" font-size="${FS_NODE.toFixed(1)}" fill="#1e293b">${escapeHtml(line)}</text>`).join('');
      const cxFix = cx.toFixed(1);
      const r = 4.8 * Math.min(1.8, Math.max(1, S));
      let dot;
      if (m.status === 'done') {
        // 已完成：绿色实心
        dot = `<circle cx="${cxFix}" cy="${AXIS}" r="${r.toFixed(1)}" fill="${tone}" stroke="#fff" stroke-width="1.6"/>`;
      } else if (m.status === 'doing') {
        // 进行中：蓝色圆环 + 中心蓝芯，像「推进中」的同心圆
        dot = `<circle cx="${cxFix}" cy="${AXIS}" r="${r.toFixed(1)}" fill="#fff" stroke="${tone}" stroke-width="2.2"/>`
          + `<circle cx="${cxFix}" cy="${AXIS}" r="${(r * 0.4).toFixed(1)}" fill="${tone}"/>`;
      } else if (m.status === 'risk') {
        // 高风险：红色实心 + 白色感叹号
        dot = `<circle cx="${cxFix}" cy="${AXIS}" r="${(r * 1.08).toFixed(1)}" fill="${tone}" stroke="#fff" stroke-width="1.6"/>`
          + `<text x="${cxFix}" y="${AXIS + 2.6}" text-anchor="middle" font-size="7" font-weight="700" fill="#fff">!</text>`;
      } else if (m.status === 'delay') {
        // 已延期：浅橙底 + 加粗橙边
        dot = `<circle cx="${cxFix}" cy="${AXIS}" r="${r.toFixed(1)}" fill="#fef3e2" stroke="${tone}" stroke-width="2.4"/>`;
      } else {
        dot = `<circle cx="${cxFix}" cy="${AXIS}" r="${r.toFixed(1)}" fill="#fff" stroke="${tone}" stroke-width="2"/>`;
      }
      return `${texts}${dot}${m.is_key ? flag(cx) : ''}
        <text x="${cxFix}" y="${AXIS + 16}" text-anchor="middle" font-size="${FS_DATE.toFixed(1)}" fill="#64748b" font-family="monospace">${escapeHtml(String(m.happen_date).slice(5))}</text>`;
    }).join('');

    return `<div class="tl-row">
      <svg width="${Math.round(W)}" height="${ROW}" viewBox="0 0 ${Math.round(W)} ${ROW}" style="display:block">
      ${head}
      <line x1="${(126 * S).toFixed(1)}" y1="${AXIS}" x2="${x1}" y2="${AXIS}" stroke="#b9cbe4" stroke-width="3"/>
      <path d="M ${x1} ${AXIS - 5.5} L ${(x1 + 13 * S).toFixed(1)} ${AXIS} L ${x1} ${AXIS + 5.5} Z" fill="#b9cbe4"/>
      ${nodes}
    </svg></div>`;
  }).join('');

  return `<div class="timeline-rows">${blocks}</div>
    <div class="tl-legend" style="margin-top:4px">
      <span><i style="background:#0f8f68"></i>已完成</span>
      <span><i style="background:#fff;border:2px solid #1d4ed8;box-shadow:inset 0 0 0 2px #fff,inset 0 0 0 4px #1d4ed8"></i>进行中</span>
      <span><i style="background:#fff;border:2px solid #93a9c8"></i>计划中</span>
      <span><i style="background:#fef3e2;border:2.4px solid #d97706"></i>已延期</span>
      <span><i style="background:#cf2b2b;color:#fff;text-align:center;line-height:9px;font-size:7px;font-weight:700">!</i>高风险</span>
      <span><i style="background:${FLAG_COLOR};border-radius:1px;width:7px;height:7px"></i>关键节点（红旗）</span>
    </div>`;
}

function matrixHtml(matrix) {
  if (!matrix || !matrix.rows.length) return '<p class="empty">项目人员名册为空</p>';
  const roster = matrix.source === 'roster';
  const head = roster ? '项目人员' : '成员';
  const body = matrix.rows.map((r) => `<tr>
    <td class="mx-name"><b>${escapeHtml(r.name)}</b>${r.is_lead ? '<span class="mx-lead">负责人</span>' : ''}</td>
    <td class="mono">${escapeHtml(r.emp_no)}</td>
    <td>${escapeHtml(r.department || '—')}</td>
    <td>${r.role_label ? escapeHtml(r.role_label) : '<span class="mx-none">未分配</span>'}</td></tr>`).join('');
  return `<table class="matrix-table"><thead><tr><th class="mx-name">${head}</th><th>工号</th><th>部门</th><th>项目角色</th></tr></thead>
    <tbody>${body}</tbody></table>
    <div class="tiny-note">项目角色由项目管理员、管理员或超级管理员在「项目设置 · 项目人员名册」中维护，用于明确分工，不作为工作量考核依据。</div>`;
}

/** 模块概览卡：与大盘 KPI 卡同口径 */
function moduleCards(charts) {
  return `<div class="mod-cards">${charts.modules.map((m) => `<div class="mod-card">
    <div class="mod-top"><span class="mod-name">${escapeHtml(m.label)}</span><span class="mod-rate">完成率 ${m.completion}%</span></div>
    <div class="mod-num">${m.total}<small>项</small></div>
    <div class="mod-subs">${m.subs.map(([l, v]) => `<span>${escapeHtml(l)} <b>${v}</b></span>`).join('')}</div>
  </div>`).join('')}</div>`;
}

/** 告警卡：即将到期 / 已超期 / 高风险 / 挂起 */
function alertCards(charts) {
  const a = charts.alerts;
  const list = [
    ['即将到期', a.soon, `${charts.soonDays} 天内`, '#d97706'],
    ['已超期未闭环', a.overdue, '需尽快处理', '#cf2b2b'],
    ['高风险未关闭', a.highRisk, '问题列表', '#cf2b2b'],
    ['当前挂起事项', a.suspended, '等待决策', '#64748b'],
  ];
  return `<div class="alert-cards">${list.map(([label, num, note, tone]) => `<div class="alert-card-x">
    <div class="ac-num" style="color:${tone}">${num}</div>
    <div class="ac-label">${escapeHtml(label)}</div>
    <div class="ac-note">${escapeHtml(note)}</div>
  </div>`).join('')}</div>`;
}

/** 业务状态分布：按模块拆分的堆叠柱，替代原来的模块闭环对比 */
function svgStacked(statusChart, { width = 336, height = 156 } = {}) {
  const cats = statusChart.categories || [];
  const series = statusChart.series || [];
  if (!cats.length || !series.length) return '<p class="empty">暂无状态数据</p>';
  const totals = cats.map((_, ci) => series.reduce((a, s) => a + (s.values[ci] || 0), 0));
  const max = Math.max(1, ...totals);
  const baseY = height - 26;
  const plotH = baseY - 16;
  // 柱子按「首尾贴边、等距分布」排：第一根贴左、最后一根贴右，柱图整体正好铺满整列宽度，
  // 不会再因为「柱子在槽位里居中」而在左右各留一大块空白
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
      <text x="${(x + bw / 2).toFixed(1)}" y="${height - 8}" text-anchor="middle" font-size="8.2" fill="#64748b">${escapeHtml(cat)}</text>`;
  }).join('');

  return `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" style="display:block">${bars}</svg>`;
}

/** 风险等级分布：三条带底色的横条 */
function riskBars(dist) {
  const total = dist.reduce((a, b) => a + b.value, 0) || 1;
  if (!dist.length) return '<p class="empty">暂无问题风险数据</p>';
  const tone = { 高: '#cf2b2b', 中: '#d97706', 低: '#0d9488' };
  return `<div class="risk-bars">${dist.map((d) => `<div class="rb-row">
    <span class="rb-name">${escapeHtml(d.name)}风险</span>
    <span class="rb-track"><i style="width:${Math.round((d.value / total) * 100)}%;background:${tone[d.name] || '#64748b'}"></i></span>
    <span class="rb-val">${d.value}</span>
  </div>`).join('')}</div>`;
}

const CN_NO = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];

/** 状态条目：短名整体不折行；长名（如「需求分析与版本接纳」）在「与 / 和 / 及」之后强制折成两行，不会把词拆散
 *  长名占一个两行小块：色块 + 第一段 + 数字在第一行，第二段缩进到与第一段首字对齐（色块宽 + 间距），
 *  同一行后面的其它条目按顶部对齐，于是都落在第一行而不是被挤到第二行 */
function statusItem(i) {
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
  // 数字跟第一段走（放在上面一行），第二段只留文字
  const lines = parts.map((t, k) => `<span class="sl-np${k ? ' sl-l2' : ''}">${k === 0 ? sw : ''}${escapeHtml(t)}${k === 0 ? ` <em>${i.value}</em>` : ''}</span>`);
  return `<span class="sl-it${parts.length > 1 ? ' sl-multi' : ''}">${lines.join('')}</span>`;
}

/** 业务状态图例：一种业务一行，写明业务名与各状态数量（关键需求已合并口径） */
function statusLegend(statusChart) {
  const groups = (statusChart && statusChart.groups) || [];
  if (!groups.length) return '';
  return `<div class="sl-rows">${groups.map((g) => `<div class="sl-row">
      <b>${escapeHtml(g.label)}</b>
      <span class="sl-items">${g.items.map(statusItem).join('')}</span>
    </div>`).join('')}</div>`;
}

/** 数据图表板块正文：PDF、Excel 内嵌图、页面预览三处同源
 *  左右两卡用表格骨架，同一行的单元格天然等高，避免 weasyprint 的 flex 拉伸不生效导致两边底边参差
 *  @param {{ width?: number, height?: number, boxW?: number }} [opts]
 *         boxW = cb-main 单元格的可用内容宽度（用来算「图例放右侧」时左右各占多少）
 *         这个值必须按各载体实测出来的单元格内容宽传，不能用 CSS 名义值估：
 *         weasyprint 的 fixed 表格只认 col 的比例、SVG 又不会自己缩放，
 *         传大了 SVG 会压进图例列，传小了柱图右侧留白。
 *         实测值：A4 版面（PDF / 长图）405、712px 版面（Excel 内嵌图）404、1000px 版面（邮件图）692
 */
function chartsBody(charts, { width = 430, height = 176, boxW = 405 } = {}) {
  const sc = charts.statusChart || { groups: [], series: [] , categories: [] };
  // 图例从柱状图下方挪到右侧：柱状图吃掉腾出来的高度，整张卡片的高度保持不变
  // 图例列收窄到 25%，柱状图列占 75%；SVG 宽度严格按「列宽 - 2px」生成，
  // 画宽了会压进图例列（weasyprint 的 SVG 不会自己缩放）
  const legRatio = 0.25;
  // 图例列给一个最小像素宽度：窄版（PDF）里「需求分析与 / 开发中 / 已交付」三项要排进同一行
  const legendColW = Math.max(Math.round(boxW * legRatio), 172);
  const chartColW = Math.max(180, boxW - legendColW);     // 柱状图列宽（像素）
  const chartW = chartColW - 2;                            // SVG 严格按列宽画，画宽了会压进图例列
  // weasyprint 的 fixed 表格只认 col 的「比例」：像素值会被按 table 宽度等比放大，
  // 所以这里换算成百分比，保证图例列拿到上面算出的宽度
  const chartPct = ((chartColW / boxW) * 100).toFixed(3);
  const legendPct = (100 - Number(chartPct)).toFixed(3);
  const chartH = height + 120;   // 120：补回原「柱图 + 下方图例块」的总高，图例挪到右侧后整张卡片高度基本不变
  return `${moduleCards(charts)}
    ${alertCards(charts)}
    <table class="chart-2col"><tr>
      <td class="cb-main">
        <div class="chart-title">业务状态分布</div>
        <div class="chart-note">每种业务一行图例；关键需求的澄清 / 分析 / 评审 / 接纳合并为「需求分析与版本接纳」</div>
        <table class="chart-split narrow"><colgroup><col class="cs-col-chart" style="width:${chartPct}%"><col class="cs-col-legend" style="width:${legendPct}%"></colgroup><tr>
          <td class="cs-chart">${svgStacked(sc, { width: chartW, height: chartH })}</td>
          <td class="cs-legend">${statusLegend(charts.statusChart)}</td>
        </tr></table>
      </td>
      <td class="cb-gap"></td>
      <td class="cb-side">
        <div class="chart-title">优先级与风险分布</div>
        <div style="text-align:center">${svgDonut(charts.priority, 104)}</div>
        ${svgLegend(charts.priority)}
        <div class="chart-title" style="margin-top:6px">问题风险分布</div>
        ${riskBars(charts.riskDist)}
      </td>
    </tr></table>`;
}

// 周报正文样式：PDF、长图、Excel 内嵌图三处共用一份
const REPORT_CSS_BODY = `    body { font-family: "Noto Sans CJK SC", "Noto Sans SC", sans-serif; color: #1e293b; font-size: 11pt; line-height: 1.66; }
    .brand { font-size: 9pt; letter-spacing: 2px; color: #1d4ed8; font-weight: 700; text-align: center; }
    h1 { font-size: 19pt; margin: 6px 0 4px; color: #0f172a; text-align: center; line-height: 1.35; overflow-wrap: anywhere; }
    .sub { color: #64748b; font-size: 9pt; margin-bottom: 12px; }
    .meta { text-align: center; font-size: 10pt; color: #64748b; border-top: 2px solid #1d4ed8; border-bottom: 1px solid #e2e8f0; padding: 8px 0; margin-bottom: 18px; }
    .meta span { white-space: nowrap; }
    h2 { font-size: 14pt; margin: 0 0 10px; padding-left: 9px; border-left: 3px solid #1d4ed8; color: #0f172a; page-break-after: avoid; }
    table { width: 100%; border-collapse: collapse; margin: 6px 0 4px; font-size: 10pt; }
    th { background: #eff6ff; color: #1e3a8a; text-align: left; padding: 7px 9px; border: 1px solid #dbeafe; font-weight: 600; }
    td { padding: 6px 9px; border: 1px solid #e2e8f0; vertical-align: top; }
    tr:nth-child(even) td { background: #f8fafc; }
    .empty { color: #94a3b8; font-size: 10pt; margin: 4px 0 10px; }
    .manual { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; margin: 6px 0; white-space: pre-wrap; }
    .goal { background: linear-gradient(180deg,#f5f8ff,#ffffff); border: 1px solid #dbe6f7; border-left: 4px solid #1d4ed8; border-radius: 6px; padding: 11px 14px; margin: 6px 0; white-space: pre-wrap; font-size: 11pt; }
    .one-line { background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 6px; padding: 10px 12px; font-size: 11.5pt; color: #0f172a; }
    .risk-line { background: #fff7f7; border: 1px solid #f3d4d4; border-left: 4px solid #cf2b2b; border-radius: 6px; padding: 10px 13px; font-size: 11.5pt; color: #7f1d1d; font-weight: 600; }
    .risk-meta { font-size: 8.4pt; color: #94a3b8; margin-top: 4px; }
    .risk-list { list-style: none; margin: 7px 0 0; padding: 0; }
    .risk-list li { position: relative; padding: 2px 0 2px 15px; font-size: 9.6pt; color: #334155; line-height: 1.55; }
    .risk-list li::before {
      content: ''; position: absolute; left: 2px; top: 9px; width: 6px; height: 6px; border-radius: 50%; background: #d97706;
    }
    .risk-list li.high::before { background: #cf2b2b; }
    .risk-list li.risk::before { background: #cf2b2b; }
    .risk-list li.delay::before { background: #e11d48; }
    .risk-list .rk-meta { color: #94a3b8; font-size: 8.4pt; margin-left: 6px; }
    .sub-title { font-size: 11.5pt; font-weight: 700; color: #334155; margin: 12px 0 5px; padding-left: 7px; border-left: 3px solid #1d4ed8; line-height: 1.3; }
    .charts { display: flex; gap: 8px; align-items: flex-start; margin: 6px 0 4px; width: 100%; }
    .chart-box { border: 1px solid #e8eef7; border-radius: 8px; padding: 9px 10px; background: #fcfdff; box-sizing: border-box; display: flex; flex-direction: column; }
    .chart-title { font-size: 10pt; font-weight: 600; color: #334155; margin-bottom: 4px; }
    .chart-note { font-size: 8.6pt; color: #94a3b8; }
    .legend { font-size: 9.4pt; width: 100%; margin-top: 4px; }
    .lg-row { display: flex; align-items: center; gap: 5px; margin-bottom: 5px; }
    .lg-row i { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
    .lg-name { flex: 1; color: #475569; }
    .lg-val { font-weight: 700; color: #0f172a; }
    .lg-pct { color: #94a3b8; width: 38px; text-align: right; }
    .mod-cards { display: flex; gap: 6px; width: 100%; }
    .mod-card { flex: 1 1 0; min-width: 0; border: 1px solid #e8eef7; border-radius: 7px; padding: 8px 9px; background: #fcfdff; box-sizing: border-box; }
    .mod-top { display: flex; justify-content: space-between; align-items: baseline; }
    .mod-name { font-size: 9.6pt; color: #475569; font-weight: 600; }
    .mod-rate { font-size: 8.4pt; color: #94a3b8; }
    .mod-num { font-size: 19pt; font-weight: 700; color: #0f172a; line-height: 1.2; }
    .mod-num small { font-size: 8.6pt; color: #94a3b8; font-weight: 400; margin-left: 2px; }
    .mod-subs { display: flex; gap: 7px; font-size: 8.4pt; color: #64748b; margin-top: 2px; }
    .mod-subs b { color: #1d4ed8; }
    .alert-cards { display: flex; gap: 6px; width: 100%; margin-top: 6px; }
    .alert-card-x { flex: 1 1 0; min-width: 0; border: 1px solid #e8eef7; border-radius: 7px; padding: 7px 9px; background: #fff; box-sizing: border-box; }
    .ac-num { font-size: 17pt; font-weight: 700; line-height: 1.15; }
    .ac-label { font-size: 9.2pt; color: #475569; }
    .ac-note { font-size: 8.2pt; color: #94a3b8; }
    /* 两卡用表格骨架：同一行单元格天然等高，左右底边对齐；td 上直接画卡片边框 */
    .chart-2col { width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; margin: 8px 0 2px; }
    .chart-2col td { padding: 9px 10px; border: 1px solid #e8eef7; background: #fcfdff; vertical-align: top; }
    .chart-2col tr:nth-child(even) td { background: #fcfdff; }
    .chart-2col td.cb-main { border-radius: 8px; }
    .chart-2col td.cb-side { width: 214px; border-radius: 8px; }
    .chart-2col td.cb-gap { width: 8px; padding: 0; border: 0; background: transparent; }
    /* 业务状态分布：柱图在左、图例在右（图例原来在柱图下方，占了整块高度） */
    .chart-2col .chart-split { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 2px 0 0; }
    .chart-2col .chart-split td { padding: 0; border: 0; background: transparent; vertical-align: middle; }
    /* fixed 布局下首列没有 col 宽度，weasyprint 会把它撑成「内容宽」，导致图例列没被收窄 → 用 colgroup 钉死两列 */
    /* 列宽（百分比，两列合计 100%）：柱状图占 73%，图例收窄到 27%（长文字自动换行） */
    .chart-2col .chart-split col.cs-col-chart { width: 75%; }
    .chart-2col .chart-split col.cs-col-legend { width: 25%; }
    .chart-2col .chart-split td.cs-legend { padding-left: 8px; }
    .chart-2col .chart-split .sl-rows { margin-top: 0; border-top: 0; padding-top: 0; }
    /* 图例列较窄：字号小一档，业务名独占一行，状态条目按列宽自然折行 */
    .chart-2col .chart-split .sl-row { font-size: 7.4pt; line-height: 1.45; }
    /* 更窄的图例列（宽版邮件/Excel）再小半档 */
    .chart-2col .chart-split.narrow .sl-row { font-size: 6.6pt; line-height: 1.45; }
    .chart-2col .chart-split .sl-row > b { display: block; width: auto; }
    .chart-2col .chart-split .sl-items { display: inline; }
    /* 图例条目按「行内文字」排，长名称（如「需求分析与版本接纳」）随列宽在字间断行，不会整条被挤到下一行 */
    /* 条目按「两行小块」排：.sl-it 是 inline-block + 顶部对齐，长名的第二行只影响块内，
       后面的条目仍贴着第一行的顶部 → 「开发中 / 已交付」与「需求分析与」的第一行对齐 */
    .chart-2col .chart-split .sl-items .sl-it { display: inline-block; vertical-align: top; white-space: nowrap; margin-right: 2px; }
    .chart-2col .chart-split .sl-items .sl-np { display: block; white-space: nowrap; margin-right: 0; }
    /* 长名第二行缩进一个色块的宽度（7px + 2px 间距），首字与第一行首字对齐 */
    .chart-2col .chart-split .sl-items .sl-np.sl-l2 { padding-left: 9px; }
    .chart-2col .chart-split .sl-items span i { margin-right: 2px; vertical-align: -1px; }
    .stack-legend { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 8.2pt; color: #64748b; margin-top: 2px; }
    .stack-legend i { width: 7px; height: 7px; border-radius: 2px; display: inline-block; margin-right: 3px; }
    .risk-bars { font-size: 9.2pt; }
    .rb-row { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
    .rb-name { width: 50px; color: #475569; }
    .rb-track { flex: 1; height: 8px; background: #eef2f8; border-radius: 4px; overflow: hidden; }
    .rb-track i { display: block; height: 8px; border-radius: 4px; }
    .rb-val { width: 24px; text-align: right; font-weight: 700; color: #0f172a; }
    .timeline-rows { margin: 4px 0 0; }
    .tl-row { break-inside: avoid; page-break-inside: avoid; }
    .tl-legend { display: flex; gap: 14px; font-size: 8.8pt; color: #64748b; margin-top: 2px; }
    .tl-legend i { width: 9px; height: 9px; border-radius: 50%; display: inline-block; margin-right: 4px; vertical-align: -1px; }
    .matrix-table th.mx-name { width: 22%; }
    .mx-name { white-space: nowrap; }
    .mx-lead { font-size: 8.4pt; color: #1d4ed8; border: 1px solid #cddcf5; border-radius: 8px; padding: 0 4px; margin-left: 4px; }
    .mx-none { color: #cbd5e1; }
    td.warn { color: #cf2b2b; font-weight: 700; }
    .mono { font-family: monospace; }
    .tiny-note { font-size: 9pt; color: #94a3b8; margin-top: 4px; }
    .sec { break-inside: auto; }
    .sec + .sec { margin-top: 26px; }
    .sec-charts { break-inside: avoid; page-break-inside: avoid; }
    .sec-risks { break-inside: avoid; page-break-inside: avoid; }
    .foot { margin-top: 20px; padding-top: 8px; border-top: 1px solid #e2e8f0; color: #94a3b8; font-size: 9pt; }
    .sl-rows { margin-top: 8px; border-top: 1px dashed #e5ebf5; padding-top: 6px; }
    /* 用行内流而不是 flex：weasyprint 的 flex 收缩计算会让图例提前折行 */
    .sl-row { display: block; font-size: 8.8pt; color: #475569; line-height: 1.7; }
    .sl-row > b { display: inline-block; width: 60px; font-weight: 600; color: #334155; }
    .sl-items { display: inline; }
    .sl-items span { display: inline-block; white-space: nowrap; margin-right: 9px; }
    .sl-items i { width: 7px; height: 7px; border-radius: 2px; display: inline-block; margin-right: 3px; vertical-align: 1px; }
    .sl-items em { font-style: normal; font-weight: 700; color: #0f172a; }
`;

const PAGE_PDF = '@page { size: A4; margin: 16mm 14mm 14mm 14mm; @bottom-center { content: "第 " counter(page) " / " counter(pages) " 页"; font-size: 9pt; color: #94a3b8; } }';
// 长图模式：一张很高的页面排完再裁剪，不出现分页与页码
const PAGE_PNG = '@page { size: 210mm 2000mm; margin: 16mm 14mm 14mm 14mm; }';

function reportCss(png) {
  return `${png ? PAGE_PNG : PAGE_PDF}\n${REPORT_CSS_BODY}`;
}

// 邮件正文里的图：显示宽度随正文栏（约 988px），图内字号特意缩小一档，
// 这样字不压过 14pt 的板块标题，但图的版面大小不受影响
const MAIL_FIG_W = 1000;
// 邮件正文里的图（显示宽 640px）字号：比正文小一号，绝不压过小标题（正文 11pt / 小标题 14pt）
const MAIL_FIG_CSS = `.mod-num { font-size: 12pt; } .ac-num { font-size: 11pt; } .chart-title { font-size: 8pt; }
    .mod-name, .ac-label, .chart-note, .legend, .risk-bars, .tl-legend, .stack-legend, .sl-row { font-size: 7.6pt; }
    .mod-rate, .mod-subs, .ac-note, .mod-num small { font-size: 6.8pt; }
    .lg-pct { width: 30px; }`;

// 图片版邮件用的宽度：与文字版正文同宽（MAIL_CSS 的 body 宽度 1000px），
// 且邮件里图片按 1:1 显示（max-width:1000px），这样图内字号与文字版逐项一致，
// 不会再因 712px 版式被放大到 ~1480px 显示而显得字号翻倍。
const IMG_SEG_W = 1000;

/** 单独渲染一段正文（Excel 内嵌图表 / 邮件正文用），宽 700px 便于贴近 PDF 的横向比例 */
function fragmentHtml(body, { width = 700, height = 4000, small = false } = {}) {
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>
    @page { size: ${width}px ${height}px; margin: 0; }
    html, body { margin: 0; background: #fff; }
    body { padding: 10px; }
    ${REPORT_CSS_BODY}
    ${small ? MAIL_FIG_CSS : ''}
  </style></head><body>${body}</body></html>`;
}

function reportHtml(report, projectName, opts = {}) {
  const png = opts.mode === 'png';
  const mi = opts.mailImgs || null; // 邮件正文：Outlook 不渲染 SVG，图表改由 CID 内嵌图片承担
  const tlW = opts.timelineWidth || 0; // 时间轴 SVG 可用宽度（0 = 用默认 688，PDF/PNG 版式不变）
  const mailFig = (cid) => `<div class="mail-fig"><img src="cid:${cid}" alt="" style="display:block;width:100%;max-width:100%;height:auto;border:0"></div>`;
  const r = report;
  const period = `${r.period.start} 至 ${r.period.end}`;
  const charts = r.charts || reportCharts(r);
  const riskSum = r.risks.summary || { items: [], total: 0, rest: 0 };
  const riskRows = r.risks.items.map((i) => [i.module, i.title, personName(i.owner), fmtDate(i.plan_date)]);
  const nextRows = [...r.nextWeek.requirements.map((i) => ['需求', i.title, personName(i.owner_name), fmtDate(i.plan_date)]),
    ...r.nextWeek.transactions.map((i) => ['事务', i.title, personName(i.owner_name), fmtDate(i.plan_date)]),
    ...r.nextWeek.improvements.map((i) => ['回溯改进', i.title, personName(i.owner_name), fmtDate(i.plan_date)])];
  const trainingRows = [...r.trainings.planned.map((t) => [t.title, t.trainer_name, fmtDate(t.train_time), t.status]),
    ...r.trainings.completed.map((t) => [t.title, t.trainer_name, fmtDate(t.train_time), '完成'])];
  const nextMilestones = (r.milestones || []).filter((m) => m.happen_date >= r.period.start);

  // 板块顺序 / 隐藏项由编辑页保存的 layout 决定，缺省时用默认顺序
  const layout = normalizeLayout(r.layout, r);
  const bodyOf = {
    goal: () => (r.goal ? `<div class="goal">${escapeHtml(r.goal)}</div>` : '<p class="empty">项目目标尚未填写，可在「项目总览」补充</p>'),
    summary: () => (r.manual && r.manual.summary ? `<div class="one-line">${escapeHtml(r.manual.summary)}</div>` : '<p class="empty">本周总结未填写</p>'),
    timeline: () => (mi && mi.timeline ? mailFig(mi.timeline) : svgTimeline(r.timeline || { tracks: [], total: 0 }, tlW ? { width: tlW } : {})),
    charts: () => (mi && mi.charts ? mailFig(mi.charts) : chartsBody(charts, { boxW: 405 })),
    // 关键风险只保留一句话概述，完整清单在「其他详细事项 · 风险明细」
    risks: () => `<div class="risk-line">${escapeHtml(r.riskSentence || '本期无超期事项与未闭环高风险问题，整体风险可控。')}</div>`,
    details: () => `
    <div class="sub-title">风险明细（超期事项与未闭环高风险问题，共 ${r.risks.items.length} 项）</div>
    ${sectionTable(['模块', '事项', '责任人', '计划时间'], riskRows)}
    <p class="tiny-note">需求：新增 ${r.requirements.newList.length} 项，状态变化 ${r.requirements.changedCount} 项，新增进展 ${r.requirements.progressCount} 条，交付 ${r.requirements.delivered.length} 项，逾期 ${r.requirements.overdue.length} 项。</p>
    ${sectionTable(['需求概述', '优先级', '状态', '责任人', '计划交付', '实际交付', '落地版本'], r.requirements.newList.map((i) => [i.title, i.priority, i.status, personName(i.owner_name), fmtDate(i.plan_date), fmtDate(i.actual_date), i.landing_version || '']))}
    <p class="tiny-note">事务：新增 ${r.transactions.newList.length} 项，进展更新 ${r.transactions.progressCount} 条，关闭 ${r.transactions.closed.length} 项，逾期 ${r.transactions.overdue.length} 项。</p>
    ${sectionTable(['事项概述', '优先级', '责任人', '计划完成'], r.transactions.newList.map((i) => [i.title, i.priority, personName(i.owner_name), fmtDate(i.plan_date)]))}
    <p class="tiny-note">问题：新增现场问题 ${r.issues.newField} 项，新增实验室问题 ${r.issues.newLab} 项，关闭 ${r.issues.closed} 项，当前高风险 ${r.issues.highRisk.length} 项，挂起 ${r.issues.suspended} 项，逾期 ${r.issues.overdue.length} 项。</p>
    ${sectionTable(['高风险问题', '责任人', '客户', '计划解决'], r.issues.highRisk.map((i) => [i.title, personName(i.owner_name), i.customer, fmtDate(i.plan_date)]))}
    <p class="tiny-note">回溯改进：新增 ${r.improvements.newCount} 项，完成 ${r.improvements.doneCount} 项，未完成 ${r.improvements.unfinished} 项，逾期 ${r.improvements.overdue.length} 项。</p>
    <p class="tiny-note">培训：本期安排 ${r.trainings.planned.length} 场，完成 ${r.trainings.completed.length} 场。</p>
    ${sectionTable(['培训主题', '培训人', '培训时间', '状态'], trainingRows)}`,
    next: () => `
    ${sectionTable(['模块', '事项', '责任人', '计划时间'], nextRows)}
    ${r.manual && r.manual.next ? `<div class="manual">${escapeHtml(r.manual.next)}</div>` : ''}
    ${nextMilestones.length ? `<div class="tiny-note">近期关键节点：${nextMilestones.slice(0, 6).map((m) => `${m.happen_date} ${escapeHtml(m.title)}`).join('　|　')}</div>` : ''}`,
    matrix: () => matrixHtml(r.memberMatrix),
  };
  const visible = layout.order.filter((k) => bodyOf[k] && !layout.hidden.includes(k));
  // 每个板块包一层，便于整块换页；图表区整块不拆页，避免标题与图分居两页
  const content = visible
    .map((k, i) => `<section class="sec sec-${k}"><h2>${CN_NO[i] || i + 1}、${REPORT_SECTION_TITLE[k]}</h2>\n${bodyOf[k]()}</section>`)
    .join('\n');

  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>${reportCss(png)}</style></head><body>

    <h1>${escapeHtml(projectName)}周报（${shortPeriod(r.period.start, r.period.end)}）</h1>
    <div class="meta"><span>统计周期 ${period}（北京时间）</span>　｜　<span>项目编号：${escapeHtml(r.project.code || '—')}</span>　｜　<span>项目负责人：${escapeHtml(r.project.owner_name || '—')}</span>　｜　<span>生成时间：${fmtDateTime(r.generatedAt)}</span></div>

    ${content}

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
    const child = spawn(resolvePython(), ['-m', 'weasyprint', '-e', 'utf-8', htmlPath, outPath]);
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

/** PDF → PNG：逐页裁白边后竖向拼接，页数再多也不会把分页留白带进图片 */
function rasterizeAsync(pdfPath, pngPath, scale = 2, opts = {}) {
  return new Promise((resolve, reject) => {
    const script = path.join(__dirname, '..', '..', 'scripts', 'pdf_to_png.py');
    // 第 5 个参数 fullwidth：只裁上下白边，保留页面原始宽度（分段图要等宽）
    const args = [script, pdfPath, pngPath, String(scale), '10'];
    if (opts.fullWidth) args.push('fullwidth');
    const child = spawn(resolvePython(), args);
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d.toString(); if (stderr.length > 20000) stderr = stderr.slice(-20000); });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 180000);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`图片生成失败：${e.code === 'ENOENT' ? '服务器未找到 python3' : e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(pngPath);
      let hint = stderr.split('\n').filter(Boolean).slice(-2).join(' | ') || `退出码 ${code}`;
      if (/No module named ['"]?(pypdfium2|PIL)/i.test(stderr)) hint = '未安装图片依赖，请执行 sudo pip3 install pypdfium2 pillow';
      const err = new Error(`图片生成失败：${hint}`);
      err.detail = stderr.slice(-2000);
      reject(err);
    });
  });
}

/** PNG 尺寸：IHDR 中的宽高各 4 字节大端 */
function pngSize(buf) {
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

async function htmlToPng(html, outPath, scale = 2, opts = {}) {
  const tmpDir = path.join(__dirname, '..', '..', 'data', 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const pdfPath = path.join(tmpDir, `${uid()}.pdf`);
  await renderPdfAsync(html, pdfPath);
  try {
    return await rasterizeAsync(pdfPath, outPath, scale, opts);
  } finally {
    try { fs.unlinkSync(pdfPath); } catch { /* ignore */ }
  }
}

/** 周报长图：与 PDF 同一套版式，只是排成一张超长页面，导出后裁掉空白 */
async function weeklyReportPng(report) {
  const outDir = path.join(__dirname, '..', '..', 'data', 'reports');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `weekly-${report.project.id.slice(0, 8)}-${report.period.start}-${report.period.end}.png`);
  return htmlToPng(reportHtml(report, report.project.name, { mode: 'png' }), outPath, 2);
}

// ---------- 邮件导出（.eml）：Outlook 打开即可填写收件人后直接发送 ----------
// Outlook 用 Word 引擎渲染，不支持 flex 与渐变，也不渲染 SVG：正文沿用周报 HTML，
// 只追加少量降级样式，并把时间轴 / 图表两个板块换成 CID 内嵌 PNG。
const MAIL_CSS = `
    /* Outlook 用 Word 引擎：flex / 渐变 / SVG 均不支持，以下为降级与统一字体 */
    body, h1, h2, h3, th, td, p, span, div, li {
      font-family: "Microsoft YaHei", "微软雅黑", "PingFang SC", "Noto Sans CJK SC", sans-serif;
    }
    /* 固定版面宽度：正文、表格、图片统一 988px，阅读窗口再宽再窄都不改变行宽 */
    body { margin: 0 auto; padding: 10px 6px; width: 1000px; max-width: 100%; box-sizing: border-box; }
    table { width: 100%; }
    .goal { background: #f5f8ff; }
    .mail-fig { margin: 4px 0; }
`;

/** 按 RFC 2047 把头部编码成多个 ≤75 字符的 UTF-8 base64 段（不能把一个汉字切成两半） */
function encodeMimeWords(text) {
  const buf = Buffer.from(String(text), 'utf8');
  const parts = [];
  const MAX = 42; // 每段 42 字节 → base64 56 字符，加语法前缀仍 < 75
  let i = 0;
  while (i < buf.length) {
    let end = Math.min(i + MAX, buf.length);
    while (end < buf.length && (buf[end] & 0xc0) === 0x80) end -= 1;
    if (end <= i) end = Math.min(i + MAX, buf.length);
    parts.push(`=?UTF-8?B?${buf.subarray(i, end).toString('base64')}?=`);
    i = end;
  }
  return parts.join('\r\n ');
}

/** RFC 2822 日期，固定 +0800（北京时间，与全站统计口径一致） */
function rfc2822Date(d = new Date()) {
  const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const bj = new Date(d.getTime() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${DAY[bj.getUTCDay()]}, ${p(bj.getUTCDate())} ${MON[bj.getUTCMonth()]} ${bj.getUTCFullYear()} ${p(bj.getUTCHours())}:${p(bj.getUTCMinutes())}:${p(bj.getUTCSeconds())} +0800`;
}

/** base64 按 76 字符折行（RFC 2045） */
function wrapB64(b64) {
  const out = [];
  for (let i = 0; i < b64.length; i += 76) out.push(b64.slice(i, i + 76));
  return out.join('\r\n');
}

function buildEml({ subject, html, images = [] }) {
  const b = `----=_CANN_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const head = [
    'From: ',
    'To: ',
    `Subject: ${encodeMimeWords(subject)}`,
    `Date: ${rfc2822Date()}`,
    'MIME-Version: 1.0',
    // X-Unsent：让 Outlook 打开 .eml 时进入「未发送的邮件」窗口，可改收件人并直接点发送
    'X-Unsent: 1',
    `Content-Type: multipart/related; type="text/html"; boundary="${b}"`,
    '',
  ];
  const body = [
    `--${b}`,
    'Content-Type: text/html; charset="utf-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapB64(Buffer.from(html, 'utf8').toString('base64')),
  ];
  for (const img of images) {
    body.push(
      `--${b}`,
      `Content-Type: image/png; name="${img.name}"`,
      'Content-Transfer-Encoding: base64',
      `Content-ID: <${img.cid}>`,
      `Content-Disposition: inline; filename="${img.name}"`,
      '',
      wrapB64(img.buffer.toString('base64')),
    );
  }
  body.push(`--${b}--`, '');
  return Buffer.from([...head, ...body].join('\r\n'), 'utf8');
}


// ---------- 图片版邮件：按板块切段，过高的段再对半切 ----------
// 一段图如果太高（宽高比超过 1:1.1），部分邮件客户端会把它整体压缩显示（宽度看起来变窄）。
const SEG_MAX_H = 2900; // 2670px 宽的分段图，超过这个高度就再切一刀

/** 读 html 位置 k 处的标签信息（自闭合 / 闭合 / 名称 / 结束位置） */
function tagInfoAt(html, k) {
  const m = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)/.exec(html.slice(k, k + 40));
  if (!m) return null;
  const gt = html.indexOf('>', k);
  if (gt < 0) return null;
  return { close: m[1] === '/', name: m[2].toLowerCase(), end: gt + 1, selfClose: html[gt - 1] === '/' };
}

/** 把一段自己生成的 HTML 按顶层节点切开（内容都闭合、无注释脚本，按同名标签配对扫描即可） */
function splitTopNodes(html) {
  const out = [];
  const n = html.length;
  let i = 0;
  while (i < n) {
    if (/\s/.test(html[i])) { i += 1; continue; }
    if (html[i] !== '<') {
      const j = html.indexOf('<', i);
      out.push(html.slice(i, j < 0 ? n : j));
      i = j < 0 ? n : j;
      continue;
    }
    const t = tagInfoAt(html, i);
    if (!t) { i += 1; continue; }
    if (t.close || t.selfClose) { out.push(html.slice(i, t.end)); i = t.end; continue; }
    let depth = 1;
    let j = t.end;
    while (j < n) {
      const k = html.indexOf('<', j);
      if (k < 0) { j = n; break; }
      const tt = tagInfoAt(html, k);
      if (!tt) { j = k + 1; continue; }
      if (tt.name === t.name && !tt.selfClose) depth += tt.close ? -1 : 1;
      j = tt.end;
      if (depth === 0) break;
    }
    out.push(html.slice(i, j));
    i = j;
  }
  return out;
}

/** 把一个 <section> 段按顶层子节点（去掉首个 h2 后）对半切；切不动返回 null */
function splitSegmentHalves(segHtml) {
  const openM = /^<section[^>]*>/.exec(segHtml);
  if (!openM || !segHtml.endsWith('</section>')) return null;
  const open = openM[0];
  const inner = segHtml.slice(open.length, segHtml.length - '</section>'.length);
  const nodes = splitTopNodes(inner).filter((nd) => nd.trim());
  if (nodes.length < 3) return null;
  const head = nodes[0];            // <h2>…</h2>
  const kids = nodes.slice(1);
  const weight = (x) => x.replace(/<[^>]+>/g, '').length + x.length * 0.02;
  const total = kids.reduce((a, x) => a + weight(x), 0);
  let acc = 0; let cut = 0;
  for (let i = 0; i < kids.length - 1; i += 1) {
    acc += weight(kids[i]);
    cut = i + 1;
    if (acc >= total / 2) break;
  }
  const a = kids.slice(0, cut).join('');
  const b = kids.slice(cut).join('');
  if (!a || !b) return null;
  return [`${open}${head}${a}</section>`, `${open}${b}</section>`];
}

/** 渲染一段分段图；太高就切两半再渲染（最多递归 3 层），返回数组 */
async function renderSegmentImages(segHtml, depth = 0) {
  const img = await sectionImage(segHtml, { width: IMG_SEG_W, height: 8000, scale: 4, fullWidth: true });
  if (img.height <= SEG_MAX_H || depth >= 3) return [img];
  const halves = splitSegmentHalves(segHtml);
  if (!halves) return [img];
  const out = [];
  for (const half of halves) out.push(...(await renderSegmentImages(half, depth + 1)));
  return out;
}

/**
 * 邮件导出：正文与周报预览 / PDF 同一套 HTML（同数据、同版式、同板块顺序）。
 * 发件人、收件人均留空；主题为【请阅】项目名周报（周期）。
 */
async function weeklyReportEmail(report, opts = {}) {
  const name = report.project.name;
  const subject = `【请阅】${name}周报（${shortPeriod(report.period.start, report.period.end)}）`;

  // 全篇图片版：把周报按板块切成多张图（标题+meta / 每个板块 / 页脚），
  // 一张超长图会被邮件客户端整体缩成缩略图（在高分屏上特别明显地"小"），
  // 分段后每张图各自撑满阅读宽度，图与图对齐，邮件里居中展示。
  if (opts.mode === 'image') {
    // 图片版每个板块按 1000px 版面宽出图（与正文栏同宽、图内字号与文字版一致），
    // 时间轴 SVG 也按该宽度铺满（否则只占 688px，右侧留大片空白）
    const fullHtml = reportHtml(report, name, { mode: 'png', timelineWidth: IMG_SEG_W - 20 });
    const bodyStart = fullHtml.indexOf('<body>') + '<body>'.length;
    const bodyEnd = fullHtml.lastIndexOf('</body>');
    const body = fullHtml.slice(bodyStart, bodyEnd);

    // 按 <section class="sec …">…</section> 切块（板块内不含嵌套 section）
    const segs = [];
    const firstSec = body.search(/<section class="sec/);
    const head = body.slice(0, firstSec < 0 ? body.length : firstSec).trim();
    if (head) segs.push(head);
    const secRe = /<section class="sec[\s\S]*?<\/section>/g;
    let m; let last = firstSec < 0 ? body.length : firstSec;
    while ((m = secRe.exec(body))) { segs.push(m[0]); last = m.index + m[0].length; }
    const tail = body.slice(last).trim();
    if (tail) segs.push(tail);

    // 分段渲染耗时按段累加，开 3 个并发把 10 段压到 ~10 秒内；过高的段会被再切两半
    const perSeg = new Array(segs.length);
    let nextSeg = 0;
    const renderSeg = async () => {
      while (nextSeg < segs.length) {
        const i = nextSeg++;
        perSeg[i] = await renderSegmentImages(segs[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, segs.length) }, renderSeg));
    const images = [];
    for (const arr of perSeg) {
      for (const img of arr) {
        const idx = images.length;
        images.push({ cid: `seg${idx}@cann-pmp`, name: `seg${idx}.png`, buffer: img.buffer });
      }
    }
    const figs = images.map((im) => `<p class="mail-seg"><img src="cid:${im.cid}" width="${IMG_SEG_W}" alt="" style="display:inline-block;width:100%;max-width:${IMG_SEG_W}px;height:auto;border:0"></p>`).join('\n');
    const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      body { margin: 0; padding: 0; background: #ffffff; }
      .mail-wrap { width: ${IMG_SEG_W}px; max-width: 100%; margin: 0 auto; padding: 0 0 8px; }
      .mail-seg { margin: 0; padding: 0; text-align: center; }
    </style></head><body><div class="mail-wrap">
${figs}
    </div></body></html>`;
    return buildEml({ subject, html, images });
  }

  const charts = report.charts || reportCharts(report);
  const layout = normalizeLayout(report.layout, report);
  const CID = { timeline: 'timeline@cann-pmp', charts: 'charts@cann-pmp' };
  const images = [];
  // 这两张图与正文同宽排版（1000px），邮件里 1:1 显示 → 图内字号与正文一致、左右与板块标题对齐
  if (!layout.hidden.includes('timeline')) {
    const t = report.timeline || { tracks: [], total: 0 };
    const img = await sectionImage(svgTimeline(t, { width: MAIL_FIG_W - 20 }), { width: MAIL_FIG_W, height: 8000, scale: 4, fullWidth: true });
    images.push({ cid: CID.timeline, name: 'timeline.png', buffer: img.buffer, w: MAIL_FIG_W });
  }
  if (!layout.hidden.includes('charts')) {
    const img = await sectionImage(chartsBody(charts, { height: 186, boxW: 692 }), { width: MAIL_FIG_W, height: 8000, scale: 4, fullWidth: true });
    images.push({ cid: CID.charts, name: 'charts.png', buffer: img.buffer, w: MAIL_FIG_W });
  }
  let html = reportHtml(report, name, {
    mailImgs: {
      timeline: layout.hidden.includes('timeline') ? null : CID.timeline,
      charts: layout.hidden.includes('charts') ? null : CID.charts,
    },
  });
  // <section> 在部分邮件客户端属未知标签，换成 div（样式类不变，观感一致）
  html = html.replace(/<section class="sec/g, '<div class="sec').replace(/<\/section>/g, '</div>');
  // 正文版图片：保持原来的大小（铺满正文栏 ~988px），4 倍像素保证高分屏清晰；仅是图内字号缩小
  html = html.replace(/<img src="cid:timeline@cann-pmp"[^>]*>/,
    `<img src="cid:timeline@cann-pmp" alt="" width="${MAIL_FIG_W}" style="display:block;margin:0 auto;width:100%;max-width:${MAIL_FIG_W}px;height:auto;border:0">`);
  html = html.replace(/<img src="cid:charts@cann-pmp"[^>]*>/,
    `<img src="cid:charts@cann-pmp" alt="" width="${MAIL_FIG_W}" style="display:block;margin:0 auto;width:100%;max-width:${MAIL_FIG_W}px;height:auto;border:0">`);
  html = html.replace('</style>', `${MAIL_CSS}</style>`);
  return buildEml({ subject, html, images });
}

/** 板块内容单独出图（Excel 内嵌用），与 PDF 的 SVG 画法完全一致 */
async function sectionImage(bodyHtml, opts = {}) {
  const tmpDir = path.join(__dirname, '..', '..', 'data', 'tmp');
  fs.mkdirSync(tmpDir, { recursive: true });
  const outPath = path.join(tmpDir, `${uid()}.png`);
  await htmlToPng(fragmentHtml(bodyHtml, opts), outPath, opts.scale || 2, { fullWidth: !!opts.fullWidth });
  const buffer = fs.readFileSync(outPath);
  try { fs.unlinkSync(outPath); } catch { /* ignore */ }
  return { buffer, ...pngSize(buffer) };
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

  // 列宽换算成像素，图片按版面宽度铺满，避免右侧留一条空列
  const SHEET_PX = [26, 40, 18, 12, 14, 12, 12, 12, 12, 14].reduce((a, w) => a + Math.round(w * 7) + 5, 0);
  const imageRow = (img) => {
    const targetW = SHEET_PX - 24;
    const height = Math.max(24, Math.round((img.height * targetW) / img.width));
    const id = wb.addImage({ buffer: img.buffer, extension: 'png' });
    const startRow = ws.rowCount + 1;
    const rows = Math.max(1, Math.ceil(height / 40));
    for (let i = 0; i < rows; i += 1) {
      const row = ws.addRow([]);
      row.height = (height * 0.75) / rows;
    }
    ws.addImage(id, { tl: { col: 0, row: startRow - 1 }, ext: { width: targetW, height } });
    return height;
  };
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
  const titleRow = ws.addRow([`${report.project.name}周报（${shortPeriod(report.period.start, report.period.end)}）`]);
  mergeRow(titleRow, titleRow.getCell(1).value, { font: { bold: true, size: 18, color: { argb: TITLE_TEXT } }, align: 'center', height: 36 });

  const metaRow = ws.addRow([`统计周期：${report.period.start} 至 ${report.period.end}（北京时间）    项目编号：${report.project.code || '—'}    项目负责人：${report.project.owner_name || '—'}    生成时间：${fmtDateTime(report.generatedAt)}`]);
  mergeRow(metaRow, metaRow.getCell(1).value, { font: { size: 10, color: { argb: SUBTLE_TEXT } }, align: 'center', height: 22 });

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

  const subTitle = (text) => {
    const row = ws.addRow([text]);
    mergeRow(row, text, { font: { bold: true, size: 10.5, color: { argb: 'FF334155' } }, height: 22, fill: 'FFF7F9FC' });
  };

  const { requirements: rq, transactions: tx, issues: is, improvements: im, trainings: tr, risks, nextWeek, manual } = report;
  const charts = report.charts || reportCharts(report);
  // 板块顺序 / 隐藏项由编辑页保存的 layout 决定；编号按可见板块连续生成
  const layout = normalizeLayout(report.layout, report);
  let seq = 0;
  const nextNo = () => CN_NO[seq++] || String(seq);

  const builders = {
    goal() {
      section(nextNo(), '项目目标');
      if (report.goal) textBlock(report.goal, 'FFF5F8FF');
      else table(['项目目标'], [], '项目目标尚未填写，可在「项目总览」补充');
    },
    summary() {
      section(nextNo(), '一句话进展');
      if (manual && manual.summary) textBlock(manual.summary);
      else table(['一句话进展'], [], '本周总结未填写');
    },
    async timeline() {
      section(nextNo(), '关键事件', '按关键子项目分轨，五态圆点与关键节点小红旗；与 PDF 同一张图');
      await imageRow(await sectionImage(svgTimeline(report.timeline || { tracks: [], total: 0 }), { width: 712 }));
    },
    async charts() {
      section(nextNo(), '数据图表', '模块概览、告警、业务状态分布、优先级与风险分布；与 PDF 同一张图');
      await imageRow(await sectionImage(chartsBody(charts, { height: 186, boxW: 404 }), { width: 712 }));
    },
    risks() {
      section(nextNo(), '关键风险');
      textBlock(report.riskSentence || '本期无超期事项与未闭环高风险问题，整体风险可控。', 'FFFFF3F3');
    },
    details() {
      section(nextNo(), '其他详细事项', '风险明细在前，其余为需求 / 事务 / 问题 / 回溯改进 / 培训本期明细');
      subTitle(`风险明细：超期事项与未闭环高风险问题，共 ${risks.items.length} 项`);
      table(['模块', '事项', '责任人', '计划时间'], risks.items.map((i) => [i.module, i.title, personName(i.owner), fmtDate(i.plan_date)]), '本期无超期事项与未闭环高风险问题');
      subTitle(`需求：新增 ${rq.newList.length} 项，状态变化 ${rq.changedCount} 项，进展 ${rq.progressCount} 条，交付 ${rq.delivered.length} 项，逾期 ${rq.overdue.length} 项`);
      table(['需求概述', '优先级', '状态', '责任人', '计划交付', '实际交付', '落地版本'], rq.newList.map((i) => [i.title, i.priority, i.status, personName(i.owner_name), fmtDate(i.plan_date), fmtDate(i.actual_date), i.landing_version || '']));
      subTitle(`事务：新增 ${tx.newList.length} 项，进展 ${tx.progressCount} 条，关闭 ${tx.closed.length} 项，逾期 ${tx.overdue.length} 项`);
      table(['事项概述', '优先级', '责任人', '计划完成'], tx.newList.map((i) => [i.title, i.priority, personName(i.owner_name), fmtDate(i.plan_date)]));
      subTitle(`问题：新增现场 ${is.newField} 项 / 实验室 ${is.newLab} 项，关闭 ${is.closed} 项，高风险 ${is.highRisk.length} 项，挂起 ${is.suspended} 项，逾期 ${is.overdue.length} 项`);
      table(['高风险问题', '责任人', '客户', '计划解决'], is.highRisk.map((i) => [i.title, personName(i.owner_name), i.customer, fmtDate(i.plan_date)]));
      subTitle(`回溯改进：新增 ${im.newCount} 项，完成 ${im.doneCount} 项，未完成 ${im.unfinished} 项，逾期 ${im.overdue.length} 项`);
      table(['改进事项', '责任人', '计划完成'], (im.unfinishedList || im.overdue || []).map((i) => [i.title, personName(i.owner_name), fmtDate(i.plan_date)]), '本期无未完成的改进项');
      const trainRows = new Map();
      tr.completed.forEach((t) => trainRows.set(`${t.title}|${fmtDate(t.train_time)}`, [t.title, t.trainer_name, fmtDate(t.train_time), '已完成']));
      tr.planned.forEach((t) => {
        const key = `${t.title}|${fmtDate(t.train_time)}`;
        if (!trainRows.has(key)) trainRows.set(key, [t.title, t.trainer_name, fmtDate(t.train_time), t.status || '计划中']);
      });
      subTitle(`培训：本期安排 ${tr.planned.length} 场，完成 ${tr.completed.length} 场`);
      table(['培训主题', '培训人', '培训时间', '状态'], [...trainRows.values()]);
    },
    next() {
      section(nextNo(), '下周工作安排');
      if (manual && manual.next) textBlock(manual.next);
      table(['模块', '事项', '责任人', '计划时间'], [
        ...nextWeek.requirements.map((i) => ['需求', i.title, personName(i.owner_name), fmtDate(i.plan_date)]),
        ...nextWeek.transactions.map((i) => ['事务', i.title, personName(i.owner_name), fmtDate(i.plan_date)]),
        ...nextWeek.improvements.map((i) => ['回溯改进', i.title, personName(i.owner_name), fmtDate(i.plan_date)]),
      ], '下周暂无计划内事项');
    },
    matrix() {
      section(nextNo(), '项目人员矩阵', '角色由项目管理员、管理员或超级管理员在「项目设置 · 项目人员名册」维护');
      const matrix = report.memberMatrix || { roles: [], rows: [] };
      if (!matrix.rows.length) {
        table(['项目人员', '工号', '部门', '项目角色'], [], '项目人员名册为空');
      } else {
        table(['项目人员', '工号', '部门', '项目角色'],
          matrix.rows.map((r) => [r.name + (r.is_lead ? '（负责人）' : ''), r.emp_no, r.department || '—', r.role_label || '未分配']));
      }
      ws.getColumn(4).width = 20;
    },
  };

  for (const key of layout.order) {
    if (!builders[key] || layout.hidden.includes(key)) continue;
    await builders[key]();
  }


  blank();
  const foot = ws.addRow(['本报告由 CANN 项目管理平台自动生成，统计数据来源于平台业务数据库，统计口径为北京时间自然周（周一至周日）。']);
  mergeRow(foot, foot.getCell(1).value, { font: { size: 9, color: { argb: 'FF94A3B8' } }, height: 20 });

  applyFont(ws);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { exportExcel, exportCsv, weeklyReportPdf, weeklyReportPng, weeklyReportExcel, weeklyReportEmail, reportHtml, shortPeriod, fmtDateTime, fmtDate };
