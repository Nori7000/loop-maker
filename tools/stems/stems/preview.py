"""Write a few mixed WAVs of random picks so the user can listen before choosing."""
import argparse
import json
import random
from pathlib import Path

import numpy as np
import soundfile as sf

from .candidates import resolve_candidate
from .loudness import normalize_lufs

PART_GAIN_DB = {'drums': 0.0, 'bass': -1.0, 'keys': -3.0, 'lead': -4.0}
PREFIX = {'drums': 'd', 'bass': 'b', 'keys': 'k', 'lead': 'l'}


def make_previews(candidates_dir, out_dir, count=5, seed=None):
    cand = Path(candidates_dir)
    tracks = sorted(json.loads((cand / 'analysis.json').read_text())['tracks'])
    if not tracks:
        raise SystemExit('no accepted candidates to preview')
    rng = random.Random(seed)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = []
    for i in range(1, count + 1):
        picks = {p: rng.choice(tracks) for p in PART_GAIN_DB}
        if rng.random() < 0.5:
            picks['lead'] = None
        mix, sr = None, None
        for part, tid in picks.items():
            if tid is None:
                continue
            f = resolve_candidate(cand, tid, part)
            data, sr = sf.read(f, always_2d=True)
            data, _ = normalize_lufs(data.T, sr, -18.0 + PART_GAIN_DB[part])
            mix = data if mix is None else mix + data
        peak = float(np.abs(mix).max())
        if peak > 0.9:
            mix = mix * (0.9 / peak)
        name = f'preview-{i:02d}_' + '_'.join(f'{PREFIX[p]}-{t or "none"}' for p, t in picks.items()) + '.wav'
        sf.write(out_dir / name, mix.T, sr, subtype='PCM_16')
        paths.append(out_dir / name)
    return paths


def main(argv=None):
    ap = argparse.ArgumentParser(description='Write mixed preview WAVs of random candidate picks.')
    ap.add_argument('--genre', required=True)
    ap.add_argument('--root', default='assets-src', help='folder that holds <genre>/')
    ap.add_argument('--count', type=int, default=5)
    ap.add_argument('--seed', type=int, default=None)
    a = ap.parse_args(argv)
    base = Path(a.root) / a.genre
    for p in make_previews(base / 'candidates', base / 'preview', a.count, a.seed):
        print(p)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
