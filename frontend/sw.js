const CACHE_NAME = "telegram-clone-v1";
const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/css/variables.css",
  "/css/reset.css",
  "/css/layout.css",
  "/css/chat-list.css",
  "/css/chat-window.css",
  "/css/auth.css",
  "/css/profile.css",
  "/css/mobile.css",
  "/js/i18n.js",
  "/js/storage.js",
  "/js/api.js",
  "/js/ws.js",
  "/js/notifications.js",
  "/js/drafts.js",
  "/js/media.js",
  "/js/ui.js",
  "/js/auth.js",
  "/js/chat.js",
  "/js/messages.js",
  "/js/app.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    })
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    })
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (url.origin === self.location.origin && STATIC_ASSETS.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((resp) => {
          const respClone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, respClone));
          return resp;
        });
      })
    );
    return;
  }

  event.respondWith(fetch(request).catch(() => {
    return caches.match(request);
  }));
});

self.addEventListener("push", (event) => {
  let data = { title: "TelegramClone", body: "Новое сообщение", url: "/" };
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data.body = event.data.text();
    }
  }

  const options = {
    body: data.body || "Новое сообщение",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    data: { url: data.url || "/" },
    vibrate: [200, 100, 200],
    tag: "message"
  };

  event.waitUntil(
    self.registration.showNotification(data.title || "TelegramClone", options)
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data && event.notification.data.url ? event.notification.data.url : "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (client.url.includes(url) && "focus" in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(url);
      }
    })
  );
});
