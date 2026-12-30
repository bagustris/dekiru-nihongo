// Auto-follow of the spoken line (#30): the scroll rule in js/player.js, and in js/app.js when following pauses
// and resumes. Real scrolling needs a browser: TESTING.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlayer, loadApp, FakeElement } = require('./load');

const { followDelta } = loadPlayer();
const view = { viewTop: 0, viewBottom: 600 };

test('a fully visible line does not move the page', () => {
  assert.equal(followDelta({ top: 0, bottom: 40, ...view }), 0);
  assert.equal(followDelta({ top: 560, bottom: 600, ...view }), 0);
});

test('a line below or above the view lands a quarter of the way down', () => {
  assert.equal(followDelta({ top: 590, bottom: 640, ...view }), 440);
  assert.equal(followDelta({ top: -100, bottom: -60, ...view }), -250);
});

test('a tall line is fitted, and one taller than the view starts at the top', () => {
  assert.equal(followDelta({ top: 700, bottom: 1200, ...view }), 600);
  assert.equal(followDelta({ top: 700, bottom: 1500, ...view }), 700);
});

// A playing track with two lines, the second below the fold.
function app() {
  const a = loadApp();
  const scrolls = [];
  a.window.scrollBy = (o) => scrolls.push(o.top);
  a.byId('player-bar').getBoundingClientRect = () => ({ top: 612 });
  const line = (top) => Object.assign(new FakeElement(), { getBoundingClientRect: () => ({ top, bottom: top + 40, height: 40 }) });
  const lines = [line(100), line(900)];
  const card = Object.assign(new FakeElement(), { querySelector: (q) => (q === '.line' ? lines[0] : null) });
  const words = lines.map((l, i) => ({ el: new FakeElement(), s: i * 5, e: i * 5 + 4, line: l }));
  a.Player.setQueue([{ audio: 't0.mp3', label: 't0', el: card, words, place: {} }]);
  a.Player.activate(0);
  a.audio.duration = 20;
  const at = (t) => { a.audio.currentTime = t; a.audio.fire('seeked'); };
  const hidden = () => a.byId('btn-follow').classList.contains('hidden');
  const wheel = () => a.window.dispatchEvent(new Event('wheel'));
  return { ...a, scrolls, at, hidden, wheel };
}

test('the page follows the line being spoken, once per line', () => {
  const a = app();
  a.at(1);
  assert.equal(a.scrolls.length, 0);   // first line is visible
  a.at(6);
  a.at(7);
  a.at(9.8);   // a pause after the line keeps it
  assert.equal(a.scrolls.length, 1);
});

test('scrolling by hand stops following until the Follow button is tapped', () => {
  const a = app();
  assert.equal(a.hidden(), true);
  a.wheel();
  assert.equal(a.hidden(), false);
  a.at(6);
  a.Player.toggle();   // a pause from outside the page's controls does not snap back either
  assert.equal(a.scrolls.length, 0);
  a.byId('btn-follow').dispatchEvent(new Event('click'));
  assert.equal(a.scrolls.length, 1);
  assert.equal(a.hidden(), true);
});

test('seeking and pressing play resume following', () => {
  const a = app();
  a.wheel();
  const seek = a.byId('player-seek');
  seek.value = '6';
  seek.dispatchEvent(new Event('input'));
  assert.equal(a.hidden(), true);
  assert.equal(a.scrolls.length, 1);
  a.wheel();
  const toggle = a.byId('player-toggle');
  toggle.dispatchEvent(new Event('click'));   // pause: stays where the reader is
  assert.equal(a.hidden(), false);
  toggle.dispatchEvent(new Event('click'));   // play
  assert.equal(a.hidden(), true);
  assert.equal(a.scrolls.length, 2);
});
