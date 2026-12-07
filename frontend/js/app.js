window.TC = window.TC || {};
TC.App = (function() {
  let currentScreen = null;
  let swReloaded = false;
  // Версия этой страницы. Сравнивается с /version.json на сервере:
  // если сервер новее — вкладка обновится сама.
  const APP_VERSION = 43;
  const screens = ['mobile-chats', 'mobile-chat', 'mobile-contacts', 'mobile-profile'];

  function isMobile() {
    // Телефоны с включённой «версией для ПК» дают ширину ~980px —
    // их спасает сенсорный указатель: на мобильных раскладку берём
    // и там, иначе десктопная вёрстка сжимается в половину экрана.
    return window.innerWidth <= 900
      || (window.innerWidth <= 1100 && window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  }

  async function init() {
    TC.UI.init();
    TC.Media.init();
    TC.Notifications.init();
    TC.Notifications.requestPermission();

    const token = TC.Api.getToken();
    if (token) {
      showApp();
    } else {
      showAuth();
    }

    // Открыли внутри Telegram/WeChat: встроенный браузер часто запрещает
    // камеру/микрофон и режет уведомления — звонки «не соединяются».
    // Один раз за сессию честно предупреждаем и зовём в обычный браузер.
    try {
      const ua = navigator.userAgent || '';
      if (/TelegramAndroid|Telegram-iOS|MicroMessenger/i.test(ua)
          && !sessionStorage.getItem('tc_inapp_warned')) {
        sessionStorage.setItem('tc_inapp_warned', '1');
        setTimeout(() => {
          if (TC.Notifications && TC.Notifications.showBanner) {
            TC.Notifications.showBanner(
              'Вы открыли Tinsel внутри Telegram',
              'Звонки и камера здесь могут не работать. Откройте эту ссылку в обычном Chrome или Safari',
              null
            );
          }
        }, 1500);
      }
    } catch {}

    if ('serviceWorker' in navigator) {
      // updateViaCache: 'none' — проверять обновления sw.js всегда по сети,
      // не брать его из HTTP-кэша (иначе старая версия живёт до суток).
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker
        .register('/sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          reg.update().catch(() => {});
          navigator.serviceWorker.addEventListener('controllerchange', () => {
            // Пришла более новая версия SW — перезагружаемся один раз,
            // чтобы точно открылась свежая версия фронтенда.
            if (!hadController || swReloaded) return;
            swReloaded = true;
            window.location.reload();
          });

          // Периодически спрашиваем у сервера, не вышла ли новая версия.
          // Пока вкладка открыта — она обновится сама, без действий пользователя.
          setInterval(() => reg.update().catch(() => {}), 30000);
        })
        .catch(() => {});

      // Страховка на случай, если Service Worker недоступен/заблокирован:
      // сравниваем версию на сервере с версией в этой странице.
      // Проверяем часто и при возврате на вкладку: после деплоя страница
      // обновляется сама за секунды, без Cmd+R и /update.
      const checkVersion = () => {
        if (typeof fetch !== 'function' || swReloaded) return;
        fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
          .then((r) => r.json())
          .then((data) => {
            if (data && typeof data.version === 'number' && data.version > APP_VERSION && !swReloaded) {
              swReloaded = true;
              window.location.reload();
            }
          })
          .catch(() => {});
      };
      checkVersion();
      setInterval(checkVersion, 15000);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) checkVersion();
      });
      window.addEventListener('online', checkVersion);
    }
  }

  // Пока пользователь внутри приложения, формы входа ВООБЩЕ нет в документе:
  // Safari иначе всплывает свою автоподстановку пароля (плашка с Touch ID)
  // даже по скрытым полям. При выходе (showAuth) форма возвращается на место.
  let detachedAuthEl = null;
  function detachAuthView() {
    const el = document.getElementById('view-auth');
    if (el && el.isConnected) {
      detachedAuthEl = el;
      el.remove();
    }
  }
  function attachAuthView() {
    if (detachedAuthEl && !detachedAuthEl.isConnected) {
      const app = document.getElementById('view-app');
      document.body.insertBefore(detachedAuthEl, app || document.body.firstChild);
      detachedAuthEl = null;
    }
  }

  function showApp() {
    try {
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      document.querySelectorAll('input[type="password"]').forEach((i) => { i.value = ''; i.blur(); });
    } catch {}
    detachAuthView();
    document.getElementById('view-app').classList.remove('hidden');
    if (isMobile()) {
      switchScreen('mobile-chats');
    }
    TC.Chat.loadChats();
    TC.Auth.initProfile();
    TC.WS.connect();
  }

  function showAuth() {
    attachAuthView();
    document.getElementById('view-auth').classList.remove('hidden');
    document.getElementById('view-app').classList.add('hidden');
    TC.Api.clearToken();
    TC.Storage.clearRefresh();
  }

  function logout() {
    TC.Api.clearToken();
    TC.Storage.clearRefresh();
    if (TC.WS.ws) TC.WS.ws.close();
    showAuth();
  }

  async function revokeAll() {
    try {
      await TC.Api.del('/sessions/all');
      TC.UI.showToast(TC.I18n.t('all_sessions_revoked'));
    } catch {}
  }

  function switchScreen(screenId) {
    screens.forEach(s => {
      const el = document.getElementById(s);
      if (el) {
        el.classList.toggle('active', s === screenId);
        // КРИТИЧНО: .hidden { display:none !important } перекрывает
        // .mobile-screen.active — без снятия hidden экран чата/профиля/
        // контактов остаётся невидимым (чёрный экран на телефоне).
        el.classList.toggle('hidden', s !== screenId);
      }
    });
    currentScreen = screenId;
    if (screenId === 'mobile-chats') TC.Chat.loadChats();
    if (screenId === 'mobile-contacts') TC.Chat.renderContacts();
  }

  function goBack() {
    if (!isMobile()) return;
    const order = ['mobile-chats', 'mobile-chat', 'mobile-contacts', 'mobile-profile'];
    const idx = order.indexOf(currentScreen);
    if (idx > 0) switchScreen(order[idx - 1]);
  }

  window.addEventListener('storage', (e) => {
    if (e.key === 'tc_theme') TC.UI.setTheme(e.newValue || 'system');
    if (e.key === 'tc_lang') TC.I18n.set(e.newValue || 'ru');
  });

  document.getElementById('m-btn-logout')?.addEventListener('click', logout);

  // Auth form handlers
  // Переключение вкладок «Войти» / «Регистрация» / «Создать» / «Войти (ссылка)»
  function switchAuthTab(tab) {
    document.querySelectorAll('.auth-tab').forEach(t => {
      t.classList.toggle('active', t.dataset.tab === tab);
    });
    const loginForm = document.getElementById('form-login');
    const registerForm = document.getElementById('form-register');
    if (loginForm) loginForm.classList.toggle('hidden', tab !== 'login');
    if (registerForm) registerForm.classList.toggle('hidden', tab !== 'register');
    const loginErr = document.getElementById('login-error');
    if (loginErr) loginErr.style.display = 'none';
    const regErr = document.getElementById('register-error');
    if (regErr) regErr.style.display = 'none';
  }

  // Любая кнопка с data-tab (вкладки сверху и ссылки «Создать»/«Войти» снизу)
  document.querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => switchAuthTab(btn.dataset.tab));
  });

  document.getElementById('form-login')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await TC.Api.post('/auth/login', {
        username: fd.get('username'),
        password: fd.get('password')
      });
      TC.Api.setToken(res.access_token);
      TC.Storage.setRefresh(res.refresh_token);
      showApp();
    } catch (err) {
      document.getElementById('login-error').style.display = 'block';
      document.getElementById('login-error').textContent = err.message || TC.I18n.t('invalid_credentials');
    }
  });

  document.getElementById('form-register')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const res = await TC.Api.post('/auth/register', {
        username: fd.get('username'),
        password: fd.get('password'),
        email: fd.get('email') || undefined,
        phone: fd.get('phone') || undefined,
        first_name: fd.get('first_name') || undefined,
        last_name: fd.get('last_name') || undefined
      });
      TC.Api.setToken(res.access_token);
      TC.Storage.setRefresh(res.refresh_token);
      showApp();
    } catch (err) {
      document.getElementById('register-error').style.display = 'block';
      document.getElementById('register-error').textContent = err.message || TC.I18n.t('error_unknown');
    }
  });

  // Message send handlers
  ['btn-send', 'm-btn-send'].forEach(id => {
    const btn = document.getElementById(id);
    const input = id === 'btn-send' ? document.getElementById('message-input') : document.getElementById('m-message-input');
    if (!btn || !input) return;
    btn.addEventListener('click', () => {
      const text = input.value.trim();
      if (!text) return;
      TC.Messages.sendMessage(text);
    });
    input.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const text = input.value.trim();
        if (!text) return;
        TC.Messages.sendMessage(text);
      }
    });
    input.addEventListener('input', () => {
      btn.disabled = !input.value.trim();
      TC.Drafts.save(TC.Chat.currentChatId, input.value);
    });
  });

  // New chat
  document.getElementById('btn-new-chat')?.addEventListener('click', () => {
    if (isMobile()) {
      TC.App.switchScreen('mobile-contacts');
    } else {
      // На десктопе мобильный экран контактов не виден — вместо него
      // фокусируем поле поиска людей в сайдбаре: там ищут по @username.
      const s = document.getElementById('chat-search');
      if (s) { s.focus(); s.select(); }
    }
  });

  return {
    init,
    showApp,
    showAuth,
    logout,
    revokeAll,
    switchScreen,
    goBack,
    isMobile
  };
})();
window.TC = TC;

document.addEventListener('DOMContentLoaded', () => TC.App.init());
