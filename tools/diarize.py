#!/usr/bin/env python3
"""Who speaks each piece of an auto-transcribed track, from the audio itself -> data/diar/<book>/<track>.json.

Whisper gives text-less tracks no speakers. Each transcript piece (Whisper's spaces split a segment into turns,
see label_asr.pieces) is cut out of the audio, embedded with a speaker-embedding model (CAM++, via sherpa-onnx /
sherox) and the pieces are clustered (average linkage, cosine) into voices. The file holds one voice id per piece,
numbered by first appearance. label_asr.py turns ids into letters / names, so "A" means one voice for the whole
track instead of alternating per piece.

Clustering the pieces themselves (rather than acoustic speech turns from a segmentation model) won: turns often
straddle two speakers (quick replies) and no clustering can undo that, while a piece is the unit that gets labelled.
Whisper times only whole segments, so a segment's span is shared between its pieces by length (word timestamps were
no better: 27 of 423 segments hold several pieces). --eval clusters the scripted tracks' true line spans, so it
measures the clustering only, not Whisper's piece boundaries.

    ../sherox/.venv/bin/python tools/diarize.py            # every textless track with an ASR transcript -> data/diar/
    ../sherox/.venv/bin/python tools/diarize.py --eval     # score on the scripted tracks (true speakers known)
    ../sherox/.venv/bin/python tools/diarize.py --eval --thr 0.6 --min-dur 1.5   # sweep parameters

Needs sherpa_onnx, numpy, scipy (the sherox venv has them), ffmpeg and tools/fetch_diar_model.sh. It never imports
fugashi: it reads data/<book>/lesson_*.json directly.
"""
import argparse
import json
import os
import re
import subprocess
from pathlib import Path

import numpy as np

from asr_fingerprint import audio_sha, pieces, segs_sha

ROOT = Path(__file__).resolve().parent.parent
MODELS = ROOT / "work" / "models" / "diar"
DEFAULT_MODEL = "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx"
EMB_MODEL = MODELS / DEFAULT_MODEL
CACHE = ROOT / "work" / "diar"          # embeddings of the scripted tracks' lines, so --eval sweeps are instant
BOOKS = ("7024083", "7024084")
SR = 16000
MIN_SAMPLES = int(0.3 * SR)             # shorter clips are zero-padded to this before embedding

# Chosen on the scripted tracks with --eval (true line spans as the units) and checked on 15 hand-typed tracks run
# through Whisper; see CHANGELOG 0.2.8 for the numbers. Two of the three settings (thr, ABSORB) are within noise
# of their neighbours on the typed tracks, so they follow the larger scripted set.
THR = 0.5         # cosine distance at which average-linkage clusters stop merging
MIN_DUR = 1.0     # seconds: shorter pieces ('はい') embed poorly; they join the nearest voice afterwards
KMIN = 2          # most listening tracks are conversations: at least two voices, unless the split is weak (SPLIT_H)
SPLIT_H = 0.4     # a track whose strongest split is below this cosine distance is one speaker (a monologue), see cluster()
ABSORB = 1.5      # seconds of strong speech: a voice with less is a shard of another and merges into its nearest voice


def audio(book, track):
    """16 kHz mono float32 samples; RuntimeError when ffmpeg cannot decode the file (callers skip that track)."""
    src = ROOT / "audio" / book / f"{track}.mp3"
    r = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", str(src), "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"],
                       capture_output=True)
    if r.returncode:
        raise RuntimeError(f"cannot decode {src.relative_to(ROOT)}: {r.stderr.decode(errors='replace').strip()[:200]}")
    return np.frombuffer(r.stdout, dtype=np.float32)


def extractor():
    import sherpa_onnx
    if not EMB_MODEL.exists():
        raise SystemExit(f"missing {EMB_MODEL.relative_to(ROOT)}: run tools/fetch_diar_model.sh")
    return sherpa_onnx.SpeakerEmbeddingExtractor(sherpa_onnx.SpeakerEmbeddingExtractorConfig(model=str(EMB_MODEL), num_threads=2))


def embed(ex, x, spans):
    """[n, dim] embeddings of x[a:b] (seconds) for each span ([0, 0] when there are none)."""
    if not len(spans):
        return np.zeros((0, 0), dtype=np.float32)
    out = []
    for a, b in spans:
        c = x[int(max(a, 0) * SR):int(max(b, 0) * SR)]
        if len(c) < MIN_SAMPLES:
            c = np.pad(c, (0, MIN_SAMPLES - len(c)))
        st = ex.create_stream()
        st.accept_waveform(sample_rate=SR, waveform=c)
        st.input_finished()
        out.append(ex.compute(st))
    return np.array(out, dtype=np.float32).reshape(len(spans), -1)


def piece_spans(segs):
    """(start, end) per piece, in label_asr.pieces order: a segment's span is shared by the length of its pieces."""
    out = []
    for s in segs:
        ps = pieces(s["text"])
        total = sum(len(p) for p in ps) or 1
        a = s["start"]
        for p in ps:
            b = a + (s["end"] - s["start"]) * len(p) / total
            out.append((a, b))
            a = b
    return out


def cluster(spans, embs, thr=THR, min_dur=MIN_DUR, kmin=KMIN, absorb=ABSORB, split_h=SPLIT_H):
    """Voice id per span (0-based, numbered by first appearance)."""
    from scipy.cluster.hierarchy import fcluster, linkage
    n = len(spans)
    if n == 0:
        return []
    spans = np.asarray(spans, dtype=np.float64).reshape(-1, 2)
    e = embs / np.maximum(np.linalg.norm(embs, axis=1, keepdims=True), 1e-9)
    strong = np.where(spans[:, 1] - spans[:, 0] >= min_dur)[0]
    if len(strong) < 2:
        strong = np.arange(n)
    if len(strong) == 1:
        lab = np.zeros(n, dtype=int)
    else:
        z = linkage(e[strong], "average", metric="cosine")
        f = fcluster(z, thr, "distance")
        if f.max() < kmin <= len(strong) and z[-1, 2] >= split_h:   # a weak best split is no second speaker
            f = fcluster(z, kmin, "maxclust")
        lab = np.empty(n, dtype=int)
        lab[strong] = f - 1
        dur = spans[:, 1] - spans[:, 0]
        while absorb and len(set(lab[strong])) > max(kmin, 1):   # a voice with almost no speech is a shard of another
            tiny = sorted((dur[strong][lab[strong] == c].sum(), c) for c in set(lab[strong]))
            if tiny[0][0] >= absorb:
                break
            c = tiny[0][1]
            rest = {k: e[strong][lab[strong] == k].mean(0) for k in set(lab[strong]) if k != c}
            mine = e[strong][lab[strong] == c].mean(0)
            near = max(rest, key=lambda k: float(mine @ rest[k] / (np.linalg.norm(mine) * np.linalg.norm(rest[k]))))
            lab[strong[lab[strong] == c]] = near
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


def line_data():
    """Scripted tracks with two or more speakers: (book, track, speakers per line, line spans, line embeddings).

    The true speakers come from the lesson script, each line's span from the word timings in data/align (unaligned
    words dropped). Embeddings are cached under work/diar/."""
    from scipy.optimize import linear_sum_assignment  # noqa: F401  (fail early if scipy is missing)
    ex = None
    for book, les in lessons():
        for sec in les["sections"]:
            for it in sec["items"]:
                t = it["track"]
                al = ROOT / "data" / "align" / book / f"{t}.json"
                if it.get("textless") or not valid_track(t) or not al.exists() or not (ROOT / "audio" / book / f"{t}.mp3").exists():
                    continue
                lines = [[x for x in w if x[2] is not None and x[3] is not None] for w in json.load(open(al))["lines"]]
                spk = [ln["speaker"] for ln in it["lines"]]
                if len(lines) != len(spk) or any(not w for w in lines) or len(set(spk)) < 2:
                    continue
                spans = [(w[0][2], w[-1][3]) for w in lines]
                src = ROOT / "audio" / book / f"{t}.mp3"
                key = f"lines:{src.stat().st_mtime_ns}:{src.stat().st_size}:{EMB_MODEL.name}:{spans}"
                cache = CACHE / book / (f"{t}.npz" if EMB_MODEL.name == DEFAULT_MODEL else f"{t}.{EMB_MODEL.stem}.npz")
                if cache.exists() and str(np.load(cache)["key"]) == key:
                    embs = np.load(cache)["emb"]
                else:
                    ex = ex or extractor()
                    try:
                        embs = embed(ex, audio(book, t), spans)
                    except RuntimeError as e:
                        print(f"skipping {book}/{t}: {e}")
                        continue
                    cache.parent.mkdir(parents=True, exist_ok=True)
                    np.savez(cache, key=key, emb=embs)
                yield book, t, spk, spans, embs


def evaluate(thr, min_dur, kmin, limit=0, absorb=ABSORB, split_h=SPLIT_H):
    """Per-line speaker accuracy on scripted tracks, voices matched to true speakers one-to-one (Hungarian), so
    over-splitting a voice costs accuracy. Also the accuracy of alternating A/B per true line, for reference."""
    from scipy.optimize import linear_sum_assignment

    def hung(truth, pred):
        names, voices = sorted(set(truth)), sorted(set(pred))
        m = np.zeros((len(names), len(voices)))
        for s, p in zip(truth, pred):
            m[names.index(s), voices.index(p)] += 1
        r, c = linear_sum_assignment(-m)
        return int(m[r, c].sum())

    n = tot = ok = alt = exact = 0
    for _, _, spk, spans, embs in line_data():
        lab = cluster(spans, embs, thr, min_dur, kmin, absorb, split_h)
        ok += hung(spk, lab)
        alt += hung(spk, [i % 2 for i in range(len(spk))])
        exact += len(set(lab)) == len(set(spk))
        tot += len(spk)
        n += 1
        if limit and n >= limit:
            break
    return n, ok, alt, tot, exact


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--eval", action="store_true", help="score on scripted tracks instead of writing data/diar/")
    ap.add_argument("--model", default=DEFAULT_MODEL, help="embedding model file in work/models/diar/")
    ap.add_argument("--thr", type=float, default=THR)
    ap.add_argument("--min-dur", type=float, default=MIN_DUR)
    ap.add_argument("--kmin", type=int, default=KMIN, help="fewest voices to return")
    ap.add_argument("--split-h", type=float, default=SPLIT_H, help="below this cosine distance the best 2-way split is not a second speaker")
    ap.add_argument("--absorb", type=float, default=ABSORB, help="merge voices with less than this many seconds of strong speech")
    ap.add_argument("--limit", type=int, default=0, help="--eval: stop after this many tracks")
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args()
    global EMB_MODEL
    EMB_MODEL = MODELS / a.model
    if a.eval:
        n, ok, alt, tot, exact = evaluate(a.thr, a.min_dur, a.kmin, a.limit, a.absorb, a.split_h)
        print(f"thr={a.thr} min_dur={a.min_dur} kmin={a.kmin}: {n} tracks, line accuracy {ok}/{tot} = {ok / max(tot, 1):.3f}, "
              f"speaker count exact on {exact}/{n}; alternating A/B with true line breaks {alt / max(tot, 1):.3f}")
        return
    ex = None
    done = 0
    failed = []
    for book, les in lessons():
        for sec in les["sections"]:
            for it in sec["items"]:
                t = it["track"]
                f = ROOT / "data" / "asr" / book / f"{t}.json"
                out = ROOT / "data" / "diar" / book / f"{t}.json"
                if not it.get("textless") or not valid_track(t):
                    continue
                if not f.exists():
                    out.unlink(missing_ok=True)   # no transcript any more: drop its orphaned voices (like label_asr.py)
                    continue
                if not (ROOT / "audio" / book / f"{t}.mp3").exists():
                    print(f"skipping {book}/{t}: no audio")
                    continue
                segs = [s for s in json.load(open(f))["segments"] if s["text"].strip()]
                spans = piece_spans(segs)
                try:
                    ex = ex or extractor()
                    voices = cluster(spans, embed(ex, audio(book, t), spans), a.thr, a.min_dur, a.kmin, a.absorb, a.split_h) if spans else []
                except RuntimeError as e:   # one undecodable mp3 must not stop the rest of the batch
                    print(f"FAILED {book}/{t}: {e}")
                    failed.append(f"{book}/{t}")
                    continue
                out.parent.mkdir(parents=True, exist_ok=True)
                tmp = out.with_name(out.name + ".tmp")   # atomic, like label_asr.py
                tmp.write_text(json.dumps({"asr": segs_sha(segs), "audio": audio_sha(ROOT / "audio" / book / f"{t}.mp3"),
                                           "pieces": voices}) + "\n")
                os.replace(tmp, out)
                done += 1
                if a.verbose:
                    print(f"{book}/{t}: {len(voices)} pieces, {len(set(voices))} voices")
    print(f"wrote data/diar/ for {done} tracks")
    if failed:
        raise SystemExit(f"{len(failed)} track(s) failed: " + ", ".join(failed))


if __name__ == "__main__":
    main()
