(function () {
  const App = (window.App = window.App || {});
  const U = App.utils;
  const { esc, icon } = U;

  function renderLogin(root, mode = 'login', prefill = '') {
    root.innerHTML = `
    <div class="auth">
      <div class="auth-brand">
        <div class="auth-logo">
          <div class="mark">C</div>
          <div><b>CANN 项目管理平台</b><span>PROJECT MANAGEMENT PLATFORM</span></div>
        </div>
        <div class="auth-hero">
          <div class="eyebrow">ASCEND · RESEARCH &amp; DEVELOPMENT</div>
          <h1>让每一个研发事项<br><em>可追踪、可闭环、可度量</em></h1>
          <p>面向 CANN 研发团队的多项目协同管理平台，统一管理关键需求、事务、问题、回溯改进与培训，贯通项目、人员与数据。</p>
          <div class="auth-points">
            <div class="auth-point">${icon('check')}多项目数据隔离与项目级权限</div>
            <div class="auth-point">${icon('check')}需求 / 事务 / 问题 / 回溯 / 培训</div>
            <div class="auth-point">${icon('check')}超期预警与站内消息闭环</div>
            <div class="auth-point">${icon('check')}大盘、人员工作量与周报导出</div>
          </div>
        </div>
        <div class="auth-foot"><span>CANN PMP · v1.0</span><span>数据存储于服务端数据库</span></div>
      </div>

      <div class="auth-panel">
        <div class="auth-card">
          <h2>${mode === 'login' ? '登录工作空间' : '注册新账号'}</h2>
          <div class="sub">${mode === 'login' ? '使用您的域账号登录，未注册用户请先提交注册申请' : '提交后需管理员审批，审批通过即可登录'}</div>
          <div class="auth-tabs">
            <button class="auth-tab ${mode === 'login' ? 'active' : ''}" data-mode="login">账号登录</button>
            <button class="auth-tab ${mode === 'register' ? 'active' : ''}" data-mode="register">注册申请</button>
          </div>
          <div class="auth-alert" id="auth-error" style="display:none"></div>
          <form class="auth-form" id="auth-form">
            ${mode === 'login' ? `
              <div class="field"><label>用户名</label><input class="input" name="username" id="login-username" value="${esc(prefill)}" placeholder="请输入用户名" autocomplete="username" required></div>
              <div class="field"><label>密码</label>
                <div class="pass-wrap">
                  <input class="input" name="password" type="password" placeholder="请输入密码" autocomplete="current-password" required>
                  <button type="button" class="pass-eye" data-pass-toggle title="显示密码" aria-label="显示密码">${icon('eye')}</button>
                </div>
              </div>
              <button class="btn btn-primary btn-block" type="submit" style="margin-top:8px">登录</button>
            ` : `
              <div class="field"><label>用户名<span class="hint">3-10 位字母、数字或下划线</span></label><input class="input" name="username" placeholder="如 zhangsan" maxlength="10" minlength="3" required></div>
              <div class="row2">
                <div class="field"><label>姓名</label><input class="input" name="name" placeholder="真实姓名" required></div>
                <div class="field"><label>工号</label><input class="input" name="emp_no" placeholder="如 00123321" required></div>
              </div>
              <div class="field"><label>部门</label><input class="input" name="department" placeholder="所属部门" required></div>
              <div class="field"><label>密码<span class="hint">至少 8 位</span></label>
                <div class="pass-wrap">
                  <input class="input" name="password" type="password" placeholder="设置登录密码" autocomplete="new-password" required>
                  <button type="button" class="pass-eye" data-pass-toggle title="显示密码" aria-label="显示密码">${icon('eye')}</button>
                </div>
              </div>
              <button class="btn btn-primary btn-block" type="submit" style="margin-top:8px">提交注册申请</button>
              <div class="auth-note">注册后状态为待审批，管理员审批通过后方可登录。</div>
            `}
          </form>
        </div>
      </div>
    </div>`;

    root.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.onclick = () => renderLogin(root, btn.dataset.mode, mode === 'login' ? root.querySelector('#login-username')?.value || '' : '');
    });

    root.querySelectorAll('[data-pass-toggle]').forEach((btn) => {
      btn.onclick = () => {
        const input = btn.parentElement.querySelector('input');
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.classList.toggle('on', show);
        btn.title = show ? '隐藏密码' : '显示密码';
        btn.setAttribute('aria-label', btn.title);
        input.focus();
      };
    });

    const errorBox = root.querySelector('#auth-error');
    root.querySelector('#auth-form').onsubmit = async (e) => {
      e.preventDefault();
      errorBox.style.display = 'none';
      const data = Object.fromEntries(new FormData(e.target).entries());
      const submit = e.target.querySelector('button[type="submit"]');
      submit.disabled = true;
      const text = submit.textContent;
      submit.textContent = '处理中…';
      try {
        if (mode === 'login') {
          await App.api.post('/auth/login', data);
          localStorage.setItem('cann:has-session', '1');
          await App.start();
        } else {
          await App.api.post('/auth/register', data);
          U.toast('注册申请已提交，请等待管理员审批');
          renderLogin(root, 'login', data.username);
        }
      } catch (err) {
        errorBox.style.display = 'block';
        errorBox.textContent = err.message;
        submit.disabled = false;
        submit.textContent = text;
      }
    };
  }

  App.views = App.views || {};
  App.views.login = renderLogin;
})();
