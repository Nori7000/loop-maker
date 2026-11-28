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
export function saturationCurve(drive, n = 2048) {
  const c = new Float32Array(n), norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) c[i] = Math.tanh(drive * ((i / (n - 1)) * 2 - 1)) / norm;
  return c;
}
