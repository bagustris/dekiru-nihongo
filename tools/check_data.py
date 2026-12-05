#!/usr/bin/env python3
"""Validate data/<book>/*.json against audio/<book>/*.mp3 (or raw if audio/ missing).
Reports: items without mp3, mp3 without item, duplicate tracks, empty lines."""
import json, sys
from pathlib import Path
from collections import Counter
ROOT = Path(__file__).resolve().parent.parent
rc = 0
for book in sys.argv[1:] or ["7024083", "7024084", "7024085"]:
    d = ROOT / "data" / book
    if not d.exists():
        continue
    tracks = Counter(); empty = []
    for f in sorted(d.glob("lesson_*.json")):
        les = json.load(open(f))
        for s in les["sections"]:
            for it in s["items"]:
                tracks[it["track"]] += 1
                if not it.get("textless") and not any(l["text"].strip() for l in it["lines"]):
                    empty.append((f.name, it["track"]))
    mp3 = {p.stem for p in (ROOT / "audio" / book).glob("*.mp3")}
    if not mp3:
        mp3 = {p.stem.replace("_v2", "") for p in (ROOT / "raw").glob(f"{book}_audio0*/**/*.mp3")}
    no_audio = sorted(set(tracks) - mp3); no_item = sorted(mp3 - set(tracks))
    dup = sorted(t for t, c in tracks.items() if c > 1)
    print(f"{book}: {len(tracks)} item tracks, {len(mp3)} mp3 | no audio: {no_audio} | no item: {len(no_item)} {no_item[:40]} | dup: {dup} | empty: {empty}")
    rc |= bool(no_audio or dup or empty)
sys.exit(rc)
