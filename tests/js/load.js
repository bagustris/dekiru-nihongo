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
    this.error = null;
    this.srcSets = 0;
    this._src = '';
    this._h = {};
  }
  get src() { return this._src; }
  set src(v) { this._src = v; this.srcSets++; this.currentTime = 0; this.duration = NaN; this.paused = true; this.ended = false; this.error = null; }
  addEventListener(type, fn) { (this._h[type] ||= []).push(fn); }
  fire(type) { (this._h[type] || []).forEach((fn) => fn()); }
  play() { this.paused = false; this.fire('play'); return Promise.resolve(); }
  pause() { if (!this.paused) { this.paused = true; this.fire('pause'); } }
  fail() { this.error = { code: 4 }; this.fire('error'); }   // the source could not be loaded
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
    `${src}\n({ Player, lessonNavLinks, playerBarState, playButtonView, formatTime, seekBarState, followDelta, lineStart, nextLineStart, LINE_LEAD, createWakeLock, createMediaSession })`, sandbox, { filename: 'js/player.js' });
  const states = [];
  api.Player.onChange((s) => states.push(s));
  return { ...api, audio, states };
}

// Just enough of a DOM element for js/app.js: its children and text, and querySelector for a single '.class'. Events
// come from Node's own EventTarget, so `once` and the de-duplication of repeated addEventListener calls behave as in a
// browser, but they do not bubble.
class FakeElement extends EventTarget {
  constructor(tag = '') {
    super();
    this.tagName = tag.toUpperCase();
    this.nodeType = 1;
    this.childNodes = [];
    this.dataset = {};
    this.attrs = {};
    this.style = { props: {}, setProperty(k, v) { this.props[k] = v; } };
    const classes = this.classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
      toggle: (c, on = !classes.has(c)) => { if (on) classes.add(c); else classes.delete(c); return on; },
    };
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  set className(v) { v.split(' ').forEach((c) => this.classes.add(c)); }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(v) { this.childNodes = [{ nodeType: 3, textContent: String(v) }]; }
  append(...nodes) { this.childNodes.push(...nodes); }
  replaceChildren(...nodes) { this.childNodes = nodes; }
  querySelectorAll(css) {
    return this.childNodes.filter((n) => n.nodeType === 1)
      .flatMap((n) => [...(n.classes.has(css.slice(1)) ? [n] : []), ...n.querySelectorAll(css)]);
  }
  querySelector(css) { return this.querySelectorAll(css)[0] || null; }
  scrollIntoView() { this.scrolledTo = true; }
  getBoundingClientRect() { return { top: 0, bottom: 0, height: 0 }; }
  focus() {}
}

// The scripts of index.html, in its order.
const SCRIPTS = [...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/<script src="(js\/[^"]+)"/g)].map((m) => m[1]);

// Runs the page's real scripts together on that fake DOM. `byId` returns the element app.js got from getElementById;
// `timers` holds the setTimeout calls still pending. All options are optional: `files` ({path: JSON value}) is what fetch
// finds (everything else rejects, so without it the page stays empty), `hash` / `state` the address and history.state,
// `stored` the localStorage entries, `prepare(byId)` fills elements before the scripts run, `caches` / `serviceWorker` /
// `mediaSession` are the browser APIs of those names.
function loadApp({ files = {}, hash = '', state = null, stored = {}, prepare, caches, ...nav } = {}) {
  let audio;
  const els = new Map();
  const byId = (id) => {
    if (!els.has(id)) els.set(id, new FakeElement());
    return els.get(id);
  };
  const store = new Map(Object.entries(stored));
  const fetched = [];
  const timers = new Map();
  let timerId = 0;
  const location = { hash, protocol: 'https:', reloads: 0, reload() { this.reloads++; } };
  const window = new EventTarget();
  window.matchMedia = () => ({ matches: false });
  window.scrollY = 0;
  window.scrollTo = (x, y) => { window.scrollY = y; };
  window.scrollBy = () => {};
  const document = Object.assign(new FakeElement(), {
    body: new FakeElement(),
    getElementById: byId,
    baseURI: 'https://x.test/app/',
    createElement: (tag) => new FakeElement(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: text }),
    querySelectorAll: (css) => byId('app').querySelectorAll(css),
  });
  const history = { state, replaceState(s) { this.state = s; } };
  if (caches) window.caches = caches;
  const sandbox = {
    Audio: class extends FakeAudio { constructor() { super(); audio = this; } },
    requestAnimationFrame: () => 1,
    window, document, history, caches, URL,
    location,
    navigator: nav,
    MediaMetadata: class { constructor(m) { Object.assign(this, m); } },
    setTimeout: (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout: (id) => timers.delete(id),
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    fetch: async (url, { cache } = {}) => {
      fetched.push(cache ? `${url} ${cache}` : url);
      if (!(url in files)) throw new TypeError('offline');
      return new Response(typeof files[url] === 'string' ? files[url] : JSON.stringify(files[url]));
    },
  };
  byId('settings-overlay').classList.add('hidden');   // closed, as in index.html
  if (prepare) prepare(byId);
  vm.createContext(sandbox);
  for (const f of SCRIPTS) vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), sandbox, { filename: f });
  return {
    Player: vm.runInContext('Player', sandbox), audio, window, document, byId, location, history, timers, store, fetched, files,
    localStorage: sandbox.localStorage,
    // follow a link (a new history entry), or go Back / Forward to an entry with that state
    async go(to, entry = null) { location.hash = to; history.state = entry; window.dispatchEvent(new Event('hashchange')); await settle(); },
  };
}
const settle = () => new Promise((r) => setTimeout(r));   // lets the fetches of a render finish

// `files` for loadApp: book 1 with lessons 1 and 2, each with tracks x01, x02 and x03 of two lines.
function lessonFiles() {
  const line = (text, s) => ({ speaker: '', text, register: 'polite', w: [[0, 2, s, s + 1], [2, 4, s + 1, s + 2]] });
  const files = { 'data/books.json': [{ id: '1', title: 'Book', en: 'B', lessons: [1, 2].map((n) => ({ lesson: n, title: `L${n}`, tracks: 3, audioBytes: 4120000 })) }] };
  for (const n of [1, 2]) {
    const items = [1, 2, 3].map((i) => ({ track: `${n}0${i}`, audio: `audio/1/${n}0${i}.mp3`, lines: [line('あいうえ', 1), line('かきくけ', 5)] }));
    files[`data/lessons/1/lesson_0${n}.json`] = { lesson: n, title: `L${n}`, sections: [{ id: 'ST1', title: 'S', items }] };
  }
  return files;
}

module.exports = { loadPlayer, loadApp, lessonFiles, settle, FakeElement, ROOT };
