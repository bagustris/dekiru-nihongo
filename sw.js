const CACHE_VERSION = 'dekiru-nihongo-v10';

// Explicit file list, not a glob — must mirror every <script>/<link> in
// index.html. Bump CACHE_VERSION whenever any of these change, or installed
// offline clients silently keep serving the stale version.
const CORE_ASSETS = [
  '.',
  'index.html',
  'style.css',
  'manifest.json',
  'icon.svg',
  'CHANGELOG.md',
  'js/settings.js',
  'js/player.js',
  'js/app.js',
  'data/books.json',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key)))
    )
  );
  self.clients.claim();
});

// Stale-while-revalidate: serve from cache instantly, then refresh the
// cache in the background so the app works fully offline while still
// picking up updates whenever the network is available.
//
// Only complete (status 200) responses are cached: cache.put() throws on a
// 206 Partial Content response, which is what servers return for the Range
// requests <audio> issues. Audio is therefore cached by fetching the full
// file separately, and cached audio is re-served as 206 for Range requests
// (Safari refuses to play media answered with a plain 200).
function sliceRange(cached, rangeHeader) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
  if (!m || (m[1] === '' && m[2] === '')) return cached;
  return cached.arrayBuffer().then((buf) => {
    const size = buf.byteLength;
    let start, end;
    if (m[1] === '') {
      start = Math.max(0, size - Number(m[2]));
      end = size - 1;
    } else {
      start = Number(m[1]);
      end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    }
    if (start >= size || start > end) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
    }
    return new Response(buf.slice(start, end + 1), {
      status: 206,
      statusText: 'Partial Content',
      headers: {
        'Content-Type': cached.headers.get('Content-Type') || 'audio/mpeg',
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': String(end - start + 1),
      },
    });
  });
}

async function refresh(cache, url) {
  try {
    const response = await fetch(url);
    if (response.status === 200) await cache.put(url, response.clone());
    return response;
  } catch {
    return null;
  }
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const range = req.headers.get('range');
    const cached = await cache.match(req.url);

    if (range) {
      if (cached) return sliceRange(cached, range);
      // Not cached yet: pass the Range request through and fill the cache
      // with the full file in the background.
      event.waitUntil(refresh(cache, req.url));
      return fetch(req);
    }

    if (cached) {
      event.waitUntil(refresh(cache, req.url));
      return cached;
    }
    const response = await fetch(req);
    if (response.status === 200) event.waitUntil(cache.put(req.url, response.clone()).catch(() => {}));
    return response;
  })());
});
