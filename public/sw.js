// Bumped to v9:
// - Exclude all private/proxied/auth paths (/brankas-api/, /berkas-api/,
//   /notifikasi-api/, /inbox-api/, /otomatisasi-api/, /tugas-api/, /catatan-api/, /cadangan-api/,
//   /tim-api/, /rollback-api/, /cron-otonom-api/, /peramban, /unduh/, /login, /logout, /qr-login).
// - Force cache: 'no-store' when precaching shell assets so stale index.html never enters SW cache.
// - Drop 404/MIME-mismatched hashed script/style assets cleanly without caching them.
const CACHE_NAME = 'sorbit-webui-v10';
const NON_CACHEABLE_PATHS = new Set(['/qr-login', '/login', '/logout', '/peramban']);
const NON_CACHEABLE_PREFIXES = [
  '/api/',
  '/brankas-api/',
  '/berkas-api/',
  '/notifikasi-api/',
  '/inbox-api/',
  '/otomatisasi-api/',
  '/tugas-api/',
  '/catatan-api/',
  '/cadangan-api/',
  '/tim-api/',
  '/rollback-api/',
  '/cron-otonom-api/',
  '/statistik-api/',
  '/youtube-api/',
  '/peramban/',
  '/unduh/',
];
const OFFLINE_PAGE_URL = new URL('./index.html', self.location.href).toString();
const PRECACHE_URLS = [
  new URL('./', self.location.href).toString(),
  OFFLINE_PAGE_URL,
  new URL('./manifest.webmanifest', self.location.href).toString(),
  new URL('./pwa/icon-192.png', self.location.href).toString(),
  new URL('./pwa/icon-512.png', self.location.href).toString(),
  new URL('./pwa/icon-maskable-512.png', self.location.href).toString(),
  new URL('./wallpapers/galaxy-nebula.webp', self.location.href).toString(),
  new URL('./wallpapers/galaxy-amoled.webp', self.location.href).toString(),
  new URL('./wallpapers/galaxy-milkyway.webp', self.location.href).toString(),
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map(async (url) => {
            try {
              const res = await fetch(new Request(url, { cache: 'no-store', credentials: 'same-origin' }));
              if (res.ok) {
                await cache.put(url, res);
              }
            } catch {
              // Abaikan aset opsional bila sedang offline saat install
            }
          })
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((key) => {
            if (key === CACHE_NAME) {
              return Promise.resolve();
            }
            return caches.delete(key);
          })
        )
      )
      .then(() => self.clients.claim())
  );
});

function shouldHandleRequest(request) {
  if (request.method !== 'GET') {
    return false;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return false;
  }

  if (NON_CACHEABLE_PATHS.has(url.pathname)) {
    return false;
  }

  return !NON_CACHEABLE_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);

  try {
    const response = await fetch(request);
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    // Only fall back to the offline index.html for navigation requests.
    // Returning index.html for a `<script>` request gives the browser HTML with
    // a text/html MIME and breaks the page with "module script MIME" errors.
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === 'navigate') {
      return (await cache.match(OFFLINE_PAGE_URL)) || Response.error();
    }
    return Response.error();
  }
}

// Asset requests (script/style) must never serve a cached entry whose content
// type has diverged from what the browser is asking for. A hash-mismatched
// script file on disk is served as index.html by the fallback, which then
// gets cached — the next request replays the corrupted entry even if the
// network is up. This helper drops entries whose content-type lies.
function isAssetContentTypeMismatch(request, response) {
  if (request.mode === 'navigate') return false;
  const destination = request.destination;
  if (destination !== 'script' && destination !== 'style') return false;
  const contentType = response.headers.get('content-type') || '';
  if (destination === 'script' && !/javascript|ecmascript|wasm/i.test(contentType)) return true;
  if (destination === 'style' && !/css/i.test(contentType)) return true;
  return false;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);

  const networkFetch = fetch(request)
    .then((response) => {
      if (response.ok) {
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => undefined);

  if (cached) {
    void networkFetch;
    return cached;
  }

  return (await networkFetch) || Response.error();
}

async function networkOnlyWithTypeGuard(request) {
  const cache = await caches.open(CACHE_NAME);
  const response = await fetch(request);
  if (response.status === 404 || isAssetContentTypeMismatch(request, response)) {
    // Server reports a missing hashed asset (404) or served an unexpected MIME type
    // for a stale asset reference from a previous app version. Drop any cached entry
    // and fail fast so index.html's boot watchdog can self-heal with a fresh reload.
    await cache.delete(request);
    return response.status === 404 ? response : Response.error();
  }
  if (response.ok) {
    cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  if (!shouldHandleRequest(event.request)) {
    return;
  }

  if (event.request.mode === 'navigate') {
    event.respondWith(networkFirst(event.request));
    return;
  }

  const destination = event.request.destination;
  if (['script', 'style'].includes(destination)) {
    // Script/style must stay network-fresh. An asset hash mismatch between
    // two app builds would otherwise let networkFirst serve a stale cached
    // bundle that no longer matches index.html's <script> tags.
    event.respondWith(networkOnlyWithTypeGuard(event.request));
  } else if (['image', 'font'].includes(destination)) {
    event.respondWith(staleWhileRevalidate(event.request));
  }
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && event.notification.data.url) || new URL('./', self.location.href).toString();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});

self.addEventListener('push', (event) => {
  if (!event.data) return;
  let title = 'Sorbit';
  let body = 'Ada pembaruan baru dari agen Sorbit.';
  let url = './#/guid';
  try {
    const payload = event.data.json();
    if (payload.title) title = String(payload.title);
    if (payload.body) body = String(payload.body);
    if (payload.url) url = String(payload.url);
  } catch {
    body = event.data.text() || body;
  }
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: './pwa/icon-192.png',
      badge: './pwa/icon-192.png',
      data: { url },
    })
  );
});
