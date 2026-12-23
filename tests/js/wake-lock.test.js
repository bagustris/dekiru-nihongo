// Screen wake lock (#29): createWakeLock in js/player.js with a fake navigator and document.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlayer } = require('./load');

const { createWakeLock } = loadPlayer();
const settle = () => new Promise((r) => setImmediate(r));

function fake({ deny = false } = {}) {
  const locks = [];
  const nav = { wakeLock: { request: async () => {
    if (deny) throw new Error('NotAllowedError');
    const lock = Object.assign(new EventTarget(), { released: false });
    lock.release = async () => { lock.released = true; lock.dispatchEvent(new Event('release')); };
    locks.push(lock);
    return lock;
  } } };
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const show = (state) => { doc.visibilityState = state; doc.dispatchEvent(new Event('visibilitychange')); };
  const held = () => locks.filter((l) => !l.released).length;
  return { nav, doc, locks, show, held };
}

test('one lock while playing, released on pause, taken again on resume', async () => {
  const f = fake();
  const w = createWakeLock(f.nav, f.doc);
  w.set(true); w.set(true); await settle();
  assert.equal(f.held(), 1);
  assert.equal(f.locks.length, 1);
  w.set(false); await settle();
  assert.equal(f.held(), 0);
  w.set(true); await settle();
  assert.equal(f.held(), 1);
});

test('released when the page is hidden and requested again on return', async () => {
  const f = fake();
  createWakeLock(f.nav, f.doc).set(true);
  await settle();
  f.show('hidden'); await settle();
  assert.equal(f.held(), 0);
  f.show('visible'); await settle();
  assert.equal(f.held(), 1);
});

test('a pause while the request is still in flight leaves no lock behind', async () => {
  const f = fake();
  const w = createWakeLock(f.nav, f.doc);
  w.set(true);
  w.set(false);
  await settle();
  assert.equal(f.held(), 0);
});

test('a missing API or a refused request is ignored', async () => {
  const f = fake({ deny: true });
  createWakeLock(f.nav, f.doc).set(true);
  createWakeLock({}, f.doc).set(true);
  await settle();
  assert.equal(f.locks.length, 0);
});

test('a failed load does not count as playing', () => {
  const p = loadPlayer();
  p.Player.setQueue([{ audio: 't0.mp3', label: 't0' }]);
  p.Player.activate(0);
  p.audio.error = { code: 4 };
  p.audio.fire('error');
  assert.equal(p.states.at(-1).playing, false);
  p.Player.toggle();   // ▶ again reloads the track
  assert.equal(p.audio.srcSets, 2);
});
