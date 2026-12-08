// Live mixer and offline renderer for recorded loops: one looped source per part, switched on bar lines.
import { PARTS } from './manifest.js';
import { loadManifest, loadLoop } from './loader.js';

export const PART_GAIN = { drums: 1, bass: 0.9, keys: 0.8, lead: 0.7 };
const MASTER_GAIN = 0.7;
const LOOP_SECONDS = 15;
const FADE = 0.005; // seconds: crossfade at a switch hides clicks
const START_DELAY = 0.05; // seconds between start() and the first sample
const SWITCH_LEAD = 0.08; // a bar line closer than this is too late to schedule (Safari's clock is coarse); take the next one

const emptyMix = () => Object.fromEntries(PARTS.map((p) => [p, null]));

export function createMixer(ctx, { destination } = {}) {
  const sr = ctx.sampleRate;
  const loopSamples = LOOP_SECONDS * sr;
  let genreId = null;
  let manifest = null;
  let selection = emptyMix();
  let missing = [];
  let playing = false;
  let t0 = 0; // start time in samples (integer), so every bar line lands on a sample
  let master = null;
  let voices = {}; // part -> { current: Voice|null, pending: Voice|null }
  let setSeq = 0; // the newest setMix wins
  let runSeq = 0; // a stop() cancels a start() that is still loading
  // Voice = { variant, src, gain, at } (at: sample time its fade-in begins)

  const bufferFor = (part, variant) => (variant ? loadLoop(genreId, part, variant, sr) : Promise.resolve(null));

  async function loadSelection(sel) {
    const found = {};
    const lost = [];
    await Promise.all(PARTS.map(async (part) => {
      const buf = await bufferFor(part, sel[part]);
      found[part] = buf;
      if (sel[part] && !buf) lost.push(`${part}:${sel[part]}`);
    }));
    return { found, lost };
  }

  function makeVoice(part, variant, buf, atSamples, offsetSamples, fadeIn) {
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const gain = ctx.createGain();
    const part_ = ctx.createGain();
    part_.gain.value = PART_GAIN[part];
    const at = atSamples / sr;
    if (fadeIn) { gain.gain.setValueAtTime(0, 0); gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(1, at + FADE); } else gain.gain.value = 1;
    src.connect(gain); gain.connect(part_); part_.connect(master);
    src.start(at, offsetSamples / sr);
    return { variant, src, gain, part_, at: atSamples };
  }

  // The same variant was chosen again before the bar line: undo the scheduled fade-out and stop.
  function keep(v) {
    v.gain.gain.cancelScheduledValues(0);
    v.gain.gain.setValueAtTime(1, ctx.currentTime);
    v.src.onended = null;
    try { v.src.stop(ctx.currentTime + 1e9); } catch { /* already stopped */ } // a later stop() call replaces the earlier one
  }

  function drop(v, whenSec) {
    if (!v.src) return;
    try { v.src.stop(whenSec); } catch { /* never started or already stopped */ }
    const cleanup = () => { v.src.disconnect(); v.gain.disconnect(); v.part_.disconnect(); };
    if (whenSec <= ctx.currentTime) cleanup(); else v.src.onended = cleanup;
  }

  // Pending voices whose bar line has passed become current.
  function settle() {
    const now = ctx.currentTime * sr;
    for (const part of PARTS) {
      const s = voices[part];
      if (s?.pending && s.pending.at <= now) { s.current = s.pending; s.pending = null; }
    }
  }

  function applySelection(sel, found) {
    settle();
    const nowS = ctx.currentTime * sr;
    const barSamples = loopSamples / manifest.bars;
    let k = Math.ceil((nowS + SWITCH_LEAD * sr - t0) / barSamples);
    if (k < 1) k = 1;
    const boundary = t0 + Math.round(k * barSamples);
    const offset = (((boundary - t0) % loopSamples) + loopSamples) % loopSamples;
    for (const part of PARTS) {
      const s = voices[part];
      const want = found[part] ? sel[part] : null; // an unloadable variant means silence
      const target = s.pending ? s.pending.variant : s.current?.variant ?? null;
      if (want === target) continue;
      if (s.pending) { drop(s.pending, 0); s.pending = null; } // never started audibly: superseded
      if ((s.current?.variant ?? null) === want) { // switched back before the bar line
        if (s.retiring === s.current && s.current?.src) { keep(s.current); s.retiring = null; }
        continue;
      }
      if (s.current) {
        s.current.gain.gain.cancelScheduledValues(0);
        s.current.gain.gain.setValueAtTime(1, boundary / sr);
        s.current.gain.gain.linearRampToValueAtTime(0, boundary / sr + FADE);
        drop(s.current, boundary / sr + FADE + 0.005);
        s.retiring = s.current; // so stop() can still tear it down during its fade-out
      }
      s.pending = want ? makeVoice(part, want, found[part], boundary, offset, true) : { variant: null, at: boundary }; // null = silence from the bar line
    }
  }

  function teardown() {
    for (const part of PARTS) {
      const s = voices[part];
      for (const v of [s?.current, s?.pending, s?.retiring]) if (v?.src) { try { v.src.stop(); } catch { /* ok */ } v.src.onended = null; v.src.disconnect?.(); v.gain?.disconnect?.(); v.part_?.disconnect?.(); }
    }
    voices = {};
    master?.disconnect();
    master = null;
  }

  return {
    get mix() { return { ...selection }; },

    async load(id) {
      this.stop();
      genreId = id; manifest = null; selection = emptyMix(); missing = [];
      manifest = await loadManifest(id);
      return manifest;
    },

    async setMix(mix) {
      const sel = { ...emptyMix(), ...mix };
      selection = sel;
      const seq = ++setSeq;
      if (!manifest) return;
      const { found, lost } = await loadSelection(sel);
      if (seq !== setSeq) return; // a newer call replaced this one
      missing = lost;
      if (playing) applySelection(sel, found);
    },

    async start() {
      if (!manifest) return;
      this.stop();
      const run = ++runSeq;
      if (ctx.state !== 'running') await ctx.resume();
      let sel, loaded;
      do { // selection can change while loading; start with the newest
        sel = selection;
        loaded = await loadSelection(sel);
        if (run !== runSeq) return;
      } while (sel !== selection);
      missing = loaded.lost;
      master = ctx.createGain();
      master.gain.value = MASTER_GAIN;
      master.connect(destination ?? ctx.destination);
      t0 = Math.ceil((ctx.currentTime + START_DELAY) * sr);
      voices = {};
      for (const part of PARTS) {
        const buf = loaded.found[part];
        voices[part] = { current: buf ? makeVoice(part, sel[part], buf, t0, 0, false) : null, pending: null };
      }
      playing = true;
    },

    stop() {
      runSeq++; setSeq++;
      teardown();
      playing = false;
    },

    position() {
      if (!playing) return 0;
      const p = (((ctx.currentTime * sr - t0) % loopSamples) + loopSamples) % loopSamples / loopSamples;
      return Math.min(p, 1 - Number.EPSILON);
    },

    get playing() { return playing; },
    get missing() { return [...missing]; },
  };
}

// Offline mix of one selection: 2 channels, exactly 15 s, same gains as live, soft limited like renderLoop.
export async function renderMix(genreId, mix, sampleRate = 44100) {
  const n = LOOP_SECONDS * sampleRate;
  const ctx = new OfflineAudioContext(2, n, sampleRate);
  const master = ctx.createGain();
  master.gain.value = MASTER_GAIN;
  master.connect(ctx.destination);
  await loadManifest(genreId);
  for (const part of PARTS) {
    const id = mix?.[part];
    const buf = id ? await loadLoop(genreId, part, id, sampleRate) : null;
    if (!buf) continue; // none, missing or unloadable: silent
    const g = ctx.createGain();
    g.gain.value = PART_GAIN[part];
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(g); g.connect(master);
    src.start(0);
  }
  const out = await ctx.startRendering();
  for (let c = 0; c < out.numberOfChannels; c++) {
    const d = out.getChannelData(c);
    for (let i = 0; i < n; i++) d[i] = Math.max(-1, Math.min(1, Math.tanh(d[i])));
  }
  return out;
}
