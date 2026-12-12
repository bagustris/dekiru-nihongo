#!/usr/bin/env bash
# Japanese hiragana wav2vec2 CTC (ONNX) used by align_words.py -> work/models/ja-hiragana/
set -euo pipefail
cd "$(dirname "$0")/.."
d=work/models/ja-hiragana; mkdir -p $d
for f in vocab.json preprocessor_config.json; do
  [ -s $d/$f ] || curl -fL -o $d/$f https://huggingface.co/juujika/wav2vec2-japanese-hiragana-onnx/resolve/main/$f
done
# onnx/model.onnx (317 MB); -C - resumes an interrupted download
[ "$(stat -c%s $d/model.onnx 2>/dev/null || echo 0)" = 317452740 ] ||
  curl -fL -C - --retry 5 -o $d/model.onnx https://huggingface.co/juujika/wav2vec2-japanese-hiragana-onnx/resolve/main/onnx/model.onnx
