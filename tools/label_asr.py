#!/usr/bin/env python3
"""Guess speaker names for Whisper-transcribed (text-less) tracks -> data/labeled/<book>/<track>.json.

Whisper gives no speakers. The text-less listening tracks replay scenes whose scripts appear in the same
lesson, so each ASR piece (split at Whisper's spaces) is matched in order, kana-normalised, against the
lesson's scripted lines; a near-exact match takes that line's speaker (src "script"). A self-introduction
('私はパクです') or いらっしゃいませ names the speaker too (src "cue"). Everything else alternates A / B
(src "guess"): the scenes often differ from the scripted ones, so naming guesses after the cast was wrong
more often than right. data/asr/ is never edited; build_data.py prefers this file. Deterministic.

When tools/diarize.py has written data/diar/<book>/<track>.json (one voice id per piece, clustered from the audio),
the guess comes from the voices instead: each piece takes its voice (src "voice"), script matching is skipped, a voice
with a self-introduction / 店員 cue is named after it throughout (src "cue" on the cue piece itself), and the other
voices are lettered A, B, C by first appearance, skipping letters the lesson's cast already uses. Without a diar
file the script matching and A/B alternation above are the fallback. Run with .venv/bin/python.
"""
import json
import os
import re
import unicodedata
from collections import Counter
from difflib import SequenceMatcher
from pathlib import Path

import fugashi

from asr_fingerprint import fingerprint, pieces, segs_sha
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
    one_voice = not voices or Counter(voices).most_common(1)[0][1] >= 0.8 * len(ps)   # not a short exchange between two voices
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
                spk, src = named[v], "voice"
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


def main():
    stats = {"script": 0, "cue": 0, "voice": 0, "guess": 0}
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
                        diar = json.load(open(dfile)) if dfile.exists() else None
                        if diar is not None:
                            diar["pieces"], diar["asr"]
                    except (ValueError, KeyError, TypeError):
                        print(f"warning: data/diar/{book}/{it['track']}.json is unreadable (rerun tools/diarize.py); using A/B guesses")
                        diar = None
                    script, _ = scene_lines(lesson, sec["id"])
                    segs = [s for s in segs if s["text"].strip()]
                    voices = diar["pieces"] if diar else None
                    if voices is not None and (diar.get("asr") != segs_sha(segs) or len(voices) != sum(len(pieces(s["text"])) for s in segs)):
                        print(f"warning: data/diar/{book}/{it['track']}.json is stale: data/asr changed (rerun tools/diarize.py); using A/B guesses")
                        voices = None
                    rows = label_track(segs, script, cast, voices)
                    for _, _, how in rows:
                        stats[how] += 1
                    out.parent.mkdir(parents=True, exist_ok=True)
                    tmp = out.with_name(out.name + ".tmp")   # atomic: build_data.py never sees a half-written file
                    tmp.write_text(json.dumps({"sha1": fingerprint(segs, lesson, diar),
                                               "lines": [{"speaker": s, "text": t, "src": h} for t, s, h in rows]},
                                              ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
                    os.replace(tmp, out)
    print(stats)


if __name__ == "__main__":
    main()
