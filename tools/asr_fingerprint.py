"""Shared by label_asr.py, diarize.py and build_data.py (stdlib only): fingerprint of everything a label file was made
from, and the one rule that splits a transcript segment into pieces."""
import hashlib
import json
import re


def pieces(text):
    """Whisper joins some turns with a space ('こんにちは あっこんにちは'); split on it."""
    return [p for p in re.split(r"[\s\u3000]+", text.strip()) if p]


def fingerprint(segs, lesson, diar=None, ov=None):
    """sha1 of the ASR texts plus the lesson's scripted (speaker, text) pairs, in file order.

    Labels depend on both, so they go stale when either changes. `diar` is the track's data/diar/ JSON (or None):
    re-diarizing changes the labels too, so its voices (and the transcript / audio they were made from) are part of it.
    `ov` is the track's entry in data/overrides.json (or None): correcting a speaker or a line changes the labels as well."""
    parts = [s["text"] for s in segs if s["text"].strip()]
    parts.append("\x00")
    for sec in lesson["sections"]:
        for it in sec["items"]:
            if not it.get("textless"):
                parts.extend(f"{ln['speaker']}\t{ln['text']}" for ln in it["lines"])
    if diar:
        parts.append("\x00diar")
        parts.append(json.dumps([diar["asr"], diar["audio"], diar["pieces"]]))
    if ov:
        parts.append("\x00overrides")
        parts.append(json.dumps(ov, sort_keys=True, ensure_ascii=False))
    return hashlib.sha1("\n".join(parts).encode()).hexdigest()


def texts_sha(texts):
    """sha1 of a track's line texts, in order. data/align/ files for auto-transcribed tracks record it: their words are
    offsets into these exact lines, so a relabelled or corrected transcript must not reuse them."""
    return hashlib.sha1("\n".join(texts).encode()).hexdigest()


def load_overrides(path):
    """data/overrides.json: {"<book>/<track>": {"speakers": {"A": "パク"}, "text": {"whisper piece": "corrected"}}}.

    Hand-made corrections that label_asr.py applies on every run, so they survive regenerating data/labeled/.
    Missing file = no overrides; ValueError when it is unreadable or has the wrong shape (it is edited by hand)."""
    if not path.exists():
        return {}
    try:
        d = json.load(open(path))
    except (OSError, ValueError) as e:
        raise ValueError(f"cannot read {path.name}: {e}")

    def strmap(x):
        return isinstance(x, dict) and all(isinstance(k, str) and isinstance(v, str) and v for k, v in x.items())

    if not (isinstance(d, dict) and all(isinstance(k, str) and isinstance(v, dict) and set(v) <= {"speakers", "text"}
                                        and all(strmap(m) for m in v.values()) for k, v in d.items())):
        raise ValueError(f'{path.name}: expected {{"<book>/<track>": {{"speakers": {{"A": "name"}}, "text": {{"old": "new"}}}}}}')
    return d


def segs_sha(segs):
    """sha1 of the transcript segments (text and times): data/diar/ files record it, so a corrected transcript is noticed."""
    return hashlib.sha1(json.dumps([[s["text"], s["start"], s["end"]] for s in segs if s["text"].strip()],
                                   ensure_ascii=False).encode()).hexdigest()


def audio_sha(path):
    """sha1 of an audio file's bytes. Not its mtime: a fresh git checkout resets that and would make every file look new."""
    return hashlib.sha1(path.read_bytes()).hexdigest()


def read_diar(path):
    """data/diar/<book>/<track>.json as a dict, None when the file does not exist; ValueError when it is unreadable.

    Both label_asr.py and build_data.py go through this, so a corrupt or hand-edited file is treated the same way
    (as missing, with a warning) instead of crashing one of them."""
    if not path.exists():
        return None
    try:
        d = json.load(open(path))
    except (OSError, ValueError) as e:
        raise ValueError(f"cannot read {path.name}: {e}")
    ok = (isinstance(d, dict) and isinstance(d.get("asr"), str) and isinstance(d.get("audio"), str)
          and isinstance(d.get("pieces"), list)
          and all(isinstance(v, int) and not isinstance(v, bool) for v in d["pieces"]))
    if not ok:
        raise ValueError(f"{path.name} does not have the expected asr / audio / pieces fields")
    return d


def diar_stale(diar, segs, mp3):
    """Why a data/diar/ record no longer fits its transcript / audio (None when it does).

    Checks the segments' text AND times (the voices were cut from the audio at those times), the piece count and
    the audio bytes. label_asr.py and build_data.py both use it, so neither accepts voices the other would reject."""
    segs = [x for x in segs if x["text"].strip()]
    if diar["asr"] != segs_sha(segs) or len(diar["pieces"]) != sum(len(pieces(x["text"])) for x in segs):
        return "data/asr changed"
    if mp3.exists() and diar["audio"] != audio_sha(mp3):
        return "the audio changed"
    return None


def label_sha(root, book, track, lesson, overrides):
    """The `sha1` a fresh data/labeled/<book>/<track>.json would have today (None without a transcript).

    The same inputs as tools/label_asr.py: transcript, lesson script, the voices when they still fit, overrides. A bad or
    stale diar file counts as absent, as there. align_words.py uses it to refuse labels that label_asr.py has not redone."""
    asr = root / "data" / "asr" / book / f"{track}.json"
    if not asr.exists():
        return None
    segs = [s for s in json.load(open(asr))["segments"] if s["text"].strip()]
    try:
        diar = read_diar(root / "data" / "diar" / book / f"{track}.json")
    except ValueError:
        diar = None
    if diar and diar_stale(diar, segs, root / "audio" / book / f"{track}.mp3"):
        diar = None
    return fingerprint(segs, lesson, diar, overrides.get(f"{book}/{track}"))
