// Sample sets (FluidR3 GM, CC BY 3.0 - see /credits.html): fetched once, decoded at the render's sample rate,
// pitch-shifted at playback by playbackRate. Loading never rejects: a failure resolves an empty map and the
// engine falls back to its synthesized voice.

// One mp3 per entry: public/audio/fluidr3/<set>/<Note>.mp3 (every third semitone, A2..Eb6).
export const SAMPLE_MIDI = [45, 48, 51, 54, 57, 60, 63, 66, 69, 72, 75, 78, 81, 84, 87];
const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
export const noteName = (m) => `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`;

const BASE = new URL('../../audio/fluidr3/', import.meta.url);
const raw = new Map();     // set -> Promise<Map<midi, ArrayBuffer>>   (network, once)
const decoded = new Map(); // `${set}@${sampleRate}` -> Map<midi, AudioBuffer>
const warned = new Set();
const warnOnce = (set, why) => {
  if (warned.has(set)) return;
  warned.add(set);
  console.warn(`[samples] "${set}" unavailable (${why}); using synthesized fallback`);
};

async function fetchSet(set) {
  const out = new Map();
  await Promise.all(SAMPLE_MIDI.map(async (m) => {
    try {
      const res = await fetch(new URL(`${set}/${noteName(m)}.mp3`, BASE));
      if (res.ok) out.set(m, await res.arrayBuffer());
    } catch { /* this note stays missing */ }
  }));
  return out;
}

// Resolves Map<midi, AudioBuffer> decoded at `sampleRate` (empty when nothing could be loaded).
export async function loadSampleSet(set, sampleRate = 44100) {
  const key = `${set}@${sampleRate}`;
  if (decoded.has(key)) return decoded.get(key);
  try {
    if (!raw.has(set)) raw.set(set, fetchSet(set));
    const bytes = await raw.get(set);
    if (!bytes.size) { raw.delete(set); warnOnce(set, 'fetch failed'); return new Map(); } // retried on the next call
    const ctx = new OfflineAudioContext(2, 1, sampleRate); // decodeAudioData resamples to the context's rate
    const out = new Map();
    await Promise.all([...bytes].map(async ([m, ab]) => {
      try { out.set(m, await ctx.decodeAudioData(ab.slice(0))); } catch { /* skip undecodable note */ }
    }));
    if (!out.size) { warnOnce(set, 'decode failed'); return new Map(); }
    decoded.set(key, out);
    return out;
  } catch (e) {
    warnOnce(set, String(e?.message ?? e));
    return new Map();
  }
}

// Closest sampled note to `midi`: { sample, midi, rate } with rate = playbackRate that retunes it. null if empty.
export function nearestSample(map, midi) {
  let best = null;
  for (const m of map.keys()) if (best === null || Math.abs(m - midi) < Math.abs(best - midi)) best = m;
  return best === null ? null : { sample: map.get(best), midi: best, rate: 2 ** ((midi - best) / 12) };
}

export function sampleSetsOf(genre) {
  const P = genre?.sound?.rich;
  return [...new Set(['chord', 'lead'].map((v) => P?.[v]?.sampler?.set).filter(Boolean))];
}

// -> { [set]: Map } for every sampler set the genre uses. Never rejects.
export async function loadGenreSamples(genre, sampleRate = 44100) {
  const sets = sampleSetsOf(genre);
  const maps = await Promise.all(sets.map((s) => loadSampleSet(s, sampleRate).catch(() => new Map())));
  return Object.fromEntries(sets.map((s, i) => [s, maps[i]]));
}
