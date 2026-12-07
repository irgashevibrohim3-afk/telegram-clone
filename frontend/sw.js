// Кэш-версия. При каждом изменении JS/CSS в её номере надо поднимать единицу —
// иначе старые файлы останутся в кэше и на сервере появятся правки,
// а в браузере продолжит работать старая версия.
const CACHE_NAME = "telegram-clone-v35";

const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/offline.html",
  "/icon-192.png",
  "/icon-512.png",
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
  "/js/calls.js",
  "/js/ui.js",
  "/js/auth.js",
  "/js/chat.js",
  "/js/messages.js",
  "/js/app.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      // allSettled: если какой-то файл недоступен, установка всё равно завершится
      Promise.allSettled(STATIC_ASSETS.map((url) => cache.add(url)))
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

// Network-first: сначала берём свежую версию с сервера, кэш — только запасной
// вариант на случай отсутствия сети. Так правки доезжают до браузера сразу.
self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  const isStatic = STATIC_ASSETS.includes(url.pathname);

  event.respondWith(
    fetch(request, { cache: "no-cache" })
      .then((resp) => {
        // 502 от Render при пробуждении бесплатного сервера — не показываем
        // пользователю чужую страницу ошибки: уходим в офлайн-логику ниже
        // (кэш приложения или наша страница «Нет сети»).
        if (resp && resp.status >= 500) {
          throw new Error("Server " + resp.status);
        }
        if (resp && resp.ok) {
          const clone = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
        }
        return resp;
      })
      .catch(async (err) => {
        const cached = await caches.match(request, { ignoreSearch: isStatic });
        if (cached) return cached;
        if (request.mode === "navigate") {
          const home = await caches.match("/index.html");
          if (home) return home;
          const offline = await caches.match("/offline.html");
          if (offline) return offline;
        }
        throw err;
      })
  );
});

self.addEventListener("push", (event) => {
  let data = { title: "Tinsel", body: "Новое сообщение", url: "/" };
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
    self.registration.showNotification(data.title || "Tinsel", options)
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
