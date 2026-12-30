#!/usr/bin/env python3
"""Mark Japanese particles (助詞) in every scripted line, for colour highlighting.

Writes data/particles/<book>/lesson_NN.json = {track: [[[c0, c1], ...] per line]}, character
offsets into the line's `text`. build_data.py merges it into data/lessons/ as `p` on each line.
Uses the MeCab/UniDic POS tag (pos1 == 助詞): case, binding, adverbial, conjunctive and
sentence-final particles. Not marked: です/ます (助動詞), the verb te-form て/で and the parts of a fixed word (でも, それから,
どうも: see fixed_words). Run with .venv/bin/python.
"""
import json
import re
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


# Conjunctions that UniDic splits into word + particle. They count only where a clause starts, or right after an interjection
# (はいだから…). は alone is there for the shop はなまる: a particle cannot start a clause.
CONJUNCTIONS = ("それでは", "それでも", "それで", "それから", "それに", "ですから", "だから", "だけど", "でも", "では", "は")
CLAUSE_END = "。、？！…「『"


def fixed_words(toks):
    """Indices of 助詞 tokens that are part of a word: the conjunctions above, どうも, names in katakana (木村ユウト) and
    words spelled out with ・ (わ・い・わ・い)."""
    skip = set()
    for k, t in enumerate(toks):
        before = toks[k - 1] if k else None
        if before is None or before.surface[-1] in CLAUSE_END or before.feature.pos1 == "感動詞":
            rest = [x.surface for x in toks[k:k + 3]]
            n = next((n for n in range(len(rest), 0, -1) if "".join(rest[:n]) in CONJUNCTIONS), 0)
            skip.update(range(k, k + n))
        if t.surface == "も" and before is not None and before.surface == "どう":
            skip.add(k)
        if re.search("[ァ-ヶ]", t.surface) or "・" in [x.surface for x in toks[max(0, k - 1):k + 2]]:
            skip.add(k)
    return skip


def particles(text):
    out, pos = [], 0
    toks = list(tagger(text))
    skip = kamo_units(toks) | fixed_words(toks)
    for k, t in enumerate(toks):
        i = text.find(t.surface, pos)
        if i < 0:
            continue
        pos = i + len(t.surface)
        if k in skip:
            continue
        if k and t.surface == "と" and toks[k - 1].surface + "と" in FILLERS:
            continue
        # ので ("because") is の + 助動詞 で after a verb or adjective: one particle, not a coloured の and a plain で
        if (t.surface == "で" and k > 1 and toks[k - 1].surface == "の" and toks[k - 2].feature.pos1 in ("動詞", "形容詞", "助動詞")
                and out and out[-1][1] == i):
            out[-1][1] = pos
        elif t.feature.pos1 == "助詞" and not (t.feature.pos2 == "接続助詞" and t.surface in VERB_FORM):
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
