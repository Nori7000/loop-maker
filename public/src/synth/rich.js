// "Rich" offline engine: layered, stereo, sidechained synthesis driven entirely by a parameter object
// (genre.sound.rich). Genres opt in with sound.engine === 'rich'. Everything is deterministic.
// Optional parameter blocks (absent = EDM behaviour): swing, humanize, snare, drumReverb, vinyl, hat.openSteps/accent/choke,
// bass.type === '808', chord.sampler / lead.sampler (sample playback with a tape-style bus, synth is the fallback).
import { hash01, noiseBuffer, impulseResponse, saturationCurve, vinylBed } from './dsp.js';
import { nearestSample } from './samples.js';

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
  sat.curve = saturationCurve(P.drive, 2048, P.bias ?? 0); sat.oversample = '2x';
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
  return (t, step, nextHat = null) => {
    const open = P.openSteps ? P.openSteps.includes(step) : step % 4 === 2;
    const accent = P.accent == null ? 1 : (step % 4 === 0 ? 1 : P.accent);
    const vel = accent * (1 - P.velocity * hash01(step * 31 + Math.round(t * 997))); // deterministic velocity variation
    let dec = open ? P.openDecay : P.closedDecay;
    if (P.choke && nextHat != null) dec = clamp(nextHat - t + 0.004, 0.02, dec); // the next hat closes an open one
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

// Snare for the clap's partner layer: tuned shell (pitch-dropping triangle) + band-limited noise body + a short bright crack.
// vel < 1 gives a ghost note (quieter, shorter, no shell ring).
function buildSnare(ctx, out, send, noise, P) {
  const bus = gainNode(ctx, P.gain);
  chain(bus, out); bus.connect(send);
  return (t, vel = 1) => {
    const ghost = vel < 0.7, k = ghost ? 0.6 : 1;
    const o = ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(P.toneHz * 1.45, t);
    o.frequency.exponentialRampToValueAtTime(P.toneHz, t + 0.03);
    const og = ctx.createGain(); shape(og.gain, t, P.tone * vel, 0.0008, t + 0.004, P.toneDecay * k);
    chain(o, og, bus); o.start(t); o.stop(t + P.toneDecay * k + 0.03);
    const layers = [[P.bodyLow, P.bodyHigh, P.body, P.noiseDecay * k], [P.crackHz, 16000, P.crack, P.crackDecay]];
    layers.forEach(([lo, hi, level, dec], i) => {
      const n = ctx.createBufferSource(); n.buffer = noise; n.loop = true;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level * vel, t + 0.0008);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
      chain(n, node(ctx, 'highpass', { frequency: lo, Q: 0.7 }), node(ctx, 'lowpass', { frequency: hi, Q: 0.5 }), g, bus);
      n.start(t, hash01(Math.round(t * 1000) + 17 + i) * 1.1); n.stop(t + dec + 0.02);
    });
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

// 808: sine with a short pitch dive and a long decay, mono (a new note cuts the old one). A saturated copy,
// high-passed to `harmHp..harmLp` (plus a low-passed saw for body), is mixed in so small speakers that cannot play
// the fundamental still hear the note. The saturation is constant and the envelope is applied after it, so the
// decay stays a decay instead of being flattened by the clipper.
function build808(ctx, out, P) {
  const curve = saturationCurve(P.drive, 2048, P.bias ?? 0);
  const sub = gainNode(ctx, P.subGain);
  chain(sub, out);
  const harm = node(ctx, 'highpass', { frequency: P.harmHp, Q: 0.7 });
  chain(harm, node(ctx, 'lowpass', { frequency: P.harmLp, Q: 0.5 }), gainNode(ctx, P.harmGain), out);
  return (t, dur, midi, cutAt = Infinity) => {
    const f = midiHz(midi + (P.transpose ?? 0));
    const natural = t + Math.max(dur * P.holdMul, 0.05);
    const cut = cutAt - 0.004 < natural;
    const end = Math.max(t + P.attack + 0.01, cut ? cutAt - 0.004 : natural), tau = cut ? 0.006 : P.releaseTau;
    const envelope = () => {
      const env = ctx.createGain();
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(1, t + P.attack);
      env.gain.setTargetAtTime(P.sustain, t + P.attack, P.decayTau);
      env.gain.setTargetAtTime(0, end, tau);
      return env;
    };
    const osc = (type) => {
      const o = ctx.createOscillator(); o.type = type;
      o.frequency.setValueAtTime(f * P.glide, t);
      o.frequency.exponentialRampToValueAtTime(f, t + P.glideTime);
      o.start(t); o.stop(end + tau * 9);
      return o;
    };
    const sine = osc('sine');
    chain(sine, envelope(), sub);
    const sat = ctx.createWaveShaper(); sat.curve = curve; sat.oversample = '2x';
    const envH = envelope();
    chain(sine, sat, envH, harm);
    if (P.gritGain) chain(osc('sawtooth'), node(ctx, 'lowpass', { frequency: P.gritLp, Q: 0.7 }), gainNode(ctx, P.gritGain), envH);
  };
}

// Sample playback: each note is the nearest sampled note re-pitched with playbackRate, through one shared
// "tape" bus (high-pass -> tanh saturation -> low-pass) so the keys sit warm and dark under the drums.
function buildSampler(ctx, out, S, samples) {
  const input = gainNode(ctx, S.gain);
  const sat = ctx.createWaveShaper(); sat.curve = saturationCurve(S.drive); sat.oversample = '2x';
  chain(input, node(ctx, 'highpass', { frequency: S.highpass ?? 30, Q: 0.7 }), sat, node(ctx, 'lowpass', { frequency: S.lowpass, Q: 0.6 }), out);
  return (t, dur, midi, vel = 1) => {
    const s = nearestSample(samples, midi);
    if (!s) return;
    const src = ctx.createBufferSource(); src.buffer = s.sample;
    src.playbackRate.value = s.rate * 2 ** (((S.detune ?? 0) * (hash01(midi * 13 + Math.round(t * 100)) * 2 - 1)) / 1200);
    const end = t + dur * (S.holdMul ?? 1);
    const env = ctx.createGain();
    shape(env.gain, t, vel, S.attack, end, S.release);
    const pan = ctx.createStereoPanner(); pan.pan.value = (((midi * 7) % 5) / 2 - 1) * (S.spread ?? 0);
    chain(src, env, pan, input);
    src.start(t); src.stop(Math.max(end, t + S.attack) + S.release + 0.02);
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

// events: buildEvents output. samples: { [setName]: Map<midi, AudioBuffer> } (empty/missing -> synthesized voices).
// Returns two Float32Arrays (loopLen samples), tail folded and soft-limited.
export async function renderRich({ events: rawEvents, bpm, params: P, sampleRate, loopSeconds, only = null, samples = {} }) {
  const loopLen = loopSeconds * sampleRate;
  const tailLen = Math.round(P.tailSeconds * sampleRate);
  const ctx = new OfflineAudioContext(2, loopLen + tailLen, sampleRate);
  const stepDur = 60 / bpm / 4, beat = 60 / bpm;
  const audible = (v) => !only || only.includes(v);
  const noise = noiseBuffer(ctx, 2);

  // Timing feel: 16th-note swing delays every odd step by (2*swing-1) steps; the snare sits a touch behind the beat.
  const swingShift = (2 * (P.swing ?? 0.5) - 1) * stepDur, snareLag = P.humanize?.snareLag ?? 0;
  const events = rawEvents.map((ev) => {
    const st = Math.round(ev.time / stepDur);
    return { ...ev, step: st % 16, time: ev.time + (st % 2 && swingShift ? swingShift : 0) + (ev.voice === 'snare' ? snareLag : 0) };
  }).sort((a, b) => a.time - b.time);
  const nextOf = new Map(); // bass: when the next note cuts this one; hat: when the next hat closes it
  for (const v of ['bass', 'hat']) {
    const list = events.filter((e) => e.voice === v);
    list.forEach((e, i) => nextOf.set(e, i + 1 < list.length ? list[i + 1].time : null));
  }

  // Master chain: sum -> bus compressor -> level -> (soft limit happens after rendering)
  const sum = gainNode(ctx, 1);
  const comp = ctx.createDynamicsCompressor();
  for (const [k, v] of Object.entries(P.comp)) comp[k].value = v;
  chain(sum, comp, gainNode(ctx, P.masterGain), ctx.destination);

  // Reverb return (+ an optional shorter room for the snare/clap)
  const reverbIn = chain(gainNode(ctx, 1), node(ctx, 'highpass', { frequency: P.reverb.highpass }));
  const conv = ctx.createConvolver();
  conv.buffer = impulseResponse(ctx, P.reverb);
  chain(reverbIn, conv, gainNode(ctx, P.reverb.return), sum);
  const sendTo = (level) => { const g = gainNode(ctx, level); g.connect(reverbIn); return g; };
  let drumSend = sendTo;
  if (P.drumReverb) {
    const roomIn = chain(gainNode(ctx, 1), node(ctx, 'highpass', { frequency: P.drumReverb.highpass }));
    const room = ctx.createConvolver();
    room.buffer = impulseResponse(ctx, P.drumReverb);
    chain(roomIn, room, gainNode(ctx, P.drumReverb.return), sum);
    drumSend = (level) => { const g = gainNode(ctx, level); g.connect(roomIn); return g; };
  }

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
  const clap = buildClap(ctx, drumsOut, drumSend(P.clap.send), noise, P.clap);
  const snare = P.snare ? buildSnare(ctx, drumsOut, drumSend(P.snare.send), noise, P.snare) : null;
  const hat = buildHat(ctx, drumsOut, noise, P.hat);

  chain(bassDuck, sum);
  const bass = P.bass.type === '808' ? build808(ctx, bassDuck, P.bass) : buildBass(ctx, bassDuck, P.bass);

  const chordBus = gainNode(ctx, 1);
  chain(chordBus, chordDuck, sum); chordDuck.connect(sendTo(P.chord.send));
  const chordSamples = P.chord.sampler && samples[P.chord.sampler.set];
  const chord = chordSamples?.size ? buildSampler(ctx, chordBus, P.chord.sampler, chordSamples) : buildChord(ctx, chordBus, P.chord);

  const leadBus = gainNode(ctx, 1);
  chain(leadBus, leadDuck, sum); leadDuck.connect(sendTo(P.lead.send));
  const delayIn = buildPingPong(ctx, sum, beat * 0.75, P.lead.delay);
  leadDuck.connect(gainNode(ctx, P.lead.delaySend)).connect(delayIn);
  const leadSamples = P.lead.sampler && samples[P.lead.sampler.set];
  const lead = leadSamples?.size ? buildSampler(ctx, leadBus, P.lead.sampler, leadSamples) : buildLead(ctx, leadBus, P.lead);

  for (const ev of events) {
    if (!audible(ev.voice)) continue;
    switch (ev.voice) {
      case 'kick': kick(ev.time); break;
      case 'snare':
        if (snare && ev.step % 8 !== 4) snare(ev.time, P.snare.ghost); // off the backbeat: a quiet ghost note, no clap
        else { clap(ev.time); snare?.(ev.time, 1); }
        break;
      case 'hat': hat(ev.time, ev.step, nextOf.get(ev)); break;
      case 'bass': bass(ev.time, ev.dur, ev.midi, nextOf.get(ev) ?? Infinity); break;
      case 'chord': chord(ev.time, ev.dur, ev.midi); break;
      case 'lead': lead(ev.time, ev.dur, ev.midi); break;
      default: break;
    }
  }

  const rendered = await ctx.startRendering();
  // Vinyl bed: only when there is something to play over it (an empty song stays exactly silent).
  const bed = P.vinyl && events.length && audible('vinyl') ? vinylBed(P.vinyl, loopLen, sampleRate) : null;
  const chans = [0, 1].map((c) => {
    const src = rendered.getChannelData(c), d = new Float32Array(loopLen);
    for (let i = 0; i < loopLen; i++) d[i] = src[i];
    for (let i = 0; i < tailLen; i++) d[i % loopLen] += src[loopLen + i]; // fold ring-out onto the head
    if (bed) for (let i = 0; i < loopLen; i++) d[i] += bed[c][i];
    for (let i = 0; i < loopLen; i++) d[i] = clamp(Math.tanh(d[i]), -1, 1);
    return d;
  });
  return chans;
}
