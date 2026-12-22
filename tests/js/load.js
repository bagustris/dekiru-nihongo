// Loads the real js/player.js (a plain browser script) into a vm sandbox with a
// fake <audio>, so the shipped code is tested as-is: no copies, no bundler.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');

// Just enough of HTMLAudioElement: setting src rewinds like a browser does.
class FakeAudio {
  constructor() {
    this.paused = true;
    this.ended = false;
    this.preload = '';
    this.playbackRate = 1;
    this.currentTime = 0;
    this.duration = NaN;   // unknown until the metadata loads, and again after a new src
    this.srcSets = 0;
    this._src = '';
    this._h = {};
  }
  get src() { return this._src; }
  set src(v) { this._src = v; this.srcSets++; this.currentTime = 0; this.duration = NaN; this.paused = true; this.ended = false; }
  addEventListener(type, fn) { (this._h[type] ||= []).push(fn); }
  fire(type) { (this._h[type] || []).forEach((fn) => fn()); }
  play() { this.paused = false; this.fire('play'); return Promise.resolve(); }
  pause() { if (!this.paused) { this.paused = true; this.fire('pause'); } }
}

// Fresh sandbox per call. Returns {Player, audio, fns, states} where `states`
// records every state the Player emits to its listeners.
function loadPlayer() {
  let audio;
  const sandbox = {
    Audio: class extends FakeAudio { constructor() { super(); audio = this; } },
    requestAnimationFrame: () => 1,
  };
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(ROOT, 'js', 'player.js'), 'utf8');
  const api = vm.runInContext(
    `${src}\n({ Player, lessonNavLinks, playerBarState, playButtonView, formatTime, seekBarState })`, sandbox, { filename: 'js/player.js' });
  const states = [];
  api.Player.onChange((s) => states.push(s));
  return { ...api, audio, states };
}

module.exports = { loadPlayer, ROOT };
