// Lock-screen and media-key controls: createMediaSession with the real Player and a fake navigator.mediaSession.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPlayer, loadApp, lessonFiles, settle } = require('./load');

function fakeSession(unknown = []) {
  return {
    metadata: null, playbackState: 'none', handlers: {}, position: undefined,
    setActionHandler(action, fn) { if (unknown.includes(action)) throw new TypeError(action); this.handlers[action] = fn; },
    setPositionState(p) { this.position = p && { ...p }; },
  };
}
function setup(ms = fakeSession()) {
  const p = loadPlayer();
  p.createMediaSession({ mediaSession: ms }, p.Player, (item) => ({ title: item.label }));
  p.Player.setQueue(['t0', 't1', 't2'].map((label) => ({ audio: `${label}.mp3`, label })));
  const on = () => Object.keys(ms.handlers).filter((k) => ms.handlers[k]).sort();
  return { ...p, ms, on };
}

test('no media session support: ignored', () => {
  const p = loadPlayer();
  p.createMediaSession({}, p.Player, () => assert.fail());
  p.Player.setQueue([{ audio: 'a.mp3' }]);
  p.Player.playIndex(0);
});

test('title and state follow the player, and go away with the track', () => {
  const { Player, ms, on } = setup();
  assert.deepEqual([ms.metadata, ms.playbackState, on()], [null, 'none', []]);
  Player.playIndex(1);
  assert.deepEqual([ms.metadata.title, ms.playbackState], ['t1', 'playing']);
  Player.toggle();
  assert.equal(ms.playbackState, 'paused');
  Player.stop();
  assert.deepEqual([ms.metadata, ms.playbackState, on()], [null, 'none', []]);
});

test('previous and next exist only where there is a track', () => {
  const { Player, ms } = setup();
  Player.playIndex(0);
  assert.deepEqual([!!ms.handlers.previoustrack, !!ms.handlers.nexttrack], [false, true]);
  ms.handlers.nexttrack();
  ms.handlers.nexttrack();
  assert.equal(Player.state().index, 2);
  assert.deepEqual([!!ms.handlers.previoustrack, !!ms.handlers.nexttrack], [true, false]);
  ms.handlers.previoustrack();
  assert.equal(Player.state().index, 1);
});

test('play and pause do what they say, whatever the state', () => {
  const { Player, ms, audio } = setup();
  Player.playIndex(0);
  ms.handlers.play();
  assert.equal(audio.paused, false);
  ms.handlers.pause();
  ms.handlers.pause();
  assert.equal(audio.paused, true);
  ms.handlers.play();
  assert.equal(audio.paused, false);
});

test('seeking: by 10 s or the given offset, or to a time; the position is reported', () => {
  const { Player, ms, audio } = setup();
  Player.setRate(0.75);
  Player.playIndex(0);
  assert.equal(ms.position, undefined);   // length not known yet
  audio.duration = 60;
  audio.fire('durationchange');
  assert.deepEqual(ms.position, { duration: 60, playbackRate: 0.75, position: 0 });
  ms.handlers.seekto({ seekTime: 30 });
  ms.handlers.seekforward({});
  ms.handlers.seekbackward({ seekOffset: 5 });
  audio.fire('seeked');
  assert.equal(ms.position.position, 35);
});

test('an action the browser does not know does not stop the others', () => {
  const { Player, on } = setup(fakeSession(['seekto', 'play']));
  Player.playIndex(1);
  assert.deepEqual(on(), ['nexttrack', 'pause', 'previoustrack', 'seekbackward', 'seekforward']);
});

test('the app gives lesson, section and track as title and the book as artist', async () => {
  const mediaSession = fakeSession();
  const a = loadApp({ files: lessonFiles(), hash: '#/b/1/2', mediaSession });
  await settle();
  a.Player.activate(0);
  assert.deepEqual([mediaSession.metadata.title, mediaSession.metadata.artist], ['2課 ST1 · 201', 'Book']);
  await a.go('#/');
  assert.equal(mediaSession.metadata, null);
});
