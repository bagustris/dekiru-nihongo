const el = {
  header: document.getElementById('app-header'),
  btnSettings: document.getElementById('btn-settings'),
  btnSettingsClose: document.getElementById('btn-settings-close'),
  settingsOverlay: document.getElementById('settings-overlay'),
  btnHomeTitle: document.getElementById('btn-home-title'),
  installRow: document.getElementById('settings-install-row'),
  installButton: document.getElementById('btn-install'),
  installHint: document.getElementById('install-hint'),
  updateRow: document.getElementById('settings-update-row'),
  updateButton: document.getElementById('btn-update'),
  updateHint: document.getElementById('settings-update-hint'),
  aboutVersion: document.getElementById('about-version'),
  app: document.getElementById('app'),
  playerBar: document.getElementById('player-bar'),
  playerToggle: document.getElementById('player-toggle'),
  playerLabel: document.getElementById('player-label'),
  playerReplay: document.getElementById('player-replay'),
  playerPrev: document.getElementById('player-prev'),
  playerNext: document.getElementById('player-next'),
  follow: document.getElementById('btn-follow'),
  playerSeek: document.getElementById('player-seek'),
  playerTime: document.getElementById('player-time'),
};

const settingsOpen = () => !el.settingsOverlay.classList.contains('hidden');
function showSettings(open) {
  el.settingsOverlay.classList.toggle('hidden', !open);
  for (const behind of [el.header, el.app, el.playerBar]) behind.inert = open;   // Tab stays in the dialog
  (open ? el.btnSettingsClose : el.btnSettings).focus();
}
const openSettings = () => showSettings(true);
const closeSettings = () => showSettings(false);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && settingsOpen()) closeSettings();
});

el.btnHomeTitle.addEventListener('click', () => { location.hash = '#/'; });

// --- DOM helper (data is always inserted via textContent, never innerHTML) ---
function h(tag, attrs, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(kid));
  }
  return node;
}

const showPage = (...kids) => el.app.replaceChildren(...kids.filter(Boolean));

// --- data ---
let booksCache = null;
const lessonCache = new Map();

async function getJSON(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}
async function getBooks() {
  if (!booksCache) booksCache = await getJSON('data/books.json');
  return booksCache;
}
const lessonPaths = new Set();   // every lesson file asked for
async function getLesson(book, n) {
  const key = `${book}/${n}`;
  if (!lessonCache.has(key)) {
    const path = `data/lessons/${book}/lesson_${String(n).padStart(2, '0')}.json`;
    lessonPaths.add(path);
    lessonCache.set(key, await getJSON(path));
  }
  return lessonCache.get(key);
}
// On the very first visit the lesson is fetched before the service worker is there to keep a copy for offline use:
// ask again once it has taken over.
if (navigator.serviceWorker && !navigator.serviceWorker.controller) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    for (const path of lessonPaths) fetch(path).catch(() => {});
  }, { once: true });
}

// --- views ---
// Each route() bumps this; an async render that finds it changed has been
// superseded by a newer navigation and must not touch the DOM or the player.
let renderSeq = 0;

async function renderHome(seq, scrollY) {
  Player.setQueue([]);
  el.app.replaceChildren(h('p', { class: 'muted' }, '読み込み中… Loading'));
  let books;
  try { books = await getBooks(); } catch {
    if (seq !== renderSeq) return;
    el.app.replaceChildren(h('p', { class: 'error' }, 'data/books.json を読み込めません。Could not load data.'));
    return;
  }
  if (seq !== renderSeq) return;
  const last = continueLink(LastTrack.load(), books);
  showPage(
    h('p', { class: 'intro' }, '▶ を押すと音声が流れます。Press ▶ on a track to hear its audio.'),
    last && h('p', { class: 'continue' }, h('a', { href: last.href }, '続きから', h('span', {}, 'Continue'), `${last.text} →`)),
    h('div', { class: 'book-grid' }, books.map((b) => h('section', { class: 'card' },
      h('h2', {}, b.title, h('span', { class: 'sub' }, b.en)),
      h('ol', { class: 'lesson-list' }, b.lessons.map((l) =>
        h('li', {}, h('a', { href: `#/b/${b.id}/${l.lesson}` },
          `第${l.lesson}課 ${l.title}`, h('span', { class: 'count' }, `${l.tracks}`)))))))));
  window.scrollTo(0, scrollY ?? 0);
  ScrollPlace.arrive();
}

function variantBlock(kind, label, text) {
  return h('div', { class: `variant variant-${kind}` }, h('span', { class: 'tag' }, label), text);
}

// text[c0,c1) as text nodes, with particle ranges (ln.p) wrapped in <span class="pt">.
function withParticles(text, c0, c1, ps) {
  const kids = [];
  let pos = c0;
  for (const [p0, p1] of ps || []) {
    if (p0 < pos || p1 > c1) continue;
    if (p0 > pos) kids.push(text.slice(pos, p0));
    kids.push(h('span', { class: 'pt' }, text.slice(p0, p1)));
    pos = p1;
  }
  if (pos < c1) kids.push(text.slice(pos, c1));
  return kids;
}

// Original text split into word spans using the forced-alignment offsets (ln.w).
// Each span is pushed to `words` with its time range; text is only ever a text node.
function jpEl(ln, words) {
  if (!ln.w || !ln.w.length) return h('span', { class: 'jp' }, withParticles(ln.text, 0, ln.text.length, ln.p));
  const kids = [];
  let pos = 0;
  for (const [c0, c1, s, e] of ln.w) {
    if (c0 < pos || c1 > ln.text.length) continue;
    if (c0 > pos) kids.push(...withParticles(ln.text, pos, c0, ln.p));
    const span = h('span', { class: 'w' }, withParticles(ln.text, c0, c1, ln.p));
    kids.push(span);
    if (s != null && e != null) words.push({ el: span, s, e });
    pos = c1;
  }
  if (pos < ln.text.length) kids.push(...withParticles(ln.text, pos, ln.text.length, ln.p));
  return h('span', { class: 'jp' }, kids);
}

function lineEl(ln, words) {
  // a lesson kept offline from before altReg existed: the variant counts as the opposite of the line
  const altReg = ln.altReg || (ln.register === 'polite' ? 'casual' : 'polite');
  const first = words.length;
  const row = h('div', { class: 'line' },
    ln.speaker && h('span', { class: ln.guess ? 'speaker guess' : 'speaker' }, ln.speaker),
    jpEl(ln, words),
    ln.alt && variantBlock('alt', altReg === 'casual' ? '普通体 casual' : '丁寧体 teineigo', ln.alt),
    ln.kansai && variantBlock('kansai', '関西弁 Kansai', ln.kansai));
  for (const w of words.slice(first)) w.line = row;
  return row;
}

// The quiet "save this lesson's audio" link under the title: its size, then 12 / 22, then Saved.
function saveAudioEl(paths, bytes, seq) {
  const label = `音声を保存 Save audio offline${bytes ? ` (${(bytes / 1e6).toFixed(1)} MB)` : ''}`;
  const button = h('button', { type: 'button' }, label);
  const status = h('span', { role: 'status' });
  const show = (saved, tried) => {
    const all = saved === paths.length;
    button.disabled = false;
    button.textContent = tried ? 'もう一度 Try again' : label;
    button.classList.toggle('hidden', all);
    status.textContent = all ? '✓ 保存済み Saved' : tried ? `${saved} / ${paths.length} だけ保存できました。Only ${saved} of ${paths.length} saved.` : '';
  };
  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = '';
    OfflineAudio.persist();
    const stop = () => seq !== renderSeq;   // the reader left the lesson
    const saved = await OfflineAudio.save(paths, { stop, onProgress: (n) => { button.textContent = `${n} / ${paths.length}`; } })
      .catch(() => 0);   // storage blocked
    show(saved, true);
  });
  OfflineAudio.missing(paths).then((todo) => show(paths.length - todo.length, false), () => {});
  return h('p', { class: 'save-audio' }, button, status);
}

async function renderLesson({ book, lesson: n, track }, seq, scrollY) {
  Player.setQueue([]);
  el.app.replaceChildren(h('p', { class: 'muted' }, '読み込み中… Loading'));
  let les, books;
  try { [les, books] = await Promise.all([getLesson(book, n), getBooks()]); } catch {
    if (seq !== renderSeq) return;
    el.app.replaceChildren(h('p', { class: 'error' }, 'レッスンを読み込めません。Could not load lesson.'));
    return;
  }
  if (seq !== renderSeq) return;
  const meta = books.find((b) => b.id === book);
  if (!meta) {
    el.app.replaceChildren(h('p', { class: 'error' }, 'レッスンを読み込めません。Could not load lesson.'));
    return;
  }
  const queue = [];
  let target = null;   // the card of the track the address names
  const sections = les.sections.map((sec) => h('section', { class: 'card' },
    h('h3', {}, `${sec.id} ${sec.title}`, sec.bookPage ? h('span', { class: 'sub' }, `本冊 p.${sec.bookPage}`) : null),
    sec.items.map((it) => {
      const idx = queue.length;
      const words = [];
      const btn = h('button', { class: 'play', type: 'button', 'aria-label': `Play track ${it.track}`, 'aria-pressed': 'false' }, '▶');
      const card = h('article', { class: 'item', 'data-i': idx },
        h('div', { class: 'item-head' }, btn, h('span', { class: 'track' }, it.track)),
        it.lines.some((ln) => ln.asr) ? h('p', { class: 'asr-note' }, '自動文字起こし Auto-transcribed (Whisper): may contain errors. Names come from self-introductions where possible; letters (A, B, …) mark voices detected from the audio and can be wrong. Punctuation is added automatically and word highlighting follows the transcript, so both can be off where it is wrong.') : null,
        it.lines.length ? h('div', { class: 'lines' }, it.lines.map((ln) => lineEl(ln, words)))
          : h('p', { class: 'muted' }, it.bookPage ? `スクリプトは本冊 p.${it.bookPage} を見てください。See the book, p.${it.bookPage} (no script text here).` : 'スクリプトなし No script text available (audio only).'));
      btn.addEventListener('click', () => { Player.activate(idx); followIfPlaying(); });   // only the ▶ button plays, not the whole card
      queue.push({ audio: it.audio, label: `${les.lesson}課 ${sec.id} · ${it.track}`, el: card, words, artist: meta.title, place: { book, lesson: n, track: it.track } });
      if (it.track === track) target = card;
      return card;
    })));
  Player.setQueue(queue);
  const links = lessonNavLinks(n, meta.lessons.length);
  const prev = links.prev ? h('a', { href: `#/b/${book}/${links.prev}` }, '← 前の課') : h('span');
  const next = links.next ? h('a', { href: `#/b/${book}/${links.next}` }, '次の課 →') : h('span');
  showPage(
    h('p', { class: 'back-nav' }, h('a', { href: '#/' }, '← ' + meta.title)),
    h('h2', { class: 'lesson-title' }, `第${les.lesson}課 ${les.title}`),
    OfflineAudio.available() && saveAudioEl(queue.map((q) => q.audio), meta.lessons[n - 1]?.audioBytes, seq),
    h('p', { class: 'notice' }, '丁寧さの違い・関西弁は AI が作成した学習用の例で、正確とは限りません。Register and Kansai-ben variants are AI-generated study aids.'),
    h('div', { class: 'section-grid' }, sections),
    h('nav', { class: 'lesson-nav' }, prev, next));
  if (target) target.classList.add('target');
  if (target && scrollY == null) target.scrollIntoView();
  else window.scrollTo(0, scrollY ?? 0);
  ScrollPlace.arrive();
}

function route() {
  const seq = ++renderSeq;
  const scrollY = ScrollPlace.leave();
  const place = parseRoute(location.hash);
  if (place) renderLesson(place, seq, scrollY); else renderHome(seq, scrollY);
}
history.scrollRestoration = 'manual';   // ScrollPlace does it: the browser would scroll before the page is rendered
window.addEventListener('hashchange', route);

// --- player bar + active highlight ---
function paintPlayButton(card, view) {
  card.classList.toggle('active', view.active);
  const icon = card.querySelector('.play');
  if (icon) {   // fixed label + aria-pressed: the state is announced once
    icon.setAttribute('aria-pressed', view.pressed);
    icon.textContent = view.icon;
  }
}
Player.onChange((s) => {
  document.querySelectorAll('.item').forEach((n) => paintPlayButton(n, playButtonView(false, false)));
  const bar = playerBarState(s);
  el.playerBar.classList.toggle('hidden', !bar.visible);
  el.playerPrev.disabled = bar.prevDisabled;
  el.playerNext.disabled = bar.nextDisabled;
  if (!bar.visible) return;
  const view = playButtonView(true, s.playing);
  paintPlayButton(s.item.el, view);
  el.playerLabel.textContent = s.failed ? `${s.item.label}: 音声を読み込めません。Could not load audio (offline?)` : s.item.label;
  el.playerToggle.textContent = view.icon;
});

// The first play in a lesson ends the outline that a link to a track put on its card, and every new track is remembered.
let startedItem = null;
Player.onChange((s) => {
  if (!s.playing || s.item === startedItem) return;
  startedItem = s.item;
  for (const card of el.app.querySelectorAll('.target')) card.classList.remove('target');
  LastTrack.save(s.item.place);
});

createMediaSession(navigator, Player, (item) => new MediaMetadata({
  title: item.label, artist: item.artist, artwork: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' }],
}));

// --- word highlight (from forced alignment) ---
// Current word = last one that has started; cleared after a pause so silence isn't "on" a word.
let litEl = null;
function highlightAt(t) {
  const s = Player.state();
  const words = s.item ? s.item.words : null;
  let hit = null;
  if (words) {
    for (let i = words.length - 1; i >= 0; i--) {
      if (words[i].s <= t) { if (t <= words[i].e + 0.35) hit = words[i].el; break; }
    }
  }
  if (hit === litEl) return;
  if (litEl) litEl.classList.remove('now');
  litEl = hit;
  if (litEl) litEl.classList.add('now');
}
Player.onTick(highlightAt);
let lastItem = null;
Player.onChange((s) => {   // new track (or none): drop the old highlight; pausing keeps it
  if (s.item === lastItem) return;
  lastItem = s.item;
  highlightAt(-1);
});

// --- auto-follow: keep the line being spoken on screen ---
// Scrolling by hand pauses it until the reader asks for audio again (▶, ⏮, ⏭, the seek line) or taps 追従. An
// automatic move to the next track does not: that would pull the page away from what they are reading.
let following = true;
let followed = null;   // what was last brought into view: scroll only when this changes

// The line holding the last word started (it stays through pauses). A line taller than the view follows word by word.
function followTarget(item, t, height) {
  let word = null;
  for (const w of item.words || []) if (w.s <= t) word = w;
  if (!word) return item.el.querySelector('.line') || item.el;
  return word.line.getBoundingClientRect().height > height ? word.el : word.line;
}
function follow(t, force) {
  const { item } = Player.state();
  if (!following || !item) return;
  const viewTop = 8;
  const viewBottom = el.playerBar.getBoundingClientRect().top - 12;   // clear of the bar and its seek dot
  const target = followTarget(item, t, viewBottom - viewTop);
  if (!force && target === followed) return;
  followed = target;
  const { top, bottom } = target.getBoundingClientRect();
  const dy = followDelta({ top, bottom, viewTop, viewBottom });
  if (dy) window.scrollBy({ top: dy, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
function paintFollow() { el.follow.classList.toggle('hidden', following || !Player.state().item); }
function resumeFollow() {
  following = true;
  paintFollow();
  follow(Player.currentTime(), true);
}
function followIfPlaying() { if (Player.state().playing) resumeFollow(); }
function pauseFollow(e) {
  // the player bar and the settings dialog do not move the transcript
  if (e.target.closest && e.target.closest('#player-bar, #settings-overlay')) return;
  if (!following || !Player.state().item) return;
  following = false;
  paintFollow();
}
Player.onTick((t) => follow(t));
let followItem = null;
Player.onChange((s) => {
  if (!s.item) following = true;
  if (s.item !== followItem) {
    followItem = s.item;
    followed = null;
    follow(Player.currentTime());
  }
  paintFollow();
});
el.follow.addEventListener('click', resumeFollow);

let touchY = null;
window.addEventListener('touchstart', (e) => { touchY = e.touches[0].clientY; }, { passive: true });
window.addEventListener('touchmove', (e) => {   // past a tap's jitter
  if (touchY !== null && Math.abs(e.touches[0].clientY - touchY) > 10) pauseFollow(e);
}, { passive: true });
window.addEventListener('wheel', (e) => { if (!e.ctrlKey) pauseFollow(e); }, { passive: true });
window.addEventListener('keydown', (e) => {
  if (shortcut(e)) { e.preventDefault(); return; }
  const tag = e.target.tagName;
  if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) return;
  if (tag === 'INPUT' || (tag === 'BUTTON' && e.key === ' ')) return;
  pauseFollow(e);
});
window.addEventListener('pointerdown', (e) => {   // dragging the page's scrollbar
  if (e.target === document.documentElement && e.clientX >= e.target.clientWidth) pauseFollow(e);
});

// --- replay a line ---
function playLine(start) {
  if (start == null) return;
  Player.playFrom(start - LINE_LEAD);
  resumeFollow();
}
function replayLine() { playLine(lineStart(Player.state().item.words, Player.currentTime())); }
el.playerReplay.addEventListener('click', replayLine);

// Keys while a track is in the player bar: Space = play / pause, ← = replay the line, → = next line. The seek line keeps
// its own arrow keys, and Space on a button presses that button. True when the key was used.
function shortcut(e) {
  const { item } = Player.state();
  const tag = e.target.tagName;
  if (!item || settingsOpen() || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return false;
  if (e.key === ' ' && tag !== 'BUTTON') { if (!e.repeat) { Player.toggle(); followIfPlaying(); } }
  else if (tag === 'INPUT') return false;
  else if (e.key === 'ArrowLeft') replayLine();
  else if (e.key === 'ArrowRight') playLine(nextLineStart(item.words, Player.currentTime()));
  else return false;
  return true;
}

// --- keep the screen awake while audio plays ---
const wakeLock = createWakeLock(navigator, document);
Player.onChange((s) => wakeLock.set(s.playing));

// --- seek line (red dot on the bar's top edge) ---
// While a finger / mouse holds the dot, playback ticks must not move it back under the pointer.
let scrubbing = false;
// This runs every animation frame: write only what changed (the text changes once a second, and a focused slider
// in the aria-live bar would otherwise be re-announced). value / --frac are not cached: a drag moves the input
// itself, so a cached copy could be stale.
const seekShown = {};
function renderSeek(s) {
  if (seekShown.enabled !== s.enabled) el.playerSeek.disabled = !(seekShown.enabled = s.enabled);
  if (seekShown.max !== s.max) el.playerSeek.max = seekShown.max = s.max;
  el.playerSeek.value = s.value;
  el.playerSeek.style.setProperty('--frac', s.pct / 100);
  if (seekShown.text !== s.text) {
    seekShown.text = s.text;
    el.playerSeek.setAttribute('aria-valuetext', s.text);
    el.playerTime.textContent = s.text;
  }
}
function paintSeek(time) {
  if (!scrubbing) renderSeek(seekBarState({ time, duration: Player.duration() }));
}
Player.onTick(paintSeek);
let seekItem = null;
Player.onChange((s) => {   // new track: back to 0:00, disabled until its length is known
  if (s.item !== seekItem) { seekItem = s.item; scrubbing = false; }   // the drag's pointerup may never arrive now
  paintSeek(Player.currentTime());
});
el.playerSeek.addEventListener('input', () => {   // live scrubbing; keyboard arrows / Home / End arrive here too
  const t = Number(el.playerSeek.value);
  Player.seek(t);
  renderSeek(seekBarState({ time: t, duration: Player.duration() }));
  highlightAt(t);
  resumeFollow();
});
function endScrub() { scrubbing = false; paintSeek(Player.currentTime()); }
el.playerSeek.addEventListener('pointerdown', () => {
  scrubbing = true;
  // a mouse drag can end outside the input, so listen on the window (once) as well
  window.addEventListener('pointerup', endScrub, { once: true });
  window.addEventListener('pointercancel', endScrub, { once: true });
});
for (const ev of ['change', 'blur']) el.playerSeek.addEventListener(ev, endScrub);
el.playerToggle.addEventListener('click', () => { Player.toggle(); followIfPlaying(); });
el.playerPrev.addEventListener('click', () => { Player.prev(); followIfPlaying(); });
el.playerNext.addEventListener('click', () => { Player.next(); followIfPlaying(); });

// --- settings ---
function applySettings() {
  const s = SettingsManager.load();
  document.body.classList.toggle('show-alt', !!s.showAlt);
  document.body.classList.toggle('show-kansai', !!s.showKansai);
  document.body.classList.toggle('hide-speaker', !s.showSpeaker);
  document.body.classList.toggle('show-particles', !!s.showParticles);
  Player.setAutoNext(s.autoNext);
  Player.setRate(Number(s.speed) || 1);
}

function initSettingsPanel() {
  const s = SettingsManager.load();
  const bind = (id, key) => {
    const input = document.getElementById(id);
    input.checked = !!s[key];
    input.addEventListener('change', () => { SettingsManager.set(key, input.checked); applySettings(); });
  };
  bind('setting-show-alt', 'showAlt');
  bind('setting-show-kansai', 'showKansai');
  bind('setting-show-speaker', 'showSpeaker');
  bind('setting-show-particles', 'showParticles');
  bind('setting-auto-next', 'autoNext');

  const seg = document.getElementById('setting-speed');
  const sync = () => {
    const cur = String(SettingsManager.get('speed'));
    seg.querySelectorAll('.segmented-btn').forEach((b) => {
      const on = b.dataset.value === cur;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on);
    });
  };
  seg.addEventListener('click', (e) => {
    const b = e.target.closest('.segmented-btn');
    if (!b) return;
    SettingsManager.set('speed', Number(b.dataset.value));
    sync(); applySettings();
  });
  sync();

  el.btnSettings.addEventListener('click', openSettings);
  el.btnSettingsClose.addEventListener('click', closeSettings);
  el.settingsOverlay.addEventListener('click', (e) => { if (e.target === el.settingsOverlay) closeSettings(); });
  el.installButton.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    renderInstallRow();
  });
  renderInstallRow();
  initUpdateButton();
  applySettings();
}

// --- PWA install prompt ---
let deferredInstallPrompt = null;
function renderInstallRow() {
  const installed = window.matchMedia('(display-mode: standalone)').matches;
  const offer = !installed && !!deferredInstallPrompt;
  el.installButton.classList.toggle('hidden', !offer);
  el.installRow.classList.toggle('hidden', !offer);   // an empty row would only take up room
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  renderInstallRow();
});
window.addEventListener('appinstalled', () => { deferredInstallPrompt = null; renderInstallRow(); });

// --- "check for updates" (same as kanji-drill) ---
// The service worker serves the cache first, so a new release normally shows up only on the visit after the one
// that fetched it. This forces the check: re-fetch sw.js (its CACHE_VERSION changes every release), wait for the
// new worker to take over, then reload so the page runs the new files.
function initUpdateButton() {
  if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http')) {
    el.updateRow.classList.add('hidden');
    return;
  }
  const say = (text) => {
    el.updateHint.textContent = text;
    el.updateHint.classList.remove('hidden');
    el.updateHint.scrollIntoView({ block: 'nearest' });   // it may be below the edge of the dialog on a very low screen
  };
  const idle = () => { el.updateButton.disabled = false; };
  let reloading = false;
  const finish = () => {
    if (reloading) return;
    reloading = true;
    say('更新しました。Updated, reloading…');
    setTimeout(() => location.reload(), 400);
  };
  const fail = () => { say('更新できませんでした。もう一度お試しください。Update failed, try again.'); idle(); };

  // sw.js skips waiting and claims clients, so an update found on page load can take over while this page still
  // runs the old files: then reloading is the update. (The first install also fires this, but the page is current.)
  let staleBehindWorker = false;
  const pageWorker = navigator.serviceWorker.controller;   // the worker whose files this page runs
  let hadController = !!pageWorker;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) staleBehindWorker = true;
    hadController = true;
  });

  el.updateButton.addEventListener('click', async () => {
    el.updateButton.disabled = true;
    say('確認中… Checking…');
    // One limit for the whole check, download included. After it the user may be doing something else, so a late
    // worker must not reload the page; the next click does (staleBehindWorker).
    let expired = false;
    const giveUp = setTimeout(() => { expired = true; fail(); }, 30000);
    try {
      if (staleBehindWorker) { clearTimeout(giveUp); finish(); return; }
      // No registration: the one at page load failed or is not done yet. Try again; if it fails, say so (catch).
      const reg = await navigator.serviceWorker.getRegistration() || await navigator.serviceWorker.register('sw.js');
      if (expired) return;
      await reg.update();
      if (expired) return;
      const worker = reg.installing || reg.waiting;
      if (!worker) {   // nothing new, unless it activated already (its controllerchange event may still be on the way)
        clearTimeout(giveUp);
        if (staleBehindWorker || (pageWorker && reg.active !== pageWorker)) finish();
        else { say('最新バージョンです。Already up to date.'); idle(); }
        return;
      }
      say('更新中… Updating…');
      const check = () => {
        if (expired) return;
        if (worker.state === 'activated') { clearTimeout(giveUp); finish(); }
        else if (worker.state === 'redundant') { clearTimeout(giveUp); fail(); }
      };
      worker.addEventListener('statechange', check);
      check();
    } catch {
      if (expired) return;
      clearTimeout(giveUp);
      say('更新を確認できませんでした。Could not check (offline?).');
      idle();
    }
  });
}

// Version comes from CHANGELOG.md (single source of truth); index.html holds the offline fallback.
async function loadAppVersion() {
  try {
    const res = await fetch('CHANGELOG.md');
    if (!res.ok) return;
    const match = (await res.text()).match(/^##\s*\[(\d{4}-\d{2}-\d{2}\.\d+|\d+\.\d+\.\d+)\]/m);
    if (match) el.aboutVersion.textContent = `v${match[1]}`;
  } catch { /* offline */ }
}

initSettingsPanel();
loadAppVersion();
route();
