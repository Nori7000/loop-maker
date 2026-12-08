"""Tempo, bar start and key estimation."""
import librosa
import numpy as np
import scipy.signal

MAJOR = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
MINOR = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])
NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
_FLATS = {'Db': 'C#', 'Eb': 'D#', 'Gb': 'F#', 'Ab': 'G#', 'Bb': 'A#'}


def _mono(y):
    y = np.asarray(y, dtype=np.float32)
    return y.mean(axis=0) if y.ndim == 2 else y


def estimate_tempo(y, sr, start_bpm=120.0):
    """BPM of `y`. A coarse estimate from the onset envelope, refined by fitting the beat grid.

    `start_bpm` is only a prior (the target tempo helps against double/half-time answers).
    """
    y = _mono(y)
    hop = 256
    env = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    coarse = float(np.atleast_1d(librosa.feature.tempo(onset_envelope=env, sr=sr, hop_length=hop, start_bpm=start_bpm))[0])
    _, beats = librosa.beat.beat_track(onset_envelope=env, sr=sr, hop_length=hop, start_bpm=coarse, tightness=200)
    if len(beats) < 8:
        return coarse
    times = librosa.frames_to_time(beats, sr=sr, hop_length=hop)
    idx = np.arange(len(times))
    slope = np.polyfit(idx, times, 1)[0]  # seconds per beat
    refined = 60.0 / slope
    return float(refined) if abs(refined - coarse) / coarse < 0.05 else coarse


def fold_octave(bpm, target):
    """Pick bpm, 2*bpm or bpm/2, whichever is closest to `target` (fixes half/double-time answers)."""
    return min((bpm / 2, bpm, bpm * 2), key=lambda b: abs(b - target))


def find_bar_start(drums, sr, bpm):
    """Seconds (0 <= s < one bar) of the bar start: the beat phase / bar position that carries the most
    low-frequency (kick) onset energy, summed over every bar of the stem."""
    y = _mono(drums).astype(np.float64)
    sos = scipy.signal.butter(4, 150, btype='low', fs=sr, output='sos')
    low = np.abs(scipy.signal.sosfilt(sos, y))
    hop = max(1, int(sr * 0.002))
    n = len(low) // hop
    env = low[: n * hop].reshape(n, hop).max(axis=1)
    env = np.convolve(env, np.hanning(7) / np.hanning(7).sum(), mode='same')
    onset = np.maximum(np.diff(env, prepend=env[0]), 0)  # rising edge = where a kick starts
    fps = sr / hop
    bar = 4 * 60.0 / bpm * fps  # bar length in frames (float)
    positions = np.arange(0, bar, 1.0)
    scores = np.zeros(len(positions))
    n_bars = int((n - 1) // bar)
    for j, p in enumerate(positions):
        idx = np.round(p + np.arange(n_bars) * bar).astype(int)
        idx = idx[idx < n]
        scores[j] = onset[idx].sum()
    # smooth over +-2 frames so a slightly drifting grid still sums coherently, then take the peak
    k = np.ones(5) / 5
    ext = np.concatenate([scores[-2:], scores, scores[:2]])
    smooth = np.convolve(ext, k, mode='valid')
    best = positions[int(np.argmax(smooth))]
    return float(best / fps)


def estimate_key(y, sr):
    """Key as `G`, `Gm`, `F#m` ... (Krumhansl-Schmuckler on the chroma; sharps for black keys)."""
    y = _mono(y)
    chroma = librosa.feature.chroma_cqt(y=y, sr=sr).mean(axis=1)
    best, best_score = None, -np.inf
    for mode, prof in (('', MAJOR), ('m', MINOR)):
        for tonic in range(12):
            score = np.corrcoef(chroma, np.roll(prof, tonic))[0, 1]
            if score > best_score:
                best, best_score = NAMES[tonic] + mode, score
    return best


def normalize_key(key):
    """`Bbm` -> `A#m`: a canonical spelling so keys can be compared."""
    key = key.strip()
    minor = key.endswith('m')
    root = key[:-1] if minor else key
    root = _FLATS.get(root, root)
    if root not in NAMES:
        raise ValueError(f'unknown key {key!r}')
    return root + ('m' if minor else '')
