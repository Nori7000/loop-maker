"""Stem separation with Demucs (htdemucs). Heavy: torch and demucs are imported only when called."""
import argparse
import json
from pathlib import Path

MODEL = 'htdemucs'
KEEP = ('drums', 'bass', 'other')
# Version 2: the "vocals" stem is merged into "other". Our songs are instrumentals, and Demucs files trumpets, saxophones and
# lead synths under "vocals" (they sound voice-like): dropping that stem left holes in "other" that sounded garbled.
VERSION = 2
MARKER = 'separation.json'


def merge_instrumental(stems):
    """{drums, bass, other[, vocals]} arrays -> {drums, bass, other + vocals}. The input is not modified."""
    other = stems['other'] + stems['vocals'] if 'vocals' in stems else stems['other'].copy()
    return {'drums': stems['drums'], 'bass': stems['bass'], 'other': other}


def mark_separated(out_dir, model=MODEL):
    (Path(out_dir) / MARKER).write_text(json.dumps({'version': VERSION, 'model': model}))


def stems_current(out_dir):
    """True when all stems exist and were made by the current separation version (older ones must be redone)."""
    d = Path(out_dir)
    if not all((d / f'{n}.wav').exists() for n in KEEP):
        return False
    try:
        return json.loads((d / MARKER).read_text()).get('version') == VERSION
    except (OSError, ValueError):
        return False


def separate(path_in, out_dir, device=None, model=None, debug=False):
    """Split a song into drums / bass / other WAVs in `out_dir` (other includes the vocals stem). Returns {name: Path}.
    debug=True also writes the raw vocals stem as vocals.wav, to hear what Demucs filed there."""
    try:
        import torch
        from demucs.apply import apply_model
        from demucs.pretrained import get_model
    except ImportError as e:  # also raised when the module is blocked
        raise RuntimeError('Demucs is not installed. Run: pip install -r tools/stems/requirements-separate.txt '
                           f'(file requirements-separate.txt; original error: {e})') from e
    import librosa
    import numpy as np
    import soundfile as sf

    path_in, out_dir = Path(path_in), Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    model_name = model or MODEL
    model = get_model(model_name)
    model.eval()
    sr = model.samplerate
    wav, _ = librosa.load(str(path_in), sr=sr, mono=False)  # (ch, n); librosa decodes mp3 via soundfile/audioread
    wav = np.atleast_2d(wav)
    if wav.shape[0] == 1:
        wav = np.repeat(wav, model.audio_channels, axis=0)
    wav = wav[: model.audio_channels]
    device = device or ('cuda' if torch.cuda.is_available() else 'cpu')
    x = torch.from_numpy(wav).float()
    ref = x.mean(0)
    x = (x - ref.mean()) / (ref.std() + 1e-8)
    with torch.no_grad():
        out = apply_model(model, x[None], device=device, split=True, overlap=0.25, progress=True)[0]
    out = out * (ref.std() + 1e-8) + ref.mean()
    arrays = {name: stem.cpu().numpy() for name, stem in zip(model.sources, out)}
    result = {}
    to_write = merge_instrumental(arrays)
    if debug and 'vocals' in arrays:
        to_write['vocals'] = arrays['vocals']
    for name, arr in to_write.items():
        p = out_dir / f'{name}.wav'
        sf.write(p, arr.T, sr, subtype='FLOAT')
        result[name] = p
    mark_separated(out_dir, model_name)
    return result


def main(argv=None):
    ap = argparse.ArgumentParser(description='Separate every song in a folder into drums/bass/other stems.')
    ap.add_argument('--songs', required=True, help='folder with the downloaded MP3s (assets-src/<genre>/songs)')
    ap.add_argument('--out', required=True, help='stems folder (assets-src/<genre>/stems); one sub-folder per song')
    ap.add_argument('--device', default=None, help='cuda or cpu (default: cuda if available)')
    ap.add_argument('--model', default=None, help='Demucs model: htdemucs (default, fast) or htdemucs_ft (better, about 4x slower)')
    ap.add_argument('--only', default=None, help='separate just this song id (file name without extension)')
    ap.add_argument('--debug', action='store_true', help='also write the raw vocals stem (vocals.wav)')
    a = ap.parse_args(argv)
    for song in sorted(Path(a.songs).glob('*')):
        if song.suffix.lower() not in ('.mp3', '.wav', '.flac', '.m4a'):
            continue
        if a.only and song.stem != a.only:
            continue
        target = Path(a.out) / song.stem
        if stems_current(target) and not a.debug:
            print(f'skip {song.name} (already separated)')
            continue
        print(f'separating {song.name} ...')
        separate(song, target, a.device, a.model, a.debug)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
