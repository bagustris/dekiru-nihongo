#!/usr/bin/env python3
"""Merge parsed scripts + variants + ASR into the files the reader loads.

data/<book>/lesson_NN.json          parsed script (tools/parse_script.py)
data/variants/<book>/lesson_NN.json {track: [{alt,kansai}, ...]} (one entry per line)
data/asr/<book>/<track>.json        whisper segments (tools/transcribe.py)
data/align/<book>/<track>.json      word timings (tools/align_words.py) -> `w` on each line (auto-transcribed tracks: only while
                                    the line texts still match the hash it records)
data/overrides.json                 hand corrections to auto-transcribed speakers / lines (applied by tools/label_asr.py)
data/particles/<book>/lesson_NN.json particle ranges (tools/tag_particles.py) -> `p` on each line
  -> data/lessons/<book>/lesson_NN.json   (what the app fetches)
  -> data/books.json
"""
import json
import re
from pathlib import Path

from asr_fingerprint import audio_sha, diar_stale, fingerprint, load_overrides, read_diar, texts_sha

ROOT = Path(__file__).resolve().parent.parent
D = ROOT / "data"
BOOKS = {
    "7024083": {"title": "できる日本語 初級", "en": "Beginner (Shokyu)"},
    "7024084": {"title": "できる日本語 初中級", "en": "Pre-intermediate (Shochukyu)"},
    "7024085": {"title": "できる日本語 中級", "en": "Intermediate (Chukyu)"},
}


def load(p):
    return json.load(open(p)) if p.exists() else None


def register(text: str) -> str:
    """polite if any です/ます-type ending occurs (also before か/ね/よ/が/けど)."""
    return "polite" if re.search(r"(です|ます|ません|ました|でした|でしょう|ください|ございます|ましょう|まして|まして|ますか|ませんか)", text) else "casual"


POLITE = re.compile(r"です|でし[たょ]|ます|ませ|まし[たてょ]|まーす|ください|ございま|なさい")
INFORMAL = re.compile(r"うん|はーい|ねえ|あのさ|って(?=いい|どう)|てる|てます|ちゃっ|じゃあ|ほんと|すごく")


def alt_register(text: str, alt: str) -> str:
    """Which way the other-register variant goes from its line: 'polite' or 'casual', the label the app puts on it.

    Judged from the pair: a line with no です/ます (はい, いらっしゃいませ) can have a variant more casual still (うん, いらっしゃい).
    The one with more polite endings is the polite one; when they have equally many, the one with fewer informal words;
    when that is equal too, the variant goes by its own wording."""
    for marks, more, fewer in ((POLITE, "polite", "casual"), (INFORMAL, "casual", "polite")):
        d = len(marks.findall(alt)) - len(marks.findall(text))
        if d:
            return more if d > 0 else fewer
    return "polite" if POLITE.search(alt) or re.match("はい|ええ|いい?え", alt) else "casual"


def add_variants(ln, v):
    """Put the variants on a line. One that repeats the line word for word says nothing, so it is left out."""
    for k in ("alt", "kansai"):
        ln[k] = v[k] if v.get(k) and v[k] != ln["text"] else None
    if ln["alt"]:
        ln["altReg"] = alt_register(ln["text"], ln["alt"])


def build_book(book, overrides):
    out = D / "lessons" / book
    out.mkdir(parents=True, exist_ok=True)
    meta = []
    for f in sorted((D / book).glob("lesson_*.json")):
        les = json.load(open(f))
        var = load(D / "variants" / book / f.name) or {}
        parts = load(D / "particles" / book / f.name) or {}
        n_tracks = n_var = size = 0
        for sec in les["sections"]:
            for it in sec["items"]:
                for ln in it["lines"]:
                    ln["register"] = register(ln["text"])
        for sec in les["sections"]:
            for it in sec["items"]:
                it["audio"] = f"audio/{book}/{it['track']}.mp3"
                if it.get("textless"):
                    lab = load(D / "labeled" / book / f"{it['track']}.json")   # tools/label_asr.py: guessed speakers
                    asr = load(D / "asr" / book / f"{it['track']}.json")
                    try:
                        diar = read_diar(D / "diar" / book / f"{it['track']}.json")
                    except ValueError as e:
                        print(f"warning: data/diar/{book}/{it['track']}.json is unusable ({e}); rerun tools/diarize.py")
                        diar = None
                    if diar and asr and diar_stale(diar, asr["segments"], D.parent / "audio" / book / f"{it['track']}.mp3"):
                        diar = None   # voices made from an older transcript / audio: the labels built on them are stale too
                    if lab and (not asr or lab.get("sha1") != fingerprint(asr["segments"], les, diar, overrides.get(f"{book}/{it['track']}"))):
                        print(f"warning: data/labeled/{book}/{it['track']}.json is stale (data/asr, data/diar or the lesson script changed); rerun tools/label_asr.py")
                        lab = None
                    if lab:
                        it["lines"] = [{"speaker": s["speaker"], "text": s["text"], "register": register(s["text"]), "asr": True,
                                        **({"guess": True} if s.get("src") in ("guess", "voice") else {}),
                                        **({"p": s["p"]} if s.get("p") else {})}
                                       for s in lab["lines"] if s["text"].strip()]
                    elif asr:
                        it["lines"] = [{"speaker": "", "text": s["text"], "register": register(s["text"]), "asr": True}
                                       for s in asr["segments"] if s["text"].strip()]
                pl = parts.get(it["track"])
                if pl and not it.get("textless") and len(pl) == len(it["lines"]):
                    for ln, ps in zip(it["lines"], pl):
                        if ps:
                            ln["p"] = ps  # [[charStart, charEnd], ...]
                al = load(D / "align" / book / f"{it['track']}.json")
                if al and it.get("textless") and al.get("text") != texts_sha([ln["text"] for ln in it["lines"]]) and lab:
                    print(f"warning: data/align/{book}/{it['track']}.json was made for other line texts (relabelled or corrected); rerun tools/align_words.py")
                mp3 = ROOT / "audio" / book / f"{it['track']}.mp3"
                if al and it.get("textless") and lab and mp3.exists() and al.get("audio") != audio_sha(mp3):
                    print(f"warning: data/align/{book}/{it['track']}.json was timed against other audio; rerun tools/align_words.py")
                    al = None
                # scripted tracks: the script is the reference; auto-transcribed ones: only if the timed text is the text shown
                if al and (not it.get("textless") or al.get("text") == texts_sha([ln["text"] for ln in it["lines"]])) \
                        and len(al["lines"]) == len(it["lines"]):
                    for ln, ws in zip(it["lines"], al["lines"]):
                        # [charStart, charEnd, startSec, endSec]; null times = unaligned word
                        ln["w"] = [[c0, c1, None if a is None else round(a, 2), None if b is None else round(b, 2)]
                                   for c0, c1, a, b in ws]
                v = var.get(it["track"], [])
                for i, ln in enumerate(it["lines"]):
                    if i < len(v):
                        add_variants(ln, v[i])
                        n_var += 1
                n_tracks += 1
                size += mp3.stat().st_size if mp3.exists() else 0
        (out / f.name).write_text(json.dumps(les, ensure_ascii=False, separators=(",", ":")) + "\n")
        meta.append({"lesson": les["lesson"], "title": les["title"], "tracks": n_tracks, "variants": n_var, "audioBytes": size})
    return meta


def main():
    try:
        overrides = load_overrides(D / "overrides.json")
    except ValueError as e:
        raise SystemExit(f"error: {e}")
    books = []
    for book, info in BOOKS.items():
        if not (D / book).exists():
            continue
        books.append({"id": book, **info, "lessons": build_book(book, overrides)})
    (D / "books.json").write_text(json.dumps(books, ensure_ascii=False, indent=1) + "\n")
    for b in books:
        print(b["id"], len(b["lessons"]), "lessons", sum(l["variants"] for l in b["lessons"]), "variant lines")


if __name__ == "__main__":
    main()
