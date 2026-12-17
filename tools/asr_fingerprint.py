"""Shared by label_asr.py and build_data.py (stdlib only): fingerprint of everything a label file was made from."""
import hashlib


def fingerprint(segs, lesson, diar=None):
    """sha1 of the ASR texts plus the lesson's scripted (speaker, text) pairs, in file order.

    Labels depend on both, so they go stale when either changes. `diar` is the track's data/diar/ JSON (or None):
    re-diarizing changes the labels too, so its turns are part of the fingerprint."""
    parts = [s["text"] for s in segs if s["text"].strip()]
    parts.append("\x00")
    for sec in lesson["sections"]:
        for it in sec["items"]:
            if not it.get("textless"):
                parts.extend(f"{ln['speaker']}\t{ln['text']}" for ln in it["lines"])
    if diar:
        parts.append("\x00diar")
        parts.extend(f"{a}\t{b}\t{c}" for a, b, c in diar["turns"])
    return hashlib.sha1("\n".join(parts).encode()).hexdigest()
