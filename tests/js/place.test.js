// js/place.js with the real app: the page's address, the scroll position kept per history entry, the Continue link.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, lessonFiles, settle } = require('./load');

async function open(opts) {
  const a = loadApp({ files: lessonFiles(), ...opts });
  await settle();
  a.title = () => a.byId('app').querySelector('.lesson-title')?.textContent ?? 'home';
  a.scroll = (y) => { a.window.scrollY = y; a.window.dispatchEvent(new Event('scroll')); a.runTimers(); };
  a.runTimers = () => { for (const [id, t] of [...a.timers]) { a.timers.delete(id); t.fn(); } };
  a.play = (i) => a.byId('app').querySelectorAll('.play')[i].dispatchEvent(new Event('click'));
  a.targets = () => a.byId('app').querySelectorAll('.target').map((card) => card.querySelector('.track').textContent);
  return a;
}
const LAST = 'dekiru-nihongo-last';

test('a page opened by a link starts at the top; Back returns to where the reader was', async () => {
  const a = await open({ hash: '#/b/1/1' });
  a.scroll(2500);
  const left = a.history.state;
  await a.go('#/b/1/2');
  assert.deepEqual([a.title(), a.window.scrollY], ['第2課 L2', 0]);
  await a.go('#/b/1/1', left);
  assert.deepEqual([a.title(), a.window.scrollY], ['第1課 L1', 2500]);
});

test('home opens at the top from a link and returns to its place on Back', async () => {
  const a = await open();
  a.scroll(900);
  const left = a.history.state;
  await a.go('#/b/1/1');
  a.scroll(3000);
  await a.go('#/');
  assert.deepEqual([a.title(), a.window.scrollY], ['home', 0]);
  await a.go('#/', left);
  assert.equal(a.window.scrollY, 900);
});

test('a reload keeps the place', async () => {
  const a = await open({ hash: '#/b/1/1' });
  a.scroll(2500);
  const b = await open({ hash: '#/b/1/1', state: a.history.state });
  assert.equal(b.window.scrollY, 2500);
});

test('a click or leaving the app saves the place at once, without waiting for the scroll timer', async () => {
  const a = await open({ hash: '#/b/1/1' });
  a.window.scrollY = 700;
  a.document.dispatchEvent(new Event('click'));
  assert.equal(a.history.state.y, 700);
  a.window.scrollY = 800;
  a.window.dispatchEvent(new Event('pagehide'));
  assert.equal(a.history.state.y, 800);
});

test('a position is not stored on the entry of another page', async () => {
  const a = await open({ hash: '#/b/1/1' });
  a.window.scrollY = 700;
  a.window.dispatchEvent(new Event('scroll'));
  a.location.hash = '#/b/1/2';   // the address has changed, the new page is not there yet
  a.history.state = null;
  a.runTimers();
  assert.equal(a.history.state, null);
});

test('a link to a track scrolls to its card and outlines it without playing; the first play ends the outline', async () => {
  const a = await open({ hash: '#/b/1/1/102' });
  assert.deepEqual(a.targets(), ['102']);
  assert.ok(a.byId('app').querySelector('.target').scrolledTo);
  assert.equal(a.Player.state().index, -1);
  a.play(0);
  assert.deepEqual(a.targets(), []);
});

test('a reload of a link to a track keeps the place instead of going back to the track', async () => {
  const a = await open({ hash: '#/b/1/1/102', state: { y: 60 } });
  assert.equal(a.window.scrollY, 60);
  assert.ok(!a.byId('app').querySelector('.target').scrolledTo);
});

test('an unknown track opens the lesson at the top; anything else that is no lesson address is home', async () => {
  const a = await open({ hash: '#/b/1/1/999' });
  assert.deepEqual([a.title(), a.targets(), a.window.scrollY], ['第1課 L1', [], 0]);
  for (const hash of ['', '#/', '#/b/1/', '#/b/1/1/102/3', '#/nope']) {
    await a.go(hash);
    assert.equal(a.title(), 'home', hash);
  }
});

test('Continue: nothing before the first track, then the last track started', async () => {
  const a = await open();
  const link = () => a.byId('app').querySelector('.continue');
  assert.equal(link(), null);
  await a.go('#/b/1/2');
  a.play(0);
  a.Player.next();
  assert.deepEqual(JSON.parse(a.store.get(LAST)), { book: '1', lesson: 2, track: '202' });
  await a.go('#/');
  assert.equal(link().textContent, '続きからContinue第2課 L2 · 202 →');
  assert.equal(link().childNodes[0].attrs.href, '#/b/1/2/202');
});

test('Continue: read back on the next visit, and still there when it cannot be stored', async () => {
  const saved = await open({ stored: { [LAST]: '{"book":"1","lesson":1,"track":"103"}' } });
  assert.match(saved.byId('app').querySelector('.continue').textContent, /第1課 L1 · 103/);
  const full = await open({ hash: '#/b/1/1' });
  full.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
  full.play(1);
  await full.go('#/');
  assert.match(full.byId('app').querySelector('.continue').textContent, /102/);
});

test('Continue: a damaged or outdated entry is ignored', async () => {
  for (const text of ['{', 'null', '5', '{}', '{"book":"9","lesson":1,"track":"101"}', '{"book":"1","lesson":7,"track":"101"}', '{"book":"1","lesson":1}']) {
    const a = await open({ stored: { [LAST]: text } });
    assert.equal(a.byId('app').querySelector('.continue'), null, text);
    assert.ok(a.byId('app').querySelector('.lesson-list'), text);
  }
});
