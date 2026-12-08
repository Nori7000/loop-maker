"""Synthetic audio for the tests: no real songs, no network."""
import numpy as np

SR = 44100
NOTE = {'C': 0, 'C#': 1, 'D': 2, 'D#': 3, 'E': 4, 'F': 5, 'F#': 6, 'G': 7, 'G#': 8, 'A': 9, 'A#': 10, 'B': 11}


def midi_hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def click_track(bpm, seconds, sr=SR):
    y = np.zeros(int(seconds * sr))
    n = int(0.01 * sr)
    t = np.arange(n) / sr
    click = np.sin(2 * np.pi * 1000 * t) * np.exp(-t / 0.003)
    period = 60.0 / bpm
    k = 0
    while k * period < seconds - 0.05:
        i = int(round(k * period * sr))
        y[i:i + n] += click[: len(y) - i][:n]
        k += 1
    return y


def drum_track(bpm, seconds, offset=0.37, sr=SR, seed=0):
    """Kick on beats 1 (loud) and 3, snare on 2 and 4, hats on eighths; the first bar starts at `offset`."""
    rng = np.random.default_rng(seed)
    y = np.zeros(int(seconds * sr))
    beat = 60.0 / bpm
    tk = np.arange(int(0.2 * sr)) / sr
    kick = np.sin(2 * np.pi * np.cumsum(50 + 90 * np.exp(-tk / 0.025)) / sr) * np.exp(-tk / 0.07)
    ts = np.arange(int(0.12 * sr)) / sr
    snare = np.diff(rng.standard_normal(len(ts) + 1)) * np.exp(-ts / 0.04) * 0.5
    th = np.arange(int(0.03 * sr)) / sr
    hat = np.diff(rng.standard_normal(len(th) + 1)) * np.exp(-th / 0.01) * 0.15

    def put(sig, t, amp):
        i = int(round(t * sr))
        if 0 <= i < len(y):
            seg = sig[: len(y) - i] * amp
            y[i:i + len(seg)] += seg

    k = 0
    while offset + k * beat < seconds:
        t = offset + k * beat
        pos = k % 4
        if pos == 0:
            put(kick, t, 1.0)
        elif pos == 2:
            put(kick, t, 0.5)
        else:
            put(snare, t, 1.0)
        put(hat, t, 1.0)
        put(hat, t + beat / 2, 0.7)
        k += 1
    return y


def tone(freqs, seconds, sr=SR, amp=0.2, harmonics=3):
    t = np.arange(int(seconds * sr)) / sr
    y = np.zeros_like(t)
    for f in freqs:
        for h in range(1, harmonics + 1):
            y += np.sin(2 * np.pi * f * h * t) / h
    return amp * y / max(1, len(freqs))


def chord_progression(root, minor, seconds, sr=SR, chord_s=2.0):
    """i - iv - V - i in the key (harmonic minor flavour) or I - IV - V - I in major."""
    r = NOTE[root]
    third = 3 if minor else 4
    degrees = [(0, third), (5, 3 if minor else 4), (7, 4), (0, third)]
    out = []
    t = 0.0
    k = 0
    while t < seconds:
        deg, th = degrees[k % 4]
        base = 48 + r + deg
        out.append(tone([midi_hz(base), midi_hz(base + th), midi_hz(base + 7)], min(chord_s, seconds - t), sr))
        t += chord_s
        k += 1
    return np.concatenate(out)[: int(seconds * sr)]


def bassline(root, bpm, seconds, offset=0.37, sr=SR):
    y = np.zeros(int(seconds * sr))
    beat = 60.0 / bpm
    f = midi_hz(36 + NOTE[root])
    k = 0
    while offset + k * beat < seconds:
        i = int((offset + k * beat) * sr)
        n = int(beat * 0.9 * sr)
        t = np.arange(n) / sr
        seg = 0.3 * np.sin(2 * np.pi * f * t) * np.exp(-t / 0.25)
        seg = seg[: len(y) - i]
        y[i:i + len(seg)] += seg
        k += 1
    return y


def song_stems(bpm, root, minor, seconds, offset=0.37, sr=SR):
    """Return (drums, bass, other) as (2, n) float arrays."""
    d = drum_track(bpm, seconds, offset, sr)
    b = bassline(root, bpm, seconds, offset, sr)
    o = chord_progression(root, minor, seconds, sr)
    st = lambda x: np.stack([x, x * 0.9])
    return st(d), st(b), st(o)
