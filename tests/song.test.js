import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GENRES, getGenre, barsOf } from '../public/src/genres.js';
import { STEPS, createEmptySong, createStarterSong, randomizeSong, setCell, isEmpty, buildEvents } from '../public/src/song.js';

function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pc = (n) => ((n % 12) + 12) % 12;

test('STEPS is 16', () => assert.equal(STEPS, 16));

test('starter songs build non-empty events, all inside [0, 15)', () => {
  for (const g of GENRES) {
    const ev = buildEvents(createStarterSong(g), g);
    assert.ok(ev.length > 0, g.id);
    for (const e of ev) assert.ok(e.time >= 0 && e.time < 15, `${g.id} ${e.time}`);
  }
});

test('a single kick on step 4 gives one event per bar at (bar*16+4)*60/bpm/4', () => {
  const g = getGenre('pop');
  const song = setCell(createEmptySong(g), 'kick', 4, true);
  const ev = buildEvents(song, g);
  assert.equal(ev.length, barsOf(g));
  ev.forEach((e, bar) => {
    assert.equal(e.voice, 'kick');
    assert.ok(Math.abs(e.time - ((bar * 16 + 4) * 60) / g.bpm / 4) < 1e-9);
  });
});

test('events are sorted by time', () => {
  for (const g of GENRES) {
    const ev = buildEvents(randomizeSong(g, mulberry32(7)), g);
    for (let i = 1; i < ev.length; i++) assert.ok(ev[i].time >= ev[i - 1].time);
  }
});

test('never off-key: 200 random songs per genre keep every pitch in scale / chord', () => {
  for (const g of GENRES) {
    const rng = mulberry32(g.id.length * 1000 + 1);
    const scalePcs = new Set(g.scale.map(pc));
    for (let n = 0; n < 200; n++) {
      const song = randomizeSong(g, rng);
      const prog = g.progressions[song.progression];
      const spb = (60 / g.bpm) * 4; // seconds per bar
      for (const e of buildEvents(song, g)) {
        const bar = Math.floor(e.time / spb + 1e-9);
        const chord = prog[bar % prog.length];
        const rootPc = pc(g.keyMidi + chord.root);
        if (e.voice === 'lead') assert.ok(scalePcs.has(pc(e.midi - g.keyMidi)), `${g.id} lead ${e.midi}`);
        if (e.voice === 'bass') assert.ok([rootPc, pc(rootPc + 7)].includes(pc(e.midi)), `${g.id} bass ${e.midi}`);
        if (e.voice === 'chord') {
          const triad = [rootPc, pc(rootPc + (chord.minor ? 3 : 4)), pc(rootPc + 7)];
          assert.ok(triad.includes(pc(e.midi)), `${g.id} chord ${e.midi}`);
        }
      }
    }
  }
});

test('setCell returns a new song and does not mutate its input', () => {
  const g = getGenre('lofi');
  const a = createStarterSong(g);
  const before = JSON.stringify(a);
  const b = setCell(a, 'melody', 0, 3);
  assert.equal(JSON.stringify(a), before);
  assert.equal(b.melody[0], 3);
  assert.notEqual(a, b);
});

test('setCell rejects out-of-range steps and values', () => {
  const g = getGenre('lofi');
  const s = createEmptySong(g);
  assert.throws(() => setCell(s, 'kick', 16, true));
  assert.throws(() => setCell(s, 'bass', 0, 3));
  assert.throws(() => setCell(s, 'melody', 0, -1));
  assert.throws(() => setCell(s, 'melody', 0, 1.5));
});

test('buildEvents ignores a melody index past the genre scale instead of inventing a pitch', () => {
  const g = getGenre('chiptune'); // 5-note scale
  const s = setCell(createEmptySong(g), 'melody', 0, 6);
  assert.deepEqual(buildEvents(s, g), []);
});

test('empty song: isEmpty true, no events; any cell makes it non-empty', () => {
  for (const g of GENRES) {
    const s = createEmptySong(g);
    assert.equal(isEmpty(s), true);
    assert.deepEqual(buildEvents(s, g), []);
    assert.equal(isEmpty(setCell(s, 'hat', 0, true)), false);
    assert.equal(isEmpty(setCell(s, 'bass', 5, 1)), false);
  }
  assert.equal(isEmpty(createStarterSong(getGenre('pop'))), false);
});

test('randomizeSong is deterministic for a seed and picks a valid progression', () => {
  const g = getGenre('edm');
  assert.deepEqual(randomizeSong(g, mulberry32(5)), randomizeSong(g, mulberry32(5)));
  const s = randomizeSong(g, mulberry32(9));
  assert.ok(s.progression >= 0 && s.progression < g.progressions.length);
  assert.equal(isEmpty(s), false);
});
