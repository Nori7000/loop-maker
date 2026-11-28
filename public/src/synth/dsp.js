// Small deterministic DSP helpers for the rich engine (no Math.random anywhere: renders are reproducible).

// Cheap integer hash -> [0, 1). Used for velocity variation and noise start offsets.
export function hash01(n) {
  let x = (Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

// Seeded white noise, 1 channel, looped by callers.
export function noiseBuffer(ctx, seconds = 2, seed = 12345) {
  const buf = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  let s = seed >>> 0;
  for (let i = 0; i < d.length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    d[i] = s / 0x80000000 - 1;
  }
  return buf;
}

// Stereo room impulse response: decorrelated exponentially decaying noise per channel, progressively
// darker with time (one-pole low-pass whose cutoff falls), with a short pre-delay.
export function impulseResponse(ctx, { seconds = 2, decayDb = 60, lowpassHz = 6000, endLowpassHz = 1500, predelay = 0.012 } = {}) {
  const sr = ctx.sampleRate, len = Math.ceil(sr * seconds), pre = Math.floor(sr * predelay);
  const ir = ctx.createBuffer(2, len, sr);
  const k = (decayDb / 20) * Math.LN10 / seconds; // amplitude decay rate
  for (let c = 0; c < 2; c++) {
    const d = ir.getChannelData(c);
    let s = (c ? 0x2545f491 : 0x1b873593) >>> 0, y = 0;
    for (let i = pre; i < len; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      const white = s / 0x80000000 - 1, t = (i - pre) / sr;
      const fc = lowpassHz + (endLowpassHz - lowpassHz) * Math.min(1, t / seconds);
      const a = 1 - Math.exp(-2 * Math.PI * fc / sr);
      y += a * (white - y);
      d[i] = y * Math.exp(-k * t) * Math.min(1, t / 0.004); // 4 ms fade-in avoids a click at the front
    }
  }
  return ir;
}

// Soft-clip transfer curve for a WaveShaperNode: tanh(drive * x) normalised to unity peak.
// bias > 0 shifts the operating point so the curve is asymmetric and adds even harmonics (2f, 4f, ...).
export function saturationCurve(drive, n = 2048, bias = 0) {
  if (bias) n |= 1; // odd length: a sample sits exactly at x = 0, so silence in stays exactly silence out
  const c = new Float32Array(n), off = Math.tanh(drive * bias);
  let peak = 0;
  for (let i = 0; i < n; i++) { c[i] = Math.tanh(drive * ((i / (n - 1)) * 2 - 1 + bias)) - off; peak = Math.max(peak, Math.abs(c[i])); }
  for (let i = 0; i < n; i++) c[i] /= peak;
  return c;
}

// Loop-safe vinyl bed: stereo band-limited hiss plus sparse heavy-tailed crackle. Everything wraps around the
// loop (filters are primed with the end of the noise), so the seam is as smooth as anywhere else.
// V: { hiss (rms), hissHz, hissLowHz, crackleRate (per second), crackle (peak amplitude) }
export function vinylBed(V, loopLen, sr) {
  const out = [new Float32Array(loopLen), new Float32Array(loopLen)];
  const prime = Math.min(loopLen, 8192);
  for (let c = 0; c < 2; c++) {
    let s = (c ? 0xa5a5f00d : 0x1234abcd) >>> 0;
    const white = new Float32Array(loopLen);
    for (let i = 0; i < loopLen; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; white[i] = s / 0x80000000 - 1; }
    const aHi = 1 - Math.exp((-2 * Math.PI * V.hissHz) / sr), aLo = 1 - Math.exp((-2 * Math.PI * V.hissLowHz) / sr);
    let yHi = 0, yLo = 0, sq = 0;
    const d = out[c];
    for (let i = -prime; i < loopLen; i++) {
      const x = white[(i + loopLen) % loopLen];
      yHi += aHi * (x - yHi); yLo += aLo * (x - yLo);
      if (i >= 0) { d[i] = yHi - yLo; sq += d[i] * d[i]; }
    }
    const g = V.hiss / Math.sqrt(sq / loopLen);
    for (let i = 0; i < loopLen; i++) d[i] *= g;
  }
  let s = 0x7f4a7c15;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const n = Math.round(V.crackleRate * (loopLen / sr));
  for (let k = 0; k < n; k++) {
    const pos = Math.floor(rnd() * loopLen), r = rnd();
    const amp = V.crackle * r * r * r * (rnd() < 0.5 ? -1 : 1), tau = (0.0002 + rnd() * 0.0012) * sr, pan = 0.2 + 0.6 * rnd();
    for (let j = 0, e = 1; j < tau * 7 && e > 0.001; j++) {
      e = Math.exp(-j / tau);
      const i = (pos + j) % loopLen;
      out[0][i] += amp * e * (1 - pan) * 1.4; out[1][i] += amp * e * pan * 1.4;
    }
  }
  return out;
}
