// Pure UI-state rules, kept free of DOM/audio so tests/ can run them under node.

// Neighbouring lesson numbers for the lesson page's ← / → links (null = no such lesson).
function lessonNavLinks(n, lessonCount) {
  return { prev: n > 1 ? n - 1 : null, next: n < lessonCount ? n + 1 : null };
}

// Player bar: hidden with no current track; prev/next disabled at the ends of the queue.
function playerBarState(s) {
  const visible = !!(s.item && s.index >= 0);
  return {
    visible,
    prevDisabled: !visible || s.index <= 0,
    nextDisabled: !visible || s.index >= s.queueLength - 1,
  };
}

// How one track card's ▶ button and highlight look. Only the current track is active;
// aria-pressed / the icon follow actual playback (a paused current track stays active).
function playButtonView(isCurrent, playing) {
  const on = isCurrent && !!playing;
  return { active: isCurrent, pressed: on ? 'true' : 'false', icon: on ? '⏸' : '▶' };
}

// m:ss for the seek bar; anything that is not a finite, non-negative number reads as 0:00.
function formatTime(sec) {
  const s = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Seek line under the player bar. The audio is preload = 'none', so `duration` is NaN until its metadata has
// loaded: the line stays disabled until then. `time` is clamped to [0, duration]; `pct` is the played share (0-100).
function seekBarState({ time, duration }) {
  const enabled = Number.isFinite(duration) && duration > 0;
  const t = enabled && Number.isFinite(time) ? Math.min(Math.max(time, 0), duration) : 0;
  return {
    enabled,
    max: enabled ? duration : 0,
    value: t,
    pct: enabled ? (t / duration) * 100 : 0,
    text: `${formatTime(t)} / ${formatTime(enabled ? duration : 0)}`,
  };
}

// Auto-follow (#30): how far to scroll (px) so the line [top, bottom] shows inside [viewTop, viewBottom]; 0 when it
// is already fully visible. Otherwise it lands a quarter of the way down, so the next lines can be read without
// another scroll; a tall line is raised just enough to fit, and one taller than the view starts at its top.
function followDelta({ top, bottom, viewTop, viewBottom }) {
  if (top >= viewTop && bottom <= viewBottom) return 0;
  const room = viewBottom - viewTop;
  return top - viewTop - Math.max(0, Math.min(room / 4, room - (bottom - top)));
}

// "Replay line": where the line being spoken at time t starts, or the line before when t is within a second of that
// start, so pressing twice goes back one more. `words` = [{s, e, line}] in order, timed words only. Playback starts
// LINE_LEAD seconds early, and a position inside that lead already counts as the line. Before the first line: 0.
const LINE_LEAD = 0.15;
function lineStarts(words) { return words.filter((w, i) => !i || w.line !== words[i - 1].line).map((w) => w.s); }
function lineStart(words, t) {
  const now = t + LINE_LEAD + 0.05;   // a browser may land slightly before the time it was sent to
  const begun = lineStarts(words).filter((s) => s <= now);
  const i = begun.length - 1;
  return begun[i > 0 && t - begun[i] < 1 ? i - 1 : i] ?? 0;
}
// Start of the line after the one at time t; null on the last line.
function nextLineStart(words, t) {
  return lineStarts(words).find((s) => s > t + LINE_LEAD + 0.05) ?? null;
}

// Screen Wake Lock (#29): held only while set(true) (audio playing) and the page is visible. The browser drops the
// lock whenever the page is hidden, so it is requested again on return. A missing API or a refusal is ignored.
function createWakeLock(nav, doc) {
  let playing = false;
  let lock = null;
  let pending = false;
  let again = false;   // something changed while a request was in flight
  const wanted = () => playing && doc.visibilityState === 'visible';

  async function sync() {
    if (pending) { again = true; return; }
    if (!wanted()) {
      const held = lock;
      lock = null;
      if (held) held.release().catch(() => {});
      return;
    }
    if (lock || !nav.wakeLock) return;
    pending = true;
    try {
      const got = await nav.wakeLock.request('screen');
      lock = got;
      got.addEventListener('release', () => { if (lock === got) lock = null; });
    } catch { /* denied (e.g. battery saver): playback goes on without it */ }
    pending = false;
    if (again || (lock && !wanted())) { again = false; sync(); }
  }

  doc.addEventListener('visibilitychange', sync);
  return { set(v) { playing = !!v; sync(); } };
}

// Media Session: the track's name, play / pause, ⏮ ⏭ and seeking on the lock screen and from media keys.
// `metadata(item)` makes the browser's MediaMetadata. A missing API, or an action it does not know, is ignored.
function createMediaSession(nav, player, metadata) {
  const ms = nav.mediaSession;
  if (!ms) return;
  let shown = null;
  function handle(action, on, fn) {   // null takes the control away
    try { ms.setActionHandler(action, on ? fn : null); } catch { /* unknown action */ }
  }
  function sync(s) {
    const bar = playerBarState(s);
    if (s.item !== shown) { shown = s.item; ms.metadata = shown ? metadata(shown) : null; }
    ms.playbackState = !bar.visible ? 'none' : s.playing ? 'playing' : 'paused';
    const skip = (d, sec) => player.seek(player.currentTime() + ((d && d.seekOffset) || 10) * sec);
    handle('play', bar.visible, () => { if (!player.state().playing) player.toggle(); });
    handle('pause', bar.visible, () => { if (player.state().playing) player.toggle(); });
    handle('previoustrack', !bar.prevDisabled, () => player.prev());
    handle('nexttrack', !bar.nextDisabled, () => player.next());
    handle('seekbackward', bar.visible, (d) => skip(d, -1));
    handle('seekforward', bar.visible, (d) => skip(d, 1));
    handle('seekto', bar.visible, (d) => player.seek(d.seekTime));
    const duration = player.duration();
    if (!ms.setPositionState) return;
    if (bar.visible && Number.isFinite(duration) && duration > 0) {
      ms.setPositionState({ duration, playbackRate: player.rate(), position: Math.min(player.currentTime(), duration) });
    } else ms.setPositionState();   // length not known yet
  }
  player.onChange(sync);
  player.onJump(sync);
}

// Single shared <audio>; plays one track at a time, remembers a queue so the
// player bar's prev/next and "auto-play next" work within the open lesson.
const Player = (() => {
  const audio = new Audio();
  audio.preload = 'none';
  let queue = [];     // [{audio, label, el}]
  let index = -1;
  let autoNext = false;
  let rate = 1;
  const listeners = [];
  const tickers = [];
  const jumpers = [];
  let raf = 0;

  // currentTime at display rate while playing ('timeupdate' is only ~4 Hz: too coarse for words).
  function loop() {
    raf = 0;
    if (audio.paused || audio.ended) return;
    tickers.forEach((fn) => fn(audio.currentTime));
    raf = requestAnimationFrame(loop);
  }
  function startLoop() { if (!raf) raf = requestAnimationFrame(loop); }

  function emit() { listeners.forEach((fn) => fn(state())); }
  function state() {
    return {
      index, queueLength: queue.length, item: queue[index] || null, playing: !audio.paused && !audio.ended && !audio.error,
      failed: index >= 0 && !!audio.error,   // the track could not be loaded, e.g. offline and not saved
    };
  }

  function setQueue(items) { stop(); queue = items; index = -1; }

  function playIndex(i) {
    if (i < 0 || i >= queue.length) return;
    index = i;
    audio.src = queue[i].audio;
    audio.playbackRate = rate;
    audio.play().catch(() => {});
    emit();
  }

  function toggle() {
    if (index < 0) return playIndex(0);
    if (audio.error) return playIndex(index);   // a failed load: ▶ tries again
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
  }

  // Click on a track's ▶: the current track pauses/resumes in place, any other one starts.
  function activate(i) {
    if (i === index) toggle(); else playIndex(i);
  }

  function stop() { audio.pause(); index = -1; emit(); }

  // Jump inside the current track (the seek line). Ignored with no track or before its length is known.
  function seek(t) {
    const d = audio.duration;
    if (index < 0 || !Number.isFinite(d) || d <= 0 || !Number.isFinite(t)) return;
    audio.currentTime = Math.min(Math.max(t, 0), d);
  }

  // Jump inside the current track and play from there, also when it was paused or over (replay line).
  function playFrom(t) {
    if (index < 0) return;
    seek(t);
    if (!state().playing) toggle();
  }

  audio.addEventListener('ended', () => {
    if (autoNext && index + 1 < queue.length) playIndex(index + 1);
    else emit();
  });
  audio.addEventListener('play', () => { emit(); startLoop(); });
  audio.addEventListener('seeked', () => tickers.forEach((fn) => fn(audio.currentTime)));
  // the length arrives after play() on a preload = 'none' track: repaint the seek line (not a state change, so no emit)
  audio.addEventListener('durationchange', () => tickers.forEach((fn) => fn(audio.currentTime)));
  // the position or its speed changed other than by playing on (lock-screen seek bar)
  for (const ev of ['durationchange', 'seeked', 'ratechange']) audio.addEventListener(ev, () => jumpers.forEach((fn) => fn(state())));
  audio.addEventListener('pause', emit);
  audio.addEventListener('error', emit);

  return {
    setQueue, playIndex, toggle, activate, stop, seek, playFrom,
    duration: () => audio.duration,
    currentTime: () => audio.currentTime,
    rate: () => audio.playbackRate,
    prev: () => playIndex(Math.max(0, index - 1)),
    next: () => playIndex(index + 1),
    setAutoNext: (v) => { autoNext = !!v; },
    setRate: (r) => { rate = r; audio.playbackRate = r; },
    onChange: (fn) => listeners.push(fn),
    onTick: (fn) => tickers.push(fn),
    onJump: (fn) => jumpers.push(fn),
    state,
  };
})();
