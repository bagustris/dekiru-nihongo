#!/usr/bin/env python3
"""Word-level forced alignment of every scripted track, via sherox (CTC, ONNX).

Usage: align_words.py [book ...] [--track 7024083/002] [--force | --check]
Needs: work/16k/<book>/<track>.wav (tools/resample_16k.sh), the Japanese hiragana CTC
model in work/models/ja-hiragana (see tools/fetch_align_model.sh), and ../sherox.
Writes data/align/<book>/<track>.json:
  {"lines": [[[c0, c1, start, end], ...], ...], "unaligned": n}
one list per script line (same order as lesson lines); [c0,c1) are character offsets
into that line's `text`, times are seconds (null when the word could not be aligned).
Existing files are kept unless --force is given or they are stale, i.e. the line count or
the word offsets no longer match the script text. --check only lists stale/missing tracks
(no model needed; exit status 1 if any). A same-length character swap keeps the offsets
valid and is not detected; use --track ... --force to re-time it.
Auto-transcribed (text-less) tracks are aligned too, against the lines of data/labeled/<book>/<track>.json (run
tools/label_asr.py first); their file also records "text", the sha1 of those line texts, and goes stale when it no
longer matches, or when the track's mp3 is not the one it was timed against ("audio", the sha1 of the mp3's bytes).
Whisper's errors make some of their words unaligned or a little off. build_data.py merges this
into data/lessons/ as `w` on each line.
"""
import argparse
import json
import re
import sys
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT.parent / "sherox"))  # sherox is imported from its checkout

import fugashi  # noqa: E402
import pykakasi  # noqa: E402

from asr_fingerprint import audio_sha, label_sha, load_overrides, texts_sha  # noqa: E402

MODEL_DIR = ROOT / "work" / "models" / "ja-hiragana"
# Particles / auxiliaries / suffixes are glued to the preceding word so the highlight
# moves per bunsetsu-ish unit instead of flickering through ます, は, か ...
GLUE_POS1 = {"助詞", "助動詞", "接尾辞"}
SKIP_POS1 = {"補助記号", "空白"}
# Kana the narrator reads out before the first line (the 例1 / 例2 of the book), which the script leaves out: aligned with the
# lines, so that their first word does not land on it, and then dropped.
NARRATED = {"7024083/111": ["れい", "いち"], "7024083/112": ["れい", "に"]}

_tagger = fugashi.Tagger()
_kks = pykakasi.kakasi()


def kata2hira(s):
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s)


def num_kana(n):
    """Rough reading of an integer (no counter sound changes); good enough for alignment."""
    d = ["", "いち", "に", "さん", "よん", "ご", "ろく", "なな", "はち", "きゅう"]
    if n == 0:
        return "ぜろ"
    out = ""
    for unit, name in ((1000, "せん"), (100, "ひゃく"), (10, "じゅう")):
        q, n = divmod(n, unit)
        if q:
            out += ("" if q == 1 else d[q]) + name
    return out + d[n]


def reading(tok):
    """Hiragana reading of a fugashi token."""
    r = tok.feature.kana
    if not r or r == "*":
        s = tok.surface
        if re.fullmatch(r"[0-9]+", s):
            return num_kana(int(s))
        r = "".join(x["hira"] for x in _kks.convert(s))
    return kata2hira(r)  # ー stays: the model's vocab has it


def units(text):
    """Split a line into highlight units: [(c0, c1, kana)] with kana joined per unit."""
    toks, pos = [], 0
    for t in _tagger(text):
        i = text.find(t.surface, pos)
        if i < 0:
            continue
        pos = i + len(t.surface)
        if t.feature.pos1 in SKIP_POS1 or not t.surface.strip():
            continue
        toks.append((i, pos, t.feature.pos1, reading(t)))
    out, open_prefix = [], False  # open_prefix: last unit ends in a 接頭辞 (お/ご) awaiting its word
    for c0, c1, pos1, kana in toks:
        if out and (open_prefix or (pos1 in GLUE_POS1 and c0 - out[-1][1] <= 1)):
            p = out[-1]
            out[-1] = (p[0], c1, p[2] + kana)
        else:
            out.append((c0, c1, kana))
        open_prefix = pos1 == "接頭辞"
    return out


def is_stale(out, per_line, sha=None, audio=None):
    """True if `out` is unreadable or its word offsets differ from those of the current text.

    `sha` (auto-transcribed tracks) is texts_sha of the current lines: the stored one must match as well, because a
    corrected word of the same length keeps the offsets but not the timings. `audio` is the sha1 of the track's mp3
    (auto-transcribed tracks): replaced audio with the same transcript needs new timings too."""
    try:
        d = json.loads(out.read_text())
        offsets = [[w[:2] for w in row] for row in d["lines"]]
    except (OSError, ValueError, KeyError, TypeError):
        return True
    if sha is not None and d.get("text") != sha:
        return True
    if audio is not None and d.get("audio") != audio:
        return True
    return offsets != [[[c0, c1] for c0, c1, _ in us] for us in per_line]


def read_wav(path):
    with wave.open(str(path)) as w:
        assert w.getframerate() == 16000 and w.getnchannels() == 1, f"{path}: need 16 kHz mono"
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0


def tracks(books, only):
    """(book, track, lines, sha, audio): the lines to align; sha is texts_sha and audio the mp3's sha1 for
    auto-transcribed tracks, else None."""
    overrides = load_overrides(ROOT / "data" / "overrides.json")
    for book in books:
        for f in sorted((ROOT / "data" / book).glob("lesson_*.json")):
            lesson = json.load(open(f))
            for sec in lesson["sections"]:
                for it in sec["items"]:
                    if only and f"{book}/{it['track']}" != only:
                        continue
                    if it.get("textless"):
                        lab = ROOT / "data" / "labeled" / book / f"{it['track']}.json"
                        if not lab.exists():
                            continue   # no transcript yet (tools/transcribe.py, tools/label_asr.py)
                        labeled = json.load(open(lab))
                        if labeled.get("sha1") != label_sha(ROOT, book, it["track"], lesson, overrides):
                            print(f"skipping {book}/{it['track']}: data/labeled is stale (data/asr, data/diar, data/overrides.json "
                                  "or the lesson changed); rerun tools/label_asr.py first", file=sys.stderr)
                            continue
                        lines = [ln for ln in labeled["lines"] if ln["text"].strip()]
                        if lines:
                            mp3 = ROOT / "audio" / book / f"{it['track']}.mp3"
                            yield (book, it["track"], lines, texts_sha([ln["text"] for ln in lines]),
                                   audio_sha(mp3) if mp3.exists() else None)
                    elif it["lines"]:
                        yield book, it["track"], it["lines"], None, None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("books", nargs="*", default=["7024083", "7024084"])
    ap.add_argument("--track", help="e.g. 7024083/002")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--force", action="store_true")
    mode.add_argument("--check", action="store_true", help="only list stale/missing tracks")
    a = ap.parse_args()

    backend = None  # loaded on the first track that needs it
    total = bad = pending = matched = failed = 0
    for book, track, lines, sha, audio in tracks(a.books, a.track):
        out = ROOT / "data" / "align" / book / f"{track}.json"
        matched += 1
        per_line = [units(ln["text"]) for ln in lines]
        state = "missing" if not out.exists() else "stale" if is_stale(out, per_line, sha, audio) else None
        if state is None and not a.force:
            continue
        if a.check:
            pending += 1
            print(f"{state}: {book}/{track}")
            continue
        if backend is None:
            from sherox.alignment import get_backend
            backend = get_backend("ctc", model_dir=str(MODEL_DIR), num_threads=8, language="ja")
        flat = [u for us in per_line for u in us]
        lead = NARRATED.get(f"{book}/{track}", [])
        wav = ROOT / "work" / "16k" / book / f"{track}.wav"
        try:
            res = backend.align(read_wav(wav), 16000, lead + [u[2] for u in flat], "ja")[len(lead):]
            assert len(res) == len(flat)
        except Exception as e:  # noqa: BLE001 - keep going, report at the end
            print(f"FAIL {book}/{track}: {e}", file=sys.stderr)
            failed += 1
            if state == "stale":  # no highlight is better than one on the wrong characters
                out.unlink()
            continue
        k, words, miss = 0, [], 0
        for us in per_line:
            row = []
            for c0, c1, _ in us:
                r = res[k]
                k += 1
                ok = r.status == "aligned"
                miss += not ok
                row.append([c0, c1, r.start if ok else None, r.end if ok else None])
            words.append(row)
        total += len(flat)
        bad += miss
        out.parent.mkdir(parents=True, exist_ok=True)
        # write beside, then rename: an interrupted run must not leave half a JSON file that stops build_data.py
        tmp = out.with_name(out.name + ".part")
        tmp.write_text(json.dumps({"lines": words, "unaligned": miss, **({"text": sha} if sha else {}),
                                   **({"audio": audio} if audio else {})}, separators=(",", ":")) + "\n")
        tmp.replace(out)
        print(f"{book}/{track}: {len(flat)} words, {miss} unaligned", flush=True)
    if a.track and not matched:
        sys.exit(f"error: no scripted track matches --track {a.track}")
    if a.check:
        print(f"{pending} track(s) need alignment")
        sys.exit(1 if pending else 0)
    print(f"done: {total} words, {bad} unaligned")
    if failed:
        sys.exit(f"error: {failed} track(s) failed to align")


if __name__ == "__main__":
    main()
