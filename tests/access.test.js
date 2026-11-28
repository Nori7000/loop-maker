import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getGenre } from '../public/src/genres.js';
import { isGenreUnlocked } from '../public/src/access.js';

test('the trial switch opens every genre for everyone, and off leaves membership in charge', () => {
  const edm = getGenre('edm');
  assert.equal(isGenreUnlocked(edm, { member: false }, true), true);
  assert.equal(isGenreUnlocked(edm, { member: false }, false), false);
  assert.equal(isGenreUnlocked(edm, undefined, false), false);
});

test('free genres are always unlocked; member genres only for members', () => {
  for (const [id, free] of [['lofi', true], ['edm', false]]) {
    const g = getGenre(id);
    assert.equal(isGenreUnlocked(g, { member: false }, false), free);
    assert.equal(isGenreUnlocked(g, { member: true }, false), true);
  }
});
