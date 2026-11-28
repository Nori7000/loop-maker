// Measurable properties of the 'rich' (produced-sound) rendering engine, used by the EDM genre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { startServer } from './server.js';

async function withPage(fn) {
  const server = await startServer();
  const browser = await chromium.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error('pageerror', e.message));
    await page.goto(server.url + '/spike/blank.html');
    return await fn(page);
  } finally {
    await browser.close();
    await server.close();
  }
}

// Shared in-page helpers (string-injected so each evaluate stays self-contained).
const HELPERS = `
  const fft = (re, im) => { // in-place radix-2
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = i + k + len / 2;
          const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  };
  const shares = (x, sr) => { // Welch-averaged power spectrum -> LF (<120 Hz) and HF (>6 kHz) shares
    const N = 4096, hop = 2048, win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    let lf = 0, hf = 0, tot = 0;
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let s = 0; s + N <= x.length; s += hop) {
      for (let i = 0; i < N; i++) { re[i] = x[s + i] * win[i]; im[i] = 0; }
      fft(re, im);
      for (let k = 1; k < N / 2; k++) {
        const p = re[k] * re[k] + im[k] * im[k], f = k * sr / N;
        tot += p; if (f < 120) lf += p; if (f > 6000) hf += p;
      }
    }
    return { lf: lf / tot, hf: hf / tot };
  };
  const rngOf = (seed) => () => { // mulberry32
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const analyse = (buf) => {
    const sr = buf.sampleRate, L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
    const n = L.length, mid = new Float32Array(n);
    let peak = 0, sumSq = 0, mE = 0, sE = 0, wrap = [0, 0], jump = [0, 0];
    for (let i = 0; i < n; i++) {
      peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
      sumSq += (L[i] * L[i] + R[i] * R[i]) / 2;
      const m = (L[i] + R[i]) / 2, s = (L[i] - R[i]) / 2;
      mid[i] = m; mE += m * m; sE += s * s;
    }
    [L, R].forEach((d, c) => {
      wrap[c] = Math.abs(d[n - 1] - d[0]);
      for (let k = -8; k < 8; k++) jump[c] = Math.max(jump[c], Math.abs(d[(n + k + 1) % n] - d[(n + k) % n]));
    });
    return { channels: buf.numberOfChannels, len: n, peak, rms: Math.sqrt(sumSq / n), side: sE / mE, wrap, jump, ...shares(mid, sr) };
  };
`;

test('rich EDM: starter song and random songs are produced-sounding stereo loops', { timeout: 300000 }, async () => {
  const r = await withPage((page) => page.evaluate(async (helpers) => {
    const H = new Function(`${helpers}; return { analyse, rngOf };`)();
    const { renderLoop } = await import('/src/audio.js');
    const { getGenre } = await import('/src/genres.js');
    const { createStarterSong, randomizeSong } = await import('/src/song.js');
    const g = getGenre('edm');
    const out = [];
    const t0 = performance.now();
    out.push({ name: 'starter', ...H.analyse(await renderLoop(createStarterSong(g), g)), ms: performance.now() - t0 });
    for (const seed of [1, 7, 42]) {
      const s = randomizeSong(g, H.rngOf(seed));
      const t = performance.now();
      out.push({ name: `random${seed}`, ...H.analyse(await renderLoop(s, g)), ms: performance.now() - t });
    }
    return out;
  }, HELPERS));
  for (const x of r) {
    console.log('RICH', x.name, `${Math.round(x.ms)}ms rms=${x.rms.toFixed(3)} peak=${x.peak.toFixed(3)} side/mid=${x.side.toFixed(3)} lf=${x.lf.toFixed(3)} hf=${x.hf.toFixed(4)} wrap=${x.wrap.map((v) => v.toFixed(3))} jump=${x.jump.map((v) => v.toFixed(3))}`);
    assert.equal(x.channels, 2, x.name);
    assert.equal(x.len, 15 * 44100, x.name);
    assert.ok(x.peak <= 1, `${x.name} peak ${x.peak}`);
    assert.ok(x.rms > 0.08 && x.rms < 0.35, `${x.name} rms ${x.rms}`);
    assert.ok(x.side > 0.03, `${x.name} stereo side/mid ${x.side}`);
    assert.ok(x.lf > 0.25, `${x.name} low-frequency share ${x.lf}`);
    assert.ok(x.hf > 0.005, `${x.name} high-frequency share ${x.hf}`);
    for (const c of [0, 1]) {
      assert.ok(x.wrap[c] < 0.2, `${x.name} ch${c} wrap ${x.wrap[c]}`);
      assert.ok(x.jump[c] < 0.2, `${x.name} ch${c} jump ${x.jump[c]}`);
    }
    assert.ok(x.ms < 6000, `${x.name} render took ${x.ms} ms`);
  }
  assert.ok(r[0].peak <= 0.95, `starter peak ${r[0].peak}`);
});

test('rich EDM: chords duck (sidechain pump) at every kick', { timeout: 120000 }, async () => {
  const r = await withPage((page) => page.evaluate(async () => {
    const { renderLoop } = await import('/src/audio.js');
    const { getGenre } = await import('/src/genres.js');
    const { createEmptySong } = await import('/src/song.js');
    const g = getGenre('edm');
    const stepDur = 60 / g.bpm / 4, sr = 44100;
    const song = createEmptySong(g);
    song.chords[0] = true; song.chords[8] = true;
    const withKick = structuredClone(song);
    withKick.drums.kick[4] = true; withKick.drums.kick[12] = true; // off the chord attacks, mid-sustain
    const piped = await renderLoop(withKick, g, sr, { only: ['chord'] });
    const control = await renderLoop(song, g, sr, { only: ['chord'] });
    const rms = (d, a, b) => { let s = 0; const i0 = Math.round(a * sr), i1 = Math.round(b * sr); for (let i = i0; i < i1; i++) s += d[i] * d[i]; return Math.sqrt(s / (i1 - i0)); };
    const dips = [];
    for (let bar = 0; bar < 7; bar++) for (const st of [4, 12]) {
      const t = (bar * 16 + st) * stepDur;
      const ch = piped.getChannelData(0), cc = control.getChannelData(0);
      const dB = (d) => 20 * Math.log10(rms(d, t + 0.03, t + 0.07) / rms(d, t - 0.04, t - 0.005));
      dips.push(dB(cc) - dB(ch)); // extra drop caused by the kick, relative to the unducked control
    }
    return { dips, ch: piped.numberOfChannels };
  }));
  const mean = r.dips.reduce((a, b) => a + b, 0) / r.dips.length;
  console.log('PUMP dip dB mean', mean.toFixed(2), 'min', Math.min(...r.dips).toFixed(2));
  assert.equal(r.ch, 2);
  assert.ok(Math.min(...r.dips) > 3, `every kick should dip chords by > 3 dB, got ${r.dips}`);
});

test('rich EDM: the final bar\'s reverb tail folds onto the head; empty song is pure silence; render is deterministic', { timeout: 180000 }, async () => {
  const r = await withPage((page) => page.evaluate(async () => {
    const { renderLoop } = await import('/src/audio.js');
    const { getGenre } = await import('/src/genres.js');
    const { createEmptySong, createStarterSong } = await import('/src/song.js');
    const g = getGenre('edm');
    const headE = (b) => { let s = 0; const n = Math.round(0.2 * b.sampleRate); for (let c = 0; c < b.numberOfChannels; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) s += d[i] * d[i]; } return s; };
    const base = createEmptySong(g); base.drums.kick[8] = true; // something audible, but nothing near the end
    const loud = structuredClone(base); loud.chords[15] = true; loud.melody[15] = 0;
    const bBase = await renderLoop(base, g), bLoud = await renderLoop(loud, g);
    const empty = await renderLoop(createEmptySong(g), g);
    let emax = 0;
    for (let c = 0; c < empty.numberOfChannels; c++) { const d = empty.getChannelData(c); for (let i = 0; i < d.length; i++) emax = Math.max(emax, Math.abs(d[i])); }
    const a = await renderLoop(createStarterSong(g), g), b = await renderLoop(createStarterSong(g), g);
    let maxDiff = 0; // Chromium sums simultaneous inputs in an unspecified order, so allow float-LSB noise
    for (let c = 0; c < 2; c++) { const x = a.getChannelData(c), y = b.getChannelData(c); for (let i = 0; i < x.length; i++) maxDiff = Math.max(maxDiff, Math.abs(x[i] - y[i])); }
    const lofi = getGenre('lofi');
    const legacy = await renderLoop(createStarterSong(lofi), lofi);
    return { base: headE(bBase), loud: headE(bLoud), emax, echan: empty.numberOfChannels, elen: empty.length, maxDiff, legacyChannels: legacy.numberOfChannels };
  }));
  console.log('FOLD head energy base', r.base.toExponential(2), 'loud', r.loud.toExponential(2));
  assert.ok(r.loud > r.base * 1.5 + 1e-6, `tail not folded: ${r.loud} vs ${r.base}`);
  assert.equal(r.echan, 2);
  assert.equal(r.elen, 15 * 44100);
  assert.equal(r.emax, 0, 'empty song must be exactly silent');
  assert.ok(r.maxDiff < 1e-4, `two renders must match (inaudibly), max diff ${r.maxDiff}`);
  assert.equal(r.legacyChannels, 1, 'genres without engine:rich keep the mono path');
});
