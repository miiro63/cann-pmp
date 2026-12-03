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
    const btn = $('[data-x="close"]', node);
    if (btn) btn.onclick = close;
    if (onMount) onMount(node, close);
    return { node, close };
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
    debounce, icon, avatar, initials, toast, confirmDialog, modal, emptyState, skeletonTable,
    statusTone, statusBadge, priorityBadge, riskBadge, alertBadge, personCell, pct, download, fetchDownload,
  };
})();
