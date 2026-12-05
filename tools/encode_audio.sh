#!/usr/bin/env bash
# Re-encode raw/<book>_audioNN/**/*.mp3 -> audio/<book>/<track>.mp3 (mono, 64 kbps).
# Strips the "_v2" suffix. Aborts on filename collisions.
set -euo pipefail
cd "$(dirname "$0")/.."
for book in 7024083 7024084 7024085; do
  mkdir -p "audio/$book"
  find raw/${book}_audio0*/ -name '*.mp3' | sort | while read -r f; do
    t=$(basename "$f" .mp3); t=${t%_v[0-9]}
    out="audio/$book/$t.mp3"
    [ -e "$out" ] && continue
    ffmpeg -nostdin -loglevel error -i "$f" -ac 1 -b:a 64k -map_metadata -1 "$out"
  done
  echo "$book: $(ls audio/$book | wc -l) files"
done
