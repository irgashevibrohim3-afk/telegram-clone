window.TC = window.TC || {};
TC.Api = (function() {
  const BASE = window.location.origin;

  function getToken() { return TC.Storage.getToken(); }
  function setToken(token) { TC.Storage.setToken(token); }
  function clearToken() { TC.Storage.clearToken(); }

  async function request(path, options = {}) {
    const url = path.startsWith('http') ? path : `${BASE}${path}`;
    const headers = { ...options.headers };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    let res;
    // Бесплатный сервер Render спит: первый запрос после пробуждения
    // получает 502. Для GET и авторизации повторяем с паузами, пока
    // сервер не проснётся (POST сообщений НЕ повторяем автоматически —
    // мог бы продублировать уже отправленное).
    const isAuthPath = path.includes('/auth/');
    const isGet = !options.method || options.method === 'GET';
    let attempt = 0;
    while (true) {
      try {
        res = await fetch(url, { ...options, headers });
      } catch (e) {
        if ((isGet || isAuthPath) && attempt < 6) {
          attempt++;
          await new Promise(r => setTimeout(r, 3000 * attempt));
          continue;
        }
        throw e;
      }
      if (res.status >= 500 && (isGet || isAuthPath) && attempt < 6) {
        attempt++;
        await new Promise(r => setTimeout(r, 3000 * attempt));
        continue;
      }
      break;
    }

    if (res.status === 401 && token && !options._retry) {
      const refresh = TC.Storage.getRefresh();
      if (refresh) {
        try {
          const rr = await fetch(`${BASE}/auth/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refresh_token: refresh })
          });
          if (rr.ok) {
            const data = await rr.json();
            setToken(data.access_token);
            TC.Storage.setRefresh(data.refresh_token);
            headers.Authorization = `Bearer ${data.access_token}`;
            res = await fetch(url, { ...options, headers, _retry: true });
          } else if (rr.status >= 500) {
            // Сервер спит/просыпается (Render отдаёт 502): это НЕ протухший
            // токен — токены не трогаем, ошибку пробрасываем как сетевую,
            // вызывающий код положит сообщение в офлайн-очередь.
            const netErr = new Error('Сервер просыпается… попробуйте ещё раз через минуту');
            netErr.status = rr.status;
            throw netErr;
          } else {
            clearToken();
            TC.Storage.clearRefresh();
            location.hash = '#auth';
            throw new Error(TC.I18n.t('error_auth'));
          }
        } catch (err) {
          if (err && (err.name === 'TypeError' || err.status >= 500)) throw err;
          clearToken();
          TC.Storage.clearRefresh();
          location.hash = '#auth';
          throw new Error(TC.I18n.t('error_auth'));
        }
      } else {
        clearToken();
        location.hash = '#auth';
        throw new Error(TC.I18n.t('error_auth'));
      }
    }

    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).detail || ''; } catch {}
      if (res.status >= 500 && (!detail || detail.length > 120 || /<html|internal server/i.test(detail))) {
        detail = 'Сервер просыпается… попробуйте ещё раз через минуту';
      }
      if (!detail) detail = await res.text().catch(() => '');
      const err = new Error(detail || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }

    if (res.status === 204) return null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) return res.json();
    return res.text();
  }

  return {
    get(path, headers = {}) { return request(path, { method: 'GET', headers }); },
    post(path, body, headers = {}) {
      if (body instanceof FormData) return request(path, { method: 'POST', body, headers });
      return request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    },
    patch(path, body, headers = {}) {
      return request(path, { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    },
    del(path, headers = {}) { return request(path, { method: 'DELETE', headers }); },
    put(path, body, headers = {}) {
      return request(path, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    },
    setToken, clearToken, getToken
  };
})();
window.TC = TC;
