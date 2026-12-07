window.TC = window.TC || {};
// Фирменные SVG-иконки темы (must совпадать с разметкой кнопок в index.html)
const ICON_MOON = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a7 7 0 0 0 9.7 9.7Z"/></svg>';
const ICON_SUN = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/></svg>';
TC.UI = {
  contextMenu: { el: null, messageId: null, x: 0, y: 0 },
  init() {
    this.initTheme();
    this.applyChatBackground();
    this.initMobileNav();
    this.initInstall();
    this.initContextMenu();
    this.initModals();
    this.initChatHeader();
    this.initTypingIndicator();
  },
  initTheme() {
    const theme = TC.Storage.getTheme();
    this.applyThemeAttr(theme);
    const sel = document.getElementById('settings-theme');
    if (sel) sel.value = theme;
    // «Системная» тема следит за темой телефона в реальном времени
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => {
        if (TC.Storage.getTheme() === 'system') {
          this.applyThemeAttr('system');
          this.syncThemeUI();
        }
      };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
    this.syncThemeUI();
  },
  applyThemeAttr(theme) {
    // data-theme="system" сам по себе тёмным не станет: атрибут всегда
    // конкретный — dark или light, — а выбор «system» хранится отдельно.
    const resolved = theme === 'system'
      ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : theme;
    document.documentElement.setAttribute('data-theme', resolved);
  },
  effectiveIsDark() {
    return document.documentElement.getAttribute('data-theme') === 'dark';
  },
  syncThemeUI() {
    const stored = TC.Storage.getTheme();
    const names = { system: 'Системная', light: 'Светлая', dark: 'Тёмная' };
    const mLabel = document.getElementById('m-theme-label');
    if (mLabel) mLabel.textContent = names[stored] || 'Системная';
    const sel = document.getElementById('settings-theme');
    if (sel && sel.value !== stored) sel.value = stored;
    const toggle = document.getElementById('m-btn-theme-toggle');
    if (toggle) {
      const dark = this.effectiveIsDark();
      toggle.innerHTML = dark ? ICON_SUN : ICON_MOON;
      toggle.title = dark ? 'Светлая тема' : 'Тёмная тема';
    }
    const langLabel = document.getElementById('m-language-label');
    if (langLabel) langLabel.textContent = (TC.I18n && TC.I18n.current === 'en') ? 'English' : 'Русский';
  },
  applyChatBackground() {
    // Фон области переписки: своё фото (URL из БД) или готовый градиент.
    // Значение хранится в tc_chat_bg и применяется на обоих экранах.
    const bg = TC.Storage.get('tc_chat_bg', null);
    ['messages-wrap', 'm-messages-wrap', 'call-window'].forEach(id => {
      const w = document.getElementById(id);
      if (!w) return;
      w.style.backgroundImage = '';
      w.style.backgroundSize = '';
      w.style.backgroundPosition = '';
      w.style.backgroundRepeat = '';
      if (!bg) return;
      if (bg.type === 'image' && bg.url) {
        w.style.backgroundImage = `url("${bg.url}")`;
        w.style.backgroundSize = 'cover';
        w.style.backgroundPosition = 'center';
        w.style.backgroundRepeat = 'no-repeat';
      } else if (bg.type === 'gradient' && bg.css) {
        w.style.backgroundImage = bg.css;
        w.style.backgroundSize = 'cover';
      }
    });
  },
  async showSessions() {
    try {
      const data = await TC.Api.get('/sessions');
      const list = Array.isArray(data) ? data : (data.items || []);
      if (!list.length) { this.showToast('Активных сессий не найдено'); return; }
      const lines = list.map((s, i) => {
        const dev = s.device_name || s.user_agent || 'Устройство';
        const ip = s.ip_address || s.ip || '';
        return `${i + 1}. ${dev}${ip ? ' · ' + ip : ''}`;
      });
      alert(`Активные сессии (${list.length}):\n` + lines.join('\n'));
    } catch { this.showToast('Не удалось загрузить сессии'); }
  },

  fillProfileInputs(force = false) {
    try {
      const user = TC.Storage.get('tc_user', null);
      if (!user) return;
      [['settings-first-name', 'pp-first-name', 'first_name'],
       ['settings-last-name', 'pp-last-name', 'last_name'],
       ['settings-username', 'pp-username', 'username']].forEach(([a, b, key]) => {
        [a, b].forEach(id => {
          const el = document.getElementById(id);
          if (el && (force || !el.value)) el.value = user[key] || '';
        });
      });
    } catch {}
  },
  setTheme(theme) {
    TC.Storage.setTheme(theme);
    this.applyThemeAttr(theme);
    this.syncThemeUI();
  },
  initMobileNav() {
    const backs = document.querySelectorAll('.back-btn');
    backs.forEach(btn => btn.addEventListener('click', () => TC.App.goBack()));
    document.getElementById('m-btn-compose')?.addEventListener('click', () => TC.App.switchScreen('mobile-contacts'));
    document.getElementById('m-btn-back-contacts')?.addEventListener('click', () => TC.App.switchScreen('mobile-chats'));
    document.getElementById('m-btn-back-profile')?.addEventListener('click', () => TC.App.switchScreen('mobile-chats'));
    const mContactSearch = document.getElementById('m-contacts-search');
    if (mContactSearch) {
      mContactSearch.addEventListener('input', (e) => TC.Chat.renderContacts(e.target.value));
    }
    // ☰ в шапке списка чатов — открыть профиль
    document.getElementById('m-btn-menu')?.addEventListener('click', () => {
      TC.App.switchScreen('mobile-profile');
      if (TC.Auth && TC.Auth.initProfile) TC.Auth.initProfile();
      this.syncThemeUI();
    });
    // 🌙/☀️ в шапке — тёмная тема в один клик
    document.getElementById('m-btn-theme-toggle')?.addEventListener('click', () => {
      this.setTheme(this.effectiveIsDark() ? 'light' : 'dark');
    });
    // Пункт «Тема» в профиле — цикл: системная → светлая → тёмная
    document.getElementById('m-btn-theme')?.addEventListener('click', () => {
      const order = ['system', 'light', 'dark'];
      const cur = TC.Storage.getTheme();
      this.setTheme(order[(order.indexOf(cur) + 1) % order.length]);
    });
    // Пункт «Язык» в профиле
    document.getElementById('m-btn-language')?.addEventListener('click', () => {
      TC.I18n.set(TC.I18n.current === 'ru' ? 'en' : 'ru');
      this.syncThemeUI();
    });
    // Пункт «Активные сессии» в профиле
    document.getElementById('m-btn-sessions')?.addEventListener('click', () => this.showSessions());
    // ✏️ в профиле — окно профиля с редактированием
    document.getElementById('m-btn-edit-profile')?.addEventListener('click', () => {
      document.getElementById('modal-profile')?.classList.remove('hidden');
      this.fillProfileInputs();
    });
  },
  initInstall() {
    const hideInstallButtons = () => {
      ['btn-install-app', 'm-btn-install'].forEach(id => {
        const b = document.getElementById(id);
        if (b) b.style.display = 'none';
      });
    };
    // Уже открыто как установленное приложение — кнопки установки прячем
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) {
      hideInstallButtons();
      return;
    }
    const markReady = () => {
      ['btn-install-app', 'm-btn-install'].forEach(id => {
        document.getElementById(id)?.classList.add('install-ready');
      });
    };
    // Событие установки мог поймать ранний скрипт в <head> до нас
    if (window.__deferredInstallPrompt) {
      this._installPrompt = window.__deferredInstallPrompt;
      markReady();
    }
    // Запоминаем событие установки (Android/Chrome), чтобы показать
    // настоящую кнопку «Установить»; где его нет — показываем инструкцию.
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      window.__deferredInstallPrompt = e;
      this._installPrompt = e;
      markReady();
      TC.UI.showToast('Tinsel можно установить на телефон — кнопка «Установить» в профиле и настройках', 6000);
    });
    window.addEventListener('appinstalled', () => {
      hideInstallButtons();
      TC.UI.showToast('Приложение установлено 🎉');
    });
    const onClick = async () => {
      if (this._installPrompt) {
        this._installPrompt.prompt();
        try { await this._installPrompt.userChoice; } catch {}
        this._installPrompt = null;
        ['btn-install-app', 'm-btn-install'].forEach(id => {
          document.getElementById(id)?.classList.remove('install-ready');
        });
        return;
      }
      const ua = navigator.userAgent || '';
      const isIOS = /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1);
      const isMac = /Macintosh/.test(ua) && !isIOS;
      const isAndroid = /Android/.test(ua);
      const inApp = /Telegram|Instagram|FBAN|FBAV|MicroMessenger|VKClient/i.test(ua);
      if (inApp) {
        this.showToast('Вы открыли ссылку внутри приложения (Telegram) — там установка запрещена. Откройте tinsel-alpha-chat.onrender.com в браузере Chrome → меню ⋮ → «Установить приложение»', 8000);
      } else if (isIOS) {
        this.showToast('Нажмите «Поделиться» → «На экран Домой» — приложение появится на телефоне', 8000);
      } else if (isMac) {
        this.showToast('В Safari откройте меню «Файл» → «Добавить в док» — Tinsel появится как приложение в Dock', 8000);
      } else if (isAndroid) {
        this.showToast('Меню ⋮ в Chrome → «Установить приложение». Если пункта пока нет — попользуйтесь чатом минуту: Chrome предложит установку после активности', 8000);
      } else {
        this.showToast('Откройте сайт в Chrome (не внутри Telegram) → меню ⋮ → «Установить приложение»', 8000);
      }
    };
    document.getElementById('btn-install-app')?.addEventListener('click', onClick);
    document.getElementById('m-btn-install')?.addEventListener('click', onClick);
  },
  initContextMenu() {
    const menu = document.getElementById('context-menu');
    const mMenu = document.getElementById('m-context-menu');
    const hide = () => {
      menu.classList.add('hidden');
      mMenu.classList.add('hidden');
    };
    document.addEventListener('click', hide);
    document.addEventListener('scroll', hide);
    [menu, mMenu].forEach(el => {
      el.addEventListener('click', (e) => {
        const action = e.target.dataset.action;
        if (!action) return;
        hide();
        if (action === 'cancel') return;
        TC.UI.handleContextAction(action);
      });
    });
    document.addEventListener('contextmenu', (e) => {
      const msg = e.target.closest('.message');
      if (!msg) return;
      e.preventDefault();
      this.showContextMenu(msg.dataset.messageId, e.clientX, e.clientY);
    });
    let pressTimer;
    document.addEventListener('touchstart', (e) => {
      const msg = e.target.closest('.message');
      if (!msg) return;
      pressTimer = setTimeout(() => {
        this.showContextMenu(msg.dataset.messageId, e.touches[0].clientX, e.touches[0].clientY, true);
      }, 600);
    }, { passive: true });
    document.addEventListener('touchend', () => clearTimeout(pressTimer));
    document.addEventListener('touchmove', () => clearTimeout(pressTimer));
  },
  showContextMenu(messageId, x, y, mobile = false) {
    const menu = mobile ? document.getElementById('m-context-menu') : document.getElementById('context-menu');
    if (!menu) return;
    this.contextMenu.messageId = messageId;
    // Пункты зависят от автора: «Изменить» и «Удалить для всех» — только свои
    const msgEl = document.querySelector(`.message[data-message-id="${messageId}"]`);
    const mine = msgEl ? msgEl.classList.contains('me') : false;
    menu.querySelectorAll('[data-action="edit"], [data-action="delete_for_all"]').forEach(el => {
      el.style.display = mine ? '' : 'none';
    });
    const pinItem = menu.querySelector('[data-action="pin"]');
    if (pinItem) {
      pinItem.textContent = msgEl && msgEl.querySelector('.pin-mark') ? 'Открепить' : 'Закрепить';
    }
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    menu.classList.remove('hidden');
  },
  handleContextAction(action) {
    const id = this.contextMenu.messageId;
    if (!id) return;
    switch (action) {
      case 'reply': TC.Messages.replyTo(id); break;
      case 'select': TC.Messages.startSelection(id); break;
      case 'edit': TC.Messages.editMessage(id); break;
      case 'delete': TC.Messages.deleteMessage(id, false); break;
      case 'delete_for_all': TC.Messages.deleteMessage(id, true); break;
      case 'forward': TC.Messages.forward(id); break;
      case 'pin': TC.Messages.pin(id); break;
      case 'copy': TC.Messages.copy(id); break;
    }
  },
  initModals() {
    document.getElementById('btn-settings')?.addEventListener('click', () => {
      document.getElementById('modal-settings').classList.remove('hidden');
      this.fillProfileInputs();
    });
    // Человечек открывает именно ПРОФИЛЬ (аватар/имя/username/сессии/выход),
    // а слайдеры — НАСТРОЙКИ (тема/фон/пуш/установка/пароль): разный функционал.
    document.getElementById('btn-profile')?.addEventListener('click', () => {
      document.getElementById('modal-profile')?.classList.remove('hidden');
      if (TC.Auth && TC.Auth.initProfile) TC.Auth.initProfile();
      this.fillProfileInputs(true);
    });
    // Сохранить имя/фамилию/username (PATCH /users/me; пустое поле = не менять)
    const saveProfile = async () => {
      const getVal = (id) => (document.getElementById(id)?.value || '').trim();
      const f = getVal('pp-first-name') || getVal('settings-first-name');
      const l = getVal('pp-last-name') || getVal('settings-last-name');
      const uRaw = (getVal('pp-username') || getVal('settings-username')).replace(/^@+/, '');
      const cur = TC.Storage.get('tc_user', null);
      const body = { first_name: f || null, last_name: l || null };
      if (uRaw && (!cur || uRaw.toLowerCase() !== (cur.username || '').toLowerCase())) {
        body.username = uRaw;
      }
      try {
        await TC.Api.patch('/users/me', body);
        TC.UI.showToast('Профиль сохранён');
        if (TC.Auth && TC.Auth.initProfile) await TC.Auth.initProfile();
        this.fillProfileInputs(true);
      } catch (err) {
        TC.UI.showToast(err.message || 'Не удалось сохранить профиль');
      }
    };
    document.getElementById('settings-save-profile')?.addEventListener('click', saveProfile);
    document.getElementById('pp-save-profile')?.addEventListener('click', saveProfile);
    document.getElementById('pp-btn-sessions')?.addEventListener('click', () => this.showSessions());
    document.getElementById('pp-btn-logout')?.addEventListener('click', () => TC.App.logout());
    // Аватар: кнопка открывает выбор файла, файл уходит в POST /users/me/avatar
    const bindAvatar = (btnId, inputId) => {
      const input = document.getElementById(inputId);
      document.getElementById(btnId)?.addEventListener('click', () => {
        input?.click();
      });
      input?.addEventListener('change', async () => {
        const file = input.files && input.files[0];
        if (!file) return;
        const fd = new FormData();
        fd.append('file', file);
        try {
          await TC.Api.post('/users/me/avatar', fd);
          TC.UI.showToast('Аватар обновлён');
          if (TC.Auth && TC.Auth.initProfile) await TC.Auth.initProfile();
        } catch (err) {
          TC.UI.showToast(err.message || 'Не удалось загрузить аватар');
        }
        input.value = '';
      });
    };
    bindAvatar('settings-avatar-btn', 'settings-avatar-input');
    bindAvatar('pp-avatar-btn', 'pp-avatar-input');
    // Фон чатов: пресеты-градиенты, своё фото (в БД) и сброс
    const BG_PRESETS = {
      sunset: 'linear-gradient(135deg,#ff9966 0%,#ff5e62 100%)',
      night: 'linear-gradient(135deg,#0f2027 0%,#2c5364 100%)',
      forest: 'linear-gradient(135deg,#134e5e 0%,#71b280 100%)',
    };
    document.querySelectorAll('[data-bg-preset]').forEach(btn => {
      btn.addEventListener('click', () => {
        const css = BG_PRESETS[btn.dataset.bgPreset];
        if (!css) return;
        TC.Storage.set('tc_chat_bg', { type: 'gradient', css });
        this.applyChatBackground();
      });
    });
    const bgInput = document.getElementById('settings-bg-input');
    document.getElementById('settings-bg-photo')?.addEventListener('click', () => {
      bgInput?.click();
    });
    bgInput?.addEventListener('change', async () => {
      const file = bgInput.files && bgInput.files[0];
      if (!file) return;
      const fd = new FormData();
      fd.append('file', file);
      try {
        const res = await TC.Api.post('/media/upload', fd);
        TC.Storage.set('tc_chat_bg', { type: 'image', url: res.media_url });
        this.applyChatBackground();
        TC.UI.showToast('Фон чатов обновлён');
      } catch (err) {
        TC.UI.showToast(err.message || 'Не удалось поставить фон');
      }
      bgInput.value = '';
    });
    document.getElementById('settings-bg-reset')?.addEventListener('click', () => {
      TC.Storage.set('tc_chat_bg', null);
      this.applyChatBackground();
    });
    document.getElementById('modal-close')?.addEventListener('click', () => {
      document.getElementById('modal-settings').classList.add('hidden');
    });
    document.getElementById('modal-close-profile')?.addEventListener('click', () => {
      document.getElementById('modal-profile')?.classList.add('hidden');
    });
    document.getElementById('modal-profile-backdrop')?.addEventListener('click', () => {
      document.getElementById('modal-profile')?.classList.add('hidden');
    });
    document.getElementById('modal-backdrop')?.addEventListener('click', () => {
      document.getElementById('modal-settings').classList.add('hidden');
    });
    document.getElementById('settings-theme')?.addEventListener('change', (e) => this.setTheme(e.target.value));
    document.getElementById('settings-language')?.addEventListener('change', (e) => TC.I18n.set(e.target.value));
    document.getElementById('settings-change-password')?.addEventListener('click', () => {
      document.getElementById('modal-settings').classList.add('hidden');
      document.getElementById('modal-password').classList.remove('hidden');
    });
    document.getElementById('modal-password-close')?.addEventListener('click', () => {
      document.getElementById('modal-password').classList.add('hidden');
    });
    document.getElementById('modal-password-backdrop')?.addEventListener('click', () => {
      document.getElementById('modal-password').classList.add('hidden');
    });
    document.getElementById('form-password-change')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await TC.Api.post('/users/me/password', { old_password: fd.get('old_password'), new_password: fd.get('new_password') });
        alert(TC.I18n.t('password_changed'));
        document.getElementById('modal-password').classList.add('hidden');
        e.target.reset();
      } catch (err) {
        alert(err.message || TC.I18n.t('error_unknown'));
      }
    });
  },
  initChatHeader() {
    // 📌 Закреплённые сообщения чата (отдельный экран, чат скрывается)
    document.getElementById('btn-pin-message')?.addEventListener('click', () => this.togglePinnedView());
    document.getElementById('btn-pinned-back')?.addEventListener('click', () => this.closePinnedView());
    // 🔍 Поиск сообщений в текущем чате
    document.getElementById('btn-search-chat')?.addEventListener('click', () => this.searchInChat());
    // ⋮ Меню чата (десктоп и мобильный)
    ['btn-chat-options', 'm-btn-chat-options'].forEach(id => {
      document.getElementById(id)?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.showChatOptions(e.currentTarget);
      });
    });
    // Крестики у плашек закреплённого — открепляют по-настоящему (как в Telegram)
    const closePinned = async () => {
      const bar = document.getElementById('pinned-bar');
      const mid = bar ? bar.dataset.messageId : null;
      document.getElementById('pinned-bar')?.classList.add('hidden');
      document.getElementById('m-pinned-bar')?.classList.add('hidden');
      if (mid) {
        try { await TC.Api.del(`/messages/${mid}/pin`); } catch {}
        if (TC.Chat.currentChatId) TC.Messages.loadMessages(TC.Chat.currentChatId);
      }
    };
    document.getElementById('btn-close-pinned')?.addEventListener('click', (e) => {
      e.stopPropagation();
      closePinned();
    });
    document.getElementById('m-btn-close-pinned')?.addEventListener('click', (e) => {
      e.stopPropagation();
      closePinned();
    });
    // Клик по плашке закреплённого — прокрутить к сообщению
    ['pinned-bar', 'm-pinned-bar'].forEach(id => {
      document.getElementById(id)?.addEventListener('click', (e) => {
        if (e.target.closest('.pinned-close')) return;
        const clickedItem = e.target.closest('.pinned-item');
        const mid = clickedItem ? clickedItem.dataset.messageId : e.currentTarget.dataset.messageId;
        const target = mid ? document.querySelector(`.message[data-message-id="${mid}"]`) : null;
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          target.classList.add('flash');
          setTimeout(() => target.classList.remove('flash'), 1300);
        }
      });
    });
  },

  async showPinnedBar() {
    const cid = TC.Chat.currentChatId;
    if (!cid) return;
    try {
      const pins = await TC.Api.get(`/messages/pinned?chat_id=${cid}`);
      const bars = ['pinned-bar', 'm-pinned-bar']
        .map(id => document.getElementById(id))
        .filter(Boolean);
      if (!pins || !pins.length) {
        bars.forEach(b => b.classList.add('hidden'));
        return;
      }
      const itemsHtml = pins.map(p => {
        const t = p.text || p.media_file_name || 'Вложение';
        return `<div class="pinned-item" data-message-id="${p.id}">📌 ${TC.UI.escapeHtml(t.slice(0, 120))}</div>`;
      }).join('');
      bars.forEach(b => {
        b.dataset.messageId = pins[0].id;
        b.classList.remove('hidden');
      });
      ['pinned-text', 'm-pinned-text'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = itemsHtml;
      });
    } catch {}
  },

  async togglePinnedView() {
    // 📌 сверху открывает ОТДЕЛЬНЫЙ экран только с закреплёнными —
    // весь чат при этом скрывается (как просил пользователь).
    const view = document.getElementById('pinned-view');
    if (!view) return;
    if (!view.classList.contains('hidden')) {
      this.closePinnedView();
      return;
    }
    if (!TC.Chat.currentChatId) {
      TC.UI.showToast('Сначала выберите чат');
      return;
    }
    await this.renderPinnedList();
    document.querySelector('.app-shell')?.classList.add('pinned-open');
    view.classList.remove('hidden');
  },

  closePinnedView() {
    document.querySelector('.app-shell')?.classList.remove('pinned-open');
    document.getElementById('pinned-view')?.classList.add('hidden');
  },

  async renderPinnedList() {
    const cid = TC.Chat.currentChatId;
    const listEl = document.getElementById('pinned-list');
    if (!cid || !listEl) return;
    try {
      const pins = await TC.Api.get(`/messages/pinned?chat_id=${cid}`);
      listEl.innerHTML = '';
      if (!pins || !pins.length) {
        listEl.innerHTML = '<div class="search-empty"><div class="search-empty-title">Нет закреплённых сообщений</div><div class="search-empty-hint">Закрепите сообщение из его меню</div></div>';
        return;
      }
      const me = TC.Storage.get('tc_user');
      pins.forEach(p => {
        const item = document.createElement('div');
        item.className = 'search-result-item';
        item.dataset.messageId = p.id;
        const name = me && p.sender_id === me.id
          ? 'Вы'
          : `${p.sender_first_name || ''} ${p.sender_last_name || ''}`.trim() || p.sender_username || '';
        const text = p.text || p.media_file_name || 'Вложение';
        const time = new Date(p.created_at).toLocaleTimeString(
          TC.I18n.current === 'ru' ? 'ru-RU' : 'en-US', { hour: '2-digit', minute: '2-digit' });
        item.innerHTML = `<div class="chat-item-avatar">${p.sender_avatar_url ? `<img src="${p.sender_avatar_url}" alt=""/>` : '👤'}</div>
          <div class="chat-item-info">
            <div class="chat-item-header"><div class="chat-item-title"></div><div class="chat-item-time"></div></div>
            <div class="chat-item-preview"><div class="chat-item-text"></div></div>
          </div>
          <button type="button" class="icon-btn pinned-unpin" title="Открепить">✕</button>`;
        item.querySelector('.chat-item-title').textContent = name;
        item.querySelector('.chat-item-time').textContent = time;
        item.querySelector('.chat-item-text').textContent = '📌 ' + text;
        item.addEventListener('click', async (e) => {
          if (e.target.closest('.pinned-unpin')) return;
          this.closePinnedView();
          await TC.Messages.loadMessages(cid);
          const target = document.querySelector(`.message[data-message-id="${p.id}"]`);
          if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            target.classList.add('flash');
            setTimeout(() => target.classList.remove('flash'), 1300);
          } else {
            TC.UI.showToast('Сообщение не на экране — обнови чат');
          }
        });
        item.querySelector('.pinned-unpin')?.addEventListener('click', async (e) => {
          e.stopPropagation();
          try { await TC.Api.del(`/messages/${p.id}/pin`); } catch {}
          TC.Messages.loadMessages(cid);
          await this.renderPinnedList();
          const view = document.getElementById('pinned-view');
          if (view && !view.classList.contains('hidden')) {
            const left = listEl.querySelectorAll('.search-result-item');
            if (!left.length) this.closePinnedView();
          }
        });
        listEl.appendChild(item);
      });
    } catch {
      TC.UI.showToast('Не удалось загрузить закреплённые');
    }
  },

  async togglePinnedBar() {
    const bar = document.getElementById('pinned-bar');
    if (bar && !bar.classList.contains('hidden')) {
      bar.classList.add('hidden');
      document.getElementById('m-pinned-bar')?.classList.add('hidden');
      return;
    }
    await this.showPinnedBar();
    const after = document.getElementById('pinned-bar');
    if (after && after.classList.contains('hidden')) {
      TC.UI.showToast('В этом чате нет закреплённых сообщений');
    }
  },

  async searchInChat() {
    const cid = TC.Chat.currentChatId;
    if (!cid) return;
    const q = prompt('Найти в чате:');
    if (!q || !q.trim()) return;
    try {
      const res = await TC.Api.get(`/messages/search?q=${encodeURIComponent(q.trim())}&chat_id=${cid}`);
      const list = Array.isArray(res) ? res : [];
      if (!list.length) {
        TC.UI.showToast('Ничего не найдено');
        return;
      }
      TC.UI.showToast(`Найдено: ${list.length}`);
      const el = document.querySelector(`.message[data-message-id="${list[0].id}"]`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('flash');
        setTimeout(() => el.classList.remove('flash'), 1300);
      } else {
        TC.UI.showToast('Сообщение не на экране — обнови чат');
      }
    } catch {
      TC.UI.showToast('Ошибка поиска');
    }
  },

  showChatOptions(anchor) {
    document.querySelector('.chat-options-menu')?.remove();
    const menu = document.createElement('div');
    menu.className = 'context-menu chat-options-menu';
    menu.innerHTML = `
      <div class="cm-item" data-op="info">Информация о чате</div>
      <div class="cm-item" data-op="pinned">Закреплённые сообщения</div>
      <div class="cm-item" data-op="clear">Очистить переписку (для меня)</div>`;
    document.body.appendChild(menu);
    const r = anchor.getBoundingClientRect();
    menu.style.position = 'fixed';
    menu.style.top = (r.bottom + 6) + 'px';
    menu.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
    menu.style.left = 'auto';
    const close = () => {
      menu.remove();
      document.removeEventListener('click', outside);
    };
    const outside = (e) => {
      if (!menu.contains(e.target)) close();
    };
    setTimeout(() => document.addEventListener('click', outside), 0);
    menu.addEventListener('click', async (e) => {
      const op = e.target.dataset ? e.target.dataset.op : null;
      close();
      if (!op) return;
      if (op === 'info') await this.chatInfo();
      else if (op === 'pinned') await this.togglePinnedView();
      else if (op === 'clear') await this.clearChatHistory();
    });
  },

  async chatInfo() {
    const cid = TC.Chat.currentChatId;
    if (!cid) return;
    try {
      const members = await TC.Api.get(`/chats/${cid}/members`);
      const me = TC.Storage.get('tc_user');
      const other = (members || []).find(m => !me || m.user_id !== me.id);
      const lines = [TC.Chat.currentChatTitle || 'Чат'];
      if (other) {
        lines.push(`@${other.username}`);
        lines.push(other.is_online ? 'Онлайн' : 'Был недавно');
      }
      lines.push(`Участников: ${(members || []).length}`);
      alert(lines.join('\n'));
    } catch {
      TC.UI.showToast('Не удалось загрузить информацию');
    }
  },

  async clearChatHistory() {
    const cid = TC.Chat.currentChatId;
    if (!cid) return;
    if (!confirm('Очистить переписку? Сообщения исчезнут только у тебя.')) return;
    try {
      const ids = [];
      let offset = 0;
      while (true) {
        const list = await TC.Api.get(`/messages?chat_id=${cid}&limit=100&offset=${offset}`);
        if (!list || !list.length) break;
        list.forEach(m => ids.push(m.id));
        if (list.length < 100) break;
        offset += list.length;
      }
      for (const id of ids) {
        try { await TC.Api.del(`/messages/${id}?for_all=false`); } catch {}
      }
      TC.Messages.loadMessages(cid);
      TC.Chat.loadChats();
      TC.UI.showToast('Переписка очищена');
    } catch {
      TC.UI.showToast('Не удалось очистить переписку');
    }
  },

  initTypingIndicator() {
    ['message-input', 'm-message-input'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      let timer;
      el.addEventListener('input', () => {
        clearTimeout(timer);
        TC.WS.sendTyping(TC.Chat.currentChatId);
        timer = setTimeout(() => TC.WS.sendTyping(TC.Chat.currentChatId, false), 2000);
      });
    });
  },
  showToast(msg, ms = 2000) {
    const toast = document.createElement('div');
    toast.textContent = msg;
    toast.style.cssText = 'position:fixed;bottom:100px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.75);color:#fff;padding:8px 14px;border-radius:20px;font-size:13px;z-index:3000;white-space:nowrap;';
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), ms);
  },
  escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }
};
window.TC = TC;
