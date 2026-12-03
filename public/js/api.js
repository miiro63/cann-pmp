(function () {
  const App = (window.App = window.App || {});

  function qs(params) {
    if (!params) return '';
    const usp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== null && v !== undefined && v !== '' && v !== 'all') usp.set(k, v);
    });
    const s = usp.toString();
    return s ? `?${s}` : '';
  }

  async function request(path, options = {}) {
    const { method = 'GET', body, params } = options;
    const res = await fetch(`/api${path}${qs(params)}`, {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      if (!res.ok) throw new Error(`请求失败（${res.status}）`);
      return res;
    }
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 401 && App.onUnauthorized) App.onUnauthorized();
      const err = new Error(data.error || '请求失败');
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  App.api = {
    get: (path, params) => request(path, { params }),
    post: (path, body) => request(path, { method: 'POST', body }),
    patch: (path, body) => request(path, { method: 'PATCH', body }),
    put: (path, body) => request(path, { method: 'PUT', body }),
    del: (path, body) => request(path, { method: 'DELETE', body }),
    qs,
  };
})();
