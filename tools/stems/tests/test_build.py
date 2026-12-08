import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
import soundfile as sf

import synth
from stems.build import BuildError, build, check_ace_gate, finalize_loop
from stems.candidates import make_candidates
from stems.manifest import write_manifest, write_provenance
from stems.preview import make_previews

SR = synth.SR
REPO = Path(__file__).resolve().parents[3]
TARGET_BPM = 64  # 4 bars
TRACKS = {          # id: (source bpm, root, minor)
    't1': (66.0, 'G', True),
    't2': (62.0, 'G', True),
    't3': (80.0, 'G', True),    # 25 % off: rejected for tempo
    't4': (64.0, 'F#', True),   # wrong key: rejected
}


def node_validate(manifest_path):
    code = ("import {validateManifest} from './public/src/loops/manifest.js';"
            "import {readFileSync} from 'node:fs';"
            f"console.log(JSON.stringify(validateManifest(JSON.parse(readFileSync({json.dumps(str(manifest_path))},'utf8')))));")
    out = subprocess.run(['node', '--input-type=module', '-e', code], cwd=REPO, capture_output=True, text=True, check=True)
    return json.loads(out.stdout)


@pytest.fixture(scope='module')
def work(tmp_path_factory):
    root = tmp_path_factory.mktemp('genre')
    stems = root / 'stems'
    for tid, (bpm, rt, minor) in TRACKS.items():
        d, b, o = synth.song_stems(bpm, rt, minor, 24)
        (stems / tid).mkdir(parents=True)
        for name, a in (('drums', d), ('bass', b), ('other', o)):
            sf.write(stems / tid / f'{name}.wav', a.T, SR, subtype='FLOAT')
    result = make_candidates(stems, root / 'candidates', bpm=TARGET_BPM, key='Gm')
    return root, result


def test_candidates_accepts_good_tracks_and_lists_rejected_with_reasons(work):
    root, result = work
    cand = root / 'candidates'
    assert sorted(result['accepted']) == ['t1', 't2']
    rejected = json.loads((cand / 'rejected.json').read_text())
    by = {r['track']: r['reason'] for r in rejected}
    assert set(by) == {'t3', 't4'}
    assert 'tempo' in by['t3'] and '%' in by['t3']
    assert 'key' in by['t4'] and 'F#m' in by['t4'] and 'Gm' in by['t4']
    for tid in ('t3', 't4'):
        assert not list(cand.glob(f'{tid}-*.wav'))
    for tid in ('t1', 't2'):
        for part in ('drums', 'bass', 'other'):
            data, sr = sf.read(cand / f'{tid}-{part}.wav')
            assert sr == SR and data.shape == (15 * SR, 2)
    info = json.loads((cand / 'analysis.json').read_text())['tracks']['t1']
    assert abs(info['source_bpm'] - 66) / 66 < 0.015
    assert info['bars'] == 4 and info['stretch_ratio'] == pytest.approx(64 / info['source_bpm'], rel=1e-3)


PICKS = {'drums': ['t1', 't2'], 'bass': ['t2', 't1'], 'keys': ['t1'], 'lead': ['t2']}
SONGS = {'t1': {'song_id': 'ace-111', 'model': 'ace-step-v1.5', 'generation_date': '2026-12-08', 'plan': 'free', 'prompt': 'lofi, 64 bpm, G minor'},
         't2': {'song_id': 'ace-222', 'model': 'ACE-Step-v1.5-XL', 'generation_date': '2026-12-08', 'plan': 'free'}}  # no prompt on purpose


def _songs(tmp_path, data=None):
    p = tmp_path / 'songs.json'
    p.write_text(json.dumps(SONGS if data is None else data))
    return p


def test_build_writes_small_mp3s_valid_manifest_and_provenance(work, tmp_path):
    root, _ = work
    picks = tmp_path / 'picks.json'
    picks.write_text(json.dumps(PICKS))
    songs = tmp_path / 'songs.json'
    songs.write_text(json.dumps(SONGS))
    out = tmp_path / 'out'
    res = build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='ace', candidates=root / 'candidates', picks=picks, out=out, songs=songs)

    manifest = json.loads((out / 'manifest.json').read_text())
    assert node_validate(out / 'manifest.json') == []
    assert manifest['source'] == 'ace' and manifest['bars'] == 4 and manifest['seconds'] == 15 and manifest['key'] == 'Gm'
    assert [v['id'] for v in manifest['parts']['drums']] == ['d1', 'd2']
    assert [v['id'] for v in manifest['parts']['lead']] == ['l1']
    for part, variants in manifest['parts'].items():
        for v in variants:
            f = out / v['file']
            assert f.stat().st_size <= 350 * 1024, f
            assert -22.0 < v['lufs'] <= -17.5  # -18 LUFS, lower only where the peak limit kicked in
            data, sr = sf.read(f)
            assert sr == SR and abs(len(data) / sr - 15) < 0.1

    prov = json.loads((out / 'PROVENANCE.json').read_text())
    entries = prov['entries']
    assert len(entries) == sum(len(v) for v in manifest['parts'].values()) == 6
    e = next(x for x in entries if x['file'] == 'drums-1.mp3')
    assert (e['track'], e['song_id'], e['model'], e['generation_date'], e['plan_at_generation'], e['prompt']) == \
        ('t1', 'ace-111', 'ace-step-v1.5', '2026-12-08', 'free', 'lofi, 64 bpm, G minor')
    assert e['source_window']['bars'] == 4 and e['source_window']['stretch_ratio'] == pytest.approx(64 / 66, rel=0.02)
    assert 0 <= e['source_window']['start_s'] < 24
    e2 = next(x for x in entries if x['file'] == 'drums-2.mp3')
    assert e2['plan_at_generation'] == 'free' and e2['prompt'] is None
    assert any('t2' in w and 'prompt' in w for w in res['warnings'])


def test_build_refuses_picks_of_rejected_tracks(work, tmp_path):
    root, _ = work
    for bad, word in (('t3', 'tempo'), ('t4', 'key'), ('t9', 'unknown')):
        picks = tmp_path / f'picks-{bad}.json'
        picks.write_text(json.dumps({**PICKS, 'drums': [bad]}))
        with pytest.raises(BuildError, match=word):
            build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='ace', candidates=root / 'candidates', picks=picks, out=tmp_path / 'o', songs=_songs(tmp_path))


def test_build_needs_every_part_and_at_most_four(work, tmp_path):
    root, _ = work
    picks = tmp_path / 'p.json'
    picks.write_text(json.dumps({**PICKS, 'keys': []}))
    with pytest.raises(BuildError, match='keys'):
        build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='ace', candidates=root / 'candidates', picks=picks, out=tmp_path / 'o', songs=_songs(tmp_path))
    picks.write_text(json.dumps({**PICKS, 'keys': ['t1', 't2', 't1', 't2', 't1']}))
    with pytest.raises(BuildError, match='keys'):
        build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='ace', candidates=root / 'candidates', picks=picks, out=tmp_path / 'o', songs=_songs(tmp_path))


def test_build_fails_clearly_without_ffmpeg(work, tmp_path, monkeypatch):
    root, _ = work
    picks = tmp_path / 'p.json'
    picks.write_text(json.dumps(PICKS))
    monkeypatch.setenv('PATH', str(tmp_path))
    with pytest.raises(BuildError, match='ffmpeg'):
        build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='ace', candidates=root / 'candidates', picks=picks, out=tmp_path / 'o', songs=_songs(tmp_path))


def test_ace_gate(tmp_path):
    repo = tmp_path / 'repo'
    out = repo / 'public/audio/loops/lofi'
    # outside public/ nothing is required
    check_ace_gate(repo / 'assets-src/x', 'ace', False, repo)
    check_ace_gate(out, 'placeholder', False, repo)
    with pytest.raises(BuildError, match='i-confirm-terms'):
        check_ace_gate(out, 'ace', False, repo)
    with pytest.raises(BuildError, match='ace-redistribution-confirmed'):
        check_ace_gate(out, 'ace', True, repo)
    gate = repo / 'docs/gates/ace-redistribution-confirmed.md'
    gate.parent.mkdir(parents=True)
    gate.write_text('')
    with pytest.raises(BuildError, match='ace-redistribution-confirmed'):
        check_ace_gate(out, 'ace', True, repo)  # an empty file does not count
    gate.write_text('ACE Music confirmed by e-mail on 2026-12-20: redistribution of processed output is allowed.')
    with pytest.raises(BuildError, match='i-confirm-terms'):
        check_ace_gate(out, 'ace', False, repo)
    check_ace_gate(out, 'ace', True, repo)


def test_build_checks_the_gate_before_writing(work, tmp_path):
    root, _ = work
    picks = tmp_path / 'p.json'
    picks.write_text(json.dumps(PICKS))
    repo = tmp_path / 'repo'
    out = repo / 'public/audio/loops/lofi'
    with pytest.raises(BuildError, match='i-confirm-terms'):
        build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='ace', candidates=root / 'candidates', picks=picks, out=out, repo_root=repo)
    assert not out.exists()


def test_cli_exit_codes(work, tmp_path):
    root, _ = work
    picks = tmp_path / 'p.json'
    picks.write_text(json.dumps(PICKS))
    env_path = str(Path(__file__).resolve().parents[1])
    base = [sys.executable, '-m', 'stems.build', '--genre', 'lofi', '--bpm', '64', '--key', 'Gm', '--candidates', str(root / 'candidates'),
            '--picks', str(picks), '--out', str(tmp_path / 'cli-out')]
    ok = subprocess.run(base + ['--source', 'ace', '--songs', str(_songs(tmp_path))], cwd=REPO, capture_output=True, text=True, env={**os.environ, 'PYTHONPATH': env_path})
    assert ok.returncode == 0, ok.stderr
    assert (tmp_path / 'cli-out/manifest.json').exists()
    bad = subprocess.run(base[:-2] + ['--out', str(REPO / 'public/audio/loops/zz-test'), '--source', 'ace'], cwd=REPO, capture_output=True, text=True,
                         env={**os.environ, 'PYTHONPATH': env_path})
    assert bad.returncode != 0 and 'i-confirm-terms' in bad.stderr
    assert not (REPO / 'public/audio/loops/zz-test').exists()


def test_manifest_and_provenance_writers(tmp_path):
    parts = {p: [{'id': f'{p[0]}1', 'file': f'{p}-1.mp3', 'label': {'ja': 'A', 'en': 'A'}, 'lufs': -18.0}] for p in ('drums', 'bass', 'keys', 'lead')}
    m = write_manifest(tmp_path, 'hiphop', 'placeholder', 96, 'Gm', parts)
    assert m == tmp_path / 'manifest.json' and node_validate(m) == []
    assert json.loads(m.read_text())['bars'] == 6
    with pytest.raises(ValueError):
        write_manifest(tmp_path, 'hiphop', 'placeholder', 100, 'Gm', parts)
    p = write_provenance(tmp_path, [{'file': 'x'}])
    assert p == tmp_path / 'PROVENANCE.json' and json.loads(p.read_text())['entries'] == [{'file': 'x'}]


def test_finalize_loop_limits_peaks_and_reports_lufs():
    rng = np.random.default_rng(0)
    y = rng.standard_normal((2, 5 * SR)) * 0.02
    y[:, 1000] = 0.9  # a spike: after +gain it would clip
    out, lufs = finalize_loop(y, SR)
    assert np.abs(out).max() <= 0.97 + 1e-6
    assert lufs <= -18.0 + 0.5


def test_previews_write_mixed_wavs_of_accepted_tracks(work, tmp_path):
    root, _ = work
    paths = make_previews(root / 'candidates', tmp_path / 'preview', count=3, seed=1)
    assert len(paths) == 3
    for p in paths:
        data, sr = sf.read(p)
        assert sr == SR and data.shape[0] == 15 * SR and np.abs(data).max() <= 1.0
        assert 't3' not in p.name and 't4' not in p.name


def test_separate_is_lazy_and_explains_missing_demucs(monkeypatch, tmp_path):
    from stems import separate as sep
    monkeypatch.setitem(sys.modules, 'demucs', None)
    monkeypatch.setitem(sys.modules, 'torch', None)
    with pytest.raises(RuntimeError, match='requirements-separate'):
        sep.separate(tmp_path / 'a.mp3', tmp_path / 'o')


def test_separate_with_demucs_installed(tmp_path):
    pytest.importorskip('demucs')
    pytest.importorskip('torch')
    from stems.separate import separate
    d, b, o = synth.song_stems(96, 'G', True, 8)
    src = tmp_path / 'song.wav'
    sf.write(src, (d + b + o).T, SR)
    out = separate(src, tmp_path / 'stems')
    assert set(out) == {'drums', 'bass', 'other'} and all(p.exists() for p in out.values())


def test_build_source_accepts_only_ace(work, tmp_path):
    root, _ = work
    picks = tmp_path / 'p.json'
    picks.write_text(json.dumps(PICKS))
    env = {**os.environ, 'PYTHONPATH': str(Path(__file__).resolve().parents[1])}
    r = subprocess.run([sys.executable, '-m', 'stems.build', '--genre', 'lofi', '--bpm', '64', '--key', 'Gm', '--candidates',
                        str(root / 'candidates'), '--picks', str(picks), '--out', str(tmp_path / 'o'), '--source', 'placeholder'],
                       cwd=REPO, capture_output=True, text=True, env=env)
    assert r.returncode != 0 and 'placeholder' in r.stderr and not (tmp_path / 'o').exists()
    with pytest.raises(BuildError, match='source'):
        build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='placeholder', candidates=root / 'candidates', picks=picks,
              out=tmp_path / 'o2', songs=_songs(tmp_path))


@pytest.mark.parametrize('field', ['song_id', 'model', 'generation_date', 'plan'])
def test_build_refuses_missing_required_provenance(work, tmp_path, field):
    root, _ = work
    picks = tmp_path / 'p.json'
    picks.write_text(json.dumps(PICKS))
    songs = json.loads(json.dumps(SONGS))
    del songs['t2'][field]
    with pytest.raises(BuildError, match=rf't2.*{field}'):
        build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='ace', candidates=root / 'candidates', picks=picks,
              out=tmp_path / 'o', songs=_songs(tmp_path, songs))
    assert not (tmp_path / 'o').exists()
    songs['t2'][field] = ''
    with pytest.raises(BuildError, match=rf't2.*{field}'):
        build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='ace', candidates=root / 'candidates', picks=picks,
              out=tmp_path / 'o', songs=_songs(tmp_path, songs))


def test_build_refuses_missing_songs_json(work, tmp_path):
    root, _ = work
    picks = tmp_path / 'p.json'
    picks.write_text(json.dumps(PICKS))
    with pytest.raises(BuildError, match='t1.*song_id'):
        build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='ace', candidates=root / 'candidates', picks=picks,
              out=tmp_path / 'o', songs=tmp_path / 'nope.json')


def test_build_refuses_non_ace_step_model_on_free_plan(work, tmp_path):
    root, _ = work
    picks = tmp_path / 'p.json'
    picks.write_text(json.dumps(PICKS))
    songs = json.loads(json.dumps(SONGS))
    songs['t1']['model'] = 'acemusic-v1'
    with pytest.raises(BuildError, match=r't1.*acemusic-v1.*free'):
        build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='ace', candidates=root / 'candidates', picks=picks,
              out=tmp_path / 'o', songs=_songs(tmp_path, songs))
    songs['t1']['plan'] = 'Pro'  # a paid plan at generation time allows other models
    build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='ace', candidates=root / 'candidates', picks=picks,
          out=tmp_path / 'o', songs=_songs(tmp_path, songs))
    assert (tmp_path / 'o/manifest.json').exists()


def test_build_silent_candidate_is_a_build_error_naming_the_file(work, tmp_path):
    root, _ = work
    cand = tmp_path / 'cand'
    shutil.copytree(root / 'candidates', cand)
    sf.write(cand / 't1-drums.wav', np.zeros((15 * SR, 2)), SR, subtype='FLOAT')
    picks = tmp_path / 'p.json'
    picks.write_text(json.dumps(PICKS))
    with pytest.raises(BuildError, match='t1-drums.wav'):
        build(genre='lofi', bpm=TARGET_BPM, key='Gm', source='ace', candidates=cand, picks=picks,
              out=tmp_path / 'o', songs=_songs(tmp_path))


def test_finalize_loop_never_normalises_up_a_near_silent_loop():
    y = np.random.default_rng(1).standard_normal((2, 5 * SR)) * 1e-4  # about -80 LUFS: bleed only
    with pytest.raises(ValueError, match='-40'):
        finalize_loop(y, SR)
