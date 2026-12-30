// Replay line (↺) and the keyboard: lineStart / nextLineStart, then the real app on the fake DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlayer, loadApp, lessonFiles, settle } = require('./load');

const { lineStart, nextLineStart, LINE_LEAD } = loadPlayer();
// three lines: A 1-3 s, B 5-7 s, C 10-12 s (a line without timed words has no entry at all)
const words = [['A', 1, 2], ['A', 2, 3], ['B', 5, 6], ['B', 6.2, 7], ['C', 10, 12]].map(([line, s, e]) => ({ line, s, e }));

test('lineStart: start of the line being spoken, also in the pause after it', () => {
  assert.equal(lineStart(words, 6.5), 5);
  assert.equal(lineStart(words, 8.9), 5);
  assert.equal(lineStart(words, 99), 10);
});

test('lineStart: within a second of the start it goes to the line before', () => {
  assert.equal(lineStart(words, 5.9), 1);
  assert.equal(lineStart(words, 6), 5);
  assert.equal(lineStart(words, 5 - LINE_LEAD), 1, 'just replayed: the lead belongs to the line');
  assert.equal(lineStart(words, 1.2), 1, 'the first line has none before it');
});

test('lineStart: before the first line, or without timed words, it is the start of the track', () => {
  assert.equal(lineStart(words, 0.5), 0);
  assert.equal(lineStart([], 30), 0);
});

test('nextLineStart: the next line, also right after a jump to one; none after the last', () => {
  assert.equal(nextLineStart(words, 0), 1);
  assert.equal(nextLineStart(words, 1 - LINE_LEAD), 5);
  assert.equal(nextLineStart(words, 6), 10);
  assert.equal(nextLineStart(words, 10 - LINE_LEAD), null);
  assert.equal(nextLineStart([], 0), null);
});

async function playing(at) {
  const a = loadApp({ files: lessonFiles(), hash: '#/b/1/1' });
  await settle();
  a.Player.activate(0);   // its lines start at 1 s and 5 s
  a.audio.duration = 20;
  a.audio.currentTime = at;
  // returns whether the page still does what the key normally does
  a.key = (key, { tag, ...rest } = {}) => {
    const e = Object.assign(new Event('keydown', { cancelable: true }), { key });
    for (const [k, v] of Object.entries({ target: { tagName: tag }, ...rest })) Object.defineProperty(e, k, { value: v });
    a.window.dispatchEvent(e);
    return !e.defaultPrevented;
  };
  return a;
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test('↺ jumps to just before the line and plays, also when paused or after a failed load', async () => {
  const a = await playing(7);
  a.Player.toggle();
  a.byId('player-replay').dispatchEvent(new Event('click'));
  near(a.audio.currentTime, 5 - LINE_LEAD);
  assert.equal(a.Player.state().playing, true);
  a.audio.fail();
  a.byId('player-replay').dispatchEvent(new Event('click'));
  assert.equal(a.Player.state().playing, true);
});

test('keys: ← replays the line, → goes to the next one, Space plays and pauses', async () => {
  const a = await playing(3);
  assert.equal(a.key('ArrowRight'), false);
  near(a.audio.currentTime, 5 - LINE_LEAD);
  a.audio.currentTime = 7;
  assert.equal(a.key('ArrowLeft', { tag: 'BUTTON' }), false);   // the ▶ just clicked still has the focus
  near(a.audio.currentTime, 5 - LINE_LEAD);
  a.key('ArrowRight');
  near(a.audio.currentTime, 5 - LINE_LEAD);   // no line after it
  assert.equal(a.key(' '), false);
  assert.equal(a.audio.paused, true);
  assert.equal(a.key(' ', { repeat: true }), false);   // held down: neither toggles again nor scrolls
  assert.equal(a.audio.paused, true);
  a.key(' ');
  assert.equal(a.audio.paused, false);
  a.key(' ', { tag: 'INPUT' });   // the seek line keeps the focus after a click on it
  assert.equal(a.audio.paused, true);
});

test('keys are left alone on the seek line (arrows), on a button (Space), with a modifier, in the dialog and with no track', async () => {
  const a = await playing(7);
  const same = (...args) => { assert.equal(a.key(...args), true, JSON.stringify(args)); assert.equal(a.audio.currentTime, 7); assert.equal(a.audio.paused, false); };
  same('ArrowLeft', { tag: 'INPUT' });
  same(' ', { tag: 'BUTTON' });
  same('ArrowLeft', { altKey: true });   // browser Back
  same('ArrowDown');
  a.byId('settings-overlay').classList.remove('hidden');
  same(' ');
  a.byId('settings-overlay').classList.add('hidden');
  a.Player.setQueue([]);
  assert.equal(a.key(' '), true);
});
