"""manifest.json and PROVENANCE.json writers (the format public/src/loops/manifest.js validates)."""
import json
from pathlib import Path

PARTS = ('drums', 'bass', 'keys', 'lead')
SECONDS = 15


def _dump(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    return path


def write_manifest(out_dir, genre, source, bpm, key, parts, sample_rate=44100):
    """`parts` maps each of drums/bass/keys/lead to a list of {id, file, label: {ja, en}, lufs}."""
    if source not in ('placeholder', 'ace'):
        raise ValueError(f'source must be placeholder or ace, got {source!r}')
    if not isinstance(bpm, int) or bpm <= 0 or bpm % 16:
        raise ValueError(f'bpm {bpm} must be a positive multiple of 16')
    missing = [p for p in PARTS if p not in parts]
    if missing:
        raise ValueError(f'parts missing: {", ".join(missing)}')
    manifest = {'genre': genre, 'source': source, 'bpm': bpm, 'bars': bpm // 16, 'key': key, 'seconds': SECONDS,
                'sampleRate': sample_rate, 'parts': {p: parts[p] for p in PARTS}}
    return _dump(Path(out_dir) / 'manifest.json', manifest)


def write_provenance(out_dir, entries):
    """One entry per loop file: song id, model, generation date, plan, prompt, source window."""
    return _dump(Path(out_dir) / 'PROVENANCE.json', {'schema': 1, 'entries': entries})
