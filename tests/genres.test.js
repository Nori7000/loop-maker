import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GENRES, getGenre, validateGenre, barsOf } from '../public/src/genres.js';

test('genres are lofi, pop, edm, hiphop, citypop in that order (chiptune was dropped: too 8-bit)', () => {
  assert.deepEqual(GENRES.map((g) => g.id), ['lofi', 'pop', 'edm', 'hiphop', 'citypop']);
});

test('exactly lofi and pop are free', () => {
  assert.deepEqual(GENRES.filter((g) => g.free).map((g) => g.id), ['lofi', 'pop']);
});

test('tempos are 64,128,128,64,96', () => {
  assert.deepEqual(GENRES.map((g) => g.bpm), [64, 128, 128, 64, 96]);
});

test('every genre passes validateGenre', () => {
  for (const g of GENRES) assert.deepEqual(validateGenre(g), [], g.id);
});

test('validateGenre flags a tempo that is not a multiple of 16', () => {
  const bad = { ...getGenre('pop'), bpm: 100 };
  assert.ok(validateGenre(bad).length > 0);
});

test('validateGenre flags a progression length that does not divide the bar count', () => {
  const g = getGenre('citypop'); // 6 bars
  const five = Array.from({ length: 5 }, () => ({ root: 0, minor: false }));
  assert.ok(validateGenre({ ...g, progressions: [five, ...g.progressions] }).length > 0);
});

test('barsOf is bpm / 16', () => {
  assert.equal(barsOf(getGenre('lofi')), 4);
  assert.equal(barsOf(getGenre('citypop')), 6);
  assert.equal(barsOf(getGenre('pop')), 8);
});

test('each genre has >= 2 progressions and >= 20 title words per list in both languages', () => {
  for (const g of GENRES) {
    assert.ok(g.progressions.length >= 2, `${g.id} progressions`);
    for (const lang of ['ja', 'en']) {
      assert.ok(g.titleWords[lang].adj.length >= 20, `${g.id} ${lang} adj`);
      assert.ok(g.titleWords[lang].noun.length >= 20, `${g.id} ${lang} noun`);
    }
  }
});

test('starter patterns have 16 steps in every part, and jacket indexes are in range', () => {
  for (const g of GENRES) {
    const s = g.starter;
    for (const row of [s.drums.kick, s.drums.snare, s.drums.hat, s.bass, s.chords, s.melody]) {
      assert.equal(row.length, 16, g.id);
    }
    assert.ok(Number.isInteger(g.jacket.image) && g.jacket.image >= 0 && g.jacket.image < 15, g.id);
    assert.ok(Number.isInteger(g.jacket.textColor) && g.jacket.textColor >= 0 && g.jacket.textColor < 8, g.id);
  }
});

test('getGenre throws for an unknown id', () => {
  assert.throws(() => getGenre('nope'));
});

test('each genre starts with its own photo jacket (no two genres share one) and white text', () => {
  assert.equal(new Set(GENRES.map((g) => g.jacket.image)).size, GENRES.length);
  assert.deepEqual(Object.fromEntries(GENRES.map((g) => [g.id, g.jacket.image])), { lofi: 2, pop: 6, edm: 5, hiphop: 8, citypop: 0 });
  for (const g of GENRES) assert.equal(g.jacket.textColor, 0);
});

test('only hip-hop uses recorded loops for now; every other genre is a sequencer genre', () => {
  assert.deepEqual(GENRES.filter((g) => g.engine === 'loops').map((g) => g.id), ['hiphop']);
  assert.ok(GENRES.every((g) => g.engine === undefined || ['sequencer', 'loops'].includes(g.engine)));
});
