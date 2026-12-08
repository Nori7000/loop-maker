"""Candidate step: check every separated song against the genre's tempo and key, cut 15-second loops."""
import argparse
import json
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf

from .analyze import estimate_key, estimate_tempo, find_bar_start, fold_octave, normalize_key
from .loudness import measure_lufs
from .slicing import make_loop, stretch_ratio

SR = 44100
STEMS = ('drums', 'bass', 'other')
SILENT_LUFS = -40.0      # a stem (or drums window) quieter than this is never normalised up: it is silence or bleed
EDGE_BARS = 2            # windows starting in the first / ending in the last 2 bars are the last resort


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


def _lufs(y, sr):
    """LUFS of (ch, n); -inf when too short or silent."""
    if y.shape[1] < int(0.5 * sr):
        return -np.inf
    return measure_lufs(y, sr)


def _check_overrides(tid, ov):
    off, win = ov.get('bar_offset_beats'), ov.get('window_start_bar')
    if off is not None and not (isinstance(off, int) and not isinstance(off, bool) and 0 <= off <= 3):
        raise ValueError(f'songs.json: {tid}.bar_offset_beats must be an integer 0-3 (got {off!r})')
    if win is not None and not (isinstance(win, int) and not isinstance(win, bool) and win >= 0):
        raise ValueError(f'songs.json: {tid}.window_start_bar must be an integer >= 0 (got {win!r})')
    return {k: ov[k] for k in ('bar_offset_beats', 'window_start_bar') if ov.get(k) is not None}


def choose_window(audio, sr, src_bpm, bars, phase_s, forced_bar=None):
    """Pick the loop window on the bar grid `phase_s + k * bar` through the whole song.

    The window (`bars` bars) with the highest mean energy over drums + bass + other wins (ties: the earliest). Windows
    starting in the first or ending in the last EDGE_BARS bars, and windows whose drums are quieter than SILENT_LUFS,
    are skipped unless nothing else fits. Returns (bar index k, start in seconds) or (None, None) if every window has silent drums.
    """
    bar = 4 * 60.0 / src_bpm
    n = min(a.shape[1] for a in audio.values())
    total = int((n / sr - phase_s) // bar)             # whole bars after the phase
    if forced_bar is not None:
        if forced_bar + bars > total:
            raise ValueError(f'window_start_bar {forced_bar} + {bars} bars does not fit: the song has {total} bars')
        ks = [forced_bar]
    else:
        ks = list(range(max(total - bars, 0) + 1))
    edges = [int(round((phase_s + k * bar) * sr)) for k in range(total + 1)]
    energy = np.zeros(max(total, 1))
    for j in range(total):
        i0, i1 = edges[j], min(edges[j + 1], n)
        energy[j] = sum(float(np.mean(np.square(a[:, i0:i1]))) for a in audio.values()) / len(audio) if i1 > i0 else 0.0
    win_energy = {k: float(energy[k:k + bars].mean()) for k in ks}
    order = sorted(ks, key=lambda k: (-round(win_energy[k] / (max(win_energy.values()) or 1.0), 6), k))
    preferred = [k for k in order if k >= EDGE_BARS and k + bars <= total - EDGE_BARS] if forced_bar is None else order
    for pool in (preferred, order):
        for k in pool:
            i0 = edges[k] if k < len(edges) else int(round((phase_s + k * bar) * sr))
            i1 = i0 + int(round(bars * bar * sr))
            if _lufs(audio['drums'][:, i0:i1], sr) >= SILENT_LUFS:
                return k, phase_s + k * bar
    return None, None


def make_candidates(stems_dir, out_dir, bpm, key, sr=SR, songs=None):
    """`stems_dir/<track>/{drums,bass,other}.wav` -> `out_dir/<track>-<stem>.wav` (15 s each) plus
    analysis.json (accepted tracks and their source window) and rejected.json (track + reason).

    The loop comes from the loudest window of the whole song (see `choose_window`). Optional per-track overrides in
    `songs` (default: songs.json next to the stems folder): `bar_offset_beats` (0-3) and `window_start_bar`.
    """
    if bpm % 16:
        raise ValueError(f'bpm {bpm} must be a multiple of 16')
    stems_dir, out_dir = Path(stems_dir), Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    songs_path = Path(songs) if songs else stems_dir.parent / 'songs.json'
    song_meta = json.loads(songs_path.read_text(encoding='utf-8')) if songs_path.exists() else {}
    want_key = normalize_key(key)
    bars = bpm // 16
    tracks, rejected = {}, []
    for tdir in sorted(p for p in stems_dir.iterdir() if p.is_dir()):
        tid = tdir.name
        if not all((tdir / f'{s}.wav').exists() for s in STEMS):
            rejected.append({'track': tid, 'reason': f'stems missing in {tdir} (need drums.wav, bass.wav, other.wav)'})
            continue
        overrides = _check_overrides(tid, song_meta.get(tid) or {})
        audio = {s: _load(tdir / f'{s}.wav', sr) for s in STEMS}
        quiet = {s: _lufs(audio[s], sr) for s in STEMS}
        too_quiet = [f'{s} {quiet[s]:.1f} LUFS' for s in STEMS if quiet[s] < SILENT_LUFS]
        if too_quiet:
            rejected.append({'track': tid, 'reason': f'silent_or_bleed_only: {", ".join(too_quiet)} (limit {SILENT_LUFS:.0f} LUFS, never normalised up)'})
            continue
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
        bar_s = 4 * 60.0 / src_bpm
        phase = (find_bar_start(audio['drums'], sr, src_bpm) + overrides.get('bar_offset_beats', 0) * bar_s / 4) % bar_s
        try:
            k, start = choose_window(audio, sr, src_bpm, bars, phase, overrides.get('window_start_bar'))
        except ValueError as e:
            raise ValueError(f'{tid}: {e}') from e
        if k is None:
            rejected.append({'track': tid, 'source_bpm': round(src_bpm, 2),
                             'reason': f'silent_or_bleed_only: drums are below {SILENT_LUFS:.0f} LUFS in every {bars}-bar window'})
            continue
        loops = {s: make_loop(audio[s], sr, src_bpm, bpm, start) for s in STEMS}
        low = [f'{s} {_lufs(loops[s], sr):.1f} LUFS' for s in STEMS if _lufs(loops[s], sr) < SILENT_LUFS]
        if low:
            rejected.append({'track': tid, 'source_bpm': round(src_bpm, 2),
                             'reason': f'silent_or_bleed_only: chosen window has {", ".join(low)} (limit {SILENT_LUFS:.0f} LUFS)'})
            continue
        for s in STEMS:
            sf.write(out_dir / f'{tid}-{s}.wav', loops[s].T, sr, subtype='FLOAT')
        tracks[tid] = {'source_bpm': round(src_bpm, 3), 'key': got_key, 'bar_phase_s': round(phase, 4),
                       'window_start_bar': k, 'bar_start_s': round(start, 4), 'bars': bars, 'stretch_ratio': round(ratio, 5),
                       'overrides': overrides}
    (out_dir / 'analysis.json').write_text(json.dumps({'target_bpm': bpm, 'key': key, 'tracks': tracks}, indent=2) + '\n')
    (out_dir / 'rejected.json').write_text(json.dumps(rejected, indent=2) + '\n')
    return {'accepted': sorted(tracks), 'rejected': rejected}


def main(argv=None):
    ap = argparse.ArgumentParser(description='Check tempo/key of separated songs and cut 15-second candidates.')
    ap.add_argument('--stems', required=True, help='assets-src/<genre>/stems')
    ap.add_argument('--out', required=True, help='assets-src/<genre>/candidates')
    ap.add_argument('--bpm', type=int, required=True, help='target tempo (multiple of 16)')
    ap.add_argument('--key', required=True, help='target key, e.g. Gm or C')
    ap.add_argument('--songs', default=None, help='songs.json with optional bar_offset_beats / window_start_bar per track (default: next to the stems folder)')
    a = ap.parse_args(argv)
    r = make_candidates(a.stems, a.out, a.bpm, a.key, songs=a.songs)
    print(f'accepted: {", ".join(r["accepted"]) or "none"}')
    for x in r['rejected']:
        print(f'rejected {x["track"]}: {x["reason"]}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
