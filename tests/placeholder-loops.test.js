import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateManifest, PARTS } from '../public/src/loops/manifest.js';

const DIR = join(fileURLToPath(new URL('../', import.meta.url)), 'public/audio/loops/hiphop');
const read = (f) => JSON.parse(readFileSync(join(DIR, f), 'utf8'));

test('the hip-hop placeholder manifest exists, validates, and is marked as a placeholder', () => {
  assert.ok(existsSync(join(DIR, 'manifest.json')), 'run: node tools/placeholder-loops.mjs');
  const m = read('manifest.json');
  assert.deepEqual(validateManifest(m), []);
  assert.equal(m.source, 'placeholder');
  assert.equal(m.genre, 'hiphop');
  assert.equal(m.bpm, 64); assert.equal(m.bars, 4);
  for (const p of PARTS) assert.equal(m.parts[p].length, 3, p);
});

test('every listed loop exists, is under 350 KB, and has a provenance entry', () => {
  const m = read('manifest.json');
  const prov = read('PROVENANCE.json');
  const files = PARTS.flatMap((p) => m.parts[p].map((v) => v.file));
  assert.equal(new Set(files).size, 12);
  for (const f of files) {
    assert.ok(existsSync(join(DIR, f)), f);
    assert.ok(statSync(join(DIR, f)).size < 350 * 1024, `${f} is ${statSync(join(DIR, f)).size} bytes`);
    const e = prov.entries.find((x) => x.file === f);
    assert.ok(e, `${f} has no provenance`);
    assert.equal(e.source, 'placeholder');
    assert.ok(e.generator && e.createdAt);
  }
});

test('the folder stays small (under 6 MB) and holds nothing unlisted', () => {
  const m = read('manifest.json');
  const listed = new Set([...PARTS.flatMap((p) => m.parts[p].map((v) => v.file)), 'manifest.json', 'PROVENANCE.json']);
  let total = 0;
  for (const f of readdirSync(DIR)) { assert.ok(listed.has(f), `unlisted file ${f}`); total += statSync(join(DIR, f)).size; }
  assert.ok(total < 6 * 1024 * 1024, `${total} bytes`);
});

test('every loop is 15 s long (ffprobe), and the 4 parts of one variant share one chord progression', { skip: spawnSync('ffprobe', ['-version']).status !== 0 && 'ffprobe not installed' }, () => {
  const m = read('manifest.json');
  for (const p of PARTS) for (const v of m.parts[p]) {
    const out = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(DIR, v.file)], { encoding: 'utf8' });
    const secs = Number(out.stdout.trim());
    assert.ok(Math.abs(secs - 15) < 0.15, `${v.file} lasts ${secs} s`);
  }
  const prov = read('PROVENANCE.json');
  assert.deepEqual([...new Set(prov.entries.map((e) => e.progression))], [0]);
});
