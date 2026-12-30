// The seek line's event handlers in js/app.js, run for real on the fake DOM of load.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadApp, FakeElement } = require('./load');

// The app with track 0 playing and its length known.
function playingApp() {
  const app = loadApp();
  app.Player.setQueue(['t0', 't1'].map((t) => ({ audio: `${t}.mp3`, label: t, el: new FakeElement(), words: [], place: {} })));
  app.Player.activate(0);
  app.audio.duration = 48;
  app.audio.fire('durationchange');
  const slider = app.byId('player-seek');
  return {
    ...app,
    slider,
    tick: (t) => { app.audio.currentTime = t; app.audio.fire('seeked'); },   // any onTick repaint
    send: (target, type) => target.dispatchEvent(new Event(type)),
  };
}

test('playback moves the slider, the fill and the time text', () => {
  const a = playingApp();
  assert.equal(a.slider.disabled, false);
  assert.equal(a.slider.max, 48);
  a.tick(12);
  assert.equal(a.slider.value, 12);
  assert.equal(a.slider.style.props['--frac'], 0.25);
  assert.equal(a.slider.attrs['aria-valuetext'], '0:12 / 0:48');
  assert.equal(a.byId('player-time').textContent, '0:12 / 0:48');
});

test('slider input seeks the audio to the slider value', () => {
  const a = playingApp();
  a.slider.value = '20';   // a real range input reports a string
  a.send(a.slider, 'input');
  assert.equal(a.audio.currentTime, 20);
  assert.equal(a.slider.value, 20);
  assert.equal(a.byId('player-time').textContent, '0:20 / 0:48');
});

// Each way a drag can end is sent on its own: several of them share endScrub and would hide a broken one.
for (const [type, where] of [['pointerup', 'window'], ['pointercancel', 'window'], ['change', 'slider'], ['blur', 'slider']]) {
  test(`ticks do not move a held dot; ${type} on the ${where} ends the drag`, () => {
    const a = playingApp();
    for (const start of [5, 25]) {   // twice: a second drag must work like the first
      a.tick(start);
      a.send(a.slider, 'pointerdown');
      a.tick(start + 5);
      assert.equal(a.slider.value, start);
      a.send(a[where], type);
      assert.equal(a.slider.value, start + 5);
      a.tick(start + 10);
      assert.equal(a.slider.value, start + 10);
    }
  });
}

test('a track change ends a drag whose pointerup never arrives', () => {
  const a = playingApp();
  a.tick(30);
  a.send(a.slider, 'pointerdown');
  a.Player.next();
  assert.equal(a.slider.value, 0);
  assert.equal(a.slider.disabled, true);   // the new length is not known yet
  a.audio.duration = 60;
  a.audio.fire('durationchange');
  a.tick(6);
  assert.equal(a.slider.value, 6);
});
