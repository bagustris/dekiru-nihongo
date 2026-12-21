#!/usr/bin/env python3
"""Guess speaker names for Whisper-transcribed (text-less) tracks -> data/labeled/<book>/<track>.json.

Whisper gives no speakers. The text-less listening tracks replay scenes whose scripts appear in the same
lesson, so each ASR piece (split at Whisper's spaces) is matched in order, kana-normalised, against the
lesson's scripted lines; a near-exact match takes that line's speaker (src "script"). A self-introduction
('私はパクです') or いらっしゃいませ names the speaker too (src "cue"). Everything else alternates A / B
(src "guess"): the scenes often differ from the scripted ones, so naming guesses after the cast was wrong
more often than right. data/asr/ is never edited; build_data.py prefers this file. Deterministic.

When tools/diarize.py has written data/diar/<book>/<track>.json (one voice id per piece, clustered from the audio),
the guess comes from the voices instead: each piece takes its voice, script matching is skipped, a voice with a
self-introduction / いらっしゃいませ cue is named after it throughout (src "cue" on the cue piece itself, "named" on
the rest of that voice), and the other voices are lettered A, B, C by first appearance (src "voice"; only these and
"guess" are shown faded), skipping letters the lesson's cast already uses. Without a diar
file the script matching and A/B alternation above are the fallback.

Afterwards each line gets punctuation (Whisper writes almost none: ？ ！ made full-width, 。 added at the end and
after a polite sentence end inside a piece) and its particle ranges (`p`, as tag_particles.py does for scripted
lines). data/overrides.json holds hand corrections applied on every run: {"<book>/<track>": {"speakers":
{"A": "パク"}, "text": {"<whisper piece>": "<corrected>"}}}. Run with .venv/bin/python.
"""
import json
import os
import re
import unicodedata
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path

import fugashi

from asr_fingerprint import diar_stale, fingerprint, load_overrides, pieces, read_diar
from tag_particles import particles
from transcribe import inside, valid_track

ROOT = Path(__file__).resolve().parent.parent
tagger = fugashi.Tagger()
MIN_LEN = 6        # normalised chars: shorter pieces are too generic to anchor on a script line
MIN_RATIO = 0.88
FAR_LEN = 10       # normalised chars needed to anchor on a line far from the last match
WINDOW = 14        # how far ahead of the last match (in script lines) to look
SHOP = re.compile(r"いらっしゃいませ")   # a shop greeting; 少々お待ちください is said at stations, counters, phones
VOICE = str.maketrans("パピプペポバビブベボ", "バビブベボパピプペポ")


def kana(text):
    out = []
    for t in tagger(text):
        k = getattr(t.feature, "kana", None) or t.surface
        out.append(k if k != "*" else t.surface)
    s = "".join(out)
    s = "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in s)  # katakana -> hiragana
    return re.sub(r"[^ぁ-んー0-9一-龥]", "", s)


def is_question(p):
    """A question mark or a trailing か ('何階ですか'): Whisper often drops the ？."""
    return bool(re.search(r"[?？]", p) or re.search(r"か[。.!！\s]*$", p))


HONORIFIC = re.compile(r"(さん|くん|君|ちゃん|様|先生)$")
THIRD = re.compile(r"(こちらは|こちら|この人は|この方は|こちらの方は)$")


CLOSERS = "。？！」』）…⁉⁈"
BRACKETS = "」』）"   # closing delimiters: the sentence inside them still ends with its own 。
SENTENCE_END = ("です", "ます", "ました", "でした", "ません", "ましょう", "でしょう")


def punctuate(text):
    """Full-width marks, a 。 after a polite sentence end that is followed by more speech, and one at the end.

    A trailing か is not turned into ？: そうですか is as often an answer as a question, so only Whisper's own ? counts."""
    text = text.translate(str.maketrans({"?": "？", "!": "！"}))
    text = re.sub(r"(?<!\d)\.|\.(?!\d)", "。", text)   # not the point in 3.5
    text = re.sub(r",(?!\d{3}(?!\d))|(?<!\d),", "、", text)   # a comma stays in 79,800 (digits in threes) but 2,3回 is 2、3回
    toks = list(tagger(text))
    out = []
    for i, t in enumerate(toks):
        out.append(t.surface)
        # UniDic splits まし+た, ませ+ん, でしょ+う, so test what has been written so far, not the single token
        # only an auxiliary ends a sentence (not the adverb ますます). UniDic reads a ます / た followed by a noun as the
        # attributive form too, even where a new sentence starts (行きますコンサート), so the form is no use: a
        # 行きます人が多い in one piece would get a wrong 。, which is rare in speech and was preferred to missing real ones
        if (i + 1 < len(toks) and t.feature.pos1 == "助動詞"
                and "".join(out).endswith(SENTENCE_END)
                and (toks[i + 1].feature.pos1 not in ("助詞", "助動詞", "補助記号", "接尾辞") or toks[i + 1].surface in BRACKETS)):
            out.append("。")
    text = "".join(out).rstrip("、,， ")
    if text and text[-1] in BRACKETS:   # 「ありがとうございます」 -> 「ありがとうございます。」
        text = re.sub(f"(?<![{CLOSERS}「『（])([{BRACKETS}]+)$", r"。\1", text)
    return text if not text or text[-1] in CLOSERS else text + "。"


def name_in(text, cast):
    """Cast member who introduces themselves ('私はパクです', 'ユナと申します'), tolerating voiced/unvoiced mishearing.

    Introductions of someone else ('こちらはナタポンさんです') and honorific forms do not count. When two cast names
    match ('店長の山田です': 店長 is a cast name too) the one closest to です / と申します is the one being introduced
    (山田); two different names equally close mean no cue at all."""
    found = {}   # name -> smallest gap (characters between the name and です / と申します)
    for n in cast:
        if len(n) < 2:
            continue
        for v in {n, n[0].translate(VOICE) + n[1:]}:
            for m in re.finditer(re.escape(v) + r"([^、。 ]{0,3}?)(です|と申します|と言います|といいます)|私は" + re.escape(v), text):
                gap = m.group(1) or ""
                if HONORIFIC.search(v + gap) or THIRD.search(text[:m.start()]):
                    continue
                found[n] = min(found.get(n, 99), len(gap))
    if not found:
        return None
    best = min(found.values())
    near = [n for n, g in found.items() if g == best]
    return near[0] if len(near) == 1 else None


def scene_lines(lesson, sec_id):
    sec_first = [s for s in lesson["sections"] if s["id"] == sec_id]
    pool = sec_first + [s for s in lesson["sections"] if s["id"] != sec_id]
    out = []
    for s in pool:
        for it in s["items"]:
            for ln in it["lines"]:
                if ln["speaker"] and not it.get("textless"):
                    out.append((ln["speaker"], kana(ln["text"])))
    return out, len(sec_first[0]["items"]) if sec_first else 0


def name_voices(lab, voices, cast):
    """{voice: cast name} for voices with a self-introduction / 店員 cue, when all their named pieces agree.

    Only cues spread to the whole voice. A script match names its own piece, but spreading it was right only 36% of
    the time on tracks with known speakers (scenes differ from the scripted ones), while cues were right 6 of 7 times;
    a wrong name looks more authoritative than a letter. A name goes to one voice only."""
    ev, cued = {}, set()
    for l, v in zip(lab, voices):
        if l:
            ev.setdefault(v, Counter())[l[0]] += 1
            if l[1] == "cue":
                cued.add(v)
    claim = {}
    for v, c in ev.items():
        if v in cued and len(c) == 1:
            n, k = next(iter(c.items()))
            if k > claim.get(n, (None, 0))[1]:
                claim[n] = (v, k)
    return {v: n for n, (v, _) in claim.items()}


def label_track(segs, script, cast, voices=None):
    if voices:
        # Script matches are only a stand-in for knowing who is who. Once voices are known they hurt: on tracks with known
        # speakers they were right 40% of the time and overrode the voice (voice accuracy 0.75 with them, 0.83 without;
        # asserted names 55% right with them, 85% without).
        script = []
    ps = []
    for s in segs:
        parts = pieces(s["text"])
        ps.extend(parts)
    lab = [None] * len(ps)
    ptr = 0
    who = {}   # script text -> speakers who say it; generic lines (ありがとうございます) are ambiguous, never anchors
    for spk, txt in script:
        who.setdefault(txt, set()).add(spk)
    for i, p in enumerate(ps):
        k = kana(p)
        if len(k) < MIN_LEN:
            continue
        best = (0, None)
        for j in range(max(0, ptr - 2), min(len(script), ptr + WINDOW)):
            r = SequenceMatcher(None, k, script[j][1]).ratio()
            if r > best[0] and len(who[script[j][1]]) == 1:
                best = (r, j)
        if best[0] < MIN_RATIO and len(k) >= FAR_LEN:   # outside the expected window: long pieces only
            for j in range(len(script)):
                r = SequenceMatcher(None, k, script[j][1]).ratio()
                if r > best[0] and len(who[script[j][1]]) == 1:
                    best = (r, j)
        if best[1] is not None and best[0] >= MIN_RATIO:
            lab[i] = (script[best[1]][0], "script")
            ptr = best[1] + 1
    # cues
    shop = "店員" if "店員" in cast else None
    for i, p in enumerate(ps):
        if lab[i]:
            continue
        n = name_in(p, cast)
        if n:
            lab[i] = (n, "cue")
        elif shop and SHOP.search(p):
            lab[i] = (shop, "cue")
    # monologue: nothing matched and one self-introduction -> a single speaker
    known = [x for x in lab if x]
    one_voice = not voices or len(set(voices)) == 1   # a short exchange between two voices is not a monologue
    if len(known) == 1 and known[0][1] == "cue" and not any(is_question(p) for p in ps) and len(ps) <= 8 and one_voice:
        return [(p, known[0][0], "cue") for p in ps]
    if voices:
        named = name_voices(lab, voices, cast)
        taken = {unicodedata.normalize("NFKC", n) for n in cast}   # a lesson may cast speakers 'Ａ' / 'Ｂ': never reuse those letters
        free = [c for c in "ABCDEFGHIJKLMNOPQRSTUVWXYZ" if c not in taken]
        letters, out = {}, []
        for i, p in enumerate(ps):
            v = voices[i]
            if lab[i]:
                spk, src = lab[i]
            elif v in named:
                spk, src = named[v], "named"
            else:
                letters.setdefault(v, free[len(letters) % len(free)])
                spk, src = letters[v], "voice"
            out.append((p, spk, src))
        return out
    # everything else: alternate A / B per piece. Naming a guess after the lesson's cast was wrong more often
    # than right (scenes differ from the scripted ones), so guesses stay generic.
    out, ab = [], 0
    for i, p in enumerate(ps):
        if lab[i]:
            spk, src = lab[i]
            ab = 0   # after a named line the guessed A/B alternation restarts at A
        else:
            spk, src = "AB"[ab % 2], "guess"
            ab += 1
        out.append((p, spk, src))
    return out


def apply_overrides(rows, ov, label="this track"):
    """Hand corrections from data/overrides.json: text is swapped for the exact Whisper piece, speakers by name / letter
    (a corrected letter becomes a plain name, so it is no longer shown faded). An entry that matches nothing is
    reported: it is usually a typo, or the transcript changed under it."""
    if not ov:
        return rows
    out, used, hits = [], set(), Counter()
    for t, spk, src in rows:
        if t in ov.get("text", {}):
            used.add(("text", t))
            hits[t] += 1
            t = ov["text"][t]
        if spk in ov.get("speakers", {}):
            used.add(("speakers", spk))
            spk, src = ov["speakers"][spk], ("named" if src in ("voice", "guess") else src)
        out.append((t, spk, src))
    for kind in ("speakers", "text"):
        for k in ov.get(kind, {}):
            if (kind, k) not in used:
                print(f"warning: data/overrides.json {label}: {kind} entry {k!r} matches nothing")
    for k, n in hits.items():
        if n > 1:
            print(f"warning: data/overrides.json {label}: text entry {k!r} changed {n} identical pieces")
    return out


def main():
    stats = {"script": 0, "cue": 0, "named": 0, "voice": 0, "guess": 0}
    try:
        overrides = load_overrides(ROOT / "data" / "overrides.json")
    except ValueError as e:
        raise SystemExit(f"error: {e}")
    seen = set()   # tracks visited: override keys outside it are typos or scripted tracks
    for book in ("7024083", "7024084"):
        for f in sorted((ROOT / "data" / book).glob("lesson_*.json")):
            lesson = json.load(open(f))
            cast = {ln["speaker"] for s in lesson["sections"] for it in s["items"] for ln in it["lines"] if ln["speaker"]}
            for sec in lesson["sections"]:
                for it in sec["items"]:
                    if not it.get("textless"):
                        continue
                    if not valid_track(it["track"]):
                        print(f"skipping invalid track id {it['track']!r}")
                        continue
                    src = ROOT / "data" / "asr" / book / f"{it['track']}.json"
                    out = ROOT / "data" / "labeled" / book / f"{it['track']}.json"
                    if not (inside(src, ROOT / "data" / "asr") and inside(out, ROOT / "data" / "labeled")):
                        continue
                    if not src.exists():
                        out.unlink(missing_ok=True)   # no transcript any more: drop its orphaned labels
                        continue
                    segs = json.load(open(src))["segments"]
                    dfile = ROOT / "data" / "diar" / book / f"{it['track']}.json"
                    try:
                        diar = read_diar(dfile)
                    except ValueError as e:
                        print(f"warning: data/diar/{book}/{it['track']}.json is unusable ({e}); using A/B guesses")
                        diar = None
                    script, _ = scene_lines(lesson, sec["id"])
                    segs = [s for s in segs if s["text"].strip()]
                    why = diar_stale(diar, segs, ROOT / "audio" / book / f"{it['track']}.mp3") if diar else None
                    if why:
                        print(f"warning: data/diar/{book}/{it['track']}.json is stale: {why} (rerun tools/diarize.py); using A/B guesses")
                        diar = None   # and the labels are fingerprinted without it, so re-diarizing marks them stale
                    voices = diar["pieces"] if diar else None
                    rows = label_track(segs, script, cast, voices)
                    ov = overrides.get(f"{book}/{it['track']}")
                    rows = apply_overrides(rows, ov, f"{book}/{it['track']}")
                    seen.add(f"{book}/{it['track']}")
                    for _, _, how in rows:
                        stats[how] += 1
                    out.parent.mkdir(parents=True, exist_ok=True)
                    tmp = out.with_name(out.name + ".tmp")   # atomic: build_data.py never sees a half-written file
                    lines = []
                    for t, s, h in rows:
                        t = punctuate(t)
                        p = particles(t)
                        lines.append({"speaker": s, "text": t, "src": h, **({"p": p} if p else {})})
                    tmp.write_text(json.dumps({"sha1": fingerprint(segs, lesson, diar, ov), "lines": lines},
                                              ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
                    os.replace(tmp, out)
    for k in sorted(set(overrides) - seen):
        print(f"warning: data/overrides.json has an entry for {k!r}, which is not an auto-transcribed track with a transcript")
    print(stats)


if __name__ == "__main__":
    main()
