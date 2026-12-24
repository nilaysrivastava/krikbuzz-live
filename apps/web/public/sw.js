/**
 * The service worker. The browser runs it beside the page, even when the page is closed.
 *
 * It does two jobs: it keeps a copy of the page so that it opens without a connection, and it shows
 * wicket alerts. The match itself is saved by the page, in src/lib/saved.ts.
 */

const KEPT = 'page';
/** On a very slow connection, show the copy instead of a blank screen. */
const PATIENCE_MS = 4_000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    fetch('/', { cache: 'no-cache' })
      .then(keep)
      .then(() => self.skipWaiting()),
  );
});
// Look after pages that are already open too, so the first visit counts.
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  // Scores, chat and predictions must never come from a copy, so the API is left alone.
  if (request.method !== 'GET' || origin !== location.origin) return;
  if (request.mode === 'navigate') event.respondWith(openPage(event));
  else if (pathname.startsWith('/assets/')) event.respondWith(openFile(request));
});

/** The newest page if we can get it, and otherwise the copy. */
async function openPage(event) {
  const fresh = fetch(event.request);
  event.waitUntil(fresh.then((response) => keep(response.clone())).catch(() => {}));

  const copy = await caches.match('/', { cacheName: KEPT });
  if (!copy) return fresh;
  const late = new Promise((resolve) => setTimeout(resolve, PATIENCE_MS, copy));
  return Promise.race([
    fresh.then(
      (response) => (response.ok ? response : copy),
      () => copy,
    ),
    late,
  ]);
}

/** These have a fingerprint in their name and never change, so a copy is as good as new. */
async function openFile(request) {
  return (await caches.match(request, { cacheName: KEPT })) ?? fetch(request);
}

/**
 * Keeps a copy of the page and every file it names. The page goes in last, so a copy that stops
 * half-way leaves the previous page working.
 */
async function keep(page) {
  if (!page.ok) return;
  const html = await page.clone().text();
  const files = [...html.matchAll(/"(\/assets\/[^"]+)"/g)].map((match) => match[1]);
  const cache = await caches.open(KEPT);
  const kept = (await cache.keys()).map((request) => new URL(request.url).pathname);
  await cache.addAll(files.filter((file) => !kept.includes(file)));
  await cache.put('/', page);
  // Files that only an older page used.
  const old = kept.filter((path) => path !== '/' && !files.includes(path));
  await Promise.all(old.map((path) => cache.delete(path)));
}

self.addEventListener('push', (event) => {
  const { title, body, tag } = event.data.json();
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/badge.png',
      // One alert at a time: each takes the place of the one before, and still buzzes.
      tag,
      renotify: true,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(([open]) => {
      return open ? open.focus() : self.clients.openWindow('/#live');
    }),
  );
});
