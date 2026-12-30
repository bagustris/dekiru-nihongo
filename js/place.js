// Where the reader is: the page's address, how far each page was scrolled, and the last track played.

// '#/b/<book>/<lesson>' with an optional '/<track>' (scrolls to that track); null = the home page.
function parseRoute(hash) {
  const m = hash.match(/^#\/b\/(\d+)\/(\d+)(?:\/([^/]+))?$/);
  return m && { book: m[1], lesson: Number(m[2]), track: m[3] || null };
}

// Scroll position of each history entry, kept in history.state: Back, Forward and a reload (also the one after an
// update) return to it, while a page opened by a link is a new entry without one and starts at the top.
const ScrollPlace = (() => {
  let page = null;   // hash of the page on screen; null while one is being loaded, when the position means nothing
  let timer = 0;

  function save() {
    clearTimeout(timer);
    timer = 0;
    if (page !== location.hash) return;   // Back or a link has already moved on to another entry
    try { history.replaceState({ y: window.scrollY }, ''); } catch { /* too many calls (Safari): the next one will do */ }
  }
  window.addEventListener('scroll', () => { if (!timer) timer = setTimeout(save, 500); }, { passive: true });
  document.addEventListener('click', save, true);   // before a link leaves the page
  window.addEventListener('pagehide', save);

  return {
    // A page is about to be replaced: returns the position to restore once the new one is rendered, or null.
    leave() {
      page = null;
      return history.state && Number.isFinite(history.state.y) ? history.state.y : null;
    },
    arrive() { page = location.hash; },
  };
})();

// The track played last, for the Continue link on the home page. Its own localStorage entry, apart from the settings.
const LastTrack = (() => {
  const STORAGE_KEY = 'dekiru-nihongo-last';
  let last = null;   // also kept here, in case it cannot be stored

  function load() {
    if (last) return last;
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch { return null; }   // unreadable or unavailable
  }
  function save(place) {
    last = place;
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(last)); } catch { /* unavailable or full */ }
  }
  return { load, save };
})();

// The Continue link for a saved {book, lesson, track}; null when there is none or the book list has no such lesson.
function continueLink(last, books) {
  const book = last && books.find((b) => b.id === last.book);
  const lesson = book && book.lessons.find((l) => l.lesson === last.lesson);
  if (!lesson || typeof last.track !== 'string') return null;
  return { href: `#/b/${book.id}/${lesson.lesson}/${last.track}`, text: `第${lesson.lesson}課 ${lesson.title} · ${last.track}` };
}
