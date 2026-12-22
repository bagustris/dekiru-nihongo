// The seek line under the player bar: its pure state (js/player.js seekBarState / formatTime) and Player.seek,
// driven through the fake <audio> of load.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlayer } = require('./load');

const { formatTime, seekBarState } = loadPlayer();

test('formatTime gives m:ss and treats junk as 0:00', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(5.9), '0:05');
  assert.equal(formatTime(61), '1:01');
  assert.equal(formatTime(3599.4), '59:59');
  for (const bad of [NaN, Infinity, -3, undefined]) assert.equal(formatTime(bad), '0:00');
});

test('seek line is disabled until the duration is known', () => {
  for (const duration of [NaN, 0, Infinity, undefined]) {
    const s = seekBarState({ time: 7, duration });
    assert.equal(s.enabled, false);
    assert.equal(s.pct, 0);
    assert.equal(s.value, 0);
    assert.equal(s.text, '0:00 / 0:00');
  }
});

test('seek line position, percentage and text', () => {
  assert.deepEqual({ ...seekBarState({ time: 0, duration: 48 }) }, { enabled: true, max: 48, value: 0, pct: 0, text: '0:00 / 0:48' });
  const half = seekBarState({ time: 24, duration: 48 });
  assert.equal(half.pct, 50);
  assert.equal(half.text, '0:24 / 0:48');
  assert.equal(seekBarState({ time: 12.7, duration: 48 }).text, '0:12 / 0:48');
});

test('seek line clamps a time outside the track', () => {
  assert.equal(seekBarState({ time: 99, duration: 48 }).pct, 100);
  assert.equal(seekBarState({ time: 99, duration: 48 }).value, 48);
  assert.equal(seekBarState({ time: -5, duration: 48 }).pct, 0);
  assert.equal(seekBarState({ time: NaN, duration: 48 }).value, 0);
});

function playing(duration = 48) {
  const p = loadPlayer();
  p.Player.setQueue([{ audio: 't0.mp3', label: 't0' }, { audio: 't1.mp3', label: 't1' }]);
  p.Player.activate(0);
  p.audio.duration = duration;   // as after loadedmetadata
  return p;
}

test('Player.seek moves the playback position without restarting the track', () => {
  const p = playing();
  p.Player.seek(20);
  assert.equal(p.audio.currentTime, 20);
  assert.equal(p.audio.srcSets, 1);
  assert.equal(p.audio.paused, false);
});

test('Player.seek keeps a paused track paused', () => {
  const p = playing();
  p.Player.toggle();
  p.Player.seek(10);
  assert.equal(p.audio.currentTime, 10);
  assert.equal(p.audio.paused, true);
});

test('Player.seek clamps to the track', () => {
  const p = playing();
  p.Player.seek(500);
  assert.equal(p.audio.currentTime, 48);
  p.Player.seek(-4);
  assert.equal(p.audio.currentTime, 0);
});

test('Player.seek is ignored with no track, an unknown length or a bad value', () => {
  const idle = loadPlayer();
  idle.Player.setQueue([{ audio: 't0.mp3', label: 't0' }]);
  idle.audio.duration = 48;
  idle.audio.currentTime = 3;
  idle.Player.seek(20);
  assert.equal(idle.audio.currentTime, 3);   // nothing playing

  const p = playing(NaN);
  p.audio.currentTime = 3;
  p.Player.seek(20);
  assert.equal(p.audio.currentTime, 3);      // length not known yet

  const q = playing();
  q.audio.currentTime = 3;
  q.Player.seek(NaN);
  assert.equal(q.audio.currentTime, 3);
});

test('a new track starts the line over: position 0, duration unknown again', () => {
  const p = playing();
  p.Player.seek(30);
  p.Player.next();
  assert.equal(p.Player.currentTime(), 0);
  assert.ok(Number.isNaN(p.Player.duration()));
  assert.equal(seekBarState({ time: p.Player.currentTime(), duration: p.Player.duration() }).enabled, false);
});

test('the line repaints when the duration arrives or a seek completes', () => {
  const p = playing(NaN);
  const times = [];
  p.Player.onTick((t) => times.push(t));
  p.audio.duration = 48;
  p.audio.fire('durationchange');
  p.audio.currentTime = 9;
  p.audio.fire('seeked');
  assert.deepEqual(times, [0, 9]);
});
