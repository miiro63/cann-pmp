(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon } = U;

  function pid() { return App.state.projectId; }

  /** Tab 配置：增删、改名、排序，项目管理员可用 */
  function tabConfigDialog(conf, onSaved) {
    const list = (App.state.tabs || {})[conf.key] || [];
    const canEdit = !!App.state.access?.isProjectAdmin;
    let rows = list.map((t) => ({ name: t.name, count: t.count }));

    const bodyHtml = () => `
      <div id="tab-rows">${rows.length ? rows.map((r, i) => `<div class="tab-editor-row" data-i="${i}">
        <input class="input" value="${esc(r.name)}" maxlength="24" data-name ${canEdit ? '' : 'disabled'}>
        <span class="cnt">${r.count || 0} 条</span>
        ${canEdit ? `<button class="icon-btn" data-up="${i}" title="上移" ${i === 0 ? 'disabled' : ''}>${icon('chevron')}</button>
        <button class="icon-btn" data-del="${i}" title="删除">${icon('close')}</button>` : ''}
      </div>`).join('') : '<div class="tiny muted">暂无 Tab，可点击下方按钮添加</div>'}</div>
      ${canEdit ? `<div class="tab-editor-row" style="margin-top:10px">
        <input class="input" id="tab-new" placeholder="新 Tab 名称，如：客户现场 / 内部实验室" maxlength="24">
        <button class="btn btn-sm" id="tab-add">${icon('plus')}添加</button></div>` : ''}
      <div class="imp-note">总览 Tab 固定在最前，展示该场景下全部数据。删除 Tab 前需保证其下没有业务数据。</div>`;

    U.modal({
      title: `配置 ${conf.label} 的 Tab`,
      sub: '每个 Tab 对应一种数据类型，记录通过「数据类型」归入对应 Tab',
      body: bodyHtml(),
      footer: canEdit ? '<button class="btn" data-x="close">取消</button><button class="btn btn-primary" data-x="ok">保存</button>' : '<button class="btn" data-x="close">关闭</button>',
      onMount: (node, close) => {
        const render = () => { node.querySelector('.modal-body').innerHTML = bodyHtml(); bind(); };
        const bind = () => {
          node.querySelector('[data-x="close"]').onclick = close;
          const ok = node.querySelector('[data-x="ok"]');
          if (ok) ok.onclick = async () => {
            const names = [...node.querySelectorAll('[data-name]')].map((i) => i.value.trim()).filter(Boolean);
            if (new Set(names).size !== names.length) return U.toast('Tab 名称不能重复', 'error');
            try {
              await App.api.put(`/projects/${pid()}/tabs`, { module: conf.key, tabs: names });
              App.state.tabs = { ...(App.state.tabs || {}), [conf.key]: [] };
              U.toast('Tab 配置已保存');
              close();
              if (onSaved) onSaved();
            } catch (e) { U.toast(e.message, 'error'); }
          };
          const addBtn = node.querySelector('#tab-add');
          if (addBtn) addBtn.onclick = () => {
            const input = node.querySelector('#tab-new');
            const name = input.value.trim();
            if (!name) return;
            if (rows.some((r) => r.name === name)) return U.toast('已存在同名 Tab', 'error');
            rows.push({ name, count: 0 });
            render();
          };
          node.querySelectorAll('[data-up]').forEach((b) => {
            b.onclick = () => {
              const i = Number(b.dataset.up);
              if (i <= 0) return;
              [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]];
              render();
            };
          });
          node.querySelectorAll('[data-del]').forEach((b) => {
            b.onclick = () => {
              const i = Number(b.dataset.del);
              if (rows[i].count > 0) return U.toast(`「${rows[i].name}」下还有 ${rows[i].count} 条数据，不能删除`, 'error');
              rows.splice(i, 1);
              render();
            };
          });
        };
        bind();
      },
    });
  }

  /**
   * 表格导入：选文件 → 解析预览 → 确认导入
   * @param conf       业务模块配置（列表页传入，用于文案；总览整包导入可传 null）
   * @param onImported 导入完成后的回调
   * @param opts       { title, sub, hint } 覆盖文案；hint 可含 <a id="imp-exp"> 触发整包导出
   */
  function importDialog(conf, onImported, opts) {
    const o = opts || {};
    let preview = null;
    let fileName = '';

    const sheetBox = (s) => {
      const errs = s.rows.filter((r) => r.action === 'error').length;
      const rows = s.rows.slice(0, 60);
      // 每个 Sheet 的可见列：按表头顺序取前 6 个已识别的列

      const cols = s.headers.map((h) => h.label).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).slice(0, 6);
      return `<div class="imp-sheet">
        <div class="imp-sheet-head">
          <b>${esc(s.label)}</b>
          <span class="tiny muted">Sheet「${esc(s.sheet)}」 · ${s.rows.length} 行</span>
          <span style="margin-left:auto">
            ${errs ? `<span class="tag" style="background:#fdecec;color:#b91c1c">${errs} 行有误</span>` : '<span class="tag" style="background:#ecfdf5;color:#047857">全部可导入</span>'}
          </span>
        </div>
        <div class="imp-rows"><table>
          <thead><tr><th style="width:52px">行号</th><th style="width:74px">结果</th>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
          <tbody>${rows.map((r) => `<tr class="${r.action === 'error' ? 'is-error' : ''}">
            <td class="t-mono">${r.rowNumber}</td>
            <td>${r.action === 'error' ? '<span class="err">跳过</span>' : r.action === 'update' ? '<span class="ok">更新</span>' : '<span class="ok">新增</span>'}</td>
            ${cols.map((c) => {
              const col = s.headers.find((h) => h.label === c);
              const v = col ? r.data[col.key] : '';
              return `<td>${esc(v || '')}</td>`;
            }).join('')}
          </tr>${r.action === 'error' ? `<tr class="is-error"><td></td><td colspan="${cols.length + 1}" class="err">${esc(r.errors.join('；'))}</td></tr>` : ''}`).join('')}</tbody>
        </table>${s.rows.length > rows.length ? `<div class="imp-note">仅显示前 ${rows.length} 行，导入时会处理全部 ${s.rows.length} 行</div>` : ''}</div>
      </div>`;
    };

    U.modal({
      title: o.title || '表格导入',
      sub: o.sub || '按 Sheet 名称识别业务：关键需求 / 事务跟踪 / 问题列表 / 培训 / 负向改进 / 人员管理',
      wide: true,
      body: `<div id="imp-root">
        <div class="imp-zone" id="imp-zone">
          ${icon('download')}
          <b>点击选择或拖拽 .xlsx 文件到这里</b>
          <span>建议先下载模板，按 Sheet 填写后再导入；损坏或格式不符的行会被跳过并提示原因</span>
        </div>
        <div class="tiny muted" style="margin-top:8px">还没模板？<a href="#" id="imp-tpl">下载导入模板</a> · 人员管理只维护项目人员姓名 / 工号 / 角色，不会创建系统账号${o.hint || ''}</div>
        <div id="imp-result"></div>
      </div>`,
      footer: '<button class="btn" data-x="close">关闭</button><button class="btn btn-primary" data-x="ok" disabled>确认导入</button>',
      onMount: (node, close) => {
        const zone = node.querySelector('#imp-zone');
        const result = node.querySelector('#imp-result');
        const okBtn = node.querySelector('[data-x="ok"]');
        node.querySelector('[data-x="close"]').onclick = close;
        node.querySelector('#imp-tpl').onclick = async (e) => {
          e.preventDefault();
          try { await U.fetchDownload(`/api/projects/${pid()}/import/template`, `${App.state.project?.name || '项目'}-导入模板.xlsx`); } catch (err) { U.toast(err.message, 'error'); }
        };
        const expLink = node.querySelector('#imp-exp');
        if (expLink) expLink.onclick = async (e) => {
          e.preventDefault();
          try { await exportProjectData(); } catch (err) { U.toast(err.message, 'error'); }
        };

        const pick = async (file) => {
          if (!file) return;
          if (!/\.xlsx$/i.test(file.name)) return U.toast('请上传 .xlsx 文件（不支持 .xls / .csv）', 'error');
          fileName = file.name;
          result.innerHTML = '<div style="padding:14px"><div class="skeleton sk-row" style="width:70%"></div><div class="skeleton sk-row" style="width:50%;margin-top:8px"></div></div>';
          try {
            const buf = await file.arrayBuffer();
            const res = await fetch(`/api/projects/${pid()}/import/parse`, {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
              body: buf,
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || '解析失败');
            preview = data;
            const t = data.total || { rows: 0, valid: 0, invalid: 0 };
            result.innerHTML = `
              <div class="imp-sum">
                <div class="is-box"><div class="is-num">${t.rows}</div><div class="is-lbl">识别到数据行</div></div>
                <div class="is-box"><div class="is-num" style="color:#059669">${t.valid}</div><div class="is-lbl">可导入</div></div>
                <div class="is-box"><div class="is-num" style="color:#b91c1c">${t.invalid}</div><div class="is-lbl">将跳过</div></div>
              </div>
              ${(data.denied || []).map((d) => `<div class="imp-note" style="color:#b45309">Sheet「${esc(d.label)}」未导入：${esc(d.reason)}</div>`).join('')}
              ${(data.unknown || []).length ? `<div class="imp-note">未识别的工作表：${data.unknown.map((x) => esc(x)).join('、')}（已忽略）</div>` : ''}
              ${(data.sheets || []).map(sheetBox).join('')}`;
            okBtn.disabled = !t.valid;
          } catch (err) {
            preview = null;
            okBtn.disabled = true;
            result.innerHTML = `<div class="imp-note" style="color:#b91c1c">${esc(err.message)}</div>`;
          }
        };

        zone.onclick = () => {
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.xlsx';
          input.onchange = () => pick(input.files[0]);
          input.click();
        };
        zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('dragover'); });
        zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
        zone.addEventListener('drop', (e) => {
          e.preventDefault();
          zone.classList.remove('dragover');
          pick(e.dataTransfer.files[0]);
        });

        okBtn.onclick = async () => {
          if (!preview) return;
          okBtn.disabled = true;
          okBtn.textContent = '导入中…';
          try {
            const res = await App.api.post(`/projects/${pid()}/import/commit`, { preview });
            const created = Object.entries(res.created || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v} 条`).join('、') || '无新增';
            const updated = Object.entries(res.updated || {}).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v} 条`).join('、');
            U.toast(`导入完成：${created}${updated ? `；更新 ${updated}` : ''}${res.peopleAdded ? `；补入名册 ${res.peopleAdded} 人` : ''}`);
            if ((res.errors || []).length) {
              result.innerHTML = `<div class="imp-note" style="color:#b91c1c">以下行导入失败：<br>${res.errors.slice(0, 40).map((e) => esc(e)).join('<br>')}</div>`;
            }
            close();
            if (onImported) onImported();
          } catch (e) {
            U.toast(e.message, 'error');
            okBtn.disabled = false;
            okBtn.textContent = '确认导入';
          }
        };
      },
    });
  }

  /** 整包导出：整个项目数据一个文件、多个 Sheet（列与导入模板一致） */
  async function exportProjectData() {
    const name = App.state.project?.name || '项目';
    const stamp = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    await U.fetchDownload(`/api/projects/${pid()}/import/export`, `${name}-项目数据-${stamp}.xlsx`);
    U.toast('导出已开始，文件包含各业务 Sheet 与人员名册');
  }

  App.ui.tabConfigDialog = tabConfigDialog;
  App.ui.importDialog = importDialog;
  App.ui.exportProjectData = exportProjectData;
})();
