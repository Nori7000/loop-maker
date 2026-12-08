import json
import numpy as np
import pytest
from stems import separate as sep


def stems(n=1000):
    rng = np.random.default_rng(1)
    return {k: rng.standard_normal((2, n)).astype('float32') * 0.1 for k in ('drums', 'bass', 'other', 'vocals')}


def test_merge_instrumental_adds_the_vocals_stem_into_other():
    s = stems()
    out = sep.merge_instrumental(s)
    assert set(out) == {'drums', 'bass', 'other'}
    np.testing.assert_allclose(out['other'], s['other'] + s['vocals'], atol=1e-6)
    np.testing.assert_array_equal(out['drums'], s['drums'])
    np.testing.assert_array_equal(out['bass'], s['bass'])


def test_merge_instrumental_does_not_change_its_input_and_tolerates_no_vocals():
    s = stems()
    before = s['other'].copy()
    sep.merge_instrumental(s)
    np.testing.assert_array_equal(s['other'], before)
    s.pop('vocals')
    np.testing.assert_array_equal(sep.merge_instrumental(s)['other'], s['other'])


def test_stems_current_needs_the_files_and_the_current_marker(tmp_path):
    d = tmp_path / 't1'
    d.mkdir()
    assert not sep.stems_current(d)
    for n in sep.KEEP:
        (d / f'{n}.wav').write_bytes(b'x')
    assert not sep.stems_current(d), 'stems made before vocals were merged have no marker: they must be redone'
    sep.mark_separated(d)
    assert sep.stems_current(d)
    (d / sep.MARKER).write_text(json.dumps({'version': sep.VERSION - 1}))
    assert not sep.stems_current(d), 'an older version is stale'
    sep.mark_separated(d)
    (d / 'bass.wav').unlink()
    assert not sep.stems_current(d)


def test_main_only_and_model_options_are_parsed(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(sep, 'separate', lambda song, out, device=None, model=None, debug=False: calls.append((song.name, model, debug)))
    songs = tmp_path / 'songs'; songs.mkdir()
    for n in ('t1', 't2', 't4'):
        (songs / f'{n}.mp3').write_bytes(b'x')
    sep.main(['--songs', str(songs), '--out', str(tmp_path / 'o'), '--only', 't4', '--model', 'htdemucs_ft', '--debug'])
    assert calls == [('t4.mp3', 'htdemucs_ft', True)]
