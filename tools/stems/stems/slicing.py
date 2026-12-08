"""Cutting a loop of exactly 15 seconds out of a separated stem."""
import librosa
import numpy as np

MAX_STRETCH = 0.08
LOOP_SECONDS = 15
SNAP_TOLERANCE = 0.003  # source tempo within 0.3 % of the target: no time-stretch at all
FADE_SECONDS = 0.02


def stretch_ratio(source_bpm, target_bpm):
    """Playback-rate ratio target/source (> 1 speeds up). Raises ValueError beyond +-MAX_STRETCH."""
    if not (source_bpm > 0 and target_bpm > 0):
        raise ValueError('tempo must be positive')
    ratio = target_bpm / source_bpm
    if abs(ratio - 1.0) <= SNAP_TOLERANCE:
        return 1.0
    if abs(ratio - 1.0) > MAX_STRETCH + 1e-9:
        raise ValueError(f'stretch {abs(ratio - 1) * 100:.1f}% exceeds the limit of {MAX_STRETCH * 100:.0f}% '
                         f'({source_bpm:.1f} -> {target_bpm:.1f} BPM)')
    return ratio


def make_loop(stem, sr, source_bpm, target_bpm, bar_start_s, fade_s=FADE_SECONDS):
    """Stretch the stem to the target tempo (skipped within 0.3 %), cut `bars = target_bpm / 16` bars from the
    bar start (= exactly 15 s) and make the end flow into the start with an equal-power crossfade.

    The loop is seg[:n] where seg = stem[start:start + n + f]; its first f samples are replaced by
    seg[:f]*sin + seg[n:n + f]*cos (fade-in of the head, fade-out of the material that continues after the cut).
    loop[0] is then the sample right after loop[-1] in the source, so the wrap is as smooth as the source itself and
    no level is added. `fade_s=0` is a hard cut. `stem` is (ch, n); returns (ch, round(15 * sr)).
    """
    if target_bpm <= 0 or target_bpm % 16 != 0:
        raise ValueError(f'target bpm {target_bpm} must be a multiple of 16')
    stem = np.asarray(stem, dtype=np.float32)
    if stem.ndim == 1:
        stem = stem[None, :]
    ratio = stretch_ratio(source_bpm, target_bpm)
    if ratio != 1.0:
        stem = np.stack([librosa.effects.time_stretch(ch, rate=ratio) for ch in stem])
    start = int(round(bar_start_s / ratio * sr))
    if start < 0 or start >= stem.shape[1]:
        raise ValueError(f'bar start {bar_start_s:.2f}s is outside the stem')
    n = int(round(LOOP_SECONDS * sr))
    f = int(round(fade_s * sr))
    seg = stem[:, start:start + n + f]
    if seg.shape[1] < n + f:
        seg = np.pad(seg, ((0, 0), (0, n + f - seg.shape[1])))
    loop = seg[:, :n].copy()
    if f:
        theta = (np.arange(f) + 0.5) / f * (np.pi / 2)
        loop[:, :f] = seg[:, :f] * np.sin(theta, dtype=np.float32) + seg[:, n:n + f] * np.cos(theta, dtype=np.float32)
    return loop
