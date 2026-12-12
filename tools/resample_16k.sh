#!/usr/bin/env bash
# audio/<book>/<track>.mp3 -> work/16k/<book>/<track>.wav (mono, 16 kHz, 16-bit) for forced alignment.
# Decodes the *served* mp3s so alignment times match what the browser plays. work/ is git-ignored.
set -euo pipefail
cd "$(dirname "$0")/.."
for book in 7024083 7024084 7024085; do
  [ -d "audio/$book" ] || continue
  mkdir -p "work/16k/$book"
  for f in audio/$book/*.mp3; do
    out="work/16k/$book/$(basename "$f" .mp3).wav"
    [ -e "$out" ] && continue
    ffmpeg -nostdin -loglevel error -i "$f" -ar 16000 -ac 1 -c:a pcm_s16le "$out"
  done
  echo "$book: $(ls work/16k/$book | wc -l) wav"
done
