// Offline render of a Song into a seamless 15 s loop, plus a looping player.
import { buildEvents } from './song.js';
import { renderRich } from './synth/rich.js';
import { loadGenreSamples } from './synth/samples.js';

export const LOOP_SECONDS = 15;
const TAIL_SECONDS = 2;
const MASTER_GAIN = 0.5;
const WAVES = new Set(['sine', 'square', 'sawtooth', 'triangle']);

const midiHz = (m) => 440 * 2 ** ((m - 69) / 12);

function noiseBuffer(ctx, seconds = 1) {
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  let seed = 12345; // deterministic noise so renders are reproducible
  for (let i = 0; i < d.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    d[i] = (seed / 0x80000000) - 1;
  }
  return buf;
}

function playVoice(ctx, out, noise, ev, v) {
  const t = ev.time;
  const percussive = v.wave === 'noise' || v.f0 != null;
  const peak = v.gain;
  const attack = Math.max(v.attack, 0.001);
  const hold = percussive ? 0 : Math.max(ev.dur - attack, 0);
  const end = t + attack + hold + v.decay;

  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(peak, t + attack);
  if (hold > 0) env.gain.setValueAtTime(peak, t + attack + hold);
  env.gain.exponentialRampToValueAtTime(0.0001, end);
  env.gain.linearRampToValueAtTime(0, end + 0.005);

  let tail = env;
  if (v.highpass) {
    const f = ctx.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = v.highpass;
    f.connect(env); tail = f;
  }
  if (v.lowpass) {
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = v.lowpass;
    f.connect(tail); tail = f;
  }
  env.connect(out);

  const stopAt = end + 0.02;
  if (v.wave === 'noise') {
    const src = ctx.createBufferSource();
    src.buffer = noise; src.loop = true;
    src.connect(tail); src.start(t); src.stop(stopAt);
    if (v.tone) { // snare body: a short sine under the noise
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = v.tone;
      const g = ctx.createGain(); g.gain.value = 0.6;
      o.connect(g); g.connect(tail); o.start(t); o.stop(stopAt);
    }
    return;
  }
  const o = ctx.createOscillator();
  o.type = WAVES.has(v.wave) ? v.wave : 'sine';
  if (v.f0 != null) {
    o.frequency.setValueAtTime(v.f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(v.f1 ?? 40, 1), t + Math.max(v.decay, 0.01));
  } else {
    o.frequency.value = midiHz(ev.midi);
  }
  o.connect(tail); o.start(t); o.stop(stopAt);
}

// Preload everything a genre needs to render (sample sets). Fire-and-forget safe: it never rejects.
export async function prepareGenre(genre, sampleRate = 44100) {
  try { await loadGenreSamples(genre, sampleRate); } catch { /* the renderer falls back to synthesis */ }
}

// opts.only (rich engine only): array of voice names to leave audible; sidechain still follows every kick.
async function renderRichLoop(song, genre, sampleRate, opts) {
  const loopLen = LOOP_SECONDS * sampleRate;
  const samples = await loadGenreSamples(genre, sampleRate).catch(() => ({}));
  const [l, r] = await renderRich({
    events: buildEvents(song, genre), bpm: genre.bpm, params: genre.sound.rich,
    sampleRate, loopSeconds: LOOP_SECONDS, only: opts.only ?? null, samples,
  });
  const out = new AudioBuffer({ length: loopLen, numberOfChannels: 2, sampleRate });
  out.copyToChannel(l, 0); out.copyToChannel(r, 1);
  return out;
}

export async function renderLoop(song, genre, sampleRate = 44100, opts = {}) {
  if (genre.sound?.engine === 'rich') return renderRichLoop(song, genre, sampleRate, opts);
  const loopLen = LOOP_SECONDS * sampleRate;
  const tailLen = TAIL_SECONDS * sampleRate;
  const ctx = new OfflineAudioContext(1, loopLen + tailLen, sampleRate);
  const master = ctx.createGain();
  master.gain.value = MASTER_GAIN;
  master.connect(ctx.destination);
  const noise = noiseBuffer(ctx);
  for (const ev of buildEvents(song, genre)) {
    const v = genre.sound[ev.voice];
    if (v) playVoice(ctx, master, noise, ev, v);
  }
  const rendered = (await ctx.startRendering()).getChannelData(0);

  const out = new AudioBuffer({ length: loopLen, numberOfChannels: 1, sampleRate });
  const d = out.getChannelData(0);
  for (let i = 0; i < loopLen; i++) d[i] = rendered[i];
  for (let i = 0; i < tailLen; i++) d[i % loopLen] += rendered[loopLen + i]; // fold the ring-out onto the start
  for (let i = 0; i < loopLen; i++) d[i] = Math.max(-1, Math.min(1, Math.tanh(d[i]))); // soft limit + clamp
  return out;
}

export function createPlayer(ctx) {
  let source = null;
  let startedAt = 0;
  let duration = LOOP_SECONDS;
  return {
    async start(buf) {
      this.stop();
      if (ctx.state !== 'running') await ctx.resume();
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      src.connect(ctx.destination);
      duration = buf.duration;
      startedAt = ctx.currentTime;
      src.start();
      source = src;
    },
    stop() {
      if (source) { try { source.stop(); } catch { /* already stopped */ } source.disconnect(); }
      source = null;
    },
    position() {
      if (!source) return 0;
      const p = ((ctx.currentTime - startedAt) % duration) / duration;
      return p < 0 ? 0 : Math.min(p, 1 - Number.EPSILON);
    },
    get playing() { return source !== null; },
  };
}
