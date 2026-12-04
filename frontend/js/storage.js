window.TC = window.TC || {};
TC.Storage = {
  get(key, def = null) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return def;
      return JSON.parse(raw);
    } catch {
      return def;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch {}
  },
  getToken() { return this.get('tc_token'); },
  setToken(token) { this.set('tc_token', token); },
  clearToken() { this.remove('tc_token'); },
  getRefresh() { return this.get('tc_refresh'); },
  setRefresh(token) { this.set('tc_refresh', token); },
  clearRefresh() { this.remove('tc_refresh'); },
  getDraft(chatId) { return this.get(`tc_draft_${chatId}`, ''); },
  saveDraft(chatId, text) { this.set(`tc_draft_${chatId}`, text); },
  clearDraft(chatId) { this.remove(`tc_draft_${chatId}`); },
  getTheme() { return this.get('tc_theme', 'system'); },
  setTheme(v) { this.set('tc_theme', v); },
  getLang() { return this.get('tc_lang', 'ru'); },
  setLang(v) { this.set('tc_lang', v); },
};
window.TC = TC;
