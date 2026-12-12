#!/usr/bin/env python3
"""Word-level forced alignment of every scripted track, via sherox (CTC, ONNX).

Usage: align_words.py [book ...] [--track 7024083/002] [--force]
Needs: work/16k/<book>/<track>.wav (tools/resample_16k.sh), the Japanese hiragana CTC
model in work/models/ja-hiragana (see tools/fetch_align_model.sh), and ../sherox.
Writes data/align/<book>/<track>.json:
  {"lines": [[[c0, c1, start, end], ...], ...], "unaligned": n}
one list per script line (same order as lesson lines); [c0,c1) are character offsets
into that line's `text`, times are seconds (null when the word could not be aligned).
Textless tracks are skipped (they have no reference text). build_data.py merges this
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

MODEL_DIR = ROOT / "work" / "models" / "ja-hiragana"
# Particles / auxiliaries / suffixes are glued to the preceding word so the highlight
# moves per bunsetsu-ish unit instead of flickering through ます, は, か ...
GLUE_POS1 = {"助詞", "助動詞", "接尾辞"}
SKIP_POS1 = {"補助記号", "空白"}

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


def read_wav(path):
    with wave.open(str(path)) as w:
        assert w.getframerate() == 16000 and w.getnchannels() == 1, f"{path}: need 16 kHz mono"
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768.0


def tracks(books, only):
    for book in books:
        for f in sorted((ROOT / "data" / book).glob("lesson_*.json")):
            for sec in json.load(open(f))["sections"]:
                for it in sec["items"]:
                    if it.get("textless") or not it["lines"]:
                        continue
                    if only and f"{book}/{it['track']}" != only:
                        continue
                    yield book, it["track"], it["lines"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("books", nargs="*", default=["7024083", "7024084"])
    ap.add_argument("--track", help="e.g. 7024083/002")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()

    from sherox.alignment import get_backend
    backend = get_backend("ctc", model_dir=str(MODEL_DIR), num_threads=8, language="ja")

    total = bad = 0
    for book, track, lines in tracks(a.books, a.track):
        out = ROOT / "data" / "align" / book / f"{track}.json"
        if out.exists() and not a.force:
            continue
        per_line = [units(ln["text"]) for ln in lines]
        flat = [u for us in per_line for u in us]
        wav = ROOT / "work" / "16k" / book / f"{track}.wav"
        try:
            res = backend.align(read_wav(wav), 16000, [u[2] for u in flat], "ja")
            assert len(res) == len(flat)
        except Exception as e:  # noqa: BLE001 - keep going, report at the end
            print(f"FAIL {book}/{track}: {e}", file=sys.stderr)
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
        out.write_text(json.dumps({"lines": words, "unaligned": miss}, separators=(",", ":")) + "\n")
        print(f"{book}/{track}: {len(flat)} words, {miss} unaligned", flush=True)
    print(f"done: {total} words, {bad} unaligned")


if __name__ == "__main__":
    main()
