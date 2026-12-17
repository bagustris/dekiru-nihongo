"""Shared by label_asr.py, diarize.py and build_data.py (stdlib only): fingerprint of everything a label file was made
from, and the one rule that splits a transcript segment into pieces."""
import hashlib
import json
import re


def pieces(text):
    """Whisper joins some turns with a space ('こんにちは あっこんにちは'); split on it."""
    return [p for p in re.split(r"[\s\u3000]+", text.strip()) if p]


def fingerprint(segs, lesson, diar=None):
    """sha1 of the ASR texts plus the lesson's scripted (speaker, text) pairs, in file order.

    Labels depend on both, so they go stale when either changes. `diar` is the track's data/diar/ JSON (or None):
    re-diarizing changes the labels too, so its voices are part of the fingerprint."""
    parts = [s["text"] for s in segs if s["text"].strip()]
    parts.append("\x00")
    for sec in lesson["sections"]:
        for it in sec["items"]:
            if not it.get("textless"):
                parts.extend(f"{ln['speaker']}\t{ln['text']}" for ln in it["lines"])
    if diar:
        parts.append("\x00diar")
        parts.append(json.dumps(diar["pieces"]))
    return hashlib.sha1("\n".join(parts).encode()).hexdigest()


def segs_sha(segs):
    """sha1 of the transcript segments (text and times): data/diar/ files record it, so a corrected transcript is noticed."""
    return hashlib.sha1(json.dumps([[s["text"], s["start"], s["end"]] for s in segs if s["text"].strip()],
                                   ensure_ascii=False).encode()).hexdigest()
