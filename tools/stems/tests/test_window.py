"""Window choice, overrides and silent-stem rejection in the candidates step (synthetic songs only)."""
import json

import numpy as np
import pytest
import soundfile as sf

import synth
from stems.candidates import make_candidates

SR = synth.SR
BPM = 128                      # 8 bars = 15 s
BAR = 4 * 60 / BPM             # 1.875 s
BEAT = 60 / BPM
OFFSET = 0.37                  # first bar starts here
SECONDS = 40                   # 21 bars from OFFSET


def _write_song(root, tid, gain_fn, drums_gain=1.0):
    d, b, o = synth.song_stems(BPM, 'G', True, SECONDS, offset=OFFSET)
    t = np.arange(d.shape[1]) / SR
    g = gain_fn(t)
    (root / 'stems' / tid).mkdir(parents=True, exist_ok=True)
    for name, a, extra in (('drums', d, drums_gain), ('bass', b, 1.0), ('other', o, 1.0)):
        sf.write(root / 'stems' / tid / f'{name}.wav', (a * g * extra).T, SR, subtype='FLOAT')


def _loud_middle(t):
    """Quiet everywhere except bars 10..17 (counted from OFFSET): that is the only loud 8-bar window."""
    loud = (t >= OFFSET + 10 * BAR) & (t < OFFSET + 18 * BAR)
    return np.where(loud, 1.0, 0.2)


@pytest.fixture(scope='module')
def root(tmp_path_factory):
    r = tmp_path_factory.mktemp('win')
    _write_song(r, 'loud', _loud_middle)
    _write_song(r, 'silent', lambda t: np.ones_like(t), drums_gain=0.0)
    return r


def _run(root, out, songs=None):
    (root / 'songs.json').write_text(json.dumps(songs or {}))
    res = make_candidates(root / 'stems', root / out, bpm=BPM, key='Gm')
    return res, json.loads((root / out / 'analysis.json').read_text())['tracks']


def test_loud_middle_is_chosen_over_the_quiet_start(root):
    res, tracks = _run(root, 'c1')
    assert 'loud' in res['accepted']
    t = tracks['loud']
    assert t['window_start_bar'] == 10
    assert t['bar_start_s'] == pytest.approx(OFFSET + 10 * BAR, abs=0.05)
    assert t['bars'] == 8


def test_override_window_and_bar_offset(root):
    _, tracks = _run(root, 'c2', {'loud': {'window_start_bar': 4}})
    assert tracks['loud']['window_start_bar'] == 4
    assert tracks['loud']['bar_start_s'] == pytest.approx(OFFSET + 4 * BAR, abs=0.05)
    _, tracks = _run(root, 'c3', {'loud': {'bar_offset_beats': 2, 'window_start_bar': 4}})
    assert tracks['loud']['bar_start_s'] == pytest.approx(OFFSET + 2 * BEAT + 4 * BAR, abs=0.05)
    assert tracks['loud']['overrides'] == {'bar_offset_beats': 2, 'window_start_bar': 4}
    _, tracks = _run(root, 'c4', {'loud': {'bar_offset_beats': 1}})  # only shifts the grid; the loud window moves with it
    assert tracks['loud']['bar_start_s'] % BAR == pytest.approx((OFFSET + BEAT) % BAR, abs=0.05)


@pytest.mark.parametrize('bad', [{'bar_offset_beats': 4}, {'bar_offset_beats': -1}, {'window_start_bar': 30}, {'window_start_bar': -1}])
def test_bad_overrides_are_refused(root, bad):
    with pytest.raises(ValueError, match='loud'):
        _run(root, 'c5', {'loud': bad})


def test_silent_drums_stem_is_rejected_not_normalised_up(root):
    res, _ = _run(root, 'c6')
    assert 'silent' not in res['accepted']
    rej = {r['track']: r['reason'] for r in json.loads((root / 'c6' / 'rejected.json').read_text())}
    assert 'silent_or_bleed_only' in rej['silent'] and 'drums' in rej['silent']
    assert not list((root / 'c6').glob('silent-*.wav'))


def test_default_window_avoids_first_and_last_two_bars_on_flat_material(tmp_path):
    _write_song(tmp_path, 'flat', lambda t: np.ones_like(t))
    (tmp_path / 'songs.json').write_text('{}')
    make_candidates(tmp_path / 'stems', tmp_path / 'c', bpm=BPM, key='Gm')
    t = json.loads((tmp_path / 'c' / 'analysis.json').read_text())['tracks']['flat']
    assert 2 <= t['window_start_bar'] <= 21 - 2 - 8   # earliest allowed on a tie
