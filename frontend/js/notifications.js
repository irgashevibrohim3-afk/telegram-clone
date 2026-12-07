window.TC = window.TC || {};
TC.Notifications = {
  audio: null,
  init() {
    this.audio = new Audio();
    this.audio.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
    document.getElementById('settings-push-btn')?.addEventListener('click', () => this.registerPush());
    document.getElementById('m-btn-push')?.addEventListener('click', () => this.registerPush());
  },
  showBanner(title, body, chatId) {
    // Всплывающее уведомление внутри приложения (как в Telegram):
    // видно, даже если сообщение пришло не в открытый сейчас чат.
    const old = document.getElementById('inapp-banner');
    if (old) old.remove();
    const el = document.createElement('div');
    el.id = 'inapp-banner';
    el.className = 'inapp-banner';
    el.innerHTML = '<div class="inapp-banner-title"></div><div class="inapp-banner-body"></div>';
    el.querySelector('.inapp-banner-title').textContent = title;
    el.querySelector('.inapp-banner-body').textContent = body;
    el.addEventListener('click', async () => {
      el.remove();
      if (chatId && TC.Chat) {
        await TC.Chat.loadChats();
        const item = document.querySelector(
          `#chat-list .chat-item[data-chat-id="${chatId}"], #m-chat-list .chat-item[data-chat-id="${chatId}"]`
        );
        if (item) item.click();
      }
    });
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 6000);
  },

  playSound() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) {
        if (this.audio) this.audio.play().catch(() => {});
        return;
      }
      this._actx = this._actx || new Ctx();
      if (this._actx.state === 'suspended') this._actx.resume().catch(() => {});
      const t = this._actx.currentTime;
      const osc = this._actx.createOscillator();
      const gain = this._actx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
      osc.connect(gain);
      gain.connect(this._actx.destination);
      osc.start(t);
      osc.stop(t + 0.26);
    } catch {
      try { if (this.audio) this.audio.play().catch(() => {}); } catch {}
    }
  },
  updateTitleBadge() {
    const count = TC.Storage.get('tc_unread_total', 0);
    document.title = count > 0 ? `(${count}) ${TC.I18n.t('app_name')}` : TC.I18n.t('app_name');
  },
  setUnreadTotal(n) {
    TC.Storage.set('tc_unread_total', n);
    this.updateTitleBadge();
  },
  async registerPush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      TC.UI.showToast('Push-уведомления не поддерживаются в этом браузере');
      return false;
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission === 'denied') {
        TC.UI.showToast('Уведомления запрещены в браузере. Разрешите их: iPhone — «Настройки» → «Уведомления» → Tinsel; Android — «Настройки» → «Приложения» → Chrome → «Уведомления»; Mac — Safari → Настройки → Веб-сайты → Уведомления. Потом нажмите «Включить» ещё раз', 8000);
        return false;
      }
      if (permission !== 'granted') {
        TC.UI.showToast('Нажмите «Разрешить» в запросе браузера, чтобы включить уведомления', 6000);
        return false;
      }
      const reg = await navigator.serviceWorker.ready;
      // Настоящий публичный ключ VAPID приходит с сервера (хранится в БД)
      const { public_key: publicKey } = await TC.Api.get('/subscriptions/vapid-public');
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: TC.Notifications.urlBase64ToUint8Array(publicKey)
      });
      await TC.Api.post('/subscriptions', {
        endpoint: sub.endpoint,
        p256dh: btoa(String.fromCharCode(...new Uint8Array(sub.getKey('p256dh')))),
        auth: btoa(String.fromCharCode(...new Uint8Array(sub.getKey('auth'))))
      });
      TC.UI.showToast(TC.I18n.t('push_subscribed'));
      return true;
    } catch (err) {
      const ua = navigator.userAgent || '';
      const isSafari = /Safari/.test(ua) && !/Chrome|Chromium|Edg/.test(ua);
      const standalone = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches;
      if (isSafari && !standalone) {
        TC.UI.showToast('В Safari на Маке push работает после установки: «Файл» → «Добавить в док», затем включите уведомления в установленном приложении', 6000);
      } else {
        TC.UI.showToast(TC.I18n.t('push_error'));
      }
      return false;
    }
  },
  urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    return new Uint8Array([...rawData].map(c => c.charCodeAt(0)));
  },
  showNotification(title, body, url = '/') {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      new Notification(title, { body, icon: '/manifest.json', tag: 'msg' });
    }
  },
  requestPermission() {
    if (typeof Notification === 'undefined') return;
    try {
      if (Notification.permission === 'default') Notification.requestPermission();
    } catch {}
  }
};
window.TC = TC;
