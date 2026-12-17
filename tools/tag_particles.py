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


# MeCab splits these fillers into 感動詞 + 助詞; the final と is part of the word, not a particle.
FILLERS = {"ええと", "ええっと", "えーと", "えーっと"}


def kamo_units(toks):
    """Indices of か+も in the fixed expression かもしれない and its clipped form (…かも / …かもね).

    Not marked: it is one modal unit, not two particles. Only か+も at the end of a clause counts as
    clipped; か followed by も and more words (e.g. だれかも…) is left alone."""
    skip = set()
    for k in range(len(toks) - 1):
        if (toks[k].surface, toks[k + 1].surface) != ("か", "も"):
            continue
        nxt = toks[k + 2] if k + 2 < len(toks) else None
        if (nxt is None or nxt.surface in ("しれ", "知れ") or nxt.feature.pos1 == "補助記号"
                or nxt.feature.pos2 == "終助詞"):
            skip.update((k, k + 1))
    return skip


def particles(text):
    out, pos = [], 0
    toks = list(tagger(text))
    skip = kamo_units(toks)
    for k, t in enumerate(toks):
        i = text.find(t.surface, pos)
        if i < 0:
            continue
        pos = i + len(t.surface)
        if k in skip:
            continue
        if k and t.surface == "と" and toks[k - 1].surface + "と" in FILLERS:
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
