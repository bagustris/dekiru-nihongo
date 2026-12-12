#!/usr/bin/env python3
"""Mark Japanese particles (助詞) in every scripted line, for colour highlighting.

Writes data/particles/<book>/lesson_NN.json = {track: [[[c0, c1], ...] per line]}, character
offsets into the line's `text`. build_data.py merges it into data/lessons/ as `p` on each line.
Uses the MeCab/UniDic POS tag (pos1 == 助詞): case, binding, adverbial, conjunctive and
sentence-final particles. (です/ます are 助動詞 and are not marked.) Run with .venv/bin/python.
"""
import json
from pathlib import Path

import fugashi

ROOT = Path(__file__).resolve().parent.parent
tagger = fugashi.Tagger()


def particles(text):
    out, pos = [], 0
    for t in tagger(text):
        i = text.find(t.surface, pos)
        if i < 0:
            continue
        pos = i + len(t.surface)
        if t.feature.pos1 == "助詞":
            out.append([i, pos])
    return out


def main():
    n = 0
    for book in ("7024083", "7024084"):
        for f in sorted((ROOT / "data" / book).glob("lesson_*.json")):
            res = {}
            for sec in json.load(open(f))["sections"]:
                for it in sec["items"]:
                    if it.get("textless") or not it["lines"]:
                        continue
                    res[it["track"]] = [particles(ln["text"]) for ln in it["lines"]]
                    n += sum(len(x) for x in res[it["track"]])
            out = ROOT / "data" / "particles" / book / f.name
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(json.dumps(res, separators=(",", ":")) + "\n")
    print(n, "particles")


if __name__ == "__main__":
    main()
