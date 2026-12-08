import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest } from '../public/src/loops/manifest.js';
import { isAceDerived } from './gate-lib.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const LOOPS = join(ROOT, 'public/audio/loops');
const GATE = join(ROOT, 'docs/gates/ace-redistribution-confirmed.md');

const manifests = existsSync(LOOPS)
  ? readdirSync(LOOPS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => join(LOOPS, e.name, 'manifest.json')).filter(existsSync)
  : [];

test('every loops manifest is valid and has a PROVENANCE.json next to it', () => {
  for (const f of manifests) {
    const m = JSON.parse(readFileSync(f, 'utf8'));
    assert.deepEqual(validateManifest(m), [], f);
    assert.ok(existsSync(join(f, '..', 'PROVENANCE.json')), `${f}: PROVENANCE.json missing`);
  }
});

test('GATE: audio derived from ACE Music is only allowed once ACE Music has confirmed redistribution in writing', () => {
  for (const f of manifests) {
    const m = JSON.parse(readFileSync(f, 'utf8'));
    const prov = existsSync(join(f, '..', 'PROVENANCE.json')) ? JSON.parse(readFileSync(join(f, '..', 'PROVENANCE.json'), 'utf8')) : null;
    if (isAceDerived(m, prov)) assert.ok(existsSync(GATE), `${f} is ACE-derived but docs/gates/ace-redistribution-confirmed.md does not exist`);
  }
});

test('isAceDerived looks at provenance, not only at the manifest label', () => {
  assert.equal(isAceDerived({ source: 'ace' }, null), true);
  assert.equal(isAceDerived({ source: 'placeholder' }, { entries: [{ file: 'a.mp3', source: 'placeholder', generator: 'own engine' }] }), false);
  assert.equal(isAceDerived({ source: 'placeholder' }, { entries: [{ file: 'a.mp3', song_id: 'so_123' }] }), true, 'song id');
  assert.equal(isAceDerived({ source: 'placeholder' }, { entries: [{ file: 'a.mp3', track: 't3' }] }), true, 'track');
  assert.equal(isAceDerived({ source: 'placeholder' }, { entries: [{ file: 'a.mp3', source_window: { start_s: 1 } }] }), true, 'source window');
  assert.equal(isAceDerived({ source: 'placeholder' }, { entries: [{ file: 'a.mp3', source: 'ace' }] }), true, 'entry source');
  assert.equal(isAceDerived({ source: 'placeholder' }, null), false);
});

test('the gate file, when present, is not empty', () => {
  if (existsSync(GATE)) assert.ok(readFileSync(GATE, 'utf8').trim().length > 20);
});
