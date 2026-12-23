importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyDE_wyCpcoDStuUyNud9PiUPwezS83Xr00",
  authDomain: "tawsila-53870.firebaseapp.com",
  projectId: "tawsila-53870",
  storageBucket: "tawsila-53870.firebasestorage.app",
  messagingSenderId: "200480445099",
  appId: "1:200480445099:web:2be93d9778ba54c84b1dee"
});

const messaging = firebase.messaging();

messaging.onBackgroundMessage(payload => {
  const title = (payload.notification?.title || "JAYEK | جايك").replace(/Ferrari/gi, "JAYEK").replace(/فيراري/g, "جايك");

  const options = {
    body: payload.notification?.body || "لديك إشعار جديد",
    icon: "./jayek-icon-192.png",
    data: payload.data || {}
  };

  self.registration.showNotification(title, options);
});

const CACHE_NAME = "jayek-app-v35-coupon-staged";
// Force installed clients to activate the latest JAYEK app shell.

const FILES = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./jayek-icon-192.png",
  "./jayek-icon-512.png",
  "./wallet-withdrawal.js?v=1",
  "./payment-sandbox/wallet-methods-display.js?v=1",
  "./payment-sandbox/wallet-ui.js?v=2",
  "./admin-dashboard/admin.css?v=4",
  "./admin-dashboard/overview.js?v=1",
  "./admin-dashboard/monitor.js?v=1",
  "./admin-dashboard/reports.js?v=1",
  "./coupons/client.js?v=1",
  "./coupons/admin.js?v=1"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(key => (key.startsWith("jayek-app-") || key.startsWith("ferrari-app-")) && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request, {cache:"no-store"})
        .then(response => {
          if(response.ok){const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));}
          return response;
        })
        .catch(async () => (await (await caches.open(CACHE_NAME)).match(event.request)) || Response.error())
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then(cached => {
      if (cached) return cached;

      return fetch(event.request).then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache =>
            cache.put(event.request, copy)
          );
        }
        return response;
      });
    })
  );
});
