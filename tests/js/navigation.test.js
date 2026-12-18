// Issue #5: no dead-end prev/next at the first/last lesson (and at the ends of
// the player queue). Issue #9 regression coverage.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadPlayer, ROOT } = require('./load');

const { lessonNavLinks, playerBarState, Player } = loadPlayer();

test('first lesson has no previous link but has next', () => {
  assert.deepEqual({ ...lessonNavLinks(1, 15) }, { prev: null, next: 2 });
});

test('last lesson has no next link but has previous', () => {
  assert.deepEqual({ ...lessonNavLinks(15, 15) }, { prev: 14, next: null });
});

test('middle lesson links both ways', () => {
  assert.deepEqual({ ...lessonNavLinks(7, 15) }, { prev: 6, next: 8 });
});

test('a one-lesson book has neither link', () => {
  assert.deepEqual({ ...lessonNavLinks(1, 1) }, { prev: null, next: null });
});

test('every book lists lessons 1..N contiguously, each with a lesson file', () => {
  // app.js treats lessons.length as the last lesson number, so a gap would
  // make "next" point at a missing lesson (the dead end #5 was about).
  const books = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'books.json'), 'utf8'));
  assert.ok(books.length > 0);
  for (const b of books) {
    b.lessons.forEach((l, i) => {
      assert.equal(l.lesson, i + 1, `${b.id}: lesson numbers must run 1..N`);
      const f = path.join(ROOT, 'data', 'lessons', b.id, `lesson_${String(l.lesson).padStart(2, '0')}.json`);
      assert.ok(fs.existsSync(f), `${f} missing`);
    });
    const { prev, next } = lessonNavLinks(b.lessons.length, b.lessons.length);
    assert.equal(next, null, `${b.id}: last lesson must have no next`);
    assert.equal(lessonNavLinks(1, b.lessons.length).prev, null);
    assert.ok(prev === null || b.lessons.some((l) => l.lesson === prev));
  }
});

const bar = (index, queueLength) => ({ ...playerBarState({ index, queueLength, item: index >= 0 ? {} : null }) });

test('player bar: prev disabled on first track, next disabled on last', () => {
  assert.deepEqual(bar(0, 3), { visible: true, prevDisabled: true, nextDisabled: false });
  assert.deepEqual(bar(2, 3), { visible: true, prevDisabled: false, nextDisabled: true });
  assert.deepEqual(bar(1, 3), { visible: true, prevDisabled: false, nextDisabled: false });
});

test('player bar: single-track queue disables both; no current track hides the bar', () => {
  assert.deepEqual(bar(0, 1), { visible: true, prevDisabled: true, nextDisabled: true });
  assert.deepEqual(bar(-1, 3), { visible: false, prevDisabled: true, nextDisabled: true });
});

test('Player.next() past the last track does nothing', () => {
  const p = loadPlayer();
  p.Player.setQueue([{ audio: 'a.mp3' }, { audio: 'b.mp3' }]);
  p.Player.playIndex(1);
  const sets = p.audio.srcSets;
  p.Player.next();
  assert.equal(p.Player.state().index, 1);
  assert.equal(p.audio.srcSets, sets);
});
