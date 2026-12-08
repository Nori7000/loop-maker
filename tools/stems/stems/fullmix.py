"""Full-mix loops for listening, no stem separation: `python -m stems.fullmix --genre hiphop`.

15-second loops are cut straight from the finished songs (separation costs quality). Output goes to
assets-src/<genre>/fullmix/<track>-<n>.wav (16-bit PCM, lossless) plus index.md. It never publishes: paths under public/ are refused.
"""
import argparse
import sys
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf

from .analyze import estimate_tempo, find_bar_start, fold_octave
from .auto import REPO_ROOT, SONG_EXTS, AutoError, check_not_public, load_genre, song_path
from .build import PEAK_LIMIT
from .candidates import EDGE_BARS, SILENT_LUFS, SR, _lufs
from .loudness import measure_lufs, normalize_lufs
from .slicing import LOOP_SECONDS, make_loop, stretch_ratio

TARGET_LUFS = -16.0
DEFAULT_COUNT = 3


def list_songs(genre_dir):
    """[(song id, path)] sorted by id, one entry per id: wav, else flac, else mp3."""
    d = Path(genre_dir) / 'songs'
    ids = sorted({p.stem for p in d.glob('*') if p.suffix.lower() in SONG_EXTS}) if d.is_dir() else []
    return [(tid, song_path(genre_dir, tid)) for tid in ids]


def finalize(y, sr):
    """Normalise to -16 LUFS, peak limited to 0.97. Returns (audio, measured LUFS)."""
    out, _ = normalize_lufs(y, sr, TARGET_LUFS)
    peak = float(np.abs(out).max())
    if peak > PEAK_LIMIT:
        out = out * (PEAK_LIMIT / peak)
    return out, measure_lufs(out, sr)


def pick_windows(mix, sr, src_bpm, bars, phase_s, count):
    """Up to `count` non-overlapping windows of `bars` bars on the grid `phase_s + k * bar`, loudest first (mean energy;
    ties: the earliest). Skips windows starting in the first / ending in the last EDGE_BARS bars and windows below SILENT_LUFS.
    Returns the bar indices in picking order (loudest first)."""
    bar = 4 * 60.0 / src_bpm
    n = mix.shape[1]
    total = int((n / sr - phase_s) // bar)
    edges = [int(round((phase_s + k * bar) * sr)) for k in range(total + 1)]
    energy = np.array([float(np.mean(np.square(mix[:, edges[j]:min(edges[j + 1], n)]))) for j in range(total)]) if total else np.zeros(0)
    ks = list(range(EDGE_BARS, total - bars - EDGE_BARS + 1))
    if not ks:
        return []
    win = {k: float(energy[k:k + bars].mean()) for k in ks}
    top = max(win.values()) or 1.0
    picked = []
    for k in sorted(ks, key=lambda k: (-round(win[k] / top, 6), k)):
        if len(picked) >= count:
            break
        if any(abs(k - p) < bars for p in picked):
            continue
        if _lufs(mix[:, edges[k]:edges[k] + int(round(bars * bar * sr))], sr) < SILENT_LUFS:
            continue
        picked.append(k)
    return picked


def _load(path, sr):
    y, _ = librosa.load(str(path), sr=sr, mono=False)
    y = np.atleast_2d(y).astype(np.float32)
    return np.repeat(y, 2, axis=0) if y.shape[0] == 1 else y[:2]


def make_fullmix(genre, bpm, key, assets, out=None, count=DEFAULT_COUNT, repo_root=REPO_ROOT, sr=SR):
    """Cut up to `count` loops from every song. Returns {'loops': [...], 'rejected': [...], 'out': Path, 'text': summary}.
    Raises AutoError when there are no songs or no usable song. `key` is only echoed: a full-mix loop never has to match other songs."""
    if bpm % 16:
        raise AutoError(f'bpm {bpm} must be a multiple of 16')
    genre_dir = Path(assets) / genre
    out = Path(out) if out else genre_dir / 'fullmix'
    check_not_public(out, repo_root)
    check_not_public(genre_dir, repo_root)
    songs = list_songs(genre_dir)
    if not songs:
        raise AutoError(f'no songs in {genre_dir / "songs"}: put the generated songs there as t1.wav, t2.wav, ... (wav, flac or mp3)')
    bars = bpm // 16
    loops, rejected = [], []
    for tid, path in songs:
        mix = _load(path, sr)
        loud = _lufs(mix, sr)
        if loud < SILENT_LUFS:
            rejected.append({'track': tid, 'reason': f'silent: {loud:.1f} LUFS (limit {SILENT_LUFS:.0f} LUFS, never normalised up)'})
            continue
        src_bpm = fold_octave(estimate_tempo(mix, sr, start_bpm=bpm), bpm)
        try:
            ratio = stretch_ratio(src_bpm, bpm)
        except ValueError:
            rejected.append({'track': tid, 'source_bpm': round(src_bpm, 2),
                             'reason': f'tempo {src_bpm:.1f} BPM is {abs(bpm / src_bpm - 1) * 100:.1f}% from the target {bpm} BPM (limit 8%)'})
            continue
        bar_s = 4 * 60.0 / src_bpm
        phase = find_bar_start(mix, sr, src_bpm) % bar_s
        ks = pick_windows(mix, sr, src_bpm, bars, phase, count)
        if not ks:
            rejected.append({'track': tid, 'source_bpm': round(src_bpm, 2),
                             'reason': f'no usable {bars}-bar window (too short after the {EDGE_BARS}-bar edges, or below {SILENT_LUFS:.0f} LUFS)'})
            continue
        for n, k in enumerate(ks, 1):
            start = phase + k * bar_s
            audio, lufs = finalize(make_loop(mix, sr, src_bpm, bpm, start), sr)
            out.mkdir(parents=True, exist_ok=True)
            name = f'{tid}-{n}.wav'
            sf.write(out / name, audio.T, sr, subtype='PCM_16')
            loops.append({'file': name, 'track': tid, 'n': n, 'window_start_bar': k, 'source_bpm': round(src_bpm, 2),
                          'stretch_ratio': round(ratio, 4), 'lufs': round(lufs, 1)})
    if not loops:
        raise AutoError('no usable song: ' + '; '.join(f'{r["track"]}: {r["reason"]}' for r in rejected))
    text = summary(genre, bpm, key, len(songs), loops, rejected)
    (out / 'index.md').write_text(text, encoding='utf-8')
    return {'loops': loops, 'rejected': rejected, 'out': out, 'text': text}


def summary(genre, bpm, key, n_songs, loops, rejected):
    lines = [f'# {genre}: full-mix loops (no stem separation)', '',
             f'- target: {bpm} BPM, {bpm // 16} bars = {LOOP_SECONDS} s, normalised to {TARGET_LUFS:.0f} LUFS, peak <= {PEAK_LIMIT}; 16-bit PCM stereo 44.1 kHz',
             f'- songs: {n_songs}, loops: {len(loops)}, rejected: {len(rejected)}']
    lines += [f'  - {r["track"]}: {r["reason"]}' for r in rejected]
    lines += ['', '| file | song | window start bar | source tempo (BPM) | stretch ratio | LUFS |', '| --- | --- | --- | --- | --- | --- |']
    lines += [f'| {l["file"]} | {l["track"]} | {l["window_start_bar"]} | {l["source_bpm"]} | {l["stretch_ratio"]} | {l["lufs"]} |' for l in loops]
    lines += ['', 'How to listen: open the wav in a player with repeat on (the end flows into the start through a 20 ms crossfade).', '']
    return '\n'.join(lines)


def main(argv=None):
    ap = argparse.ArgumentParser(description='Cut 15-second loops straight from the finished songs (no stem separation).')
    ap.add_argument('--genre', required=True)
    ap.add_argument('--bpm', type=int, default=None, help='default: from genres.json')
    ap.add_argument('--key', default=None, help='default: from genres.json (informational only: the key is not checked)')
    ap.add_argument('--assets', default=str(REPO_ROOT / 'assets-src'), help='assets-src folder (default: <repo>/assets-src)')
    ap.add_argument('--out', default=None, help='default: assets-src/<genre>/fullmix (never under public/)')
    ap.add_argument('--count', type=int, default=DEFAULT_COUNT, help='loops per song (default 3)')
    a = ap.parse_args(argv)
    try:
        g = load_genre(a.genre) if (a.bpm is None or a.key is None) else {}
        res = make_fullmix(a.genre, a.bpm or g['bpm'], a.key or g['key'], a.assets, a.out, a.count)
    except (AutoError, ValueError, RuntimeError) as e:
        print(f'error: {e}', file=sys.stderr)
        return 2
    print(res['text'])
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
