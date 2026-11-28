import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GENRES, getGenre } from '../public/src/genres.js';
import { generateTitle, clampTitle, resolveTitle, TITLE_MAX } from '../public/src/titles.js';

function seeded(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('TITLE_MAX is 20', () => assert.equal(TITLE_MAX, 20));

test('generateTitle is deterministic for a seed', () => {
  const g = getGenre('lofi');
  for (const lang of ['ja', 'en']) {
    assert.equal(generateTitle(g, lang, seeded(3)), generateTitle(g, lang, seeded(3)));
  }
});

test('generateTitle is built from the genre word lists', () => {
  for (const g of GENRES) {
    for (let s = 0; s < 20; s++) {
      const ja = generateTitle(g, 'ja', seeded(s));
      const { adj, noun } = g.titleWords.ja;
      assert.ok(adj.some((a) => ja.startsWith(a) && noun.includes(ja.slice(a.length))), `${g.id} ${ja}`);
      const en = generateTitle(g, 'en', seeded(s));
      const w = g.titleWords.en;
      assert.ok(w.adj.some((a) => en.startsWith(`${a} `) && w.noun.includes(en.slice(a.length + 1))), `${g.id} ${en}`);
    }
  }
});

test('different seeds give at least 8 distinct titles out of 10', () => {
  const g = getGenre('pop');
  for (const lang of ['ja', 'en']) {
    const set = new Set(Array.from({ length: 10 }, (_, i) => generateTitle(g, lang, seeded(i * 7919 + 1))));
    assert.ok(set.size >= 8, `${lang} ${set.size}`);
  }
});

test('generated titles never exceed the limit', () => {
  for (const g of GENRES) for (const lang of ['ja', 'en']) {
    for (let s = 0; s < 50; s++) assert.ok(Array.from(generateTitle(g, lang, seeded(s))).length <= TITLE_MAX);
  }
});

test('clampTitle cuts 100 characters to 20', () => {
  assert.equal(Array.from(clampTitle('あ'.repeat(100))).length, 20);
});

test('clampTitle removes newlines and trims', () => {
  assert.equal(clampTitle('a\nb  '), 'a b');
  assert.equal(clampTitle('  \n\t '), '');
});

test('clampTitle counts emoji as one character and never splits a surrogate pair', () => {
  const out = clampTitle('😀'.repeat(30));
  assert.equal(Array.from(out).length, 20);
  assert.ok(!/[\ud800-\udbff]$/.test(out));
});

test('resolveTitle: own text is clamped; blank own text falls back to a generated title', () => {
  const g = getGenre('lofi');
  assert.equal(resolveTitle({ mode: 'own', text: 'My Song' }, g, 'en', seeded(1)), 'My Song');
  assert.equal(Array.from(resolveTitle({ mode: 'own', text: 'x'.repeat(50) }, g, 'en', seeded(1))).length, 20);
  assert.equal(resolveTitle({ mode: 'own', text: '   ' }, g, 'en', seeded(2)), generateTitle(g, 'en', seeded(2)));
  assert.equal(resolveTitle({ mode: 'own', text: '\n' }, g, 'ja', seeded(2)), generateTitle(g, 'ja', seeded(2)));
});

test('resolveTitle in random mode uses the stored text when present, else generates', () => {
  const g = getGenre('lofi');
  assert.equal(resolveTitle({ mode: 'random', text: 'Rainy Cafe' }, g, 'en', seeded(1)), 'Rainy Cafe');
  assert.equal(resolveTitle({ mode: 'random', text: '' }, g, 'en', seeded(4)), generateTitle(g, 'en', seeded(4)));
});
