// js/app.js needs a real DOM, so it is not executed here. These checks only make
// sure it keeps going through the tested helpers in js/player.js instead of
// growing its own copy of the logic again. Real-browser behaviour: TESTING.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./load');

const app = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

test('app.js uses the shared helpers', () => {
  for (const call of ['lessonNavLinks(', 'playerBarState(', 'playButtonView(', 'Player.activate(']) {
    assert.ok(app.includes(call), `app.js no longer calls ${call}`);
  }
});

test('lesson links get the lesson count, not the current lesson number', () => {
  // Passing n instead of meta.lessons.length would drop every "next lesson" link.
  assert.match(app, /lessonNavLinks\(n, meta\.lessons\.length\)/);
});

test('track ▶ button does not call playIndex directly (would restart the active track)', () => {
  assert.ok(!/Player\.playIndex\(idx\)/.test(app));
});

test('track ▶ button is a keyboard-operable <button> exposing aria-pressed', () => {
  const m = app.match(/h\('button', \{ class: 'play'.*\}, '▶'\)/);
  assert.ok(m, 'play button construction not found');
  assert.match(m[0], /type: 'button'/);
  assert.match(m[0], /'aria-pressed': 'false'/);
  assert.match(m[0], /'aria-label'/);
});

test('card paint sets aria-pressed from the view, and the player bar toggle follows it', () => {
  assert.ok(app.includes("icon.setAttribute('aria-pressed', view.pressed)"));
  assert.ok(app.includes('el.playerToggle.textContent = view.icon'));
});

test('app.js drives the seek line through the tested helpers', () => {
  assert.ok(app.includes('seekBarState('));
  assert.ok(app.includes('Player.seek('));
  assert.match(html, /<input id="player-seek"[^>]*type="range"/);
  assert.match(html, /<input id="player-seek"[^>]*aria-label="Seek"/);
});

test('a drag that ends outside the seek line still ends scrubbing (window pointerup)', () => {
  assert.match(app, /window\.addEventListener\('pointerup', endScrub/);
});

test('a track change ends a drag whose pointerup may never arrive', () => {
  assert.match(app, /s\.item !== seekItem\) \{ seekItem = s\.item; scrubbing = false;/);
});

test('player.js loads before app.js', () => {
  assert.ok(html.indexOf('js/player.js') !== -1 && html.indexOf('js/player.js') < html.indexOf('js/app.js'));
});
