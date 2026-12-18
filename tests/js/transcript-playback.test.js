// Issues #4 and #6: clicking the active track's ▶ pauses/resumes in place (no
// restart), another track switches; play state is exposed via aria-pressed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlayer } = require('./load');

function setup(n = 3) {
  const p = loadPlayer();
  const queue = Array.from({ length: n }, (_, i) => ({ audio: `t${i}.mp3`, label: `t${i}` }));
  p.Player.setQueue(queue);
  return p;
}
// What the card for track i would show after the latest emitted state.
function card(p, i) {
  const s = p.Player.state();
  return { ...p.playButtonView(s.index === i, s.playing) };
}

test('first click on a track starts it from the beginning', () => {
  const p = setup();
  p.Player.activate(0);
  assert.equal(p.audio.src, 't0.mp3');
  assert.equal(p.audio.paused, false);
  assert.equal(p.Player.state().playing, true);
});

test('clicking the active playing track pauses, keeping the position (#4)', () => {
  const p = setup();
  p.Player.activate(0);
  p.audio.currentTime = 12.5;
  const sets = p.audio.srcSets;
  p.Player.activate(0);
  assert.equal(p.audio.paused, true);
  assert.equal(p.audio.currentTime, 12.5, 'position must not reset');
  assert.equal(p.audio.srcSets, sets, 'src must not be reassigned (that restarts)');
  assert.equal(p.Player.state().playing, false);
  assert.equal(p.Player.state().index, 0, 'paused track stays current');
});

test('clicking it again resumes from the same position (#4)', () => {
  const p = setup();
  p.Player.activate(0);
  p.audio.currentTime = 12.5;
  p.Player.activate(0);
  const sets = p.audio.srcSets;
  p.Player.activate(0);
  assert.equal(p.audio.paused, false);
  assert.equal(p.audio.currentTime, 12.5);
  assert.equal(p.audio.srcSets, sets);
  assert.equal(p.Player.state().playing, true);
});

test('selecting another track switches playback and starts it from 0 (#4)', () => {
  const p = setup();
  p.Player.activate(0);
  p.audio.currentTime = 12.5;
  p.Player.activate(2);
  assert.equal(p.audio.src, 't2.mp3');
  assert.equal(p.audio.currentTime, 0);
  assert.equal(p.Player.state().index, 2);
  assert.equal(p.Player.state().playing, true);
});

test('selecting another track while the current one is paused plays the new one', () => {
  const p = setup();
  p.Player.activate(0);
  p.Player.activate(0);                    // pause
  p.Player.activate(1);
  assert.equal(p.audio.src, 't1.mp3');
  assert.equal(p.Player.state().playing, true);
});

test('active-state view follows playing / paused / switched (#6)', () => {
  const p = setup();
  const idle = { active: false, pressed: 'false', icon: '▶' };
  p.Player.activate(0);
  assert.deepEqual(card(p, 0), { active: true, pressed: 'true', icon: '⏸' });
  assert.deepEqual(card(p, 1), idle);
  p.Player.activate(0);                    // pause: still active, but not pressed
  assert.deepEqual(card(p, 0), { active: true, pressed: 'false', icon: '▶' });
  assert.deepEqual(card(p, 1), idle);
  p.Player.activate(0);                    // resume
  assert.deepEqual(card(p, 0), { active: true, pressed: 'true', icon: '⏸' });
  p.Player.activate(1);                    // switch: only the new card is active
  assert.deepEqual(card(p, 0), idle);
  assert.deepEqual(card(p, 1), { active: true, pressed: 'true', icon: '⏸' });
});

test('playButtonView never marks a non-current track pressed, even while playing', () => {
  const p = setup();
  assert.deepEqual({ ...p.playButtonView(false, true) }, { active: false, pressed: 'false', icon: '▶' });
});

test('pausing from outside (e.g. media keys) is reflected: the pause event emits a paused state', () => {
  const p = setup();
  p.Player.activate(0);
  p.states.length = 0;
  p.audio.pause();
  assert.equal(p.states.at(-1).playing, false);
  assert.equal(p.states.at(-1).index, 0);
});

test('stop / new queue clears the current track', () => {
  const p = setup();
  p.Player.activate(1);
  assert.equal(p.audio.paused, false);
  p.Player.setQueue([]);
  assert.equal(p.audio.paused, true, 'replacing the queue must stop the audio');
  assert.equal(p.Player.state().playing, false);
  assert.equal(p.Player.state().index, -1);
  assert.equal(p.Player.state().item, null);
});
