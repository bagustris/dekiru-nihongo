const CACHE_VERSION = 'dekiru-nihongo-v2026-12-23.2';
// Audio has its own cache so app updates don't throw away downloads. A cached
// track played with Range requests is never re-fetched, so bump this whenever
// existing files under audio/ change.
const AUDIO_CACHE = 'dekiru-nihongo-audio-1';
// Other apps share this origin's CacheStorage: only ever delete our own caches.
const CACHE_PREFIX = 'dekiru-nihongo-';

// Explicit file list, not a glob — must mirror every <script>/<link> in
// index.html. CACHE_VERSION is stamped on every merge to main by
// tools/bump_version.py (.github/workflows/release.yml): do not bump it by hand.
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

const CORE_URLS = new Set(CORE_ASSETS.map((path) => new URL(path, self.registration.scope).href));

self.addEventListener('install', (event) => {
  event.waitUntil(
    // cache: 'reload' skips the HTTP cache, so a new release never precaches stale copies of its own files.
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(CORE_ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
  );
  self.skipWaiting();
});

const inScope = (url, dir) =>
  new URL(url).pathname.startsWith(new URL(dir, self.registration.scope).pathname);

// Carry downloaded audio and lessons over from an old cache, without
// overwriting anything newer. Lessons are refreshed when next opened.
async function migrate(name) {
  const old = await caches.open(name);
  for (const req of await old.keys()) {
    const target = inScope(req.url, 'audio/') ? AUDIO_CACHE
      : inScope(req.url, 'data/lessons/') ? CACHE_VERSION : null;
    if (!target) continue;
    const cache = await caches.open(target);
    if (await cache.match(req.url)) continue;
    const response = await old.match(req);
    if (response) await cache.put(req.url, response);
  }
}

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const stale = (await caches.keys()).filter((key) =>
      key.startsWith(CACHE_PREFIX) && key !== CACHE_VERSION && key !== AUDIO_CACHE);
    for (const name of stale) {
      // Keep the old cache if migration fails, so its entries can be retried on the next activation.
      try { await migrate(name); } catch (e) { console.warn('cache migration failed', name, e); continue; }
      await caches.delete(name);
    }
  })());
  self.clients.claim();
});

// Core files are cache-first and replaced only as a complete set, by the install of a new release: Pages serves a
// merge for a while before its version is stamped, and refreshing files one by one could then pair an old index.html
// with a new app.js. Everything else is stale-while-revalidate: served from cache instantly, refreshed in the background.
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

// `opts` goes to fetch(). With `timeoutMs` the whole response, body included, must arrive in time or
// the request is aborted (null), so a server that stalls mid-body cannot hang the caller. A failed
// cache write must not discard a good network response, so only fetch failures return null.
async function refresh(cache, url, opts = {}, timeoutMs = 0) {
  let response;
  const ctl = timeoutMs ? new AbortController() : null;
  const timer = ctl && setTimeout(() => ctl.abort(), timeoutMs);
  try {
    response = await fetch(url, { ...opts, signal: ctl?.signal });
    if (ctl) response = new Response(await response.arrayBuffer(), response);   // read the body under the timer
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 200) await cache.put(url, response.clone()).catch(() => {});
  return response;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(inScope(req.url, 'audio/') ? AUDIO_CACHE : CACHE_VERSION);
    const range = req.headers.get('range');
    const cached = await cache.match(req.url);

    if (range) {
      if (cached) return sliceRange(cached, range);
      // Not cached yet: pass the Range request through and fill the cache
      // with the full file in the background.
      event.waitUntil(refresh(cache, req.url));
      return fetch(req);
    }

    // Lesson JSON is network-first: a migrated or stale copy must not hide updated data (e.g. particle
    // ranges) for the session, and the app memoizes the first response. Offline falls back to the cache.
    if (inScope(req.url, 'data/lessons/')) {
      // no-cache: revalidate past the browser HTTP cache, also when nothing is cached yet; the 4 s
      // timeout covers the body, so a stalled network falls back to the cached copy.
      const fresh = await refresh(cache, req.url, { cache: 'no-cache' }, 4000);
      if (fresh && fresh.status === 200) return fresh;
      return cached || fresh || fetch(req);
    }

    if (cached) {
      if (!CORE_URLS.has(url.origin + url.pathname)) event.waitUntil(refresh(cache, req.url));
      return cached;
    }
    const response = await fetch(req);
    if (response.status === 200) event.waitUntil(cache.put(req.url, response.clone()).catch(() => {}));
    return response;
  })());
});
