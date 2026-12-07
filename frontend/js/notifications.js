window.TC = window.TC || {};
TC.Notifications = {
  audio: null,
  init() {
    this.audio = new Audio();
    this.audio.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
    document.getElementById('settings-push-btn')?.addEventListener('click', () => this.registerPush());
    document.getElementById('m-btn-push')?.addEventListener('click', () => this.registerPush());
  },
  playSound() {
    try { this.audio.play().catch(() => {}); } catch {}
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
      if (permission !== 'granted') {
        TC.UI.showToast('Разрешение на уведомления не выдано');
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
      TC.UI.showToast(TC.I18n.t('push_error'));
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
