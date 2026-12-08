"""One command from downloaded songs to a built loop set for listening: `python -m stems.auto --genre hiphop`.

Steps: check provenance, separate, candidates, auto-pick, build into assets-src/<genre>/out, write READY.md.
It never publishes: --out under public/ is refused.
"""
import argparse
import json
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

from .build import REQUIRED_SONG_FIELDS, BuildError, build, check_provenance
from .candidates import make_candidates, resolve_candidate
from .manifest import PARTS

REPO_ROOT = Path(__file__).resolve().parents[3]
GENRES_FILE = Path(__file__).resolve().parents[1] / 'genres.json'
SONG_EXTS = ('.wav', '.flac', '.mp3')  # in order of preference: lossless input gives cleaner stems than MP3
STEM_NAMES = ('drums', 'bass', 'other')
MAX_PICKS = 3
MIN_ACCEPTED = 2


class AutoError(Exception):
    pass


def real_separator(song, out_dir):
    from .separate import separate
    return separate(song, out_dir)


def load_genre(genre):
    genres = json.loads(GENRES_FILE.read_text(encoding='utf-8'))
    if genre not in genres:
        raise AutoError(f'unknown genre {genre!r} (known: {", ".join(genres)}); pass --bpm and --key or add it to tools/stems/genres.json')
    return genres[genre]


def check_not_public(out, repo_root=REPO_ROOT):
    public = (Path(repo_root) / 'public').resolve()
    out = Path(out).resolve()
    if out == public or public in out.parents:
        raise AutoError(f'refusing --out {out}: stems.auto never publishes. Build into assets-src/ and publish by hand after the gate (see docs/stems-runbook.md)')


def song_path(genre_dir, tid):
    """The file for song `tid`: wav, else flac, else mp3 (lossless first)."""
    for ext in SONG_EXTS:
        p = Path(genre_dir) / 'songs' / f'{tid}{ext}'
        if p.exists():
            return p
    raise AutoError(f'no song file for {tid} in {Path(genre_dir) / "songs"}')


def check_inputs(genre_dir):
    """Songs and complete provenance, checked before any separation work. Returns (song ids, songs.json data)."""
    songs = sorted({p.stem for p in (genre_dir / 'songs').glob('*') if p.suffix.lower() in SONG_EXTS}) if (genre_dir / 'songs').is_dir() else []
    if not songs:
        raise AutoError(f'no songs in {genre_dir / "songs"}: download the generated songs there as t1.wav, t2.wav, ... '
                        '(wav, flac or mp3; lossless is better: use the format "wav", or the flac ACE Music returns when there is no wav)')
    sj = genre_dir / 'songs.json'
    if not sj.exists():
        raise AutoError(f'{sj} not found: record song_id, model, generation_date and plan for every song (see docs/stems-runbook.md)')
    meta = json.loads(sj.read_text(encoding='utf-8'))
    problems = []
    for tid in songs:
        m = meta.get(tid) or {}
        missing = [f for f in REQUIRED_SONG_FIELDS if m.get(f) in (None, '')]
        if missing:
            problems.append(f'{tid}: missing {", ".join(missing)}')
            continue
        try:
            check_provenance([tid], meta)
        except BuildError as e:
            problems.append(str(e))
    if problems:
        raise AutoError('songs.json is incomplete (nothing was separated):\n  ' + '\n  '.join(problems))
    return songs, meta


def _brightness(path):
    """Spectral centroid in Hz of a candidate file (deterministic diversity signal)."""
    y, sr = sf.read(path, always_2d=True)
    y = y.mean(axis=1)
    spec = np.abs(np.fft.rfft(y))
    freqs = np.fft.rfftfreq(len(y), 1 / sr)
    total = spec.sum()
    return float((freqs * spec).sum() / total) if total > 0 else 0.0


def _spread(items, k=MAX_PICKS):
    """Up to k items evenly spaced across the list (first and last included)."""
    if len(items) <= k:
        return list(items)
    return [items[round(i * (len(items) - 1) / (k - 1))] for i in range(k)]


def choose_picks(candidates, accepted):
    """Deterministic picks: up to 3 tracks per part from the accepted tracks, as different as possible.

    Per part the tracks are ordered by the brightness (spectral centroid) of that part's candidate loop (ties: track id) and
    3 are taken evenly spaced across that order (darkest, middle, brightest). Keys and lead share the `other` stem, so the
    brightness order is dealt alternately (1st, 3rd, ... to keys; 2nd, 4th, ... to lead): the two never share a track.
    """
    accepted = sorted(accepted)
    if len(accepted) < MIN_ACCEPTED:
        raise AutoError(f'not enough usable songs: {len(accepted)} accepted, need at least {MIN_ACCEPTED}. Generate more songs and run again '
                        f'(accepted: {", ".join(accepted) or "none"})')
    cand = Path(candidates)

    def order(part):
        path = {t: resolve_candidate(cand, t, part) for t in accepted}
        return sorted(accepted, key=lambda t: (_brightness(path[t]), t))

    picks = {'drums': _spread(order('drums')), 'bass': _spread(order('bass'))}
    other = order('keys')
    picks['keys'] = _spread(other[0::2])
    picks['lead'] = _spread(other[1::2])
    return picks


def write_ready(genre, genre_dir, out, bpm, key, songs, result, picks, manifest, warnings):
    rejected = result['rejected']
    lines = [f'# {genre}: loops are ready to listen to', '',
             f'- target: {bpm} BPM, {bpm // 16} bars, key {key}',
             f'- songs: {len(songs)}, accepted: {len(result["accepted"])} ({", ".join(result["accepted"])}), rejected: {len(rejected)}']
    for r in rejected:
        lines.append(f'  - {r["track"]}: {r["reason"]}')
    lines += ['', '## Picks', '', '| part | tracks | loudness (LUFS) |', '| --- | --- | --- |']
    for part in PARTS:
        lufs = ', '.join(f'{v["lufs"]}' for v in manifest['parts'][part])
        lines.append(f'| {part} | {", ".join(picks[part])} | {lufs} |')
    lines += ['', '## Warnings', ''] + ([f'- {w}' for w in warnings] or ['- none'])
    default_out = genre_dir / 'out'
    out_rel = f'assets-src/{genre}/out' if Path(out).resolve() == default_out.resolve() else Path(out).as_posix()
    lines += ['', f'PREVIEW: node tools/local-preview.mjs --genre {genre} --loops {out_rel}  then open http://localhost:8080/?loops={genre}', '']
    text = '\n'.join(lines)
    (genre_dir / 'READY.md').write_text(text, encoding='utf-8')
    return text


def ensure_stems(song, target, separator):
    """Separate `song` into `target` unless current stems are already there. Returns True when it separated."""
    from .separate import mark_separated, stems_current
    if stems_current(target):
        return False
    print(f'separating {Path(song).stem} ...', file=sys.stderr)
    target.mkdir(parents=True, exist_ok=True)
    separator(song, target)
    mark_separated(target)
    return True


def run(genre, bpm, key, assets, out=None, repick=False, separator=real_separator, repo_root=REPO_ROOT):
    genre_dir = Path(assets) / genre
    out = Path(out) if out else genre_dir / 'out'
    check_not_public(out, repo_root)
    songs, _ = check_inputs(genre_dir)

    stems = genre_dir / 'stems'
    for tid in songs:
        ensure_stems(song_path(genre_dir, tid), stems / tid, separator)

    cand_dir = genre_dir / 'candidates'
    result = make_candidates(stems, cand_dir, bpm, key, songs=genre_dir / 'songs.json')
    picks_path = genre_dir / 'picks.json'
    if picks_path.exists() and not repick:
        picks = json.loads(picks_path.read_text(encoding='utf-8'))
    else:
        picks = choose_picks(cand_dir, result['accepted'])
        picks_path.write_text(json.dumps(picks, indent=2) + '\n', encoding='utf-8')
    if len(result['accepted']) < MIN_ACCEPTED:
        raise AutoError(f'not enough usable songs: {len(result["accepted"])} accepted, need at least {MIN_ACCEPTED}. Generate more songs and run again')

    built = build(genre, bpm, key, 'ace', cand_dir, picks_path, out, genre_dir / 'songs.json', repo_root=repo_root)
    manifest = json.loads(Path(built['manifest']).read_text(encoding='utf-8'))
    return write_ready(genre, genre_dir, out, bpm, key, songs, result, picks, manifest, built['warnings'])


def main(argv=None, separator=None):
    ap = argparse.ArgumentParser(description='Songs -> separated stems -> candidates -> auto picks -> built loops for listening.')
    ap.add_argument('--genre', required=True)
    ap.add_argument('--bpm', type=int, default=None, help='default: from genres.json')
    ap.add_argument('--key', default=None, help='default: from genres.json')
    ap.add_argument('--assets', default=str(REPO_ROOT / 'assets-src'), help='assets-src folder (default: <repo>/assets-src)')
    ap.add_argument('--out', default=None, help='default: assets-src/<genre>/out (never under public/)')
    ap.add_argument('--repick', action='store_true', help='overwrite an existing picks.json with new automatic picks')
    a = ap.parse_args(argv)
    try:
        g = load_genre(a.genre) if (a.bpm is None or a.key is None) else {}
        bpm, key = a.bpm or g['bpm'], a.key or g['key']
        text = run(a.genre, bpm, key, a.assets, a.out, a.repick, separator or real_separator)
    except (AutoError, BuildError, ValueError, RuntimeError) as e:
        print(f'error: {e}', file=sys.stderr)
        return 2
    print(text)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
