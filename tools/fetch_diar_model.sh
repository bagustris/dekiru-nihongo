#!/usr/bin/env bash
# Speaker-diarization models for diarize.py -> work/models/diar/ (pyannote segmentation 3.0 + 3D-Speaker CAM++ embedding, ~35 MB)
set -euo pipefail
cd "$(dirname "$0")/.."
d=work/models/diar; mkdir -p $d
rel=https://github.com/k2-fsa/sherpa-onnx/releases/download
seg=sherpa-onnx-pyannote-segmentation-3-0
if [ ! -s $d/$seg/model.onnx ]; then
  curl -fL --retry 5 -o $d/$seg.tar.bz2 $rel/speaker-segmentation-models/$seg.tar.bz2
  tar -xjf $d/$seg.tar.bz2 -C $d && rm $d/$seg.tar.bz2
fi
emb=3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx
[ -s $d/$emb ] || curl -fL --retry 5 -o $d/$emb $rel/speaker-recongition-models/$emb
