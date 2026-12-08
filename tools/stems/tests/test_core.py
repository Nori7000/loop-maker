import numpy as np
import pytest

import synth
from stems.analyze import estimate_key, estimate_tempo, find_bar_start
from stems.loudness import measure_lufs, normalize_lufs
from stems.slicing import MAX_STRETCH, make_loop, stretch_ratio

SR = synth.SR


def test_click_track_tempo_96_within_1_5_percent():
    y = synth.click_track(96, 30)
    bpm = estimate_tempo(y, SR)
    assert abs(bpm - 96) / 96 < 0.015, bpm


def test_drum_pattern_tempo_within_1_5_percent():
    y = synth.drum_track(96, 30)
    assert abs(estimate_tempo(y, SR) - 96) / 96 < 0.015


def test_bar_start_found_within_20ms_with_late_start():
    bpm = 96
    drums = synth.drum_track(bpm, 30, offset=0.37)
    start = find_bar_start(drums, SR, bpm)
    bar = 4 * 60 / bpm
    err = abs(((start - 0.37) + bar / 2) % bar - bar / 2)  # distance on the circle of one bar
    assert err < 0.020, (start, err)
    assert 0 <= start < bar


def test_key_g_minor_progression():
    y = synth.chord_progression('G', True, 24)
    assert estimate_key(y, SR) == 'Gm'


def test_key_c_major_progression():
    y = synth.chord_progression('C', False, 24)
    assert estimate_key(y, SR) == 'C'


def test_stretch_ratio_limits():
    assert stretch_ratio(100, 96) == pytest.approx(0.96)
    assert MAX_STRETCH == 0.08
    with pytest.raises(ValueError):
        stretch_ratio(120, 96)
    with pytest.raises(ValueError):
        stretch_ratio(0, 96)
    assert stretch_ratio(96 / 1.08, 96) == pytest.approx(1.08)  # boundary is allowed


@pytest.mark.parametrize('target,source', [(64, 66.0), (96, 100.0), (128, 124.0)])
def test_make_loop_is_exactly_15_seconds(target, source):
    n = int(24 * SR)
    stem = np.random.default_rng(1).standard_normal((2, n)) * 0.1
    loop = make_loop(stem, SR, source, target, bar_start_s=0.37)
    assert loop.shape == (2, 15 * SR)


def test_make_loop_pads_a_short_stem_and_keeps_mono_shape():
    stem = np.random.default_rng(2).standard_normal((1, 10 * SR)) * 0.1
    loop = make_loop(stem, SR, 96.0, 96, bar_start_s=1.0)
    assert loop.shape == (1, 15 * SR)


def test_make_loop_rejects_bad_input():
    stem = np.zeros((2, 20 * SR))
    with pytest.raises(ValueError):
        make_loop(stem, SR, 120.0, 96, 0.0)           # beyond +-8 %
    with pytest.raises(ValueError):
        make_loop(stem, SR, 96.0, 100, 0.0)           # target not a multiple of 16
    with pytest.raises(ValueError):
        make_loop(stem, SR, 96.0, 96, 30.0)           # bar start past the end


def _ringing_stem(sr, source_bpm, target_bpm, periods=4):
    """A 440 Hz note struck 0.1 s before every loop boundary, ringing across it (tau 0.3 s)."""
    rate = target_bpm / source_bpm
    period = 15.0 * rate  # one loop in source seconds
    n = int((periods * period + 2) * sr)
    y = np.zeros(n)
    t = np.arange(int(1.5 * sr)) / sr
    note = np.sin(2 * np.pi * 440 * t) * np.exp(-t / 0.3)
    for k in range(1, periods + 1):  # nothing rings before the first bar start, like an isolated loop
        i = int((k * period - 0.1) * sr)
        seg = note[: n - i]
        y[i:i + len(seg)] += seg
    return y[None, :], period


def _rms(x):
    return float(np.sqrt(np.mean(np.square(x))))


def test_fold_makes_the_seam_continuous():
    sr = 22050
    stem, period = _ringing_stem(sr, 100.0, 96)
    w = int(0.01 * sr)
    folded = make_loop(stem, sr, 100.0, 96, bar_start_s=0.0)[0]
    bare = make_loop(stem, sr, 100.0, 96, bar_start_s=0.0, tail_s=0.0)[0]
    last = _rms(folded[-w:])
    assert last > 0.05
    assert abs(_rms(folded[:w]) - last) / last < 0.25          # the ring-out continues into the start
    assert abs(_rms(bare[:w]) - _rms(bare[-w:])) / last > 0.5  # without the fold there is a hole


def test_normalize_lufs_hits_target_and_reports_gain():
    rng = np.random.default_rng(3)
    y = np.stack([rng.standard_normal(5 * SR), rng.standard_normal(5 * SR)]) * 0.05
    before = measure_lufs(y, SR)
    out, gain = normalize_lufs(y, SR, -18.0)
    assert abs(measure_lufs(out, SR) - (-18.0)) < 0.5
    assert gain == pytest.approx(-18.0 - before, abs=0.01)
    assert out.shape == y.shape


def test_normalize_lufs_rejects_silence():
    with pytest.raises(ValueError):
        normalize_lufs(np.zeros((2, 3 * SR)), SR)
