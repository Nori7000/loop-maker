"""Candidate step: check every separated song against the genre's tempo and key, cut 15-second loops."""
import argparse
import json
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf

from .analyze import estimate_key, estimate_tempo, find_bar_start, fold_octave, normalize_key
from .slicing import make_loop, stretch_ratio

SR = 44100
STEMS = ('drums', 'bass', 'other')


def resolve_candidate(candidates_dir, track, part):
    """candidates/<track>-<part>.wav, falling back to <track>-other.wav for keys and lead."""
    d = Path(candidates_dir)
    exact = d / f'{track}-{part}.wav'
    if exact.exists():
        return exact
    if part in ('keys', 'lead') and (d / f'{track}-other.wav').exists():
        return d / f'{track}-other.wav'
    return None


def _load(path, sr):
    y, _ = librosa.load(str(path), sr=sr, mono=False)
    return np.atleast_2d(y).astype(np.float32)


def make_candidates(stems_dir, out_dir, bpm, key, sr=SR):
    """`stems_dir/<track>/{drums,bass,other}.wav` -> `out_dir/<track>-<stem>.wav` (15 s each) plus
    analysis.json (accepted tracks and their source window) and rejected.json (track + reason)."""
    if bpm % 16:
        raise ValueError(f'bpm {bpm} must be a multiple of 16')
    stems_dir, out_dir = Path(stems_dir), Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    want_key = normalize_key(key)
    tracks, rejected = {}, []
    for tdir in sorted(p for p in stems_dir.iterdir() if p.is_dir()):
        tid = tdir.name
        if not all((tdir / f'{s}.wav').exists() for s in STEMS):
            rejected.append({'track': tid, 'reason': f'stems missing in {tdir} (need drums.wav, bass.wav, other.wav)'})
            continue
        audio = {s: _load(tdir / f'{s}.wav', sr) for s in STEMS}
        src_bpm = fold_octave(estimate_tempo(audio['drums'], sr, start_bpm=bpm), bpm)
        try:
            ratio = stretch_ratio(src_bpm, bpm)
        except ValueError:
            rejected.append({'track': tid, 'source_bpm': round(src_bpm, 2),
                             'reason': f'tempo {src_bpm:.1f} BPM is {abs(bpm / src_bpm - 1) * 100:.1f}% from the target {bpm} BPM (limit 8%)'})
            continue
        n = min(audio['bass'].shape[1], audio['other'].shape[1])
        harmonic = audio['bass'][:, :n] + audio['other'][:, :n]
        got_key = estimate_key(harmonic, sr)
        if normalize_key(got_key) != want_key:
            rejected.append({'track': tid, 'source_bpm': round(src_bpm, 2), 'key': got_key,
                             'reason': f'key {got_key} does not match the genre key {key}'})
            continue
        start = find_bar_start(audio['drums'], sr, src_bpm)
        for s in STEMS:
            loop = make_loop(audio[s], sr, src_bpm, bpm, start)
            sf.write(out_dir / f'{tid}-{s}.wav', loop.T, sr, subtype='FLOAT')
        tracks[tid] = {'source_bpm': round(src_bpm, 3), 'key': got_key, 'bar_start_s': round(start, 4),
                       'bars': bpm // 16, 'stretch_ratio': round(ratio, 5)}
    (out_dir / 'analysis.json').write_text(json.dumps({'target_bpm': bpm, 'key': key, 'tracks': tracks}, indent=2) + '\n')
    (out_dir / 'rejected.json').write_text(json.dumps(rejected, indent=2) + '\n')
    return {'accepted': sorted(tracks), 'rejected': rejected}


def main(argv=None):
    ap = argparse.ArgumentParser(description='Check tempo/key of separated songs and cut 15-second candidates.')
    ap.add_argument('--stems', required=True, help='assets-src/<genre>/stems')
    ap.add_argument('--out', required=True, help='assets-src/<genre>/candidates')
    ap.add_argument('--bpm', type=int, required=True, help='target tempo (multiple of 16)')
    ap.add_argument('--key', required=True, help='target key, e.g. Gm or C')
    a = ap.parse_args(argv)
    r = make_candidates(a.stems, a.out, a.bpm, a.key)
    print(f'accepted: {", ".join(r["accepted"]) or "none"}')
    for x in r['rejected']:
        print(f'rejected {x["track"]}: {x["reason"]}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
