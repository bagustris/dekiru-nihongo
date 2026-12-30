// Offline use with the real app: saving a lesson's audio (js/offline.js), a track that cannot be loaded, and the first visit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadApp, lessonFiles, settle, ROOT } = require('./load');

const BASE = 'https://x.test/app/';

// CacheStorage that holds the given paths; `room` = how many more it takes before the storage is full. Then it refuses
// a file, or, like Firefox, takes it without a word but keeps only its start (`cuts`).
function fakeCaches(paths = [], room = Infinity, cuts = false) {
  const kept = new Map(paths.map((p) => [BASE + p, 'mp3']));
  const names = new Set();
  const cache = {
    keys: async () => [...kept.keys()].map((url) => ({ url })),
    match: async (p) => (kept.has(BASE + p) ? new Response(kept.get(BASE + p)) : undefined),
    delete: async (p) => kept.delete(BASE + p),
    put: async (p, res) => {
      const full = room-- <= 0;
      if (full && !cuts) throw new Error('QuotaExceededError');
      const body = await res.text();
      kept.set(BASE + p, full ? body.slice(0, 1) : body);
    },
  };
  return { names, kept, open: async (name) => { names.add(name); return cache; } };
}
async function open({ caches = fakeCaches(), audio = 3, hash = '#/b/1/1', controller = {} } = {}) {
  const files = lessonFiles();
  for (let i = 1; i <= audio; i++) for (const n of [1, 2]) files[`audio/1/${n}0${i}.mp3`] = 'mp3';
  const serviceWorker = Object.assign(new EventTarget(), { controller });
  const a = loadApp({ files, hash, caches, serviceWorker });
  await settle();
  a.row = () => a.byId('app').querySelector('.save-audio');
  a.button = () => a.row().childNodes[0];
  a.shown = () => [a.button().classList.contains('hidden') ? '' : a.button().textContent, a.row().childNodes[1].textContent];
  a.save = async () => { a.button().dispatchEvent(new Event('click')); for (let i = 0; i < 20; i++) await settle(); };
  return { ...a, caches, serviceWorker, audioFetched: () => a.fetched.filter((f) => f.startsWith('audio/')).map((f) => f.replace(/ reload$/, '')) };
}

test('the page saves into the cache that sw.js plays from, in the same way', () => {
  const part = (f, re) => fs.readFileSync(path.join(ROOT, f), 'utf8').match(re)[1].replace(/^ +/gm, '');
  for (const re of [/const AUDIO_CACHE = '([^']+)'/, /(async function store[^]*?throw .*)/]) assert.equal(part('js/offline.js', re), part('sw.js', re));
});

test('no Save link without service worker support', async () => {
  const a = loadApp({ files: lessonFiles(), hash: '#/b/1/1', caches: fakeCaches() });
  await settle();
  assert.ok(a.byId('app').querySelector('.item'));
  assert.equal(a.byId('app').querySelector('.save-audio'), null);
});

test('Save fetches the tracks that are not there yet, then says Saved', async () => {
  const a = await open({ caches: fakeCaches(['audio/1/102.mp3']) });
  assert.deepEqual(a.shown(), ['音声を保存 Save audio offline (4.1 MB)', '']);
  await a.save();
  assert.deepEqual(a.audioFetched(), ['audio/1/101.mp3', 'audio/1/103.mp3']);
  assert.ok(a.fetched.includes('audio/1/101.mp3 reload'));   // the HTTP cache may hold only a part (206), left there by playing it
  assert.deepEqual(a.shown(), ['', '✓ 保存済み Saved']);
  assert.equal(a.caches.kept.size, 3);
});

test('a lesson that is complete already shows as saved, also when its tracks were only played', async () => {
  const a = await open({ caches: fakeCaches(['audio/1/101.mp3', 'audio/1/102.mp3', 'audio/1/103.mp3']) });
  assert.deepEqual(a.shown(), ['', '✓ 保存済み Saved']);
});

test('a failed download or full storage: says how many were saved, and a retry gets the rest', async () => {
  for (const [name, opts] of [['offline', { audio: 1 }], ['full', { caches: fakeCaches([], 1) }], ['cut', { caches: fakeCaches([], 1, true) }]]) {
    const a = await open(opts);
    await a.save();
    assert.deepEqual(a.shown(), ['もう一度 Try again', '1 / 3 だけ保存できました。Only 1 of 3 saved.'], name);
    assert.equal(a.button().disabled, false);
    assert.deepEqual([...a.caches.kept], [[`${BASE}audio/1/101.mp3`, 'mp3']], `${name}: no broken track is kept`);
  }
  const a = await open({ audio: 1 });
  await a.save();
  a.files['audio/1/102.mp3'] = a.files['audio/1/103.mp3'] = 'mp3';
  await a.save();
  assert.deepEqual(a.audioFetched(), ['audio/1/101.mp3', 'audio/1/102.mp3', 'audio/1/102.mp3', 'audio/1/103.mp3']);
  assert.deepEqual(a.shown(), ['', '✓ 保存済み Saved']);
});

test('saving stops when the reader leaves the lesson', async () => {
  const a = await open();
  a.button().dispatchEvent(new Event('click'));
  a.go('#/b/1/2');
  for (let i = 0; i < 5; i++) await settle();
  assert.ok(a.audioFetched().length < 3, String(a.audioFetched()));
  assert.deepEqual(a.shown(), ['音声を保存 Save audio offline (4.1 MB)', '']);
});

test('a track that cannot be loaded is reported in the player bar until the next play', async () => {
  const a = await open();
  const label = () => a.byId('player-label').textContent;
  a.Player.playIndex(1);
  assert.equal(label(), '1課 ST1 · 102');
  a.audio.fail();
  assert.match(label(), /^1課 ST1 · 102: 音声を読み込めません。Could not load audio/);
  assert.equal(a.Player.state().playing, false);
  a.byId('player-toggle').dispatchEvent(new Event('click'));   // tries again
  assert.equal(label(), '1課 ST1 · 102');
});

test('auto-next reports the track it stopped at', async () => {
  const a = await open();
  a.Player.setAutoNext(true);
  a.Player.playIndex(0);
  a.audio.ended = true;
  a.audio.fire('ended');
  a.audio.fail();
  assert.match(a.byId('player-label').textContent, /102: .*Could not load audio/);
});

test('first visit: the lesson is asked for again once the service worker can keep it', async () => {
  const lesson = 'data/lessons/1/lesson_01.json';
  const count = (a) => a.fetched.filter((f) => f === lesson).length;
  const a = await open({ controller: null });
  assert.equal(count(a), 1);
  for (let i = 0; i < 2; i++) a.serviceWorker.dispatchEvent(new Event('controllerchange'));   // first install, a later update
  assert.equal(count(a), 2);
  const later = await open();   // controlled from the start: the worker saw the first request
  later.serviceWorker.dispatchEvent(new Event('controllerchange'));
  assert.equal(count(later), 1);
});
