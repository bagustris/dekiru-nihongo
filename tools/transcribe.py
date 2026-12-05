#!/usr/bin/env python3
"""ASR (faster-whisper) for tracks that have no script text.

Usage: transcribe.py            # all textless tracks of 7024083/7024084 + every 7024085 track
Writes data/asr/<book>/<track>.json = {"segments": [{"start","end","text"}]}. Skips existing files.
Whisper gives no speaker labels; build_data.py turns segments into unlabeled lines (asr: true).
"""
import json, sys, glob, re
from pathlib import Path
from faster_whisper import WhisperModel

ROOT = Path(__file__).resolve().parent.parent
MODEL = "deepdml/faster-whisper-large-v3-turbo-ct2"


def wanted():
    for book in ("7024083", "7024084"):
        for f in sorted((ROOT / "data" / book).glob("lesson_*.json")):
            for s in json.load(open(f))["sections"]:
                for it in s["items"]:
                    if it.get("textless"):
                        yield book, it["track"]
    for p in sorted(glob.glob(str(ROOT / "raw/7024085_audio0*/**/*.mp3"), recursive=True)):
        yield "7024085", re.sub(r"_v\d$", "", Path(p).stem)


def source(book, track):
    for p in glob.glob(str(ROOT / f"raw/{book}_audio0*/**/{track}*.mp3"), recursive=True):
        if re.fullmatch(rf"{track}(_v\d)?", Path(p).stem):
            return p


def main():
    model = WhisperModel(MODEL, device="cpu", compute_type="int8", cpu_threads=12)
    for book, track in wanted():
        out = ROOT / "data" / "asr" / book / f"{track}.json"
        if out.exists():
            continue
        src = source(book, track)
        if src is None:
            print(book, track, "no source mp3, skipped", file=sys.stderr)
            continue
        segs, _ = model.transcribe(src, language="ja", beam_size=5, vad_filter=True,
                                   condition_on_previous_text=False)
        data = {"segments": [{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()} for s in segs]}
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n")
        print(book, track, len(data["segments"]), flush=True)


if __name__ == "__main__":
    main()
