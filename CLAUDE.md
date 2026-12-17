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
python3 -m http.server 8000          # serve (fetch() fails on file://)
python3 tools/parse_script.py 7024083   # raw/<book>_Script_Answer.pdf -> data/<book>/
python3 tools/check_data.py          # tracks <-> mp3 coverage gate (must be clean)
tools/encode_audio.sh                # raw mp3 -> audio/<book>/<track>.mp3 (mono 64k)
.venv/bin/python tools/transcribe.py # Whisper for text-less tracks -> data/asr/
tools/resample_16k.sh                # audio/ mp3 -> work/16k/ wav (alignment input, git-ignored)
tools/fetch_align_model.sh           # Japanese hiragana CTC (ONNX, 317 MB) -> work/models/ja-hiragana/
.venv/bin/python tools/align_words.py   # sherox forced alignment -> data/align/<book>/<track>.json
.venv/bin/python tools/tag_particles.py # 助詞 ranges -> data/particles/ (coloured in the UI, setting showParticles)
tools/fetch_diar_model.sh            # pyannote segmentation + CAM++ embedding (~35 MB) -> work/models/diar/
../sherox/.venv/bin/python tools/diarize.py         # who speaks when on text-less tracks -> data/diar/ (--eval scores it on scripted tracks)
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

Audio is per **track**, not per line (a track holds several speakers). `聞いてみよう`/`話読聞書`
tracks have no text in the PDF (`textless`); the UI shows the Whisper transcript from `data/asr/` when one exists, and falls back to "see book p.N" (`bookPage`) only when it does not. The 15 first tracks of 7024084 (もう一度聞こう) are
typed from scans of the book into `data/transcripts/7024084.json`; `parse_script.py` merges that
file, so edit it rather than the lesson JSON. `tools/transcribe.py`
(Whisper via faster-whisper, writes `data/asr/`) fills them with unlabeled lines (`asr: true`, with an
"auto-transcribed" note per card); it has been run for every textless track and all of 7024085. Audio is decoded with ffmpeg.
`tools/diarize.py` (sherpa-onnx + scipy: `../sherox/.venv` has both; `.venv` needs `uv pip install sherpa-onnx scipy`) finds speech turns and clusters them into voices (pyannote segmentation + CAM++, thr 0.5, at least 2 voices) -> `data/diar/`; `--eval` scores it on the scripted tracks (true speakers from `data/align/`) and `--typed` on the hand-typed 7024084 tracks. Rerun it, then `label_asr.py`, whenever `data/asr/` changes.
`tools/label_asr.py` (.venv, fugashi) labels them -> `data/labeled/`: each Whisper piece takes the voice over it (src `voice`), a voice with a self-introduction / 店員 cue is named after it throughout (script matches name only their own piece: spreading them was right just 36% of the time), other voices are lettered A, B, C (skipping the lesson cast's letters) (without `data/diar/` it falls back to alternating A/B, src `guess`),
which `build_data.py` prefers over `data/asr/`; `build_data.py` warns and falls back to the raw ASR when `data/asr/` changed (rerun it). It overwrites
`data/labeled/`, so correct transcript text in `data/asr/`, then rerun. ASR lines get no particle colouring or
word timings (those tools read only the parsed scripts).
The PDF prints track 202 twice in 7024083 L15; `ERRATA` in `parse_script.py` fixes it (299, 300).
7024085 (中級) has no script PDF and is not in the app yet (audio is encoded in `audio/7024085/`).

## Architecture

```
index.html       Markup + script load order (settings, player, app)
js/settings.js   SettingsManager (localStorage: dekiru-nihongo-settings)
js/player.js     Single shared <audio>, queue, auto-next, speed
js/app.js        Hash router (#/ , #/b/<book>/<lesson>), rendering via h() (textContent only)
sw.js            Stale-while-revalidate (lesson JSON is network-first with a cache fallback); CORE_ASSETS mirrors index.html. Audio/lesson data are
                 cached on first fetch by the generic fetch handler.
                 Audio lives in `AUDIO_CACHE`, which survives updates: bump it only when
                 existing files under audio/ change. Delete only `dekiru-nihongo-*` caches.
```

Variant visibility is CSS-driven (`body.show-alt`, `.show-kansai`, `.hide-speaker`), so toggling
does not re-render. Bump `CACHE_VERSION` in `sw.js` and add a CHANGELOG entry for every shipped change.
