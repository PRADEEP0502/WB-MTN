'use strict';

// The only JavaScript of the app: phone notifications. Everything else works
// without it. Both run on the phone, so they are written for old browsers too.

// The service worker (/sw.js). A push has no text: it asks the app what to show.
const SERVICE_WORKER = `self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('push', function (e) {
  e.waitUntil(fetch('/push/latest', { credentials: 'include', cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .catch(function () { return null; })
    .then(function (n) {
      n = n || { title: 'PMI - MTN', body: 'Open the app to see your work.', url: '/' };
      return self.registration.showNotification(n.title, { body: n.body, tag: n.tag || 'wb', renotify: true, data: { url: n.url }, icon: '/app/icon-192.png', badge: '/app/mark.png' });
    }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.openWindow(url));
});
`;

// The button "Turn on notifications" (More page, and on top of the home page until this phone has them): <button id="push" data-key="...">.
const PUSH_SCRIPT = `(function () {
  var btn = document.getElementById('push');
  var note = document.getElementById('push-note');
  var card = document.getElementById('notify');
  if (!btn || !note) return;
  function say(t) { note.textContent = t; }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    btn.hidden = true;
    say('This phone cannot show notifications from the app. On an iPhone, first put the app on the Home Screen and open it from there.');
    return;
  }
  function toBytes(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var raw = atob(s), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  var onHome = card && card.getAttribute('data-hide-when-on');
  function on() { btn.textContent = 'Notifications are on'; btn.disabled = true; say('When you send S for a task, a notification opens its SOP.'); if (onHome) setTimeout(function () { card.remove(); }, 1500); }
  function send(sub) {
    return fetch('/push/subscribe', { method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'sub=' + encodeURIComponent(JSON.stringify(sub)) });
  }
  navigator.serviceWorker.register('/sw.js').then(function (reg) {
    return reg.pushManager.getSubscription().then(function (sub) {
      if (sub && Notification.permission === 'granted') send(sub).then(function (r) { if (r.ok) { if (onHome) card.remove(); else on(); } });
    });
  }).catch(function () {});
  btn.addEventListener('click', function () {
    btn.disabled = true;
    Notification.requestPermission().then(function (p) {
      if (p !== 'granted') { btn.disabled = false; say('Notifications are blocked. Allow them for this app in the phone settings.'); return; }
      return navigator.serviceWorker.ready
        .then(function (reg) { return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(btn.getAttribute('data-key')) }); })
        .then(send)
        .then(function (r) { if (r.ok) on(); else { btn.disabled = false; say('Could not save. Try again.'); } });
    }).catch(function () { btn.disabled = false; say('Could not turn on notifications. Try again.'); });
  });
})();
`;

// The button "PDF / Print" on the Reports page: the phone or computer saves it as a PDF.
const PRINT_SCRIPT = `(function () {
  var b = document.querySelector('[data-print]');
  if (b) b.addEventListener('click', function () { window.print(); });
})();
`;

module.exports = { SERVICE_WORKER, PUSH_SCRIPT, PRINT_SCRIPT };
