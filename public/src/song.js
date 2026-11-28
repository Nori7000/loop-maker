export const STEPS = 16;

const DRUM_PARTS = ['kick', 'snare', 'hat'];
const PARTS = [...DRUM_PARTS, 'bass', 'chords', 'melody'];
const off = (v) => Array(STEPS).fill(v);

export function createEmptySong(genre) {
  return {
    genreId: genre.id, progression: 0,
    drums: { kick: off(false), snare: off(false), hat: off(false) },
    bass: off(null), chords: off(false), melody: off(null),
  };
}

export function createStarterSong(genre) {
  const s = genre.starter;
  return {
    genreId: genre.id, progression: 0,
    drums: { kick: [...s.drums.kick], snare: [...s.drums.snare], hat: [...s.drums.hat] },
    bass: [...s.bass], chords: [...s.chords], melody: [...s.melody],
  };
}

export function randomizeSong(genre, rng) {
  const chance = (p) => rng() < p;
  const pick = (n) => Math.min(n - 1, Math.floor(rng() * n));
  const steps = (fn) => Array.from({ length: STEPS }, (_, i) => fn(i));
  const song = createEmptySong(genre);
  song.progression = pick(genre.progressions.length);
  song.drums.kick = steps((i) => i % 8 === 0 || (i % 2 === 0 && chance(0.2)));
  song.drums.snare = steps((i) => i % 8 === 4 || (i % 4 === 3 && chance(0.12)));
  song.drums.hat = steps((i) => (i % 2 === 0 ? chance(0.85) : chance(0.3)));
  song.bass = steps((i) => (i % 4 === 0 || chance(0.2) ? [0, 0, 0, 1, 2][pick(5)] : null));
  song.chords = steps((i) => (i % 8 === 0 ? true : i % 2 === 0 && chance(0.15)));
  song.melody = steps((i) => (i % 2 === 0 || chance(0.1) ? (chance(0.55) ? pick(genre.scale.length) : null) : null));
  if (isEmpty(song)) song.drums.kick[0] = true;
  return song;
}

export function setCell(song, part, step, value) {
  if (!PARTS.includes(part)) throw new Error(`unknown part: ${part}`);
  if (!Number.isInteger(step) || step < 0 || step >= STEPS) throw new RangeError(`step out of range: ${step}`);
  if (part === 'bass' && ![0, 1, 2, null].includes(value)) throw new RangeError(`bass value: ${value}`);
  if (part === 'melody' && value !== null && !(Number.isInteger(value) && value >= 0 && value < 12)) {
    throw new RangeError(`melody value: ${value}`);
  }
  const next = { ...song, drums: { ...song.drums } };
  if (DRUM_PARTS.includes(part)) {
    next.drums[part] = song.drums[part].map((v, i) => (i === step ? Boolean(value) : v));
  } else {
    next[part] = song[part].map((v, i) => (i === step ? value : v));
  }
  return next;
}

// Melody values index genre.scale; the editor / buildEvents reject indexes past its length.
export function isEmpty(song) {
  return !(
    DRUM_PARTS.some((p) => song.drums[p].some(Boolean)) ||
    song.bass.some((v) => v !== null) || song.chords.some(Boolean) || song.melody.some((v) => v !== null)
  );
}

export function buildEvents(song, genre) {
  const stepDur = 60 / genre.bpm / 4;
  const bars = genre.bpm / 16;
  const prog = genre.progressions[song.progression] ?? genre.progressions[0];
  const events = [];
  for (let bar = 0; bar < bars; bar++) {
    const chord = prog[bar % prog.length];
    const rootMidi = genre.keyMidi + chord.root;
    const triad = [rootMidi, rootMidi + (chord.minor ? 3 : 4), rootMidi + 7];
    for (let i = 0; i < STEPS; i++) {
      const time = (bar * STEPS + i) * stepDur;
      if (song.drums.kick[i]) events.push({ time, dur: 0.25, voice: 'kick' });
      if (song.drums.snare[i]) events.push({ time, dur: 0.2, voice: 'snare' });
      if (song.drums.hat[i]) events.push({ time, dur: 0.06, voice: 'hat' });
      const b = song.bass[i];
      if (b !== null) events.push({ time, dur: stepDur * 2, voice: 'bass', midi: rootMidi - 12 + [0, 7, 12][b] });
      if (song.chords[i]) for (const midi of triad) events.push({ time, dur: stepDur * 4, voice: 'chord', midi });
      const m = song.melody[i];
      if (m !== null && m < genre.scale.length) events.push({ time, dur: stepDur * 2, voice: 'lead', midi: genre.keyMidi + 12 + genre.scale[m] });
    }
  }
  return events.sort((a, b) => a.time - b.time);
}
