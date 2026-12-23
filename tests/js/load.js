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
    `${src}\n({ Player, lessonNavLinks, playerBarState, playButtonView, formatTime, seekBarState, followDelta, createWakeLock })`, sandbox, { filename: 'js/player.js' });
  const states = [];
  api.Player.onChange((s) => states.push(s));
  return { ...api, audio, states };
}

// Just enough of a DOM element for js/app.js. Events come from Node's own EventTarget, so `once` and the
// de-duplication of repeated addEventListener calls behave as in a browser.
class FakeElement extends EventTarget {
  constructor() {
    super();
    this.dataset = {};
    this.attrs = {};
    this.style = { props: {}, setProperty(k, v) { this.props[k] = v; } };
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, on = !classes.has(c)) => { if (on) classes.add(c); else classes.delete(c); return on; },
    };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  append() {}
  replaceChildren() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { top: 0, bottom: 0, height: 0 }; }
  focus() {}
}

// Runs the real settings.js + player.js + app.js together on that fake DOM (no network: every fetch rejects, so
// the page itself stays empty). `byId` returns the element app.js got from getElementById.
// `serviceWorker` (optional) is exposed as navigator.serviceWorker; `timers` holds the setTimeout calls still pending.
function loadApp({ serviceWorker } = {}) {
  let audio;
  const els = new Map();
  const byId = (id) => {
    if (!els.has(id)) els.set(id, new FakeElement());
    return els.get(id);
  };
  const store = new Map();
  const timers = new Map();
  let timerId = 0;
  const location = { hash: '', protocol: 'https:', reloads: 0, reload() { this.reloads++; } };
  const window = new EventTarget();
  window.matchMedia = () => ({ matches: false });
  window.scrollTo = () => {};
  window.scrollBy = () => {};
  const document = Object.assign(new FakeElement(), {
    body: new FakeElement(),
    getElementById: byId,
    createElement: () => new FakeElement(),
    createTextNode: (text) => ({ nodeType: 3, text }),
  });
  const sandbox = {
    Audio: class extends FakeAudio { constructor() { super(); audio = this; } },
    requestAnimationFrame: () => 1,
    window, document,
    location,
    navigator: serviceWorker ? { serviceWorker } : {},
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: (id) => timers.delete(id),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    fetch: () => Promise.reject(new Error('offline')),
  };
  vm.createContext(sandbox);
  for (const f of ['settings.js', 'player.js', 'app.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', f), 'utf8'), sandbox, { filename: `js/${f}` });
  }
  return { Player: vm.runInContext('Player', sandbox), audio, window, byId, location, timers };
}

module.exports = { loadPlayer, loadApp, FakeElement, ROOT };
