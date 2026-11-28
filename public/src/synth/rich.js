// "Rich" offline engine: layered, stereo, sidechained synthesis driven entirely by a parameter object
// (genre.sound.rich). Genres opt in with sound.engine === 'rich'. Everything is deterministic.
import { hash01, noiseBuffer, impulseResponse, saturationCurve } from './dsp.js';

const midiHz = (m) => 440 * 2 ** ((m - 69) / 12);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

function node(ctx, type, props = {}) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  for (const [k, v] of Object.entries(props)) f[k].value = v;
  return f;
}
const gainNode = (ctx, v = 1) => { const g = ctx.createGain(); g.gain.value = v; return g; };
const chain = (...n) => { for (let i = 0; i < n.length - 1; i++) n[i].connect(n[i + 1]); return n[n.length - 1]; };

// ADSR-ish amplitude: ramp to `peak`, hold until `holdEnd`, exponential-ish release, then hard zero.
function shape(g, t, peak, attack, holdEnd, release) {
  g.setValueAtTime(0, t);
  g.linearRampToValueAtTime(peak, t + attack);
  g.setValueAtTime(peak, Math.max(holdEnd, t + attack));
  g.exponentialRampToValueAtTime(0.0001, Math.max(holdEnd, t + attack) + release);
  g.linearRampToValueAtTime(0, Math.max(holdEnd, t + attack) + release + 0.005);
}

// Gain automation that ducks to `depth` on every trigger and recovers: the sidechain pump.
function duckAutomation(param, times, { depth, hold, recover }) {
  param.setValueAtTime(1, 0);
  for (const t of times) {
    param.setTargetAtTime(depth, t, 0.0015);           // fast duck
    param.setTargetAtTime(1, t + hold, recover / 3.2); // ~95% recovered after `recover` seconds
  }
}

function buildKick(ctx, out, noise, P) {
  const sat = ctx.createWaveShaper();
  sat.curve = saturationCurve(P.drive); sat.oversample = '2x';
  const bus = gainNode(ctx, P.gain);
  chain(sat, bus, out);
  return (t) => {
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(P.f0, t);
    o.frequency.exponentialRampToValueAtTime(P.f1, t + P.sweep);
    const g = ctx.createGain();
    shape(g.gain, t, 1, 0.0015, t + 0.02, P.decay - 0.02);
    chain(o, g, sat);
    o.start(t); o.stop(t + P.decay + 0.03);
    // click transient: a few ms of high-passed noise
    const c = ctx.createBufferSource(); c.buffer = noise; c.loop = true;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(P.click, t);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + P.clickDur);
    chain(c, node(ctx, 'highpass', { frequency: P.clickHz }), cg, sat);
    c.start(t, hash01(Math.round(t * 1000)) * 0.5); c.stop(t + P.clickDur + 0.01);
  };
}

function buildClap(ctx, out, send, noise, P) {
  const bp = node(ctx, 'bandpass', { frequency: P.bandHz, Q: P.q });
  const bus = gainNode(ctx, P.gain);
  chain(bp, bus, out); bus.connect(send);
  return (t) => {
    const n = ctx.createBufferSource(); n.buffer = noise; n.loop = true;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    const burstsAt = [0, P.spacing, P.spacing * 2];
    burstsAt.forEach((dt, i) => {
      const last = i === burstsAt.length - 1;
      g.gain.setValueAtTime(0.0001, t + dt);
      g.gain.linearRampToValueAtTime(1, t + dt + 0.0008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dt + (last ? P.decay : P.spacing * 0.9));
    });
    chain(n, g, bp);
    n.start(t, hash01(Math.round(t * 1000) + 5) * 0.8); n.stop(t + P.spacing * 2 + P.decay + 0.02);
    // short body tone under the claps
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = P.bodyHz;
    const bg = ctx.createGain();
    shape(bg.gain, t, P.body, 0.001, t + 0.005, P.bodyDecay);
    chain(o, bg, bus);
    o.start(t); o.stop(t + P.bodyDecay + 0.02);
  };
}

function buildHat(ctx, out, noise, P) {
  const hp = node(ctx, 'highpass', { frequency: P.highpass, Q: 0.7 });
  const air = node(ctx, 'highshelf', { frequency: 9000, gain: P.air });
  chain(hp, air, gainNode(ctx, P.gain), out);
  return (t, step) => {
    const open = step % 4 === 2;
    const vel = 1 - P.velocity * hash01(step * 31 + Math.round(t * 997)); // deterministic velocity variation
    const dec = open ? P.openDecay : P.closedDecay;
    const n = ctx.createBufferSource(); n.buffer = noise; n.loop = true;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime((open ? 0.85 : 1) * vel, t + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
    const pan = ctx.createStereoPanner(); pan.pan.value = ((step % 8) / 7 - 0.5) * P.width;
    chain(n, g, pan, hp);
    n.start(t, hash01(step + Math.round(t * 313)) * 1.2); n.stop(t + dec + 0.02);
  };
}

function buildBass(ctx, out, P) {
  return (t, dur, midi) => {
    const f = midiHz(midi);
    const end = t + dur;
    const saw = ctx.createOscillator(); saw.type = 'sawtooth'; saw.frequency.value = f;
    const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = f;
    const lp = node(ctx, 'lowpass', { Q: P.q });
    lp.frequency.setValueAtTime(P.cutoffHi, t);
    lp.frequency.exponentialRampToValueAtTime(P.cutoffLo, t + P.filterDecay);
    const sg = gainNode(ctx, P.sawGain), ug = gainNode(ctx, P.subGain);
    const env = ctx.createGain();
    shape(env.gain, t, 1, 0.004, end, P.release);
    chain(saw, lp, sg, env); chain(sub, ug, env); env.connect(out);
    saw.start(t); sub.start(t); saw.stop(end + P.release + 0.02); sub.stop(end + P.release + 0.02);
  };
}

// Supersaw: N detuned saws spread across the stereo field, one filter + envelope per note.
function buildChord(ctx, out, P) {
  const n = P.voices;
  return (t, dur, midi) => {
    const f = midiHz(midi), end = t + dur * (P.holdMul ?? 1);
    const lp = node(ctx, 'lowpass', { Q: P.q });
    lp.frequency.setValueAtTime(P.cutoffHi, t);
    lp.frequency.exponentialRampToValueAtTime(P.cutoffLo, t + P.filterDecay);
    const env = ctx.createGain();
    shape(env.gain, t, P.gain / Math.sqrt(n), P.attack, end, P.release);
    chain(lp, env, out);
    for (let i = 0; i < n; i++) {
      const pos = n > 1 ? (i / (n - 1)) * 2 - 1 : 0; // -1..1 across the voices
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f * 2 ** ((pos * P.detuneCents) / 1200); // cheaper than the detune param
      const pan = ctx.createStereoPanner(); pan.pan.value = pos * P.spread;
      chain(o, pan, lp);
      o.start(t); o.stop(end + P.release + 0.02);
    }
  };
}

function buildLead(ctx, out, P) {
  return (t, dur, midi) => {
    const f = midiHz(midi), end = t + dur;
    const lp = node(ctx, 'lowpass', { Q: P.q });
    lp.frequency.setValueAtTime(P.cutoffHi, t);
    lp.frequency.exponentialRampToValueAtTime(P.cutoffLo, t + P.filterDecay);
    const env = ctx.createGain();
    shape(env.gain, t, P.gain, P.attack, end, P.release);
    chain(lp, env, out);
    const layers = [['sawtooth', P.detuneCents, -P.spread, 1], ['sawtooth', -P.detuneCents, P.spread, 1], ['square', 0, 0, P.squareMix]];
    for (const [type, cents, pan, level] of layers) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f * 2 ** (cents / 1200);
      const p = ctx.createStereoPanner(); p.pan.value = pan;
      chain(o, gainNode(ctx, level * 0.5), p, lp);
      o.start(t); o.stop(end + P.release + 0.02);
    }
  };
}

// Ping-pong delay, unrolled into feed-forward taps (echo k at k*seconds, alternating left/right, each
// pass scaled by `feedback` and darker). A real feedback loop of DelayNodes renders with slightly
// different results run to run in Chromium, which would break reproducibility.
function buildPingPong(ctx, dest, seconds, P) {
  const head = gainNode(ctx, 1);
  const hp = chain(head, node(ctx, 'highpass', { frequency: P.highpass }));
  const outG = gainNode(ctx, P.level);
  outG.connect(dest);
  for (let k = 1; k <= P.taps; k++) {
    const d = ctx.createDelay(Math.max(1, seconds * k + 0.1));
    d.delayTime.value = seconds * k;
    const pan = ctx.createStereoPanner(); pan.pan.value = (k % 2 ? -1 : 1) * P.width;
    chain(hp, d, node(ctx, 'lowpass', { frequency: P.lowpass * 0.8 ** (k - 1) }), gainNode(ctx, P.feedback ** (k - 1)), pan, outG);
  }
  return head;
}

// events: buildEvents output. Returns two Float32Arrays (loopLen samples), tail folded and soft-limited.
export async function renderRich({ events, bpm, params: P, sampleRate, loopSeconds, only = null }) {
  const loopLen = loopSeconds * sampleRate;
  const tailLen = Math.round(P.tailSeconds * sampleRate);
  const ctx = new OfflineAudioContext(2, loopLen + tailLen, sampleRate);
  const stepDur = 60 / bpm / 4, beat = 60 / bpm;
  const audible = (v) => !only || only.includes(v);
  const noise = noiseBuffer(ctx, 2);

  // Master chain: sum -> bus compressor -> level -> (soft limit happens after rendering)
  const sum = gainNode(ctx, 1);
  const comp = ctx.createDynamicsCompressor();
  for (const [k, v] of Object.entries(P.comp)) comp[k].value = v;
  chain(sum, comp, gainNode(ctx, P.masterGain), ctx.destination);

  // Reverb return
  const reverbIn = chain(gainNode(ctx, 1), node(ctx, 'highpass', { frequency: P.reverb.highpass }));
  const conv = ctx.createConvolver();
  conv.buffer = impulseResponse(ctx, P.reverb);
  chain(reverbIn, conv, gainNode(ctx, P.reverb.return), sum);
  const sendTo = (level) => { const g = gainNode(ctx, level); g.connect(reverbIn); return g; };

  // Sidechain ducks, triggered by every kick, repeated into the tail so the fold stays pumped.
  const kickTimes = events.filter((e) => e.voice === 'kick').map((e) => e.time);
  const duckTimes = [...kickTimes, ...kickTimes.map((t) => t + loopSeconds)].filter((t) => t < loopSeconds + P.tailSeconds);
  const chordDuck = gainNode(ctx, 1), bassDuck = gainNode(ctx, 1), leadDuck = gainNode(ctx, 1);
  duckAutomation(chordDuck.gain, duckTimes, P.sidechain.chord);
  duckAutomation(bassDuck.gain, duckTimes, P.sidechain.bass);
  duckAutomation(leadDuck.gain, duckTimes, P.sidechain.lead);

  // Voices
  const kickBus = gainNode(ctx, 1); kickBus.connect(sum);
  const drumsOut = gainNode(ctx, 1); drumsOut.connect(sum);
  const kick = buildKick(ctx, kickBus, noise, P.kick);
  const clap = buildClap(ctx, drumsOut, sendTo(P.clap.send), noise, P.clap);
  const hat = buildHat(ctx, drumsOut, noise, P.hat);

  chain(bassDuck, sum);
  const bass = buildBass(ctx, bassDuck, P.bass);

  const chordBus = gainNode(ctx, 1);
  chain(chordBus, chordDuck, sum); chordDuck.connect(sendTo(P.chord.send));
  const chord = buildChord(ctx, chordBus, P.chord);

  const leadBus = gainNode(ctx, 1);
  chain(leadBus, leadDuck, sum); leadDuck.connect(sendTo(P.lead.send));
  const delayIn = buildPingPong(ctx, sum, beat * 0.75, P.lead.delay);
  leadDuck.connect(gainNode(ctx, P.lead.delaySend)).connect(delayIn);
  const lead = buildLead(ctx, leadBus, P.lead);

  for (const ev of events) {
    if (!audible(ev.voice)) continue;
    const step = Math.round(ev.time / stepDur) % 16;
    switch (ev.voice) {
      case 'kick': kick(ev.time); break;
      case 'snare': clap(ev.time); break;
      case 'hat': hat(ev.time, step); break;
      case 'bass': bass(ev.time, ev.dur, ev.midi); break;
      case 'chord': chord(ev.time, ev.dur, ev.midi); break;
      case 'lead': lead(ev.time, ev.dur, ev.midi); break;
      default: break;
    }
  }

  const rendered = await ctx.startRendering();
  const chans = [0, 1].map((c) => {
    const src = rendered.getChannelData(c), d = new Float32Array(loopLen);
    for (let i = 0; i < loopLen; i++) d[i] = src[i];
    for (let i = 0; i < tailLen; i++) d[i % loopLen] += src[loopLen + i]; // fold ring-out onto the head
    for (let i = 0; i < loopLen; i++) d[i] = clamp(Math.tanh(d[i]), -1, 1);
    return d;
  });
  return chans;
}
