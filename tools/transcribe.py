#!/usr/bin/env python3
"""ASR (faster-whisper) for tracks that have no script text.

By default this transcribes all textless tracks in 7024083/7024084 and every
7024085 audio track. Committed audio/<book>/<track>.mp3 files are preferred,
so the tool works from a fresh clone; git-ignored raw/ MP3s are a fallback.

Examples:
  python3 tools/transcribe.py --list
  python3 tools/transcribe.py --book 7024084
  python3 tools/transcribe.py --book 7024083 --track 023
  python3 tools/transcribe.py --device cuda --compute-type float16

Writes data/asr/<book>/<track>.json = {"segments": [{"start","end","text"}]}.
Existing files are skipped unless --force is used. Whisper gives no speaker
labels; build_data.py turns segments into unlabeled lines (asr: true).
"""
import argparse
import glob
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_MODEL = "deepdml/faster-whisper-large-v3-turbo-ct2"


def parsed_textless_tracks(book):
    for f in sorted((ROOT / "data" / book).glob("lesson_*.json")):
        with f.open(encoding="utf-8") as fh:
            lesson = json.load(fh)
        for section in lesson["sections"]:
            for item in section["items"]:
                if item.get("textless"):
                    yield item["track"]


def intermediate_tracks():
    audio_dir = ROOT / "audio" / "7024085"
    if audio_dir.exists():
        for p in sorted(audio_dir.glob("*.mp3")):
            yield re.sub(r"_v\d+$", "", p.stem)
        return
    for p in sorted(glob.glob(str(ROOT / "raw/7024085_audio0*/**/*.mp3"), recursive=True)):
        yield re.sub(r"_v\d+$", "", Path(p).stem)


def wanted(books=None, tracks=None):
    books = set(books or ("7024083", "7024084", "7024085"))
    tracks = set(tracks or ())
    seen = set()
    for book in ("7024083", "7024084"):
        if book not in books:
            continue
        for track in parsed_textless_tracks(book):
            key = (book, track)
            if (not tracks or track in tracks) and key not in seen:
                seen.add(key)
                yield key
    if "7024085" in books:
        for track in intermediate_tracks():
            key = ("7024085", track)
            if (not tracks or track in tracks) and key not in seen:
                seen.add(key)
                yield key


def source(book, track):
    encoded = ROOT / "audio" / book / f"{track}.mp3"
    if encoded.exists():
        return encoded
    for p in glob.glob(str(ROOT / f"raw/{book}_audio0*/**/{track}*.mp3"), recursive=True):
        if re.fullmatch(rf"{re.escape(track)}(_v\d+)?", Path(p).stem):
            return Path(p)
    return None


def parse_args():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--book", action="append", choices=("7024083", "7024084", "7024085"),
                   help="limit to a book (repeatable)")
    p.add_argument("--track", action="append", help="limit to a track id (repeatable)")
    p.add_argument("--model", default=DEFAULT_MODEL)
    p.add_argument("--device", default="cpu")
    p.add_argument("--compute-type", default="int8")
    p.add_argument("--cpu-threads", type=int, default=12)
    p.add_argument("--force", action="store_true", help="overwrite existing ASR JSON")
    p.add_argument("--list", action="store_true", help="list pending/source status without loading Whisper")
    return p.parse_args()


def main():
    args = parse_args()
    jobs = list(wanted(args.book, args.track))
    pending = []
    for book, track in jobs:
        out = ROOT / "data" / "asr" / book / f"{track}.json"
        src = source(book, track)
        status = "done" if out.exists() and not args.force else ("ready" if src else "no-source")
        if args.list:
            print(book, track, status, src or "")
        if status == "ready":
            pending.append((book, track, src, out))

    if args.list:
        print(f"{len(jobs)} target tracks, {len(pending)} pending")
        return
    if not pending:
        print("No pending tracks.")
        return

    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise SystemExit("faster-whisper is required: pip install faster-whisper") from exc

    model = WhisperModel(args.model, device=args.device, compute_type=args.compute_type,
                         cpu_threads=args.cpu_threads)
    for book, track, src, out in pending:
        segs, _ = model.transcribe(
            str(src), language="ja", beam_size=5, vad_filter=True,
            condition_on_previous_text=False,
        )
        data = {
            "segments": [
                {"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()}
                for s in segs if s.text.strip()
            ]
        }
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        print(book, track, len(data["segments"]), flush=True)


if __name__ == "__main__":
    main()
