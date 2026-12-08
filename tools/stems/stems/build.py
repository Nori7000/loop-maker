"""Build step: picks.json + candidates -> MP3 loops, manifest.json and PROVENANCE.json."""
import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

from .candidates import resolve_candidate
from .loudness import measure_lufs, normalize_lufs
from .manifest import PARTS, write_manifest, write_provenance

PREFIX = {'drums': 'd', 'bass': 'b', 'keys': 'k', 'lead': 'l'}
LABELS = 'ABCD'
MAX_BYTES = 350 * 1024
MAX_VARIANTS = 4
PEAK_LIMIT = 0.97
TARGET_LUFS = -18.0
SILENT_LUFS = -40.0
SONG_FIELDS = ('song_id', 'model', 'generation_date', 'plan', 'prompt')
REQUIRED_SONG_FIELDS = ('song_id', 'model', 'generation_date', 'plan')
ALLOWED_SOURCES = ('ace',)  # placeholder loops come only from tools/placeholder-loops.mjs
REPO_ROOT = Path(__file__).resolve().parents[3]


class BuildError(Exception):
    pass


def check_ace_gate(out, source, confirmed, repo_root=REPO_ROOT):
    """ACE-derived audio may only be written under public/ with --i-confirm-terms AND the gate file."""
    if source != 'ace':
        return
    public = (Path(repo_root) / 'public').resolve()
    out = Path(out).resolve()
    if out != public and public not in out.parents:
        return
    if not confirmed:
        raise BuildError('source "ace" under public/ needs --i-confirm-terms (you confirm the ACE Music terms allow redistribution)')
    gate = Path(repo_root) / 'docs' / 'gates' / 'ace-redistribution-confirmed.md'
    if not gate.exists() or not gate.read_text(encoding='utf-8').strip():
        raise BuildError(f'source "ace" under public/ needs a non-empty {gate.relative_to(repo_root)} '
                         '(create it only after ACE Music confirmed in writing that redistribution is allowed)')


def check_provenance(tracks, song_meta):
    """Every used track needs song_id, model, generation_date and plan (spec 2.1). Models other than ACE-Step
    on a free plan are personal / non-commercial only, so they must not be built."""
    for tid in tracks:
        m = song_meta.get(tid) or {}
        for f in REQUIRED_SONG_FIELDS:
            if m.get(f) in (None, ''):
                raise BuildError(f'songs.json: track {tid} has no "{f}" (required for --source ace; record it from the ACE Music song page)')
        model, plan = str(m['model']), str(m['plan'])
        if not model.strip().lower().startswith('ace-step') and plan.strip().lower() == 'free':
            raise BuildError(f'songs.json: track {tid} was made with model "{model}" on a free plan: that output is personal / '
                             'non-commercial only (spec 2.1, terms 4.3). Only ACE-Step output, or a model used under a paid plan, may be built')


def finalize_loop(y, sr):
    """Normalise to -18 LUFS, but never let the peak pass 0.97 (the MP3 would clip). Returns (audio, measured LUFS)."""
    loud = measure_lufs(y, sr)
    if loud < SILENT_LUFS:
        raise ValueError(f'measured {loud:.1f} LUFS, below the {SILENT_LUFS:.0f} LUFS floor: silence or bleed, not normalised up')
    out, _ = normalize_lufs(y, sr, TARGET_LUFS)
    peak = float(np.abs(out).max())
    if peak > PEAK_LIMIT:
        out = out * (PEAK_LIMIT / peak)
    return out, measure_lufs(out, sr)


def encode_mp3(y, sr, dest):
    ffmpeg = shutil.which('ffmpeg')
    if not ffmpeg:
        raise BuildError('ffmpeg was not found on PATH. Install it (https://ffmpeg.org/download.html, or `winget install ffmpeg`) and open a new terminal.')
    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / 'in.wav'
        sf.write(wav, y.T, sr, subtype='FLOAT')
        r = subprocess.run([ffmpeg, '-y', '-loglevel', 'error', '-i', str(wav), '-codec:a', 'libmp3lame', '-b:a', '128k',
                            '-ar', str(sr), str(dest)], capture_output=True, text=True)
    if r.returncode != 0:
        raise BuildError(f'ffmpeg failed for {dest.name}: {r.stderr.strip()}')
    if dest.stat().st_size > MAX_BYTES:
        raise BuildError(f'{dest.name} is {dest.stat().st_size // 1024} KB, over the {MAX_BYTES // 1024} KB limit')


def build(genre, bpm, key, source, candidates, picks, out, songs=None, confirm_terms=False, repo_root=REPO_ROOT):
    """Returns {'manifest': Path, 'provenance': Path, 'warnings': [str]}."""
    if source not in ALLOWED_SOURCES:
        raise BuildError(f'--source must be "ace" (got {source!r}); placeholder loops come only from tools/placeholder-loops.mjs')
    candidates, out = Path(candidates), Path(out)
    check_ace_gate(out, source, confirm_terms, repo_root)
    if not shutil.which('ffmpeg'):
        encode_mp3(np.zeros((1, 1)), 44100, out / 'x.mp3')  # raises the "ffmpeg not found" message
    try:
        analysis = json.loads((candidates / 'analysis.json').read_text())
        picks_data = json.loads(Path(picks).read_text())
    except FileNotFoundError as e:
        raise BuildError(f'{e.filename} not found (run the candidates step first / write picks.json)') from e
    if analysis.get('target_bpm') != bpm:
        raise BuildError(f'candidates were made for {analysis.get("target_bpm")} BPM, not {bpm}')
    rejected = {r['track']: r['reason'] for r in json.loads((candidates / 'rejected.json').read_text())} \
        if (candidates / 'rejected.json').exists() else {}
    accepted = analysis['tracks']
    song_meta = {}
    songs_path = Path(songs) if songs else candidates.parent / 'songs.json'
    if songs_path.exists():
        song_meta = json.loads(songs_path.read_text(encoding='utf-8'))

    # validate every pick before writing anything
    for part in PARTS:
        ids = picks_data.get(part)
        if not isinstance(ids, list) or not 1 <= len(ids) <= MAX_VARIANTS:
            raise BuildError(f'picks.json: "{part}" needs 1 to {MAX_VARIANTS} tracks (got {ids!r})')
        for tid in ids:
            if tid in rejected:
                raise BuildError(f'picks.json: {tid} was rejected ({rejected[tid]})')
            if tid not in accepted:
                raise BuildError(f'picks.json: unknown track {tid} for "{part}" (accepted: {", ".join(sorted(accepted))})')
            if resolve_candidate(candidates, tid, part) is None:
                raise BuildError(f'picks.json: no candidate file for {tid}-{part}.wav in {candidates}')

    used = sorted({t for p in PARTS for t in picks_data[p]})
    check_provenance(used, song_meta)
    warnings = []
    for tid in used:
        missing = [f for f in SONG_FIELDS if song_meta.get(tid, {}).get(f) in (None, '')]
        if missing:
            warnings.append(f'{tid}: songs.json has no {", ".join(missing)} (written as null in PROVENANCE.json)')

    out.mkdir(parents=True, exist_ok=True)
    parts, entries = {}, []
    for part in PARTS:
        parts[part] = []
        for i, tid in enumerate(picks_data[part], start=1):
            cand_file = resolve_candidate(candidates, tid, part)
            data, sr = sf.read(cand_file, always_2d=True)
            try:
                y, lufs = finalize_loop(data.T, sr)
            except ValueError as e:
                raise BuildError(f'{cand_file.name} is silent ({e}); pick another track for "{part}"') from e
            fname = f'{part}-{i}.mp3'
            encode_mp3(y, sr, out / fname)
            vid = f'{PREFIX[part]}{i}'
            parts[part].append({'id': vid, 'file': fname, 'label': {'ja': LABELS[i - 1], 'en': LABELS[i - 1]}, 'lufs': round(lufs, 2)})
            a, m = accepted[tid], song_meta.get(tid, {})
            entries.append({'file': fname, 'part': part, 'variant': vid, 'source': source, 'track': tid,
                            'song_id': m.get('song_id'), 'model': m.get('model'), 'generation_date': m.get('generation_date'),
                            'plan_at_generation': m.get('plan'), 'prompt': m.get('prompt'),
                            'source_window': {'start_s': a['bar_start_s'], 'window_start_bar': a.get('window_start_bar'), 'bars': a['bars'], 'stretch_ratio': a['stretch_ratio']}})
    manifest = write_manifest(out, genre, source, bpm, key, parts, sample_rate=sr)
    provenance = write_provenance(out, entries)
    return {'manifest': manifest, 'provenance': provenance, 'warnings': warnings}


def main(argv=None):
    ap = argparse.ArgumentParser(description='Encode the picked loops and write manifest.json + PROVENANCE.json.')
    ap.add_argument('--genre', required=True)
    ap.add_argument('--bpm', type=int, required=True)
    ap.add_argument('--key', required=True)
    ap.add_argument('--source', choices=ALLOWED_SOURCES, required=True)
    ap.add_argument('--candidates', required=True)
    ap.add_argument('--picks', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--songs', default=None, help='songs.json (default: next to the candidates folder)')
    ap.add_argument('--i-confirm-terms', action='store_true', dest='confirm_terms')
    a = ap.parse_args(argv)
    try:
        r = build(a.genre, a.bpm, a.key, a.source, a.candidates, a.picks, a.out, a.songs, a.confirm_terms)
    except BuildError as e:
        print(f'error: {e}', file=sys.stderr)
        return 2
    for w in r['warnings']:
        print(f'warning: {w}', file=sys.stderr)
    print(f'wrote {r["manifest"]} and {r["provenance"]}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
