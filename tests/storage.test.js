import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getGenre } from '../public/src/genres.js';
import { createStarterSong } from '../public/src/song.js';
import { saveDraft, loadDraft, DRAFT_KEY } from '../public/src/storage.js';

let store;
beforeEach(() => {
  store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
});

const draft = () => ({
  song: createStarterSong(getGenre('lofi')),
  jacket: { image: 2, textColor: 5 },
  title: { mode: 'random', text: 'Rainy Cafe' },
});

test('DRAFT_KEY is loopmaker.draft.v1', () => assert.equal(DRAFT_KEY, 'loopmaker.draft.v1'));

test('round trip returns an equal draft', () => {
  saveDraft(draft());
  assert.deepEqual(loadDraft(), draft());
});

test('loadDraft returns null when nothing is saved', () => assert.equal(loadDraft(), null));

test('loadDraft returns null for corrupt JSON and for the wrong shape', () => {
  store.set(DRAFT_KEY, '{bad');
  assert.equal(loadDraft(), null);
  store.set(DRAFT_KEY, '{}');
  assert.equal(loadDraft(), null);
  const d = draft();
  d.song.drums.kick = [true];
  store.set(DRAFT_KEY, JSON.stringify(d));
  assert.equal(loadDraft(), null);
  const e = draft();
  e.title.mode = 'weird';
  store.set(DRAFT_KEY, JSON.stringify(e));
  assert.equal(loadDraft(), null);
  const old = draft();
  old.jacket = { pattern: 2, color: 5 }; // the drawn-pattern jackets of earlier versions
  store.set(DRAFT_KEY, JSON.stringify(old));
  assert.equal(loadDraft(), null);
  const range = draft();
  range.jacket = { image: 15, textColor: 0 };
  store.set(DRAFT_KEY, JSON.stringify(range));
  assert.equal(loadDraft(), null);
  const f = draft();
  f.song.genreId = 'nope';
  store.set(DRAFT_KEY, JSON.stringify(f));
  assert.equal(loadDraft(), null);
});

test('loadDraft returns null and saveDraft does not throw when localStorage throws', () => {
  globalThis.localStorage = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('denied'); },
  };
  assert.equal(loadDraft(), null);
  assert.doesNotThrow(() => saveDraft(draft()));
});

const mixDraft = () => ({
  genreId: 'hiphop',
  mix: { drums: 'd1', bass: 'b2', keys: null, lead: 'l3' },
  jacket: { image: 2, textColor: 0 },
  title: { mode: 'random', text: 'Dusty Keys' },
});

test('a loop-mixer draft (genreId + mix, no song) round-trips', () => {
  saveDraft(mixDraft());
  assert.deepEqual(loadDraft(), mixDraft());
});

test('a draft must have exactly one of song or mix', () => {
  const both = { ...mixDraft(), song: createStarterSong(getGenre('hiphop')) };
  store.set(DRAFT_KEY, JSON.stringify(both));
  assert.equal(loadDraft(), null);
  const neither = mixDraft(); delete neither.mix;
  store.set(DRAFT_KEY, JSON.stringify(neither));
  assert.equal(loadDraft(), null);
});

test('a mix draft needs a genre that uses loops, and a well-formed mix', () => {
  for (const bad of [
    { ...mixDraft(), genreId: 'lofi' }, // lofi is a sequencer genre
    { ...mixDraft(), genreId: 'nope' },
    { ...mixDraft(), genreId: undefined },
    { ...mixDraft(), mix: { drums: 'd1', bass: null, keys: null } }, // part missing
    { ...mixDraft(), mix: { drums: 'd1', bass: null, keys: null, lead: 5 } },
    { ...mixDraft(), mix: { drums: 'd1', bass: null, keys: null, lead: null, extra: 'x' } },
  ]) {
    store.set(DRAFT_KEY, JSON.stringify(bad));
    assert.equal(loadDraft(), null, JSON.stringify(bad.mix) + bad.genreId);
  }
});
