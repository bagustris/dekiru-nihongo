#!/usr/bin/env bash
# Speaker-embedding model for diarize.py -> work/models/diar/ (3D-Speaker CAM++, 28 MB)
set -euo pipefail
cd "$(dirname "$0")/.."
d=work/models/diar; mkdir -p $d
emb=3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx
[ -s $d/$emb ] || curl -fL --retry 5 -o $d/$emb https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/$emb
