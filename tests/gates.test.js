import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest } from '../public/src/loops/manifest.js';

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
    if (m.source === 'ace') assert.ok(existsSync(GATE), `${f} is source "ace" but docs/gates/ace-redistribution-confirmed.md does not exist`);
  }
});

test('the gate file, when present, is not empty', () => {
  if (existsSync(GATE)) assert.ok(readFileSync(GATE, 'utf8').trim().length > 20);
});
