#!/usr/bin/env python3
"""Mark Japanese particles (助詞) in every scripted line, for colour highlighting.

Writes data/particles/<book>/lesson_NN.json = {track: [[[c0, c1], ...] per line]}, character
offsets into the line's `text`. build_data.py merges it into data/lessons/ as `p` on each line.
Uses the MeCab/UniDic POS tag (pos1 == 助詞): case, binding, adverbial, conjunctive and
sentence-final particles. Not marked: です/ます (助動詞) and the verb te-form て/で. Run with .venv/bin/python.
"""
import json
from pathlib import Path

import fugashi

ROOT = Path(__file__).resolve().parent.parent
tagger = fugashi.Tagger()
# UniDic tags the te-form ending (行って, 読んで, はじめまして) as a conjunctive particle; it is part of
# the verb, not a particle to learn, so it is not marked. から/が/けど/し/と/ば/ながら remain marked.
VERB_FORM = {"て", "で", "ちゃ", "じゃ"}


def particles(text):
    out, pos, prev = [], 0, None
    toks = list(tagger(text))
    skip = set()  # かもしれない is one fixed modal expression, not か + も + しれない
    for k in range(len(toks) - 2):
        if (toks[k].surface, toks[k + 1].surface, toks[k + 2].surface) == ("か", "も", "しれ"):
            skip.update((k, k + 1))
    for k, t in enumerate(toks):
        after_interj = prev == "感動詞"
        prev = t.feature.pos1
        i = text.find(t.surface, pos)
        if i < 0:
            continue
        pos = i + len(t.surface)
        # MeCab splits fillers like ええと / あのう into 感動詞 + 助詞; the と is part of the filler.
        if (after_interj and t.feature.pos1 == "助詞") or k in skip:
            continue
        if t.feature.pos1 == "助詞" and not (t.feature.pos2 == "接続助詞" and t.surface in VERB_FORM):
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
