import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PARTS, validateManifest, manifestUrl, loopUrl, defaultMix, randomMix, isValidMix } from '../public/src/loops/manifest.js';

const v = (id, file = `${id}.mp3`) => ({ id, file, label: { ja: id, en: id }, lufs: -18 });
const sample = () => ({
  genre: 'hiphop', source: 'placeholder', bpm: 64, bars: 4, key: 'Gm', seconds: 15, sampleRate: 44100,
  parts: { drums: [v('d1'), v('d2')], bass: [v('b1')], keys: [v('k1'), v('k2'), v('k3')], lead: [v('l1')] },
});
// mulberry32: a plain LCG gives nearly equal first draws for neighbouring seeds, which would hide the spread we test for
const seeded = (a) => () => {
  a |= 0; a = (a + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

test('PARTS order is drums, bass, keys, lead', () => assert.deepEqual(PARTS, ['drums', 'bass', 'keys', 'lead']));

test('a valid manifest has no errors', () => assert.deepEqual(validateManifest(sample()), []));

for (const [name, mutate] of [
  ['tempo not a multiple of 16', (m) => { m.bpm = 100; }],
  ['bars not bpm/16', (m) => { m.bars = 5; }],
  ['seconds is not 15', (m) => { m.seconds = 14; }],
  ['a missing part', (m) => { delete m.parts.lead; }],
  ['a part with no variants', (m) => { m.parts.bass = []; }],
  ['5 variants in a part', (m) => { m.parts.drums = ['d1', 'd2', 'd3', 'd4', 'd5'].map((i) => v(i)); }],
  ['duplicate ids', (m) => { m.parts.drums = [v('d1'), v('d1', 'x.mp3')]; }],
  ['id with the wrong prefix for its part', (m) => { m.parts.bass = [v('d1')]; }],
  ['id not like a letter and a digit', (m) => { m.parts.bass = [v('bass1')]; }],
  ['absolute file path', (m) => { m.parts.drums[0].file = '/etc/x.mp3'; }],
  ['file path with ..', (m) => { m.parts.drums[0].file = '../x.mp3'; }],
  ['file path that is a URL', (m) => { m.parts.drums[0].file = 'https://x.test/a.mp3'; }],
  ['unknown source', (m) => { m.source = 'other'; }],
  ['missing key', (m) => { m.key = ''; }],
  ['bad sample rate', (m) => { m.sampleRate = 0; }],
  ['label without ja/en', (m) => { m.parts.drums[0].label = { ja: 'x' }; }],
  ['lufs not a number', (m) => { m.parts.drums[0].lufs = '-18'; }],
]) {
  test(`validateManifest rejects: ${name}`, () => {
    const m = sample(); mutate(m);
    assert.ok(validateManifest(m).length > 0);
  });
}

test('validateManifest rejects non-objects', () => {
  for (const bad of [null, undefined, 5, 'x', []]) assert.ok(validateManifest(bad).length > 0);
});

test('urls are built from the genre id and file name', () => {
  assert.equal(manifestUrl('hiphop'), '/audio/loops/hiphop/manifest.json');
  assert.equal(loopUrl('hiphop', 'drums-1.mp3'), '/audio/loops/hiphop/drums-1.mp3');
});

test('defaultMix is the first drums, bass and keys, and no lead', () => {
  assert.deepEqual(defaultMix(sample()), { drums: 'd1', bass: 'b1', keys: 'k1', lead: null });
});

test('randomMix is deterministic for a seed and only picks existing ids or null', () => {
  const m = sample();
  assert.deepEqual(randomMix(m, seeded(7)), randomMix(m, seeded(7)));
  const seen = { drums: new Set(), lead: new Set() };
  for (let i = 1; i <= 200; i++) {
    const mix = randomMix(m, seeded(i));
    assert.ok(isValidMix(m, mix), JSON.stringify(mix));
    seen.drums.add(mix.drums); seen.lead.add(mix.lead);
  }
  assert.ok(seen.drums.has('d1') && seen.drums.has('d2') && seen.drums.has(null));
  assert.ok(seen.lead.has('l1') && seen.lead.has(null));
});

test('isValidMix rejects unknown ids, extra keys and non-objects', () => {
  const m = sample();
  assert.equal(isValidMix(m, { drums: 'd1', bass: null, keys: 'k3', lead: null }), true);
  assert.equal(isValidMix(m, { drums: 'd9', bass: null, keys: null, lead: null }), false);
  assert.equal(isValidMix(m, { drums: 'b1', bass: null, keys: null, lead: null }), false);
  assert.equal(isValidMix(m, { drums: null, bass: null, keys: null, lead: null, extra: 'x' }), false);
  assert.equal(isValidMix(m, { drums: null, bass: null, keys: null }), false);
  assert.equal(isValidMix(m, null), false);
});
