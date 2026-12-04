/* global window, document */
(function () {
  const App = (window.App = window.App || {});

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function el(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html.trim();
    return tpl.content.firstElementChild;
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function bj(iso) {
    if (!iso) return null;
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    return new Date(d.getTime() + 8 * 3600 * 1000);
  }

  function fmtDate(iso) {
    const d = bj(iso);
    if (!d) return '—';
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }

  function fmtDateTime(iso) {
    const d = bj(iso);
    if (!d) return '—';
    return `${fmtDate(iso)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  }

  function fmtShort(iso) {
    const d = bj(iso);
    if (!d) return '—';
    return `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  }

  function fromNow(iso) {
    if (!iso) return '';
    const diff = Date.now() - new Date(iso).getTime();
    const m = Math.floor(diff / 60000);
    if (m < 1) return '刚刚';
    if (m < 60) return `${m} 分钟前`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} 小时前`;
    const d = Math.floor(h / 24);
    if (d < 30) return `${d} 天前`;
    return fmtDate(iso);
  }

  function toLocalInput(iso) {
    const d = bj(iso);
    if (!d) return '';
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  }

  function toLocalDate(iso) {
    const d = bj(iso);
    if (!d) return '';
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }

  function fromLocalInput(value) {
    if (!value) return null;
    if (value.length === 10) return `${value}T23:59:00+08:00`;
    return `${value.length === 16 ? value + ':00' : value}+08:00`;
  }

  function debounce(fn, wait = 320) {
    let timer = null;
    return function debounced(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  function icon(name, cls = '') {
    return `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }

  function initials(name) {
    const n = String(name || '?').trim();
    if (!n) return '?';
    if (/[A-Za-z]/.test(n[0])) return n.slice(0, 2).toUpperCase();
    return n.slice(-2);
  }

  function avatar(name, size = '') {
    return `<span class="avatar ${size}">${esc(initials(name))}</span>`;
  }

  function toast(message, type = 'success') {
    const root = $('#toast-root');
    const node = el(`<div class="toast ${type}">${icon(type === 'success' ? 'check' : 'alert')}<div>${esc(message)}</div></div>`);
    root.appendChild(node);
    setTimeout(() => {
      node.classList.add('hide');
      setTimeout(() => node.remove(), 200);
    }, 3200);
  }

  function confirmDialog({ title = '确认操作', message = '', confirmText = '确认', danger = false, detail = '' }) {
    return new Promise((resolve) => {
      const node = el(`<div class="modal-mask">
        <div class="modal" style="width:min(430px,94vw)">
          <div class="modal-head"><div><h3>${esc(title)}</h3></div></div>
          <div class="modal-body">
            <p style="font-size:12.8px;color:#334155;line-height:1.7">${esc(message)}</p>
            ${detail ? `<div class="rp-manual" style="margin-top:10px">${esc(detail)}</div>` : ''}
          </div>
          <div class="modal-foot">
            <button class="btn" data-x="cancel">取消</button>
            <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-x="ok">${esc(confirmText)}</button>
          </div>
        </div></div>`);
      document.body.appendChild(node);
      const close = (val) => {
        document.removeEventListener('keydown', onKey);
        node.remove();
        resolve(val);
      };
      // Esc 等同于「取消」，弹窗多的时候不用每次找按钮
      const onKey = (e) => { if (e.key === 'Escape') close(false); };
      document.addEventListener('keydown', onKey);
      $('[data-x="cancel"]', node).onclick = () => close(false);
      $('[data-x="ok"]', node).onclick = () => close(true);
      node.addEventListener('click', (e) => { if (e.target === node) close(false); });
    });
  }

  function modal({ title, sub = '', body, footer = '', wide = false, onMount }) {
    const node = el(`<div class="modal-mask">
      <div class="modal ${wide ? 'wide' : ''}">
        <div class="modal-head">
          <div style="flex:1"><h3>${esc(title)}</h3>${sub ? `<div class="mh-sub">${esc(sub)}</div>` : ''}</div>
          <button class="icon-btn" data-x="close">${icon('close')}</button>
        </div>
        <div class="modal-body">${body}</div>
        ${footer ? `<div class="modal-foot">${footer}</div>` : ''}
      </div></div>`);
    document.body.appendChild(node);
    const close = () => {
      document.removeEventListener('keydown', onKey);
      node.remove();
    };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    node.addEventListener('click', (e) => { if (e.target === node) close(); });
    // 右上角 × 与页脚「取消 / 关闭」同为 data-x="close"，必须全部绑定：
    // 只绑 querySelector 命中的第一个会让页脚按钮点击无反应
    $$('[data-x="close"]', node).forEach((b) => { b.onclick = close; });
    if (onMount) onMount(node, close);
    return { node, close };
  }

  /**
   * 可输入下拉（combobox）：弹层采用与原生 select 一致的紧凑列表风格
   * （行高 30px、选中项灰底白字加粗、悬停浅灰），用来替代浏览器原生 datalist 弹层
   * ——后者的字号、间距与高亮由浏览器决定，无法统一。
   * 输入框仍可自由输入新值，候选只做辅助；输入时按关键字过滤。
   *
   * @param {HTMLInputElement} input 目标输入框
   * @param {{ options?: string[], emptyText?: string, onPick?: (value: string) => void }} [opts]
   * @returns {{ open: () => void, close: () => void, setOptions: (next: string[]) => void } | null}
   */
  function combobox(input, { options = [], emptyText = '无匹配项，可直接使用已输入的内容', onPick } = {}) {
    if (!input || input.dataset.cbox === '1') return null;
    input.dataset.cbox = '1';
    input.removeAttribute('list');
    input.setAttribute('autocomplete', 'off');

    const wrap = document.createElement('div');
    wrap.className = 'cbox';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    input.classList.add('cbox-input');
    const arrow = el('<button type="button" class="cbox-arrow" tabindex="-1" aria-label="展开候选列表">'
      + '<svg viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>');
    wrap.appendChild(arrow);

    let pop = null;
    let items = [];
    let hl = -1;
    const norm = (s) => String(s == null ? '' : s).trim().toLowerCase();
    const filtered = () => {
      const kw = norm(input.value);
      const seen = new Set();
      return options.filter((o) => {
        const v = String(o);
        if (seen.has(v)) return false;
        seen.add(v);
        return !kw || norm(v).includes(kw);
      });
    };

    // 弹层挂在 body 上用 fixed 定位，避免被弹窗的 overflow 裁掉
    const place = () => {
      if (!pop) return;
      const r = wrap.getBoundingClientRect();
      const MAX_H = 280;
      const below = window.innerHeight - r.bottom - 8;
      const above = r.top - 8;
      const need = Math.min(pop.scrollHeight || 0, MAX_H);
      const up = below < need && above > below;
      pop.style.width = `${r.width}px`;
      pop.style.left = `${r.left}px`;
      pop.style.maxHeight = `${Math.max(Math.min(MAX_H, up ? above : below), 120)}px`;
      pop.style.top = up ? '' : `${r.bottom + 4}px`;
      pop.style.bottom = up ? `${window.innerHeight - r.top + 4}px` : '';
    };

    const paint = () => {
      items = filtered();
      if (!pop) return;
      const cur = input.value.trim();
      if (!items.length) {
        pop.innerHTML = `<div class="cbox-empty">${esc(emptyText)}</div>`;
        hl = -1;
        place();
        return;
      }
      if (hl >= items.length) hl = items.length - 1;
      pop.innerHTML = items.map((o, i) => {
        const isSel = String(o) === cur;
        return `<div class="cbox-opt${i === hl ? ' hl' : ''}${isSel ? ' sel' : ''}" data-i="${i}" role="option" aria-selected="${isSel}">${esc(o)}</div>`;
      }).join('');
      place();
      const node = pop.querySelector('.cbox-opt.hl');
      if (node && node.scrollIntoView) node.scrollIntoView({ block: 'nearest' });
    };

    const close = () => {
      if (!pop) return;
      pop.remove();
      pop = null;
      hl = -1;
      document.removeEventListener('mousedown', onDocDown, true);
      document.removeEventListener('keydown', onDocKey, true);
      window.removeEventListener('scroll', onReflow, true);
      window.removeEventListener('resize', onReflow);
      wrap.classList.remove('open');
    };
    const open = () => {
      if (pop) return;
      pop = el('<div class="cbox-pop" role="listbox"></div>');
      document.body.appendChild(pop);
      hl = -1;
      paint();
      pop.addEventListener('mousedown', (e) => {
        const o = e.target.closest('.cbox-opt');
        if (!o) return;
        e.preventDefault(); // 阻止输入框失焦，否则 blur 会先关掉弹层
        pick(items[Number(o.dataset.i)]);
      });
      // 鼠标悬停高亮：只切类名不重绘，避免替换节点影响紧随其后的 mousedown
      pop.addEventListener('mouseover', (e) => {
        const o = e.target.closest('.cbox-opt');
        if (!o) return;
        const i = Number(o.dataset.i);
        if (i === hl) return;
        hl = i;
        pop.querySelectorAll('.cbox-opt').forEach((n) => n.classList.toggle('hl', Number(n.dataset.i) === hl));
      });
      document.addEventListener('mousedown', onDocDown, true);
      document.addEventListener('keydown', onDocKey, true);
      window.addEventListener('scroll', onReflow, true);
      window.addEventListener('resize', onReflow);
      wrap.classList.add('open');
    };
    const onDocDown = (e) => { if (!wrap.contains(e.target) && !(pop && pop.contains(e.target))) close(); };
    const onDocKey = (e) => {
      if (!pop) return;
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!items.length) return;
        hl = e.key === 'ArrowDown' ? (hl + 1) % items.length : (hl <= 0 ? items.length - 1 : hl - 1);
        paint();
      } else if (e.key === 'Enter' && hl >= 0) {
        e.preventDefault();
        pick(items[hl]);
      }
    };
    const onReflow = () => { if (pop) place(); };
    const pick = (val) => {
      input.value = val == null ? '' : String(val);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      if (onPick) onPick(input.value);
      close();
      input.focus();
    };

    arrow.addEventListener('mousedown', (e) => {
      e.preventDefault();
      if (pop) close(); else { open(); input.focus(); }
    });
    input.addEventListener('focus', open);
    input.addEventListener('click', open);
    input.addEventListener('input', () => { hl = -1; if (pop) paint(); else open(); });
    input.addEventListener('blur', () => { setTimeout(close, 120); });

    return {
      open,
      close,
      setOptions(next) { options = Array.isArray(next) ? next : []; if (pop) paint(); },
    };
  }

  function emptyState(title, desc, action = '', ico = 'req') {
    return `<div class="empty"><div class="e-ico">${icon(ico)}</div><b>${esc(title)}</b><span>${esc(desc)}</span>${action}</div>`;
  }

  function skeletonTable(rows = 6) {
    let html = '<div style="padding:16px">';
    for (let i = 0; i < rows; i++) html += `<div class="skeleton sk-row" style="width:${88 - i * 4}%"></div>`;
    return html + '</div>';
  }

  const STATUS_TONES = {
    需求澄清: 'gray', 方案分析: 'teal', 待提交JDC: 'violet', 待RAT评审: 'amber', RAT已接纳: 'blue',
    开发中: 'blue', 已交付: 'green', 关闭: 'gray', 开启: 'blue', 挂起: 'amber', 完成: 'green', 待开始: 'violet',
  };
  function statusTone(status) { return STATUS_TONES[status] || 'gray'; }
  function statusBadge(status) {
    return `<span class="badge b-${statusTone(status)}">${esc(status)}</span>`;
  }
  function priorityBadge(p) {
    return `<span class="prio ${esc(p)}">${esc(p)}</span>`;
  }
  function riskBadge(risk) {
    return `<span class="risk-dot risk-${esc(risk)}"><i></i>${esc(risk)}风险</span>`;
  }
  function alertBadge(alert) {
    if (!alert || alert.level === 'done' || alert.level === 'none' || alert.level === 'normal') {
      return alert && alert.level === 'normal' ? `<span class="alert-tag">${esc(alert.text)}</span>` : '<span class="t-mute">—</span>';
    }
    const cls = alert.level === 'overdue' ? 'overdue' : 'soon';
    return `<span class="alert-tag ${cls}" title="${esc(alert.text)}">${alert.level === 'overdue' ? '超期' : '临期'} · ${esc(alert.text)}</span>`;
  }

  function personCell(name, emp) {
    if (!name && !emp) return '<span class="t-mute">—</span>';
    return `<span class="t-person">${avatar(name, 'sm')}<span><span class="nm">${esc(name || '—')}</span><span class="emp" style="margin-left:5px">${esc(emp || '')}</span></span></span>`;
  }

  function pct(v) { return `${Math.round((v || 0) * 10) / 10}%`; }

  function download(url) {
    const a = document.createElement('a');
    a.href = url;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // 下载失败时服务端会返回 JSON 错误，直接点 a 标签会把整页跳到 JSON 上。
  // 这个版本先用 fetch 取回，失败时弹提示，成功再用 Blob 保存。
  async function fetchDownload(url, filename) {
    const res = await fetch(url, { credentials: 'same-origin' });
    const type = res.headers.get('content-type') || '';
    if (!res.ok || type.includes('application/json')) {
      let msg = '下载失败，请稍后重试';
      try { const j = await res.json(); if (j && j.error) msg = j.error; } catch { /* ignore */ }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = filename || '';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 4000);
  }

  App.utils = {
    $, $$, esc, el, pad, fmtDate, fmtDateTime, fmtShort, fromNow, toLocalInput, toLocalDate, fromLocalInput,
    debounce, icon, avatar, initials, toast, confirmDialog, modal, combobox, emptyState, skeletonTable,
    statusTone, statusBadge, priorityBadge, riskBadge, alertBadge, personCell, pct, download, fetchDownload,
  };
})();
