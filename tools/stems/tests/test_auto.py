import json
import subprocess
from pathlib import Path

import pytest
import soundfile as sf

import synth
from stems import auto
from stems.auto import choose_picks

REPO = Path(__file__).resolve().parents[3]
GENRES = json.loads((REPO / 'tools' / 'stems' / 'genres.json').read_text())
PREVIEW = 'PREVIEW: node tools/local-preview.mjs --genre lofi --loops assets-src/lofi/out  then open http://localhost:8080/?loops=lofi'

# lofi = 64 BPM, Am
SONGS = {'t1': (64.0, 'A', True), 't2': (66.0, 'A', True), 't3': (62.0, 'A', True),
         't4': (80.0, 'A', True),    # tempo rejected
         't5': (64.0, 'F#', True)}   # key rejected
META = {'song_id': 'ace-1', 'model': 'ace-step-v1.5', 'generation_date': '2026-12-08', 'plan': 'free', 'prompt': 'lofi, 64 bpm, A minor'}


class FakeSeparator:
    def __init__(self, params=SONGS):
        self.calls = []
        self.params = params

    def __call__(self, song, out_dir):
        song, out_dir = Path(song), Path(out_dir)
        self.calls.append(song.stem)
        bpm, root, minor = self.params[song.stem]
        d, b, o = synth.song_stems(bpm, root, minor, 24)
        out_dir.mkdir(parents=True, exist_ok=True)
        for name, a in (('drums', d), ('bass', b), ('other', o)):
            sf.write(out_dir / f'{name}.wav', a.T, synth.SR, subtype='FLOAT')


def make_assets(tmp_path, ids, meta=None):
    g = tmp_path / 'assets-src' / 'lofi'
    (g / 'songs').mkdir(parents=True)
    for t in ids:
        (g / 'songs' / f'{t}.mp3').write_bytes(b'not really audio')
    (g / 'songs.json').write_text(json.dumps({t: (meta or META) for t in ids}))
    return g


def run(tmp_path, args=(), sep=None, params=SONGS):
    sep = sep or FakeSeparator(params)
    code = auto.main(['--genre', 'lofi', '--assets', str(tmp_path / 'assets-src'), *args], separator=sep)
    return code, sep


def node_validate(manifest_path):
    code = ("import {validateManifest} from './public/src/loops/manifest.js';"
            "import {readFileSync} from 'node:fs';"
            f"console.log(JSON.stringify(validateManifest(JSON.parse(readFileSync({json.dumps(str(manifest_path))},'utf8')))));")
    out = subprocess.run(['node', '--input-type=module', '-e', code], cwd=REPO, capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@pytest.fixture(scope='module')
def full(tmp_path_factory, ):
    tmp = tmp_path_factory.mktemp('auto')
    g = make_assets(tmp, list(SONGS))
    import io, contextlib
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code, sep = run(tmp)
    return tmp, g, code, sep, buf.getvalue()


def test_genres_json_is_consistent():
    assert set(GENRES) == {'hiphop', 'lofi', 'pop', 'edm', 'citypop'}
    for name, g in GENRES.items():
        assert g['bpm'] % 16 == 0 and g['bars'] == g['bpm'] / 16, name
        assert len(g['styles']) == 6, name
        for s in g['styles']:
            assert s.endswith('instrumental, no vocals') and str(g['bpm']) in s and g['key'] in s, (name, s)
    assert (GENRES['hiphop']['bpm'], GENRES['hiphop']['key']) == (96, 'Gm')
    assert (GENRES['lofi']['bpm'], GENRES['lofi']['key']) == (64, 'Am')


def test_full_pipeline(full):
    tmp, g, code, sep, stdout = full
    assert code == 0
    assert sorted(sep.calls) == sorted(SONGS)
    picks = json.loads((g / 'picks.json').read_text())
    assert set(picks) == {'drums', 'bass', 'keys', 'lead'}
    out = g / 'out'
    assert node_validate(out / 'manifest.json') == []
    assert (out / 'PROVENANCE.json').exists()
    ready = (g / 'READY.md').read_text()
    assert PREVIEW in ready and PREVIEW in stdout
    # rejected songs listed with reasons
    assert 't4' in ready and 'tempo' in ready and 't5' in ready and 'key' in ready
    for t in ('t1', 't2', 't3'):
        assert t in ready


def test_default_keeps_existing_picks_and_repick_overwrites(full):
    tmp, g, *_ = full
    custom = {'drums': ['t1'], 'bass': ['t2'], 'keys': ['t3'], 'lead': ['t1']}
    (g / 'picks.json').write_text(json.dumps(custom))
    code, sep = run(tmp)
    assert code == 0 and sep.calls == []  # already separated: skipped
    assert json.loads((g / 'picks.json').read_text()) == custom
    assert [v['id'] for v in json.loads((g / 'out' / 'manifest.json').read_text())['parts']['drums']] == ['d1']
    code, _ = run(tmp, ['--repick'])
    assert code == 0
    assert json.loads((g / 'picks.json').read_text()) != custom


def test_fewer_than_two_accepted_exits_2(tmp_path, capsys):
    make_assets(tmp_path, ['t1', 't4', 't5'])
    code, _ = run(tmp_path)
    assert code == 2
    assert 'not enough usable songs' in capsys.readouterr().err


def test_out_under_public_is_refused(tmp_path, capsys):
    make_assets(tmp_path, ['t1', 't2'])
    sep = FakeSeparator()
    code = auto.main(['--genre', 'lofi', '--assets', str(tmp_path / 'assets-src'), '--out', str(REPO / 'public' / 'audio' / 'loops' / 'lofi')], separator=sep)
    assert code == 2 and sep.calls == []
    assert 'public' in capsys.readouterr().err


def test_missing_provenance_stops_before_separation(tmp_path, capsys):
    g = make_assets(tmp_path, ['t1', 't2'])
    (g / 'songs.json').write_text(json.dumps({'t1': META, 't2': {'song_id': 'x', 'model': 'ace-step-v1.5'}}))
    code, sep = run(tmp_path)
    err = capsys.readouterr().err
    assert code == 2 and sep.calls == []
    assert 't2' in err and 'generation_date' in err and 'plan' in err


def test_missing_songs_or_json_exits_2(tmp_path, capsys):
    code, sep = run(tmp_path)
    assert code == 2 and sep.calls == []


def _cands(tmp_path, ids):
    """Candidate folder with distinct brightness per track."""
    import numpy as np
    c = tmp_path / 'cand'
    c.mkdir()
    analysis = {}
    for i, t in enumerate(ids):
        for part in ('drums', 'bass', 'other'):
            y = synth.tone([200 * (i + 1)], 1.0, harmonics=1)
            sf.write(c / f'{t}-{part}.wav', np.stack([y, y]).T, synth.SR)
        analysis[t] = {}
    (c / 'analysis.json').write_text(json.dumps({'target_bpm': 64, 'key': 'Am', 'tracks': analysis}))
    return c


@pytest.mark.parametrize('n', [2, 3, 4, 5, 8])
def test_choose_picks_rules(tmp_path, n):
    ids = [f't{i}' for i in range(1, n + 1)]
    c = _cands(tmp_path, ids)
    p = choose_picks(c, ids)
    assert set(p) == {'drums', 'bass', 'keys', 'lead'}
    for part, lst in p.items():
        assert 1 <= len(lst) <= 3 and len(set(lst)) == len(lst) and set(lst) <= set(ids)
    assert not set(p['keys']) & set(p['lead'])
    assert len(p['drums']) == min(3, n)
    assert choose_picks(c, ids) == p  # deterministic
    if n >= 3:
        assert len(set(p['drums'])) == 3


def test_choose_picks_needs_two(tmp_path):
    c = _cands(tmp_path, ['t1'])
    with pytest.raises(auto.AutoError, match='not enough usable songs'):
        choose_picks(c, ['t1'])


def test_stems_made_before_vocals_were_merged_are_separated_again(tmp_path):
    """Old stems (no marker) have brass/sax pieces missing: auto must redo them, and keep new ones."""
    from stems import auto, separate as sep
    calls = []

    def fake(song, out):
        calls.append(song.name)
        for n in sep.KEEP:
            (out / f'{n}.wav').write_bytes(b'x')
    target = tmp_path / 't1'
    target.mkdir()
    for n in sep.KEEP:
        (target / f'{n}.wav').write_bytes(b'old')
    assert auto.ensure_stems(tmp_path / 't1.mp3', target, fake) is True
    assert calls == ['t1.mp3'], 'stale stems are redone'
    assert auto.ensure_stems(tmp_path / 't1.mp3', target, fake) is False
    assert calls == ['t1.mp3'], 'fresh stems are kept'


def _songs_dir(tmp_path, names):
    g = tmp_path / 'hiphop'
    (g / 'songs').mkdir(parents=True)
    for n in names:
        (g / 'songs' / n).write_bytes(b'x')
    import json
    prov = {'song_id': 'so_1', 'model': 'acemusic-v1', 'generation_date': '2026-12-08', 'plan': 'Creator'}
    (g / 'songs.json').write_text(json.dumps({Path(n).stem: prov for n in names}))
    return g


def test_lossless_songs_are_accepted_and_preferred_over_mp3(tmp_path):
    from stems import auto
    g = _songs_dir(tmp_path, ['t1.flac', 't2.mp3', 't2.wav', 't3.mp3'])
    ids, _ = auto.check_inputs(g)
    assert ids == ['t1', 't2', 't3'], 'one entry per song id, whatever the formats'
    assert auto.song_path(g, 't1').suffix == '.flac'
    assert auto.song_path(g, 't2').suffix == '.wav', 'wav wins over mp3'
    assert auto.song_path(g, 't3').suffix == '.mp3', 'mp3 is still the fallback'


def test_the_no_songs_message_names_the_accepted_formats(tmp_path):
    import pytest
    from stems import auto
    g = tmp_path / 'hiphop'
    (g / 'songs').mkdir(parents=True)
    with pytest.raises(auto.AutoError, match=r'wav.*flac.*mp3'):
        auto.check_inputs(g)
