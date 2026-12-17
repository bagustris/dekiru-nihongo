#!/usr/bin/env bash
# Speaker-embedding model for diarize.py -> work/models/diar/ (3D-Speaker CAM++, 28 MB)
set -euo pipefail
cd "$(dirname "$0")/.."
d=work/models/diar; mkdir -p $d
emb=3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx
# download to .part and move into place only when complete, so an interrupted download is never mistaken for the model
[ "$(stat -c%s $d/$emb 2>/dev/null || echo 0)" = 28281165 ] || {
  curl -fL --retry 5 --connect-timeout 15 --max-time 900 -o $d/$emb.part https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/$emb
  [ "$(stat -c%s $d/$emb.part)" = 28281165 ] || { echo "unexpected size for $emb" >&2; exit 1; }
  mv $d/$emb.part $d/$emb
}
