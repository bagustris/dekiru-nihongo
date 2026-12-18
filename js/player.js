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
    return { index, queueLength: queue.length, item: queue[index] || null, playing: !audio.paused && !audio.ended };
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
    if (audio.paused) audio.play().catch(() => {}); else audio.pause();
  }

  // Click on a track's ▶: the current track pauses/resumes in place, any other one starts.
  function activate(i) {
    if (i === index) toggle(); else playIndex(i);
  }

  function stop() { audio.pause(); index = -1; emit(); }

  audio.addEventListener('ended', () => {
    if (autoNext && index + 1 < queue.length) playIndex(index + 1);
    else emit();
  });
  audio.addEventListener('play', () => { emit(); startLoop(); });
  audio.addEventListener('seeked', () => tickers.forEach((fn) => fn(audio.currentTime)));
  audio.addEventListener('pause', emit);
  audio.addEventListener('error', emit);

  return {
    setQueue, playIndex, toggle, activate, stop,
    prev: () => playIndex(Math.max(0, index - 1)),
    next: () => playIndex(index + 1),
    setAutoNext: (v) => { autoNext = !!v; },
    setRate: (r) => { rate = r; audio.playbackRate = r; },
    onChange: (fn) => listeners.push(fn),
    onTick: (fn) => tickers.push(fn),
    state,
  };
})();
