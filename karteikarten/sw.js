importScripts('version.js');
const CACHE = 'karteikarten-v' + self.APP_VERSION;
const ASSETS = [
  './', 'index.html', 'version.js', 'app.js', 'srs.js', 'style.css', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

// Network first (fresh updates when online), cache fallback for offline use.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok && new URL(e.request.url).origin === location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r || caches.match('index.html')))
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((cs) => (cs.length ? cs[0].focus() : self.clients.openWindow('./')))
  );
});

function writeData(d) {
  return new Promise((res) => {
    const r = indexedDB.open('karteikarten', 1);
    r.onerror = () => res();
    r.onsuccess = () => {
      const t = r.result.transaction('kv', 'readwrite');
      t.objectStore('kv').put(d, 'data');
      t.oncomplete = () => res();
      t.onerror = () => res();
    };
  });
}

function readData() {
  return new Promise((res) => {
    const r = indexedDB.open('karteikarten', 1);
    r.onerror = () => res(null);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => {
      const q = r.result.transaction('kv').objectStore('kv').get('data');
      q.onsuccess = () => res(q.result || null);
      q.onerror = () => res(null);
    };
  });
}

const pad = (n) => String(n).padStart(2, '0');

async function remind() {
  const d = await readData();
  if (!d || !d.settings || !d.settings.reminderOn) return;
  const now = new Date();
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const [h, m] = (d.settings.reminderTime || '19:00').split(':').map(Number);
  if (now.getHours() * 60 + now.getMinutes() < h * 60 + m) return;
  if ((d.activity || []).includes(today) || d.lastNotified === today) return;
  await self.registration.showNotification('Karteikarten', {
    body: 'Zeit für deine Karteikarten! Halte deinen Streak am Leben.',
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    tag: 'daily',
  });
  d.lastNotified = today;
  await writeData(d);
}

self.addEventListener('periodicsync', (e) => {
  if (e.tag === 'daily-reminder') e.waitUntil(remind());
});
