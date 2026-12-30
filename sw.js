const CACHE_VERSION = 'dekiru-nihongo-v2026-12-30.1';
// Audio has its own cache so app updates don't throw away downloads. A cached
// track played with Range requests is never re-fetched, so bump this whenever
// existing files under audio/ change.
// js/offline.js saves lessons into it by the same name: change both.
const AUDIO_CACHE = 'dekiru-nihongo-audio-1';
// Other apps share this origin's CacheStorage: only ever delete our own caches.
const CACHE_PREFIX = 'dekiru-nihongo-';

// Explicit file list, not a glob — must mirror every <script>/<link> in
// index.html. CACHE_VERSION is stamped on every merge to main by
// tools/bump_version.py (.github/workflows/release.yml): do not bump it by hand.
const CORE_ASSETS = [
  '.',
  'style.css',
  'manifest.json',
  'icon.svg',
  'CHANGELOG.md',
  'js/settings.js',
  'js/player.js',
  'js/place.js',
  'js/offline.js',
  'js/app.js',
  'data/books.json',
  'index.html',   // stored last: a cache that has it is complete
];

const CORE_URLS = new Set(CORE_ASSETS.map((path) => new URL(path, self.registration.scope).href));

// cache.put() that fails unless the whole file was kept: with the storage full, Firefox cuts off its end (a small file
// to nothing) and reports no error. Deleting such a file can fail as well, but not for long. js/offline.js has a copy.
async function store(cache, url, response) {
  const file = new Uint8Array(await response.clone().arrayBuffer());
  const whole = () => cache.match(url).then((kept) => kept.arrayBuffer())
    .then((buf) => { const kept = new Uint8Array(buf); return kept.length === file.length && file.every((b, i) => b === kept[i]); }).catch(() => false);
  if (await whole()) return;   // the same file is there already: writing it again could only lose it
  await cache.put(url, response);
  if (await whole()) return;
  for (let i = 0; i < 20 && !(await cache.delete(url).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 100));
  throw new Error(`${url} was not stored: storage full?`);
}

async function holds(cache, path, file) {
  const kept = await cache.match(path);
  if (!kept) return false;
  const [a, b] = (await Promise.all([kept.arrayBuffer(), file.clone().arrayBuffer()])).map((buf) => new Uint8Array(buf));
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

// While developing, the files change without a new version.
const LOCAL = ['localhost', '127.0.0.1'].includes(self.location.hostname);

// All core files or none: when one cannot be fetched or stored the install fails, and the release in use goes on.
async function install() {
  // cache: 'reload' skips the HTTP cache, so a new release never precaches stale copies of its own files.
  const files = await Promise.all(CORE_ASSETS.map(async (path) => {
    const file = await fetch(path, { cache: 'reload' });
    // Read it now: in Chrome an unread file keeps its connection, and the files still waiting for one never start.
    await file.clone().arrayBuffer();
    return file;
  }));
  if (files.some((file) => file.status !== 200)) throw new Error('a core file is missing');
  const cache = await caches.open(CACHE_VERSION);
  // This version is complete already: either this very release, installed when the browser was closed before it took
  // over, or the release in use, because sw.js keeps its version until a merge is stamped. Never write into that one, a
  // failure would delete it: wait for the stamp, the browser checks again.
  if (!LOCAL && self.registration.active && await cache.match('index.html')) {
    for (const [i, path] of CORE_ASSETS.entries()) if (!(await holds(cache, path, files[i]))) throw new Error('this version is in use');
    return;
  }
  try {
    for (const [i, path] of CORE_ASSETS.entries()) await store(cache, path, files[i]);
  } catch (e) {
    await caches.delete(CACHE_VERSION);
    throw e;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(install());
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
    if (response) await store(cache, req.url, response);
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
  if (response.status === 200) await store(cache, url, response.clone()).catch(() => {});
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
      // Not cached yet: pass the Range request through and fill the cache with the full file in the
      // background. 'reload', or the browser's HTTP cache may answer with the part (206) it holds.
      event.waitUntil(refresh(cache, req.url, { cache: 'reload' }));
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
    // 'reload' is js/offline.js, which stores the file itself.
    if (response.status === 200 && req.cache !== 'reload') event.waitUntil(store(cache, req.url, response.clone()).catch(() => {}));
    return response;
  })());
});
