#!/usr/bin/env python3
"""Who speaks when, from the audio itself -> data/diar/<book>/<track>.json  (sherox / sherpa-onnx).

Text-less tracks have only a Whisper transcript, which carries no speakers. Here the pyannote segmentation
model (via sherpa-onnx) finds the speech turns and a speaker-embedding model (CAM++) embeds each one; the turns
are then clustered (average-linkage, cosine) into voices. label_asr.py maps transcript pieces onto these turns,
so "A"/"B" mean the same voice for the whole track instead of alternating per piece.

    ../sherox/.venv/bin/python tools/diarize.py              # every textless track with an ASR transcript -> data/diar/
    ../sherox/.venv/bin/python tools/diarize.py --eval       # score on the scripted tracks (true speakers known)
    ../sherox/.venv/bin/python tools/diarize.py --eval --thr 0.6 --min-dur 0.8   # sweep parameters

Needs sherpa_onnx, numpy, scipy (the sherox venv has them) and tools/fetch_diar_model.sh. Stdlib-only otherwise:
it reads data/<book>/lesson_*.json directly and never imports fugashi.
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
MODELS = ROOT / "work" / "models" / "diar"
SEG_MODEL = MODELS / "sherpa-onnx-pyannote-segmentation-3-0" / "model.onnx"
EMB_MODEL = MODELS / "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx"
CACHE = ROOT / "work" / "diar"          # turn boundaries + embeddings, so parameter sweeps are instant
BOOKS = ("7024083", "7024084")
SR = 16000

THR = 0.5         # cosine distance at which average-linkage clusters stop merging (swept on 485 scripted tracks)
MIN_DUR = 0.8     # seconds: shorter turns ('はい') embed poorly; they join the nearest voice afterwards


def audio(book, track):
    raw = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", str(ROOT / "audio" / book / f"{track}.mp3"),
                          "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32)


def raw_turns(book, track):
    """(turns [[start, end]], embeddings [n, dim]) for one track; cached under work/diar/."""
    cache = CACHE / book / f"{track}.npz"
    src = ROOT / "audio" / book / f"{track}.mp3"
    key = f"{src.stat().st_mtime_ns}:{src.stat().st_size}:{EMB_MODEL.name}"
    if cache.exists():
        z = np.load(cache, allow_pickle=False)
        if str(z["key"]) == key:
            return z["turns"], z["emb"]
    import sherpa_onnx
    for m in (SEG_MODEL, EMB_MODEL):
        if not m.exists():
            raise SystemExit(f"missing {m.relative_to(ROOT)}: run tools/fetch_diar_model.sh")
    x = audio(book, track)
    # The built-in clustering is only used for its turn boundaries (it over-splits voices, never mixes them);
    # our own clustering below decides who is who.
    sd = sherpa_onnx.OfflineSpeakerDiarization(sherpa_onnx.OfflineSpeakerDiarizationConfig(
        segmentation=sherpa_onnx.OfflineSpeakerSegmentationModelConfig(
            pyannote=sherpa_onnx.OfflineSpeakerSegmentationPyannoteModelConfig(model=str(SEG_MODEL)), num_threads=2),
        embedding=sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(EMB_MODEL), num_threads=2),
        clustering=sherpa_onnx.FastClusteringConfig(num_clusters=-1, threshold=0.5),
        min_duration_on=0.2, min_duration_off=0.3))
    turns = [(s.start, s.end) for s in sd.process(x).sort_by_start_time()]
    ex = sherpa_onnx.SpeakerEmbeddingExtractor(sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(EMB_MODEL), num_threads=2))
    embs = []
    for a, b in turns:
        st = ex.create_stream()
        st.accept_waveform(sample_rate=SR, waveform=x[int(a * SR):int(b * SR)])
        st.input_finished()
        embs.append(ex.compute(st))
    turns, embs = np.array(turns, dtype=np.float64).reshape(-1, 2), np.array(embs, dtype=np.float32).reshape(len(turns), -1)
    cache.parent.mkdir(parents=True, exist_ok=True)
    np.savez(cache, key=key, turns=turns, emb=embs)
    return turns, embs


KMIN = 2          # every listening track is a conversation: never fewer than two voices


def cluster(turns, embs, thr=THR, min_dur=MIN_DUR, kmin=KMIN, kmax=99):
    """Voice id per turn (0-based, numbered by first appearance)."""
    from scipy.cluster.hierarchy import fcluster, linkage
    n = len(turns)
    if n == 0:
        return []
    e = embs / np.maximum(np.linalg.norm(embs, axis=1, keepdims=True), 1e-9)
    dur = turns[:, 1] - turns[:, 0]
    strong = np.where(dur >= min_dur)[0]
    if len(strong) < 2:
        strong = np.arange(n)
    if len(strong) == 1:
        lab = np.zeros(n, dtype=int)
    else:
        z = linkage(e[strong], "average", metric="cosine")
        lab = np.empty(n, dtype=int)
        f = fcluster(z, thr, "distance")
        if f.max() > kmax:
            f = fcluster(z, kmax, "maxclust")
        elif f.max() < kmin <= len(strong):
            f = fcluster(z, kmin, "maxclust")
        lab[strong] = f - 1
        weak = np.setdiff1d(np.arange(n), strong)
        if len(weak):
            cents = {c: e[strong][lab[strong] == c].mean(0) for c in set(lab[strong])}
            for i in weak:
                lab[i] = max(cents, key=lambda c: float(e[i] @ cents[c] / np.linalg.norm(cents[c])))
    order = {}
    for c in lab:   # renumber by first appearance in time
        order.setdefault(int(c), len(order))
    return [order[int(c)] for c in lab]


def valid_track(t):
    return bool(re.fullmatch(r"\d{3}", str(t)))


def lessons():
    for book in BOOKS:
        for f in sorted((ROOT / "data" / book).glob("lesson_*.json")):
            yield book, json.load(open(f))


def typed_tracks():
    """Tracks whose text was typed from the book (data/transcripts/): the closest stand-in for the text-less ones."""
    out = set()
    for book in BOOKS:
        f = ROOT / "data" / "transcripts" / f"{book}.json"
        if f.exists():
            out |= {(book, t) for t in json.load(open(f))}
    return out


def evaluate(thr, min_dur, limit, only=None, kmin=KMIN, kmax=99):
    """Per-line speaker accuracy on scripted tracks (word timings in data/align give each line's span).

    Voices are matched to true speakers one-to-one (Hungarian), so over-splitting a voice costs accuracy."""
    from scipy.optimize import linear_sum_assignment
    tot = ok = base = 0
    rows = []
    for book, les in lessons():
        for sec in les["sections"]:
            for it in sec["items"]:
                if not valid_track(it["track"]) or (only is not None and (book, it["track"]) not in only):
                    continue
                if it.get("textless") and only is None:
                    continue
                al = ROOT / "data" / "align" / book / f"{it['track']}.json"
                if not al.exists() or not (ROOT / "audio" / book / f"{it['track']}.mp3").exists():
                    continue
                lines = json.load(open(al))["lines"]
                lines = [[x for x in w if x[2] is not None and x[3] is not None] for w in lines]   # drop unaligned words
                if len(lines) != len(it["lines"]) or any(not w for w in lines):
                    continue
                spk = [ln["speaker"] for ln in it["lines"]]
                if len(set(spk)) < 2:
                    continue
                spans = [(w[0][2], w[-1][3]) for w in lines]
                turns, embs = raw_turns(book, it["track"])
                lab = cluster(turns, embs, thr, min_dur, kmin, kmax)
                pred = []
                for a, b in spans:   # voice with the most speech inside the line
                    ov = {}
                    for (s, e), c in zip(turns, lab):
                        o = min(b, e) - max(a, s)
                        if o > 0:
                            ov[c] = ov.get(c, 0) + o
                    pred.append(max(ov, key=ov.get) if ov else -1)
                def score(pr):
                    names, voices = sorted(set(spk)), sorted(set(pr))
                    m = np.zeros((len(names), len(voices)))
                    for s, p in zip(spk, pr):
                        m[names.index(s), voices.index(p)] += 1
                    r, c = linear_sum_assignment(-m)
                    return int(m[r, c].sum()), len(names)
                good, nn = score(pred)
                base += score([i % 2 for i in range(len(spk))])[0]   # old behaviour: alternate A/B per line
                tot += len(spk)
                ok += good
                rows.append((book, it["track"], nn, len(set(lab)), good, len(spk)))
                if limit and len(rows) >= limit:
                    return rows, ok, tot, base
    return rows, ok, tot, base


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--eval", action="store_true", help="score on scripted tracks instead of writing data/diar/")
    ap.add_argument("--thr", type=float, default=THR)
    ap.add_argument("--min-dur", type=float, default=MIN_DUR)
    ap.add_argument("--kmin", type=int, default=KMIN, help="fewest voices to return")
    ap.add_argument("--kmax", type=int, default=99, help="most voices to return")
    ap.add_argument("--typed", action="store_true", help="--eval: only the tracks typed from the book (data/transcripts/)")
    ap.add_argument("--limit", type=int, default=0, help="--eval: stop after this many tracks")
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args()
    if a.eval:
        rows, ok, tot, base = evaluate(a.thr, a.min_dur, a.limit, typed_tracks() if a.typed else None, a.kmin, a.kmax)
        if a.verbose:
            for r in rows:
                print("%s/%s true=%d found=%d  lines ok %d/%d" % r)
        exact = sum(1 for r in rows if r[2] == r[3])
        print(f"thr={a.thr} min_dur={a.min_dur} k={a.kmin}..{a.kmax}: {len(rows)} tracks, line accuracy {ok}/{tot} = {ok / max(tot, 1):.3f}, "
              f"speaker count exact on {exact}/{len(rows)}; alternate-A/B baseline {base / max(tot, 1):.3f}")
        return
    done = 0
    for book, les in lessons():
        for sec in les["sections"]:
            for it in sec["items"]:
                t = it["track"]
                if not it.get("textless") or not valid_track(t) or not (ROOT / "data" / "asr" / book / f"{t}.json").exists():
                    continue
                out = ROOT / "data" / "diar" / book / f"{t}.json"
                turns, embs = raw_turns(book, t)
                lab = cluster(turns, embs, a.thr, a.min_dur, a.kmin, a.kmax)
                out.parent.mkdir(parents=True, exist_ok=True)
                tmp = out.with_name(out.name + ".tmp")   # atomic, like label_asr.py
                tmp.write_text(json.dumps({"turns": [[round(float(x), 2), round(float(y), 2), c] for (x, y), c in zip(turns, lab)]}) + "\n")
                os.replace(tmp, out)
                done += 1
                if a.verbose:
                    print(f"{book}/{t}: {len(turns)} turns, {len(set(lab))} voices")
    print(f"wrote data/diar/ for {done} tracks")


if __name__ == "__main__":
    main()
