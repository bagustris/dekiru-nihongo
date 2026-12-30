// Saving a lesson's audio for offline use, in the cache that sw.js plays downloaded tracks from. What is saved is always
// read from that cache, never remembered elsewhere, so it also counts tracks kept because they were played.

const AUDIO_CACHE = 'dekiru-nihongo-audio-1';   // the same name as in sw.js

const OfflineAudio = (() => {
  const available = () => 'caches' in window && !!navigator.serviceWorker;   // without the worker nothing would play them

  // The given audio paths that are not in the cache yet.
  async function missing(paths) {
    const saved = new Set((await (await caches.open(AUDIO_CACHE)).keys()).map((req) => req.url));
    return paths.filter((path) => !saved.has(new URL(path, document.baseURI).href));
  }

  // The same as store() in sw.js: fails unless the whole file was kept.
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

  // Fetches the missing tracks one by one until all are saved, one fails (offline, storage full) or stop() says so.
  // onProgress(saved) runs before each download; resolves to the number of tracks saved.
  async function save(paths, { onProgress, stop }) {
    const todo = await missing(paths);
    let saved = paths.length - todo.length;
    const cache = await caches.open(AUDIO_CACHE);
    for (const path of todo) {
      if (stop()) break;
      onProgress(saved);
      try {
        // 'reload': the browser's HTTP cache may hold only the part of a played track that it asked for
        const res = await fetch(path, { cache: 'reload' });
        if (res.status !== 200) break;   // an error response must not stand in for the track
        await store(cache, path, res);
      } catch { break; }
      saved++;
    }
    return saved;
  }

  // Asks the browser not to clear the saved audio when space runs low; it may ask the reader or say no.
  async function persist() {
    try { if (!(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* not supported */ }
  }

  return { available, missing, save, persist };
})();
