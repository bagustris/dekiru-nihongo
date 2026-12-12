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

  function stop() { audio.pause(); index = -1; emit(); }

  audio.addEventListener('ended', () => {
    if (autoNext && index + 1 < queue.length) playIndex(index + 1);
    else emit();
  });
  audio.addEventListener('play', emit);
  audio.addEventListener('pause', emit);
  audio.addEventListener('error', emit);

  return {
    setQueue, playIndex, toggle, stop,
    prev: () => playIndex(Math.max(0, index - 1)),
    next: () => playIndex(index + 1),
    setAutoNext: (v) => { autoNext = !!v; },
    setRate: (r) => { rate = r; audio.playbackRate = r; },
    onChange: (fn) => listeners.push(fn),
    state,
  };
})();
