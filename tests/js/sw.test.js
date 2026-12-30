// The real sw.js in a sandbox: what it answers and stores, and that a release is installed whole or not at all.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ROOT } = require('./load');

const SCOPE = 'https://x.test/app/';
const SOURCE = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
const RELEASE = SOURCE.match(/const CACHE_VERSION = '([^']+)'/)[1];
const AUDIO = SOURCE.match(/const AUDIO_CACHE = '([^']+)'/)[1];

// `stored` = {cache name: {path: text}} at the start. `full(path)` says how the storage takes a file: false = whole,
// 'refuse' = put() fails, 'cut' = only its start is kept and nobody is told (Firefox; then the first `stuck` deletes fail
// too). `missing` = files that are 404. `active` = a release is in use already.
function worker({ stored = {}, full = () => false, stuck = 0, missing = [], active = false, host = 'x.test' } = {}) {
  const url = (p) => new URL(typeof p === 'string' ? p : p.url, SCOPE).href;
  const names = new Map(Object.entries(stored).map(([name, files]) => [name, new Map(Object.entries(files).map(([p, text]) => [url(p), text]))]));
  const caches = {
    keys: async () => [...names.keys()],
    delete: async (name) => names.delete(name),
    open: async (name) => {
      if (!names.has(name)) names.set(name, new Map());
      const files = names.get(name);
      return {
        keys: async () => [...files.keys()].map((u) => ({ url: u })),
        match: async (p) => (files.has(url(p)) ? new Response(files.get(url(p))) : undefined),
        delete: async (p) => { if (stuck-- > 0) throw new Error('No device space'); return files.delete(url(p)); },
        put: async (p, res) => {
          const text = await res.text();
          const how = full(url(p).slice(SCOPE.length));
          if (how === 'refuse') throw new Error('QuotaExceededError');
          files.set(url(p), how === 'cut' ? text.slice(0, 1) : text);
        },
      };
    },
  };
  const handlers = {}, fetched = [], queue = [];
  let busy = 0;
  const self = { registration: { scope: SCOPE, active: active ? {} : null }, location: new URL(`https://${host}/app/sw.js`), clients: { claim() {} }, skipWaiting() {}, addEventListener: (t, fn) => { handlers[t] = fn; } };
  vm.runInNewContext(SOURCE, {
    self, URL, Response, AbortController, setTimeout, clearTimeout, caches, console: { warn() {} },
    fetch: async (req, { cache } = {}) => {
      const file = url(req).slice(SCOPE.length);
      fetched.push(cache ? `${file} ${cache}` : file);
      if (missing.includes(file)) return new Response('', { status: 404 });
      // Chrome opens 6 connections to a server, and one is only free again when its file has been read.
      if (busy === 6) await new Promise((free) => queue.push(free));
      busy++;
      const done = () => { busy--; queue.shift()?.(); };
      return new Response(new ReadableStream({ pull(c) { c.enqueue(new TextEncoder().encode('new')); c.close(); done(); } }, { highWaterMark: 0 }));
    },
  });
  async function run(type, event = {}) {
    const waits = [];
    let reply;
    handlers[type]({ ...event, respondWith: (p) => { reply = p; }, waitUntil: (p) => waits.push(p) });
    const text = reply && await (await reply).text();
    await Promise.all(waits);
    return text;
  }
  return {
    fetched,
    install: () => run('install'),
    activate: () => run('activate'),
    get: (file, init) => run('fetch', { request: new Request(SCOPE + file, init) }),
    stored: () => Object.fromEntries([...names].map(([name, files]) => [name, Object.fromEntries([...files].map(([u, text]) => [u.slice(SCOPE.length), text]))])),
  };
}

test('core files come from the cache and are not refreshed one by one', async () => {
  for (const f of ['', 'index.html', 'js/app.js', 'js/app.js?x']) {
    const sw = worker({ stored: { [RELEASE]: { [f]: 'cached' } } });
    assert.equal(await sw.get(f), 'cached');
    assert.deepEqual(sw.fetched, []);
  }
});

test('other files are refreshed in the background', async () => {
  const sw = worker({ stored: { [RELEASE]: { 'data/other.json': 'cached' } } });
  assert.equal(await sw.get('data/other.json'), 'cached');
  assert.deepEqual(sw.fetched, ['data/other.json']);
  assert.equal(sw.stored()[RELEASE]['data/other.json'], 'new');
});

test('install stores every core file, past the HTTP cache', async () => {
  const sw = worker();
  await sw.install();
  const files = sw.stored()[RELEASE];
  assert.ok('' in files && 'index.html' in files && 'js/app.js' in files && 'data/books.json' in files);
  assert.ok(Object.values(files).every((text) => text === 'new'));
  assert.ok(sw.fetched.every((f) => f.endsWith(' reload')), String(sw.fetched));
});

test('install fails, and leaves the release in use alone, when a file is missing or the storage is full', async () => {
  const inUse = { 'dekiru-nihongo-v2020-01-01.1': { 'index.html': 'old', 'js/app.js': 'old' }, [AUDIO]: { 'audio/1/101.mp3': 'mp3' } };
  const last = (how) => (file) => file === 'js/app.js' && how;
  for (const [name, opts] of [['missing', { missing: ['js/app.js'] }], ['refused', { full: last('refuse') }], ['cut', { full: last('cut') }]]) {
    const sw = worker({ stored: inUse, ...opts });
    await assert.rejects(sw.install(), undefined, name);
    assert.deepEqual(sw.stored(), inUse, name);
  }
});

test('a new sw.js that still has the version in use does not touch the files of that release', async () => {
  const inUse = { [RELEASE]: { 'index.html': 'old', 'js/app.js': 'old', 'data/lessons/1/lesson_01.json': 'lesson' } };
  for (const how of [false, 'refuse', 'cut']) {
    const sw = worker({ stored: inUse, active: true, full: () => how });
    await assert.rejects(sw.install(), /in use/, String(how));
    assert.deepEqual(sw.stored(), inUse, String(how));
  }
  // The browser was closed after this release was stored and before it took over: go on with it, without writing.
  const ready = worker();
  await ready.install();
  const again = worker({ stored: { ...ready.stored(), 'dekiru-nihongo-v2020-01-01.1': { 'index.html': 'old' } }, active: true, full: () => 'refuse' });
  await again.install();
  assert.equal(again.stored()[RELEASE]['js/app.js'], 'new');
  // It does install where the files change without a new version, and over what an interrupted install has left.
  for (const opts of [{ stored: inUse, active: true, host: 'localhost' }, { stored: { [RELEASE]: { 'js/app.js': 'old' } }, active: true }, { stored: inUse }]) {
    const sw = worker(opts);
    await sw.install();
    assert.equal(sw.stored()[RELEASE]['js/app.js'], 'new');
  }
});

test('index.html is stored last: it marks a complete release', async () => {
  const sw = worker();
  await sw.install();
  assert.equal(Object.keys(sw.stored()[RELEASE]).at(-1), 'index.html');
});

test('playing a track that is not saved stores the whole file, or nothing', async () => {
  const play = (sw) => sw.get('audio/1/101.mp3', { headers: { range: 'bytes=0-' } });
  const sw = worker();
  await play(sw);
  // the second request fetches the file for the cache; the HTTP cache may hold only the part that was just played
  assert.deepEqual(sw.fetched.sort(), ['audio/1/101.mp3', 'audio/1/101.mp3 reload']);
  assert.deepEqual(sw.stored()[AUDIO], { 'audio/1/101.mp3': 'new' });
  const full = worker({ full: () => 'cut', stuck: 1 });
  await play(full);
  assert.deepEqual(full.stored()[AUDIO], {});
});

test('opening a lesson again does not write the same file again: with the storage full that would lose it', async () => {
  const lesson = 'data/lessons/1/lesson_01.json';
  for (const [text, kept] of [['new', 'new'], ['older', undefined]]) {   // 'new' is what the server has
    const sw = worker({ stored: { [RELEASE]: { [lesson]: text } }, full: () => 'cut' });
    assert.equal(await sw.get(lesson), 'new');
    assert.equal(sw.stored()[RELEASE][lesson], kept);
  }
});

test('a file that js/offline.js asks for is left to it to store', async () => {
  const sw = worker();
  assert.equal(await sw.get('audio/1/101.mp3', { cache: 'reload' }), 'new');
  assert.deepEqual(sw.stored()[AUDIO], {});
});

test('an update takes lessons over from the old cache, and keeps that cache when there is no room for them', async () => {
  const old = 'dekiru-nihongo-v2020-01-01.1';
  const lesson = 'data/lessons/1/lesson_01.json';
  for (const how of [false, 'refuse', 'cut']) {
    const sw = worker({ stored: { [old]: { 'index.html': 'old', [lesson]: 'lesson' } }, full: (file) => file === lesson && how });
    await sw.install();
    await sw.activate();
    assert.equal(sw.stored()[how ? old : RELEASE][lesson], 'lesson', String(how));
    assert.equal(lesson in sw.stored()[RELEASE], !how);
    assert.equal(old in sw.stored(), !!how);
  }
});
