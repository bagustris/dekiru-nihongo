# CLAUDE.md

This file provides guidance to Claude Code when working with code in this
repository. Family-wide conventions (three-bar settings dialog, CSS design
tokens, storage-key naming, CHANGELOG/service-worker rules) live in the
parent `github/CLAUDE.md` — this file documents only what's specific to
**Dekiru Nihongo**.

## What this is

できる日本語 第2版 (Alc) listening reader: scripts, audio per track, plus
AI-generated opposite-register and Kansai-ben variants of every line.
Buildless PWA (no framework, no bundler). Data is JSON loaded with `fetch()`.

## Commands

```bash
# project venv (git-ignored). Pin fugashi + unidic-lite: another dictionary changes the tokens, so tag_particles.py would
# rewrite data/particles/ and align_words.py would call every scripted track stale. ../sherox must be checked out
# next to this repo (align_words.py adds it to sys.path); audiokit (sherox's dependency) is added by a .pth file.
uv venv .venv --python 3.11
uv pip install --python .venv/bin/python fugashi==1.5.2 unidic-lite==1.0.8 pykakasi numpy onnxruntime rich scipy sherpa-onnx soundfile
echo /path/to/audiokit/src > .venv/lib/python3.11/site-packages/audiokit.pth
python3 -m http.server 8000          # serve (fetch() fails on file://)
python3 tools/parse_script.py 7024083   # raw/<book>_Script_Answer.pdf -> data/<book>/
python3 tools/check_data.py          # tracks <-> mp3 coverage gate (must be clean)
node --test tests/js/*.test.js     # UI logic regression tests (Node, no packages); see TESTING.md
.venv/bin/python -m unittest discover -s tests/py   # tools/ tests (plain python3 skips those that need fugashi); CI runs all of these on a pull request
tools/encode_audio.sh                # raw mp3 -> audio/<book>/<track>.mp3 (mono 64k)
.venv/bin/python tools/transcribe.py # Whisper for text-less tracks -> data/asr/
tools/resample_16k.sh                # audio/ mp3 -> work/16k/ wav (alignment input, git-ignored)
tools/fetch_align_model.sh           # Japanese hiragana CTC (ONNX, 317 MB) -> work/models/ja-hiragana/
.venv/bin/python tools/align_words.py   # sherox forced alignment -> data/align/<book>/<track>.json
.venv/bin/python tools/tag_particles.py # 助詞 ranges -> data/particles/ (coloured in the UI, setting showParticles)
tools/fetch_diar_model.sh            # CAM++ speaker embedding (28 MB) -> work/models/diar/
../sherox/.venv/bin/python tools/diarize.py         # voice per ASR piece on text-less tracks -> data/diar/ (--eval scores it on scripted tracks)
python3 tools/bump_version.py        # stamps the release version; run by CI on merge to main, not by hand
python3 tools/build_data.py          # merge -> data/lessons/<book>/ + data/books.json
```

## Data pipeline

`raw/` (git-ignored: original zips/PDFs/mp3) → `parse_script.py` → `data/<book>/lesson_NN.json`
(source of truth for text) → variants in `data/variants/<book>/` (`{track: [{alt,kansai}]}`, one entry
per line, same order) and `data/asr/` → `build_data.py` → `data/lessons/` (what the app loads).
Word timings: `align_words.py` tokenizes each script line (fugashi, particles glued to the previous word),
converts to hiragana and aligns with `../sherox` (`sherox.alignment` CTC backend; needs `audiokit` and `rich`
in `.venv`). Output `[charStart, charEnd, start, end]` per word; `build_data.py` adds it as `w` on each line and
`app.js` wraps those ranges in `.w` spans, highlighted by `Player.onTick` (rAF). Served audio is 16 kHz mono
(`encode_audio.sh`), so alignment times match playback. Re-run align after changing script text: it redoes tracks whose line count or word offsets changed
(`--check` lists them; a same-length character swap needs `--track <book>/<track> --force`).
Never hand-edit `data/lessons/`; edit the inputs and rebuild.
`build_data.py` leaves out a variant that equals its line, and stores as `altReg` whether `alt` is the casual or the polite one (`alt_register`,
judged from the pair: `register` only says whether the line has です/ます). A misprint in the PDF is corrected in `data/<book>/` and in
`TEXT_ERRATA` of `parse_script.py`; words the narrator says but the script leaves out go in `NARRATED` of `align_words.py`.

Audio is per **track**, not per line (a track holds several speakers). `聞いてみよう`/`話読聞書`
tracks have no text in the PDF (`textless`); the UI shows the Whisper transcript from `data/asr/` when one exists, and falls back to "see book p.N" (`bookPage`) only when it does not. The 15 first tracks of 7024084 (もう一度聞こう) are
typed from scans of the book into `data/transcripts/7024084.json`; `parse_script.py` merges that
file, so edit it rather than the lesson JSON. `tools/transcribe.py`
(Whisper via faster-whisper, writes `data/asr/`) fills them with unlabeled lines (`asr: true`, with an
"auto-transcribed" note per card); it has been run for every textless track and all of 7024085. Audio is decoded with ffmpeg.
`tools/diarize.py` (sherpa-onnx + scipy: `../sherox/.venv` has both; `.venv` needs `uv pip install sherpa-onnx scipy`) embeds each ASR piece's audio (CAM++) and clusters the pieces into voices (average linkage, thr 0.5, voices under 1.5 s of speech merged away, at least 2 voices unless the tree's top split is below 0.4 cosine distance: then the track is a monologue and stays one voice) -> `data/diar/<book>/<track>.json` (`{"asr": sha of the transcript segments, "audio": sha of the mp3, "pieces": [voice id per piece]}`; `label_asr.py` and `build_data.py` reject it when either hash no longer matches). Clustering pieces beat clustering pyannote speech turns (turns often straddle two speakers) and word timestamps did not help. `--eval` scores the clustering on the scripted tracks, with true speakers from the lesson and line spans from `data/align/` (so it ignores Whisper's piece boundaries). Rerun it, then `label_asr.py`, whenever `data/asr/` changes. `--model <file in work/models/diar/>` swaps the embedding model: CAM++ (default), both NeMo TitaNet and two WeSpeaker models all score 0.89-0.92 on `--eval` at their best threshold, so the model is not the bottleneck; 7024083 tracks 171 and 248 stay one merged voice under every model.
`tools/label_asr.py` (.venv, fugashi) labels them -> `data/labeled/`: each Whisper piece takes its voice; a voice with a self-introduction / いらっしゃいませ (店員) cue is named after it throughout (src `cue` on the cue piece, `named` on the rest of the voice); other voices are lettered A, B, C (src `voice`, skipping the lesson cast's letters). Only letters (`voice`) and `guess` are shown faded; cue names are not. Script matching is skipped when voices exist (it was right ~40% of the time and overrode the voice); without `data/diar/` it runs, then alternates A/B (src `guess`),
which `build_data.py` prefers over `data/asr/`; `build_data.py` warns and falls back to the raw ASR when `data/asr/` changed (rerun it). It overwrites
`data/labeled/`, so do not edit it by hand (a text key must be the raw Whisper piece from `data/asr/`, without the added 。; a letter key follows the voice order, so re-diarizing can move "A" to another voice): put speaker / line corrections in `data/overrides.json` (`{"<book>/<track>": {"speakers": {"A": "パク"}, "text": {"<whisper piece>": "<corrected>"}}}`, applied by `label_asr.py` on every run, a corrected speaker is no longer faded; it is part of the label fingerprint) or correct the transcript in `data/asr/` (then rerun `diarize.py`), then rerun. `label_asr.py` also adds punctuation (full-width ？！, 。 at the end of each piece and after a polite sentence end (です/ます/ました/でした/ません/ましょう/でしょう) inside one; a trailing か is not made a ？; a piece ending in a closing bracket is left as is) and each line's particle ranges `p`. Order for auto-transcribed tracks: `transcribe` → `diarize` → `label_asr` → `align_words` → `build_data`. `align_words.py` also times them against `data/labeled/` (its file records `text`, the sha1 of the line texts, and `audio`, the sha1 of the mp3; `build_data.py` ignores it when either differs); measured on the 30 tracks: 0 of 2504 words unaligned, 4 more than 1 s outside their Whisper segment, but a mis-heard word can still be timed a little off.
The PDF prints track 202 twice in 7024083 L15; `ERRATA` in `parse_script.py` fixes it (299, 300).
7024085 (中級) has no script PDF and is not in the app yet (audio is encoded in `audio/7024085/`).

## Architecture

```
index.html       Markup + script load order (settings, player, place, offline, app)
js/settings.js   SettingsManager (localStorage: dekiru-nihongo-settings)
js/player.js     Single shared <audio>, queue, auto-next, speed; pure UI-state helpers (lessonNavLinks, playerBarState, playButtonView, followDelta, lineStart), createWakeLock and createMediaSession that tests/js loads in node. Keep that logic out of app.js
js/place.js      parseRoute, ScrollPlace (scroll position per history entry, in history.state) and LastTrack (localStorage: dekiru-nihongo-last) for the Continue link
js/offline.js    OfflineAudio: saves a lesson's mp3s into the AUDIO_CACHE of sw.js (same name and `store()` in both files); what is saved is read from the cache, not stored
js/app.js        Hash router (#/ , #/b/<book>/<lesson>, optional /<track>), rendering via h() (textContent only)
sw.js            CORE_ASSETS (mirrors index.html) are cache-first and change only when a new CACHE_VERSION installs, so when developing tick
                 DevTools → Application → "Update on reload" / "Bypass for network". The rest is stale-while-revalidate (lesson JSON is network-first with a cache fallback). Audio/lesson data are
                 cached on first fetch by the generic fetch handler.
                 Audio lives in `AUDIO_CACHE`, which survives updates: bump it only when
                 existing files under audio/ change. Delete only `dekiru-nihongo-*` caches.
```

Variant visibility is CSS-driven (`body.show-alt`, `.show-kansai`, `.hide-speaker`), so toggling
does not re-render. Note every shipped change under `## [Unreleased]` at the top of `CHANGELOG.md`; do not bump
`CACHE_VERSION` or pick a version by hand. On merge to `main`, `.github/workflows/release.yml` runs
`tools/bump_version.py`, which stamps `YYYY-MM-DD.N` (Asia/Tokyo date, `.1` = first merge that day) into
`CHANGELOG.md`, `sw.js` and the About fallback in `index.html`, commits it and requests a Pages build.
Settings → Check for updates (`initUpdateButton` in `app.js`) relies on `CACHE_VERSION` changing every release.
