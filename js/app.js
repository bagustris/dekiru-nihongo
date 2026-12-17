const el = {
  btnSettings: document.getElementById('btn-settings'),
  btnSettingsClose: document.getElementById('btn-settings-close'),
  settingsOverlay: document.getElementById('settings-overlay'),
  btnHomeTitle: document.getElementById('btn-home-title'),
  installButton: document.getElementById('btn-install'),
  installHint: document.getElementById('install-hint'),
  aboutVersion: document.getElementById('about-version'),
  app: document.getElementById('app'),
  playerBar: document.getElementById('player-bar'),
  playerToggle: document.getElementById('player-toggle'),
  playerLabel: document.getElementById('player-label'),
  playerPrev: document.getElementById('player-prev'),
  playerNext: document.getElementById('player-next'),
};

function openSettings() {
  el.settingsOverlay.classList.remove('hidden');
  el.btnSettingsClose.focus();
}
function closeSettings() {
  el.settingsOverlay.classList.add('hidden');
  el.btnSettings.focus();
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !el.settingsOverlay.classList.contains('hidden')) closeSettings();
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
async function getLesson(book, n) {
  const key = `${book}/${n}`;
  if (!lessonCache.has(key)) {
    lessonCache.set(key, await getJSON(`data/lessons/${book}/lesson_${String(n).padStart(2, '0')}.json`));
  }
  return lessonCache.get(key);
}

// --- views ---
// Each route() bumps this; an async render that finds it changed has been
// superseded by a newer navigation and must not touch the DOM or the player.
let renderSeq = 0;

async function renderHome(seq) {
  Player.setQueue([]);
  el.app.replaceChildren(h('p', { class: 'muted' }, '読み込み中… Loading'));
  let books;
  try { books = await getBooks(); } catch {
    if (seq !== renderSeq) return;
    el.app.replaceChildren(h('p', { class: 'error' }, 'data/books.json を読み込めません。Could not load data.'));
    return;
  }
  if (seq !== renderSeq) return;
  el.app.replaceChildren(
    h('p', { class: 'intro' }, '▶ を押すと音声が流れます。Press ▶ on a track to hear its audio.'),
    h('div', { class: 'book-grid' }, books.map((b) => h('section', { class: 'card' },
      h('h2', {}, b.title, h('span', { class: 'sub' }, b.en)),
      h('ol', { class: 'lesson-list' }, b.lessons.map((l) =>
        h('li', {}, h('a', { href: `#/b/${b.id}/${l.lesson}` },
          `第${l.lesson}課 ${l.title}`, h('span', { class: 'count' }, `${l.tracks}`)))))))),
  );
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
  const polite = ln.register === 'polite';
  return h('div', { class: 'line' },
    ln.speaker && h('span', { class: ln.guess ? 'speaker guess' : 'speaker' }, ln.speaker),
    jpEl(ln, words),
    ln.alt && variantBlock('alt', polite ? '普通体 casual' : '丁寧体 teineigo', ln.alt),
    ln.kansai && variantBlock('kansai', '関西弁 Kansai', ln.kansai));
}

async function renderLesson(book, n, seq) {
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
  const sections = les.sections.map((sec) => h('section', { class: 'card' },
    h('h3', {}, `${sec.id} ${sec.title}`, sec.bookPage ? h('span', { class: 'sub' }, `本冊 p.${sec.bookPage}`) : null),
    sec.items.map((it) => {
      const idx = queue.length;
      const words = [];
      const btn = h('button', { class: 'play', type: 'button', 'aria-label': `Play track ${it.track}`, 'aria-pressed': 'false' }, '▶');
      const card = h('article', { class: 'item', 'data-i': idx },
        h('div', { class: 'item-head' }, btn, h('span', { class: 'track' }, it.track)),
        it.lines.some((ln) => ln.asr) ? h('p', { class: 'asr-note' }, '自動文字起こし Auto-transcribed (Whisper): may contain errors. Speaker names are matched from the lesson scripts where possible; letters (A, B, …) mark voices detected from the audio and can be wrong. No word highlighting.') : null,
        it.lines.length ? it.lines.map((ln) => lineEl(ln, words))
          : h('p', { class: 'muted' }, it.bookPage ? `スクリプトは本冊 p.${it.bookPage} を見てください。See the book, p.${it.bookPage} (no script text here).` : 'スクリプトなし No script text available (audio only).'));
      const act = () => {
        const state = Player.state();
        if (state.index === idx) Player.toggle();
        else Player.playIndex(idx);
      };
      btn.addEventListener('click', act);   // only the ▶ button plays, not the whole card
      queue.push({ audio: it.audio, label: `${les.lesson}課 ${sec.id} · ${it.track}`, el: card, words });
      return card;
    })));
  Player.setQueue(queue);
  const prev = n > 1 ? h('a', { href: `#/b/${book}/${n - 1}` }, '← 前の課') : h('span');
  const next = n < meta.lessons.length ? h('a', { href: `#/b/${book}/${n + 1}` }, '次の課 →') : h('span');
  el.app.replaceChildren(
    h('p', {}, h('a', { href: '#/' }, '← ' + meta.title)),
    h('h2', { class: 'lesson-title' }, `第${les.lesson}課 ${les.title}`),
    h('p', { class: 'notice' }, '丁寧さの違い・関西弁は AI が作成した学習用の例で、正確とは限りません。Register and Kansai-ben variants are AI-generated study aids.'),
    h('div', { class: 'section-grid' }, sections),
    h('nav', { class: 'lesson-nav' }, prev, next));
  window.scrollTo(0, 0);
}

function route() {
  const seq = ++renderSeq;
  const m = location.hash.match(/^#\/b\/(\d+)\/(\d+)$/);
  if (m) renderLesson(m[1], Number(m[2]), seq); else renderHome(seq);
}
window.addEventListener('hashchange', route);

// --- player bar + active highlight ---
Player.onChange((s) => {
  document.querySelectorAll('.item').forEach((n) => {
    n.classList.remove('active');
    const icon = n.querySelector('.play');
    if (icon) {
      icon.setAttribute('aria-pressed', 'false');
      icon.textContent = '▶';
    }
  });
  const visible = s.item && s.index >= 0;
  el.playerBar.classList.toggle('hidden', !visible);
  el.playerPrev.disabled = !visible || s.index <= 0;
  el.playerNext.disabled = !visible || s.index >= s.queueLength - 1;
  if (!visible) return;
  s.item.el.classList.add('active');
  const icon = s.item.el.querySelector('.play');
  if (icon) {   // fixed label + aria-pressed: the state is announced once
    icon.setAttribute('aria-pressed', s.playing ? 'true' : 'false');
    icon.textContent = s.playing ? '⏸' : '▶';
  }
  s.item.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  el.playerLabel.textContent = s.item.label;
  el.playerToggle.textContent = s.playing ? '⏸' : '▶';
});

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
el.playerToggle.addEventListener('click', () => Player.toggle());
el.playerPrev.addEventListener('click', () => Player.prev());
el.playerNext.addEventListener('click', () => Player.next());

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
    seg.querySelectorAll('.segmented-btn').forEach((b) => b.classList.toggle('active', b.dataset.value === cur));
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
  applySettings();
}

// --- PWA install prompt ---
let deferredInstallPrompt = null;
function renderInstallRow() {
  const installed = window.matchMedia('(display-mode: standalone)').matches;
  el.installButton.classList.toggle('hidden', installed || !deferredInstallPrompt);
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  renderInstallRow();
});
window.addEventListener('appinstalled', () => { deferredInstallPrompt = null; renderInstallRow(); });

// Version comes from CHANGELOG.md (single source of truth).
async function loadAppVersion() {
  try {
    const res = await fetch('CHANGELOG.md');
    if (!res.ok) return;
    const match = (await res.text()).match(/^##\s*\[(\d+\.\d+\.\d+)\]/m);
    if (match) el.aboutVersion.textContent = `v${match[1]}`;
  } catch { /* offline */ }
}

initSettingsPanel();
loadAppVersion();
route();
