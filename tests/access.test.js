import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getGenre } from '../public/src/genres.js';
import { isGenreUnlocked } from '../public/src/access.js';

test('free genres are always unlocked; member genres only for members', () => {
  for (const [id, free] of [['lofi', true], ['edm', false]]) {
    const g = getGenre(id);
    assert.equal(isGenreUnlocked(g, { member: false }), free);
    assert.equal(isGenreUnlocked(g, { member: true }), true);
  }
});
