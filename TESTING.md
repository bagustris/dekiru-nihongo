# Testing

No packages to install. Needs Node (built-in `node --test`; run on Node 24) and Python 3 (stdlib `unittest`).
Run from the repo root; both suites finish in about a second. With plain `python3` the 17 tests that import
`tools/label_asr.py`, `tools/tag_particles.py` or `tools/align_words.py` are skipped (`OK (skipped=17)`): they need fugashi, and
the last file also pykakasi and numpy. Run them with the project venv (see CLAUDE.md) after changing a tool.
`.github/workflows/test.yml` runs both suites, with nothing skipped, and `check_data.py` on every pull request.

```bash
node --test tests/js/*.test.js          # UI logic: lesson boundaries, transcript play state
python3 -m unittest discover -s tests/py  # the tools that need no packages, and the built lesson data
.venv/bin/python -m unittest discover -s tests/py   # the same with the tests that need fugashi
python3 tools/check_data.py               # tracks <-> mp3 coverage (must stay clean)
```

Leave the glob unquoted so the shell expands it (older Node versions pass a quoted glob through literally, and Node 24 treats a bare directory argument as a file).

## What is covered automatically

| Issue | Guard | Test |
|---|---|---|
| #5 no dead-end prev/next at the first / last lesson | `lessonNavLinks`, `playerBarState` in `js/player.js`; `data/books.json` lists lessons 1..N with a file each | `tests/js/navigation.test.js` |
| #4 clicking the active track pauses / resumes in place, another track switches | real `Player` driven with a fake `<audio>` (`tests/js/load.js`): position kept, `src` not reassigned | `tests/js/transcript-playback.test.js` |
| #6 active / paused state exposed via `aria-pressed` and icon | `playButtonView` through pause / resume / switch | `tests/js/transcript-playback.test.js` |
| seek line: `formatTime`, `seekBarState` (disabled until the duration is known, clamping, percentage), `Player.seek` (no restart, stays paused, clamped, ignored without a track / length), repaint on `durationchange` | real `Player` + fake `<audio>` with a `duration` | `tests/js/seek.test.js` |
| seek line wiring in `js/app.js`: slider input seeks to the slider's value, ticks do not move a held dot, `pointerup` / `pointercancel` anywhere, `change`, `blur` or a track change end the drag | real `settings.js` + `player.js` + `app.js` on a minimal fake DOM (`loadApp` in `tests/js/load.js`) | `tests/js/seek-ui.test.js` |
| #30 auto-follow: `followDelta`; follows once per line, pauses on a manual scroll, resumes on 追従, play or seek | real `player.js` / `app.js` on the fake DOM | `tests/js/follow.test.js` |
| Replay line and the keys: `lineStart`, `nextLineStart`; ↺, Space, ←, → and when they are left alone | pure functions, then the real app | `tests/js/replay.test.js` |
| lock-screen controls | `createMediaSession` with the real `Player` and a fake `navigator.mediaSession` | `tests/js/media-session.test.js` |
| scroll position on Back / reload / link, links to a track, Continue | the real app with a fake `history` and lesson files | `tests/js/place.test.js` |
| Save audio offline (progress, failure, retry, stop on leaving), a track that cannot be loaded, lesson kept from the first visit | the real app with a fake CacheStorage | `tests/js/offline.test.js` |
| settings when storage is full or blocked; dialog: page behind it inert, chosen speed as `aria-pressed` | the real app | `tests/js/settings.test.js` |
| #29 screen wake lock: held only while playing and visible, released on pause / hide / failure, a missing or refused API ignored | `createWakeLock` with a fake navigator and document | `tests/js/wake-lock.test.js` |
| the rest of `js/app.js` keeps using those helpers (not run) | source checks, incl. `<button type="button" aria-pressed>` | `tests/js/wiring.test.js` |
| `data/overrides.json` loading and its effect on the label fingerprint, `label_asr.py` punctuation and `apply_overrides`, `align_words.is_stale` | pure functions, stdlib `unittest` | `tests/py/test_label_overrides.py` |
| particle colouring: fixed words (でも, それから, どうも …) are not split, ので is one | `tag_particles.particles` (needs fugashi) | `tests/py/test_tag_particles.py` |
| the label the app puts on a variant, also in a lesson from before `altReg` | the real app | `tests/js/variants.test.js` |
| register label of a variant (`alt_register`), no variant that repeats its line, no known misprint in the built lessons | pure functions + `data/lessons/` | `tests/py/test_build_data.py` |
| script parsing: `例 1）` prefix, misprinted name and track numbers | `parse_script.parse` on a small sample of the PDF text | `tests/py/test_parse_script.py` |
| #27 Check for updates: hidden without service worker, up to date, install then reload, failed / stalled download, offline, new worker already active | real `js/app.js` with a fake `navigator.serviceWorker` | `tests/js/update.test.js` |
| #31 the Install section shows only when the browser offers an install | real `js/app.js` on the fake DOM | `tests/js/install-row.test.js` |
| core files are never refreshed one by one, other files are; a release is installed whole or not at all; only complete files are kept (full storage) | real `sw.js` in a sandbox | `tests/js/sw.test.js` |
| #27 release stamping: counter per day, `[Unreleased]` or PR title becomes the entry, `CHANGELOG.md` / `sw.js` / `index.html` in step | the real script run on copies of the committed files | `tests/py/test_bump_version.py` |
| #3 transcription works from a fresh clone | the real script run against a temp tree with `data/` and `audio/` only (no `raw/`, `.venv/`, `work/`, faster-whisper or ffmpeg): `--list`, audio preferred over `raw/`, `raw/` only a fallback, 中級 from `audio/`, bad track ids skipped, clean exit messages; plus the committed repo itself has an `audio/` source for every target | `tests/py/test_transcribe_paths.py` |

The tests load the shipped `js/player.js` unmodified (vm sandbox + fake audio); nothing is copied.
When you change one of these behaviours, change the test with it.

## Manual browser checklist (needs real audio and a DOM)

`python3 -m http.server 8000`, open http://localhost:8000 in a clean profile (or clear site data and unregister the service worker first).

1. Lesson boundaries: open `#/b/7024083/1`: no "← 前の課" link, "次の課 →" works. Open `#/b/7024083/15`: "← 前の課" works, no "次の課 →". Same for 7024084. Nothing focusable is left where the missing link was (Tab skips it).
2. Player bar: start the first track of a lesson: ⏮ is disabled. Start the last: ⏭ is disabled. Reload / go Home: bar hidden.
3. Pause / resume: press ▶ on a track, wait about 5 s, press the same ▶: audio pauses, icon becomes ▶, position stays. Press again: resumes from there (does not restart).
4. Switch: while track A plays, press ▶ on track B: A stops and its card loses the highlight, B plays from 0:00, only B shows ⏸.
5. Pause then switch: pause A, press ▶ on B: B plays; A shows ▶ and no highlight.
6. Tapping a card's text, not the ▶, does nothing.
7. Keyboard: Tab to ▶, Enter and Space both toggle; focus ring visible. With a track in the bar and nothing focused, Space plays / pauses without scrolling the page, ← replays the line, → goes to the next line. In the open Settings dialog Tab never leaves it.
8. Screen reader (optional): ▶ is announced as "Play track N, toggle button, pressed / not pressed"; the label does not change between play and pause.
9. Auto-next on (Settings): a track ending starts the next; the last track ending leaves the bar on the last track, not playing.
10. Seek line (top edge of the bar): while a track plays the red dot moves and `0:12 / 0:48` counts up; drag the dot (mouse and touch): audio and word highlight follow, the dot does not jump back while held, and releasing outside the line ends the drag. Click on the line seeks. Paused track: dragging or clicking seeks and stays paused. Focus the line: arrows / Home / End seek, focus ring visible. ⏮ / ⏭ or a new track: back to 0:00 and the line is disabled until the new length is known. Touch: dragging does not scroll the page. Light and dark scheme; Chrome and Firefox (separate thumb styles).
11. Layout, at 375, 768 and 1440 px wide, light and dark: the two book cards' lists start level (#22), counts are centred on their titles (#23), lesson links use the accent colour (#19), text in a card starts at one x (`#/b/7024083/3`, track 048; #20), buttons are 44px on a phone (#21).
12. Settings → Check for updates: "Already up to date" on the current release; after a new deploy it installs, reloads and About shows the new version (#27).
13. Auto-follow, on a phone in portrait with a long track (`#/b/7024083/3`, track 039), also with both variants shown: the spoken line stays above the player bar and a visible line does not move the page (#30). Swipe away: the page stays put and 追従 Follow appears; tapping it returns. Seek back and forward, and replay: following resumes.
14. Settings dialog in 320, 360, 390 and 430 px wide windows, 568 to 1000 px high, also with the Install row shown: everything is visible without scrolling, with an update message too (#31).
15. Offline: open a lesson, tap 音声を保存 Save audio offline until it says ✓ 保存済み, go offline and reload: every track plays and seeks. In a lesson whose audio is not saved, ▶ says that the audio could not be loaded.
16. Lock screen on a phone: track name, play / pause, previous / next and the seek bar work; auto-play goes on with the screen off.
17. Screen awake: set a short screen timeout and play a long track untouched; the screen stays on. Pause: it may sleep. Resume, switch apps and return while playing: it stays on again (#29).

Worth automating later (needs a browser runner such as Playwright, which would add a dependency): items 1-5 and 7 as an end-to-end test against `http.server` with a short silent mp3, asserting `aria-pressed`, `audio.paused` and `audio.currentTime`; items 6, 8 and 9 are cheaper to keep manual.

## Not covered (issue #3)

Spot-checking generated Whisper transcripts against their audio by ear is human proofreading, not automatable. The 30 tracks shown in the app were machine-checked in December 2026 against two independent recognizers (SenseVoice on every segment, ReazonSpeech k2-v2 on whole tracks) and corrected in `data/asr/` and `data/overrides.json`; short back-channel replies (へえ, うん) can still be missing. The 7024085 transcripts (not in the app yet) were only compared, not corrected. `tests/py` does not run Whisper (no model download in tests); it only checks input discovery and failure messages.
