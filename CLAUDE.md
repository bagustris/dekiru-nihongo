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
python3 tools/build_data.py          # merge -> data/lessons/<book>/ + data/books.json
```

## Data pipeline

`raw/` (git-ignored: original zips/PDFs/mp3) → `parse_script.py` → `data/<book>/lesson_NN.json`
(source of truth for text) → variants in `data/variants/<book>/` (`{track: [{alt,kansai}]}`, one entry
per line, same order) and `data/asr/` → `build_data.py` → `data/lessons/` (what the app loads).
Never hand-edit `data/lessons/`; edit the inputs and rebuild.

Audio is per **track**, not per line (a track holds several speakers). `聞いてみよう`/`話読聞書`
tracks have no text in the PDF (`textless`); the UI shows "see book p.N" (`bookPage`). `tools/transcribe.py`
(optional, Whisper, writes `data/asr/`) can fill them with unlabeled lines (`asr: true`), not run yet.
The PDF prints track 202 twice in 7024083 L15; `ERRATA` in `parse_script.py` fixes it (299, 300).
7024085 (中級) has no script PDF and is not in the app yet (audio is encoded in `audio/7024085/`).

## Architecture

```
index.html       Markup + script load order (settings, player, app)
js/settings.js   SettingsManager (localStorage: dekiru-nihongo-settings)
js/player.js     Single shared <audio>, queue, auto-next, speed
js/app.js        Hash router (#/ , #/b/<book>/<lesson>), rendering via h() (textContent only)
sw.js            Stale-while-revalidate; CORE_ASSETS mirrors index.html. Audio/lesson data are
                 cached on first fetch by the generic fetch handler.
```

Variant visibility is CSS-driven (`body.show-alt`, `.show-kansai`, `.hide-speaker`), so toggling
does not re-render. Bump `CACHE_VERSION` in `sw.js` and add a CHANGELOG entry for every shipped change.
