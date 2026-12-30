# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and, after 0.2.11, [Calendar Versioning](https://calver.org/) (`YYYY-MM-DD.N`: the
release date in Japan plus a counter, `.1` for the first release merged that day)
instead of semantic versioning. Versions are stamped automatically when a PR is
merged to `main` (see `tools/bump_version.py`): describe a change under an
"Unreleased" heading at the top of the list.

The version shown in the app's Settings → About panel is read from the latest
entry below (see `loadAppVersion()` in `js/app.js`), so this file is the single
source of truth for the app version.

## [2026-12-30.1]

### Added
- **↺ Replay line** on the player bar: plays the line being spoken again, or the line before when pressed right at its start. On a keyboard, while a track is open: Space = play / pause, ← = replay the line, → = next line.
- Lock-screen and media-key controls: track name, play / pause, previous / next track and seeking, in browsers with the Media Session API.
- **音声を保存 Save audio offline** under a lesson's title downloads all its tracks for listening without a connection.
- **続きから Continue** on the home page opens the last track you played, without starting it. A link to one track works too: `#/b/<book>/<lesson>/<track>`.

### Changed
- Settings: the Install and update buttons have no headings, the version is under the app's name, and the rows close up on low screens.
- A variant that is the same as the line is no longer shown under it.

### Fixed
- The other-register variants are labelled by what they are: 「うん。」 under 「はい。」 is now 普通体 casual, not 丁寧体 teineigo (109 of 2559 labels changed).
- Offline, or after a failed download, ▶ says that the audio could not be loaded instead of doing nothing; so does auto-play when it stops at such a track.
- Settings: on phone screens from 320x568 up everything in the dialog, with **Check for updates** and its result, is visible without scrolling, also when Install is offered (#31).
- Back, a reload and an update return to the place where you were on the page; a page opened by a link starts at the top.
- Dark mode: the ▶ buttons and error texts are easier to see.
- Coloured particles: fixed words such as でも, それから, それで, だから and どうも are no longer coloured in part, and ので is coloured as one word.
- Settings work for the visit when the browser cannot store them (storage full or blocked).
- A lesson opened by a link on the very first visit is available offline.
- With the browser's storage full, an update could replace the app by empty files, and a track could be kept without its end. Now the update fails and the installed version goes on, and only complete tracks are kept.
- Settings dialog: Tab stays inside it, and screen readers are told which speed is chosen.
- 初級 track 246: the patient's name is ナタポン (was ナポタン). Tracks 111 and 112: the first speaker's name is a label, not part of the sentence.
- Auto-transcribed tracks, spelled as in the book's own script: あおぞら日本語学校 (初級 001), サカイ電器 (023), 1時 (106), パク・ユナ (初級 231, 初中級 018), 富良野 (094); and the manga artist's name 井上雄彦 (221) (#3).

## [2026-12-23.2]

### Fixed
- Settings: **Check for updates** was cut off at the bottom of small phone screens. The empty Install section is now hidden when the app cannot be installed, and short screens get closer rows and no headings above the Install and update buttons (#31).

## [2026-12-23.1]

### Added
- The transcript scrolls to keep the line being spoken on screen, above the player bar. Scrolling by hand pauses this; tap **追従 Follow**, press play or use the seek line to resume (#30).
- The screen stays awake while audio is playing, in browsers that support the Screen Wake Lock API (#29).

### Fixed
- ▶ on a track that failed to load tries to load it again.
- The end of a lesson can be scrolled clear of the player bar.

## [2026-12-22.1]

### Added
- **Check for updates** button in Settings, below Install: looks for a new release, installs it and reloads, instead of waiting for the next visit (#27).

### Changed
- Versions are now `YYYY-MM-DD.N`, stamped automatically on merge to `main` (changelog, service-worker cache, About panel), like Kanji Drill (#27).
- Touch screens and phone widths: buttons, links and lesson rows are at least 44px in size (#21).

### Fixed
- The back link and the previous / next lesson links use the app's colours instead of the browser's default blue, which was hard to read in dark mode (#19).
- Transcript text starts at the same position on every line of a card, also next to long speaker names (#20).
- Home page: the lesson lists of the two books start level at every width (#22), and the track count is vertically centred on the lesson title (#23).
- The Settings dialog scrolls when it is taller than the screen.
- Auto-transcribed listening tracks, checked against two other speech recognizers (SenseVoice and ReazonSpeech; corrected where they, or one of them plus the context, contradicted Whisper) (#3):
  - four invented closing lines (「ご視聴ありがとうございました」 / 「ありがとうございました」 after the speech had ended) removed;
  - misheard words fixed, for example ポークです (was フォークです), 寂しくなくなりました (was 寂しく亡くなりました), 買ってでもしろ (was 勝手でもしろ), 注文をお願いします (was 中盤をお願い), ワンさん (was マンさん);
  - missing lines added in 7024083 tracks 023, 191, 211 and 282, for example 「すみません、注文お願いします」 and 「うわ、きれいですね」.

## [0.2.11]

### Added
- Seek line on the player bar: a thin line along the bar's top edge with a red dot that follows playback and can be dragged (or clicked, or moved with the arrow keys / Home / End) to jump inside the track, like YouTube. The audio and the word highlight follow while you drag, a paused track stays paused, and the line is disabled until the track's length is known. The elapsed / total time (`0:12 / 0:48`) is shown next to the track name.

## [0.2.10]

### Added
- Auto-transcribed listening tracks now get what scripted ones have: a 。 at the end of each line (and after a polite sentence end such as です / ました / ません inside a line; Whisper's ? and ! become ？ and ！), coloured particles, and word-by-word highlighting while the audio plays. `tools/label_asr.py` adds the punctuation and the particle ranges; `tools/align_words.py` now also aligns the lines of `data/labeled/` (all 572 lines of the 30 tracks aligned; 4 of 2504 words fall more than a second outside their Whisper segment, and a mis-heard word can still be timed a little off). The in-app note says so.
- `data/overrides.json`: hand corrections to an auto-transcribed track's speaker names and line text (for example `"7024083/001": {"speakers": {"A": "パク"}}`), applied by `label_asr.py` on every run so they survive regenerating `data/labeled/`; a corrected name is no longer faded.

### Fixed
- Word timings of an auto-transcribed track are no longer kept when its mp3 is replaced (`data/align/` now records the audio's sha1; `align_words.py` redoes the track and `build_data.py` ignores the stale file with a warning). `align_words.py` writes each file beside it and renames it, so an interrupted run cannot leave half a JSON file that stops the build.

## [0.2.9]

### Changed
- Track-play and navigation rules moved out of `js/app.js` into small pure functions in `js/player.js` (`lessonNavLinks`, `playerBarState`, `playButtonView`, `Player.activate`) so they can be tested; behaviour is unchanged: no ← / → link at the first / last lesson, prev / next disabled at the ends of the queue, clicking the active track's ▶ pauses / resumes in place, and `aria-pressed` follows playback.

### Added
- Regression tests (not shipped): `node --test tests/js/*.test.js` for lesson boundaries and transcript pause / resume / switch / `aria-pressed`, `python3 -m unittest discover -s tests/py` for `tools/transcribe.py` finding its inputs on a fresh clone (committed `audio/`, no `raw/`, `.venv/` or `work/`). `TESTING.md` documents both and a manual browser checklist.

## [0.2.8]

### Changed
- Speaker labels on auto-transcribed listening tracks now come from the audio. Each transcript piece (Whisper's spaces split a line into turns) is cut out of the audio, embedded with a speaker-embedding model (CAM++, via sherox / sherpa-onnx) and the pieces are clustered into voices, so one letter (A, B, C) means one voice for the whole track instead of alternating per piece. A voice with a self-introduction (「私はパクです」) or a 店員 phrase is named after it throughout; script matching is no longer used once voices are known, because it was right only about 40% of the time on tracks with known speakers and overrode the voice. Measured on 15 hand-typed tracks with known speakers (Whisper large-v3-turbo with word timestamps, each track's own script excluded; 425 pieces): 84% of pieces are attributed to the right voice, up from 42% with alternating A/B; of the 54 pieces that get a cast name, 78% are right (50% of 48 before; the cast is taken from the lesson's other items, as for real text-less tracks). On the 485 scripted tracks, clustering the true line spans gets 92% of lines right. Tracks with one speaker (announcements, talks, self-introductions) stay one voice: a second voice is only forced when the best two-way split is clear, which finds 74% of single-voice test sets (none before, every track was split in two) at a cost of 1 point of line accuracy on dialogues; on the 87 中級 (7024085) transcripts, 25 come out as one voice and the ones read were all monologues. Letters are faded because they can be wrong (names from a cue are shown normally): two similar-sounding voices are sometimes merged (7024083 tracks 171 and 248 come out as one voice) and one person's voice is sometimes split in two (`tools/diarize.py` -> `data/diar/`, `tools/fetch_diar_model.sh`).

### Fixed
- `tools/label_asr.py`: when a line contains two cast names (「店長の山田です」), the one closest to です / と申します is taken (山田) and two equally close names give no name; before, set order decided, so the same inputs could label differently from run to run.
- `tools/label_asr.py`: only いらっしゃいませ marks a speaker as 店員 now. 「少々お待ちください」 is also said by station staff and on the phone, and since a cue's name now spreads over a whole voice, that one phrase had labelled a station attendant as 店員 for every line.
- `tools/label_asr.py`: the one-speaker shortcut (a short track with a single self-introduction and no question) no longer overrides the detected voices when two voices share the lines; a corrupt `data/diar/` file is treated as missing with a warning.
- `data/diar/` files now record a hash of the transcript (text and times) and of the audio bytes. `label_asr.py` and `build_data.py` share one freshness check, so voices made from an older transcript or audio are rejected by both (the labels then fall back with a warning and are reported stale), a corrupt or malformed diar file is treated as missing by both, and the labels' fingerprint covers the diar record.
- `tools/diarize.py`: an empty transcript writes an empty result and an undecodable mp3 fails only its own track (the rest of the batch continues, then it exits non-zero); `fetch_diar_model.sh` has connect and total timeouts.

## [0.2.7]

### Added
- Auto-transcribed listening tracks now show speaker labels: a name where a line matches a scripted line of the same lesson or the speaker introduces themselves, otherwise alternating A / B (a line with いらっしゃいませ / お待ちください is labelled 店員 when the lesson has one). Guessed A/B labels are shown faded and italic; they are often wrong (`tools/label_asr.py` -> `data/labeled/`).

## [0.2.6]

### Added
- The 30 listening tracks without a printed script (聞いてみよう / 話読聞書 in 7024083 and 7024084) now show auto-generated Whisper transcripts, with one "auto-transcribed" notice per track (no speaker labels). ASR drafts for all 87 中級 (7024085) tracks are in `data/asr/` for when that book is added.

### Fixed
- `tools/transcribe.py` decodes audio with ffmpeg: faster-whisper's own decoder fails on PyAV 17+.

## [0.2.5]

### Fixed
- An interrupted cache migration no longer deletes the old cache, so downloaded lessons and audio are not lost.
- Lessons are fetched network-first (cache only when offline), so updated lesson data is not hidden behind a stale cached copy (bypassing the browser HTTP cache, also on a first visit, with a 4 s timeout that covers the whole response), and a failed cache write no longer discards a fresh response.

## [0.2.4]

### Changed
- Audio now plays only when the ▶ button is pressed, not when tapping anywhere on the track card (so text can be selected or tapped freely).

### Fixed
- The と in the filler ええと is no longer highlighted as a particle.
- か and も in かもしれない, and in the clipped clause-final かも, are no longer highlighted as particles (fixed expression).
- Only the real filler ええと/ええっと/えーと loses its と highlight; particles after other interjections stay highlighted.
- The home-page hint now says to press ▶ (tapping a script no longer plays audio); かも知れない is recognised like かもしれない.
- The ▶ button keeps a fixed label and announces its state through `aria-pressed` only.

## [0.2.3]

### Fixed
- The book's `⋮` scene-break mark no longer appears in scripts or their casual/polite
  and Kansai variants, where it also disturbed word highlighting.
- Downloaded audio and lessons are no longer discarded when the app updates, so they
  stay available offline. Only this app's caches are cleaned up.

## [0.2.2]

### Added
- 初中級: scripts for the first track of all 15 lessons (もう一度聞こう), typed from
  scans of the book into `data/transcripts/`, with word highlighting and particle
  colouring. They have no casual/polite or Kansai variants yet.

### Changed
- Particles are no longer dotted-underlined; they stay coloured and bold.

### Fixed
- Tools: `align_words.py` re-aligns a track when its script text no longer matches the
  stored word offsets (`--check` lists such tracks), drops the old timings if that fails,
  and exits with an error on a failed or unknown track; `parse_script.py` rejects a
  transcript entry that matches no text-less track.

## [0.2.1]

### Added
- Particles (助詞: は・が・を・に・で・も・か・ね…) are coloured, bold and dotted-underlined in the scripts. Toggle in Settings (助詞の色, on by default). The verb te-form (行って, 読んで) is not treated as a particle. `tools/tag_particles.py` marks them (UniDic POS) and `build_data.py` merges them as `p`.

## [0.2.0]

### Changed
- Served audio re-encoded to 16 kHz mono (64 kbps); `tools/encode_audio.sh` now emits 16 kHz.

### Added
- Word highlighting: the word being spoken is highlighted in the script while a track plays, driven by word-level forced alignment (sherox CTC + a Japanese hiragana wav2vec2 model). Tracks without a script (or unaligned words) simply show no highlight.
- Tools: `resample_16k.sh` (16 kHz mono WAVs for alignment), `fetch_align_model.sh`, `align_words.py` (writes `data/align/`); `build_data.py` merges timings into lessons as `w`.

## [0.1.5]

### Fixed
- Active track's `aria-pressed` and accessible name (Play/Pause) now follow actual playback state.
- `tools/transcribe.py`: validates track IDs and keeps paths inside the repo, writes drafts atomically, lists tracks from both `audio/7024085` and `raw/`, preserves `_vN` suffixes, and continues past per-track failures.

## [0.1.4]

### Fixed
- Desktop layout now actually expands beyond 480px; the higher-specificity `#app` rule had overridden the responsive v0.1.3 layout.
- Clicking the currently active track now pauses/resumes it instead of restarting from the beginning.
- Previous/next player controls expose disabled states at the ends of a lesson, and active track state is reflected with `aria-pressed`.

### Changed
- `tools/transcribe.py` now works from a fresh clone by preferring committed `audio/` MP3s and falling back to `raw/`.
- The transcription tool can list pending work, filter by book/track, choose Whisper device/compute settings, and discover 中級 tracks from committed audio.

## [0.1.3]

### Changed
- Settings (three-bar) button moved to the top-left.
- Responsive layout: content now uses the full width on PC (multi-column lesson sections and book list), single column on mobile.

## [0.1.2]

### Fixed
- Home and lesson pages rendered "[object HTMLElement]" instead of content.
- Escape closes the settings dialog and focus moves in/out of it.
- `encode_audio.sh` now aborts on track-name collisions.

## [0.1.1]

### Fixed
- Offline audio caching: the service worker no longer drops audio responses
  (206 Range replies made `cache.put()` throw, which lost the response), caches
  only complete files, and answers Range requests from the cache.
- Navigating quickly between lessons/home could render a stale page over the
  newer one; unknown book ids no longer crash the lesson view, and playback
  stops as soon as you leave a lesson.
- `icon.svg` is now precached.

## [0.1.0]

### Added
- Click-to-play reader for できる日本語 第2版 初級 (7024083, 300 tracks) and
  初中級 (7024084, 234 tracks): every script item plays its audio track.
- Opposite-register (casual ⇄ teineigo) and Kansai-ben variants for each line,
  behind settings toggles. Variants are AI-generated study aids.
- Tracks whose script is not printed in the PDF (「聞いてみよう」 etc.) show
  "see the book, p.N" instead of text.
- Installable, offline-capable PWA; playback speed and auto-play-next settings.
