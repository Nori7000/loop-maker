"""Stem separation with Demucs (htdemucs). Heavy: torch and demucs are imported only when called."""
import argparse
from pathlib import Path

MODEL = 'htdemucs'
KEEP = ('drums', 'bass', 'other')  # vocals are separated but never written


def separate(path_in, out_dir, device=None):
    """Split a song into drums / bass / other WAVs in `out_dir`. Returns {name: Path}."""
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
    model = get_model(MODEL)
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
    result = {}
    for name, stem in zip(model.sources, out):
        if name in KEEP:
            p = out_dir / f'{name}.wav'
            sf.write(p, stem.cpu().numpy().T, sr, subtype='FLOAT')
            result[name] = p
    return result


def main(argv=None):
    ap = argparse.ArgumentParser(description='Separate every song in a folder into drums/bass/other stems.')
    ap.add_argument('--songs', required=True, help='folder with the downloaded MP3s (assets-src/<genre>/songs)')
    ap.add_argument('--out', required=True, help='stems folder (assets-src/<genre>/stems); one sub-folder per song')
    ap.add_argument('--device', default=None, help='cuda or cpu (default: cuda if available)')
    a = ap.parse_args(argv)
    for song in sorted(Path(a.songs).glob('*')):
        if song.suffix.lower() not in ('.mp3', '.wav', '.flac', '.m4a'):
            continue
        target = Path(a.out) / song.stem
        if all((target / f'{n}.wav').exists() for n in KEEP):
            print(f'skip {song.name} (already separated)')
            continue
        print(f'separating {song.name} ...')
        separate(song, target, a.device)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
