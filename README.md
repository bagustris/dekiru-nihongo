# できる日本語 Reader

A static, installable web app for studying the listening scripts of **できる日本語 第2版**
(初級, 初中級, 中級).

- **Click any script item to hear its audio track.**
- **↺ replays the line** being spoken; on a keyboard Space = play / pause, ← = replay the line, → = next line.
- **Opposite-register variant** of each line (casual ⇄ teineigo) and a **Kansai-ben** version,
  shown or hidden in Settings (no audio for these).
- Listening tracks whose script is only in the book show "see the book, p.N".
- Works offline: lessons you have opened and tracks you have played, or all of a lesson's audio with
  **Save audio offline** under its title.
- **Continue** on the home page returns to the last track; `#/b/<book>/<lesson>/<track>` links to one.
- Adjustable playback speed; auto-play next track; lock-screen controls.

The variants are AI-generated study aids and can contain mistakes.
Kansai-ben in particular is stylised, not authoritative.

## Coverage

| Book | Tracks | Script text |
|---|---|---|
| 初級 (7024083) | 300 | 285 (15 listening tracks: auto-transcribed by Whisper, unverified) |
| 初中級 (7024084) | 234 | 219 (15 tracks: auto-transcribed by Whisper, unverified) |
| 中級 (7024085) | 87 (audio only, not in the app yet) | no script PDF available |

## TODO

- Proofread the auto-generated (Whisper) transcripts for the 30 text-less tracks in 初級/初中級; each is flagged "auto-transcribed" in the app.
- Add a lesson/section map or official script source for 中級 so its 87 audio tracks and ASR drafts can be surfaced in the reader.
- Native-speaker review of the Kansai-ben variants.

## Fill missing transcripts

```bash
python3 tools/transcribe.py --list                    # see pending tracks without loading Whisper
python3 tools/transcribe.py --book 7024084           # transcribe one book
python3 tools/transcribe.py --book 7024083 --track 023
python3 tools/transcribe.py --device cuda --compute-type float16
python3 tools/build_data.py                           # merge ASR drafts into lesson JSON
```

The tool prefers the committed `audio/` files, so `raw/` is no longer required for ASR.
ASR output is an unlabeled draft and should be reviewed against the audio/book before being treated as authoritative.

## Run locally

```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

## Rebuild the data

See `CLAUDE.md` for the pipeline (`tools/`). Original PDFs/mp3s live in `raw/` (not committed).

## Credits and copyright

Scripts and audio belong to ALC Press / できる日本語教材開発プロジェクト. This repository is an
unofficial study aid; please buy the books.
