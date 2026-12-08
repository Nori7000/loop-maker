"""Full-mix loops: cut straight from finished songs, no separation (synthetic songs only)."""
import numpy as np
import pytest
import soundfile as sf

import synth
from stems import fullmix

SR = synth.SR
BPM = 128                      # 8 bars = 15 s
BAR = 4 * 60 / BPM
OFFSET = 0.37
SECONDS = 75                   # 39 bars: room for 3 non-overlapping 8-bar windows between the 2-bar edges
N = round(15 * SR)


def song_mix(bpm=BPM, seconds=SECONDS, gain=None, chord_s=2.0):
    d, b, o = synth.song_stems(bpm, 'G', True, seconds, offset=OFFSET)
    if chord_s != 2.0:
        c = synth.chord_progression('G', True, seconds, chord_s=chord_s)
        c = np.pad(c, (0, d.shape[1] - len(c)))
        o = np.stack([c, c * 0.9])
    mix = d + b + o
    if gain is not None:
        mix = mix * gain(np.arange(mix.shape[1]) / SR)
    return mix


def write_song(root, tid, mix, ext='.wav', genre='hiphop'):
    d = root / 'assets-src' / genre / 'songs'
    d.mkdir(parents=True, exist_ok=True)
    p = d / f'{tid}{ext}'
    sf.write(p, mix.T, SR, subtype='FLOAT' if ext == '.wav' else None, format={'.wav': 'WAV', '.flac': 'FLAC'}.get(ext))
    return p


def run(tmp_path, *args, genre='hiphop'):
    return fullmix.main(['--genre', genre, '--bpm', str(BPM), '--key', 'Gm', '--assets', str(tmp_path / 'assets-src'), *args])


def outputs(tmp_path, genre='hiphop'):
    return sorted((tmp_path / 'assets-src' / genre / 'fullmix').glob('*.wav'))


def test_files_are_15s_stereo_44k_16bit(tmp_path):
    write_song(tmp_path, 't1', song_mix())
    assert run(tmp_path) == 0
    files = outputs(tmp_path)
    assert [f.name for f in files] == ['t1-1.wav', 't1-2.wav', 't1-3.wav']
    for f in files:
        info = sf.info(f)
        assert (info.frames, info.channels, info.samplerate, info.subtype) == (N, 2, 44100, 'PCM_16')
        y, _ = sf.read(f)
        assert np.abs(y).max() <= 0.97 + 1e-3
    idx = (tmp_path / 'assets-src' / 'hiphop' / 'fullmix' / 'index.md').read_text()
    assert 't1-1.wav' in idx and 'repeat' in idx and '| file |' in idx


def test_windows_do_not_overlap_and_are_distinct(tmp_path):
    write_song(tmp_path, 't1', song_mix())
    wins = fullmix.make_fullmix('hiphop', BPM, 'Gm', tmp_path / 'assets-src', count=3)['loops']
    starts = sorted(w['window_start_bar'] for w in wins)
    assert len(starts) == 3
    assert all(b - a >= BPM // 16 for a, b in zip(starts, starts[1:]))
    assert starts[0] >= fullmix.EDGE_BARS and starts[-1] + BPM // 16 <= 39 - fullmix.EDGE_BARS


def test_quiet_intro_is_not_chosen(tmp_path):
    intro = 8 * BAR + OFFSET
    write_song(tmp_path, 't1', song_mix(gain=lambda t: np.where(t < intro, 0.002, 1.0)))
    wins = fullmix.make_fullmix('hiphop', BPM, 'Gm', tmp_path / 'assets-src', count=3)['loops']
    assert wins and all(w['window_start_bar'] >= 8 for w in wins)
    assert all(w['lufs'] > -20 for w in wins)


def test_loudest_window_first(tmp_path):
    loud = lambda t: np.where((t >= OFFSET + 20 * BAR) & (t < OFFSET + 28 * BAR), 1.0, 0.3)
    write_song(tmp_path, 't1', song_mix(gain=loud))
    wins = fullmix.make_fullmix('hiphop', BPM, 'Gm', tmp_path / 'assets-src', count=3)['loops']
    assert wins[0]['window_start_bar'] == 20


def test_wrong_tempo_rejected_with_reason(tmp_path, capsys):
    write_song(tmp_path, 'ok', song_mix())
    write_song(tmp_path, 'slow', song_mix(bpm=100, seconds=40))
    assert run(tmp_path, '--count', '1') == 0
    out = capsys.readouterr().out
    assert 'slow' in out and 'rejected' in out and 'limit 8%' in out
    assert [f.name for f in outputs(tmp_path)] == ['ok-1.wav']
    idx = (tmp_path / 'assets-src' / 'hiphop' / 'fullmix' / 'index.md').read_text()
    assert 'slow' in idx and 'limit 8%' in idx


def test_key_is_not_checked(tmp_path):
    d, b, o = synth.song_stems(BPM, 'F#', False, SECONDS, offset=OFFSET)
    write_song(tmp_path, 'k', d + b + o)
    assert run(tmp_path, '--count', '1') == 0


def test_wav_preferred_over_mp3_one_entry_per_id(tmp_path):
    g = tmp_path / 'assets-src' / 'hiphop'
    write_song(tmp_path, 't1', song_mix())
    (g / 'songs' / 't1.mp3').write_bytes(b'not really audio')
    assert fullmix.list_songs(g) == [('t1', g / 'songs' / 't1.wav')]
    assert run(tmp_path, '--count', '1') == 0


def test_refuses_public(tmp_path, capsys):
    write_song(tmp_path, 't1', song_mix())
    pub = fullmix.REPO_ROOT / 'public' / 'x'
    assert fullmix.main(['--genre', 'hiphop', '--bpm', str(BPM), '--key', 'Gm', '--assets', str(tmp_path / 'assets-src'), '--out', str(pub)]) == 2
    assert 'never publishes' in capsys.readouterr().err
    assert not pub.exists()
    assert fullmix.main(['--genre', 'hiphop', '--bpm', str(BPM), '--key', 'Gm', '--assets', str(fullmix.REPO_ROOT / 'public' / 'a')]) == 2


def test_no_songs_exit_2(tmp_path, capsys):
    (tmp_path / 'assets-src' / 'hiphop').mkdir(parents=True)
    assert run(tmp_path) == 2
    assert 'no songs' in capsys.readouterr().err


def test_all_rejected_exit_2(tmp_path, capsys):
    write_song(tmp_path, 'slow', song_mix(bpm=100, seconds=40))
    assert run(tmp_path) == 2
    assert 'no usable song' in capsys.readouterr().err


def test_seam_step_not_larger_than_signal_step(tmp_path):
    write_song(tmp_path, 't1', song_mix(chord_s=BAR))
    assert run(tmp_path, '--count', '2') == 0
    for f in outputs(tmp_path):
        y, _ = sf.read(f)
        y = y.T
        own = np.abs(np.diff(y, axis=1)).max(axis=1)
        wrap_step = np.abs(y[:, 0] - y[:, -1])
        assert (wrap_step <= own * 1.0 + 3 / 32768).all(), (wrap_step, own)
