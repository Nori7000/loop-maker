"""Loudness (LUFS) measurement and normalisation."""
import numpy as np
import pyloudnorm as pyln


def _as_samples_by_channels(y):
    y = np.asarray(y, dtype=np.float64)
    return y[:, None] if y.ndim == 1 else y.T


def measure_lufs(y, sr):
    """Integrated loudness (ITU-R BS.1770) of `y`, shape (n,) or (ch, n). -inf for silence."""
    return float(pyln.Meter(sr).integrated_loudness(_as_samples_by_channels(y)))


def normalize_lufs(y, sr, target=-18.0):
    """Scale `y` to `target` LUFS. Returns (audio, applied gain in dB). Raises ValueError on silence."""
    loud = measure_lufs(y, sr)
    if not np.isfinite(loud):
        raise ValueError('cannot normalise a silent signal')
    gain = target - loud
    return np.asarray(y) * (10.0 ** (gain / 20.0)), float(gain)
