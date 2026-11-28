// Measurable properties of the sampled, heavy-drum Hip-hop genre (rich engine + FluidR3 samples).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { startServer } from './server.js';

async function withPage(fn, { blockAudio = false } = {}) {
  const server = await startServer();
  const browser = await chromium.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage();
    const logs = [];
    page.on('pageerror', (e) => console.error('pageerror', e.message));
    page.on('console', (m) => logs.push(`${m.type()}: ${m.text()}`));
    if (blockAudio) await page.route('**/audio/**', (route) => route.abort());
    await page.goto(server.url + '/spike/blank.html');
    return await fn(page, logs);
  } finally {
    await browser.close();
    await server.close();
  }
}

// In-page helpers (string-injected so every evaluate stays self-contained).
const HELPERS = `
  const fft = (re, im) => {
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
  const mid = (buf) => {
    const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
    const m = new Float32Array(L.length);
    for (let i = 0; i < m.length; i++) m[i] = (L[i] + R[i]) / 2;
    return m;
  };
  // Welch-averaged power shares: below 100 Hz and 150-1200 Hz.
  const bands = (x, sr) => {
    const N = 4096, hop = 2048, win = new Float64Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
    let lo = 0, phone = 0, tot = 0;
    const edges = [100, 300, 600, 1200, 2400, 5000], vec = [0, 0, 0, 0, 0, 0];
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let s = 0; s + N <= x.length; s += hop) {
      for (let i = 0; i < N; i++) { re[i] = x[s + i] * win[i]; im[i] = 0; }
      fft(re, im);
      for (let k = 1; k < N / 2; k++) {
        const p = re[k] * re[k] + im[k] * im[k], f = k * sr / N;
        tot += p; if (f < 100) lo += p; if (f >= 150 && f <= 1200) phone += p;
        let b = -1; while (b + 1 < edges.length && f >= edges[b + 1]) b++;
        if (b >= 0) vec[b] += p;
      }
    }
    return { lo: lo / tot, phone: phone / tot, vec: vec.map((v) => v / tot) };
  };
  // Dominant spectral peak in 100-1500 Hz of x[start .. start+len), parabolic-interpolated, in Hz.
  const peakHz = (x, sr, start, len) => {
    const N = 131072, re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < len; i++) re[i] = x[start + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / len));
    fft(re, im);
    const mag = (k) => Math.hypot(re[k], im[k]);
    let best = 0, bk = 0;
    for (let k = Math.ceil(100 * N / sr); k <= Math.floor(1500 * N / sr); k++) if (mag(k) > best) { best = mag(k); bk = k; }
    const a = Math.log(mag(bk - 1)), b = Math.log(mag(bk)), c = Math.log(mag(bk + 1));
    return (bk + 0.5 * (a - c) / (a - 2 * b + c)) * sr / N;
  };
  // Cents from f to the nearest pitch class of any of the given midi notes (fundamental or any octave).
  const centsToClasses = (f, midis) => {
    const m = 69 + 12 * Math.log2(f / 440);
    let best = Infinity;
    for (const n of midis) { let d = ((m - n) % 12 + 18) % 12 - 6; if (Math.abs(d) < Math.abs(best)) best = d; }
    return best * 100;
  };
  const analyse = (buf) => {
    const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L, n = L.length;
    let peak = 0, sumSq = 0, jump = [0, 0];
    for (let i = 0; i < n; i++) { peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); sumSq += (L[i] * L[i] + R[i] * R[i]) / 2; }
    [L, R].forEach((d, c) => { for (let k = -8; k < 8; k++) jump[c] = Math.max(jump[c], Math.abs(d[(n + k + 1) % n] - d[(n + k) % n])); });
    return { channels: buf.numberOfChannels, len: n, peak, rms: Math.sqrt(sumSq / n), jump, ...bands(mid(buf), buf.sampleRate) };
  };
  const rngOf = (seed) => () => {
    seed = (seed + 0x6D2B79F5) >>> 0;
    let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
`;

test('hiphop: starter and random songs are heavy, stereo, seamless and fast enough', { timeout: 300000 }, async () => {
  const r = await withPage((page) => page.evaluate(async (src) => {
    const H = new Function(`${src}; return { analyse, rngOf };`)();
    const { renderLoop, prepareGenre } = await import('/src/audio.js');
    const { getGenre } = await import('/src/genres.js');
    const { createStarterSong, randomizeSong } = await import('/src/song.js');
    const g = getGenre('hiphop');
    const out = [];
    let t0 = performance.now();
    const cold = await renderLoop(createStarterSong(g), g); // includes fetching + decoding the samples
    const coldMs = performance.now() - t0;
    out.push({ name: 'starter', ...H.analyse(cold), ms: coldMs });
    t0 = performance.now();
    const warm = await renderLoop(createStarterSong(g), g);
    const warmMs = performance.now() - t0;
    await prepareGenre(g);
    for (const seed of [3, 11, 99]) {
      const s = randomizeSong(g, H.rngOf(seed));
      const t = performance.now();
      out.push({ name: `random${seed}`, ...H.analyse(await renderLoop(s, g)), ms: performance.now() - t });
    }
    return { out, warmMs, engine: g.sound.engine, warmPeak: H.analyse(warm).peak };
  }, HELPERS));
  assert.equal(r.engine, 'rich');
  console.log('HIPHOP warm starter render ms', Math.round(r.warmMs));
  for (const x of r.out) {
    console.log('HIPHOP', x.name, `${Math.round(x.ms)}ms rms=${x.rms.toFixed(3)} peak=${x.peak.toFixed(3)} lo<100=${x.lo.toFixed(3)} 150-1200=${x.phone.toFixed(3)} jump=${x.jump.map((v) => v.toFixed(3))}`);
    assert.equal(x.channels, 2, x.name);
    assert.equal(x.len, 15 * 44100, x.name);
    assert.ok(x.peak <= 1, `${x.name} peak ${x.peak}`);
    assert.ok(x.rms > 0.07 && x.rms < 0.3, `${x.name} rms ${x.rms}`);
    for (const c of [0, 1]) assert.ok(x.jump[c] < 0.2, `${x.name} ch${c} seam jump ${x.jump[c]}`);
    assert.ok(x.ms < 6000, `${x.name} render took ${x.ms} ms`);
  }
  const s = r.out[0];
  assert.ok(s.peak <= 0.95, `starter peak ${s.peak}`);
  assert.ok(s.rms >= 0.12 && s.rms <= 0.25, `starter rms ${s.rms}`);
  assert.ok(s.lo > 0.15, `starter must keep real sub energy, lo share ${s.lo}`);
  assert.ok(s.phone > 0.2, `starter must carry phone-speaker energy, 150-1200 Hz share ${s.phone}`);
});

test('hiphop: the empty song is exactly silent, a vinyl bed exists only when notes exist', { timeout: 120000 }, async () => {
  const r = await withPage((page) => page.evaluate(async () => {
    const { renderLoop } = await import('/src/audio.js');
    const { getGenre } = await import('/src/genres.js');
    const { createEmptySong } = await import('/src/song.js');
    const g = getGenre('hiphop');
    const sr = 44100;
    const empty = await renderLoop(createEmptySong(g), g);
    let emax = 0;
    for (let c = 0; c < 2; c++) { const d = empty.getChannelData(c); for (let i = 0; i < d.length; i++) emax = Math.max(emax, Math.abs(d[i])); }
    const one = createEmptySong(g); one.drums.kick[0] = true; // kicks at 0, 3.75, 7.5, 11.25 s: after 12.5 s only the bed is left
    const withBed = await renderLoop(one, g);
    const stem = await renderLoop(one, g, sr, { only: ['kick'] });
    const stat = (b) => {
      let s = 0, mx = 0, n = 0;
      for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 12.5 * sr; i < 14.9 * sr; i++) { s += d[i] * d[i]; mx = Math.max(mx, Math.abs(d[i])); n++; } }
      return { rms: Math.sqrt(s / n), max: mx };
    };
    return { emax, echan: empty.numberOfChannels, elen: empty.length, bed: stat(withBed), stem: stat(stem) };
  }));
  console.log('VINYL bed late-region rms', r.bed.rms.toExponential(2), 'max', r.bed.max.toFixed(4), '| kick stem max', r.stem.max.toExponential(1));
  assert.equal(r.echan, 2);
  assert.equal(r.elen, 15 * 44100);
  assert.equal(r.emax, 0, 'empty song must be exactly silent');
  assert.ok(r.bed.rms > 5e-4 && r.bed.rms < 0.02, `bed should be audible but quiet, rms ${r.bed.rms}`);
  assert.ok(r.bed.max / r.bed.rms > 5, `bed should contain crackle peaks, crest ${r.bed.max / r.bed.rms}`);
  assert.ok(r.stem.max < 1e-5, `a stem render has no bed, got ${r.stem.max}`);
});

test('hiphop: sample pack is complete, small, and the sampler maps notes within +-2 semitones', { timeout: 120000 }, async () => {
  const root = new URL('../../public/audio/fluidr3/', import.meta.url);
  let total = 0;
  for (const set of ['electric_piano_1', 'vibraphone']) {
    const files = (await readdir(new URL(`${set}/`, root))).filter((f) => f.endsWith('.mp3'));
    assert.ok(files.length >= 14 && files.length <= 24, `${set} has ${files.length} notes`);
    for (const f of files) {
      const b = await readFile(new URL(`${set}/${f}`, root));
      total += b.length;
      assert.ok((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0), `${set}/${f} is not mp3`);
    }
  }
  assert.ok(total < 1.5e6, `sample pack ${total} bytes`);
  assert.ok((await stat(new URL('../../public/audio/LICENSES.md', import.meta.url))).size > 100);

  const r = await withPage((page, logs) => page.evaluate(async () => {
    const { loadSampleSet, nearestSample, SAMPLE_MIDI } = await import('/src/synth/samples.js');
    const t0 = performance.now();
    const set = await loadSampleSet('electric_piano_1');
    const firstMs = performance.now() - t0;
    const again = await loadSampleSet('electric_piano_1');
    const buf = [...set.values()][0];
    const missing = await loadSampleSet('does_not_exist');
    await loadSampleSet('does_not_exist');
    const fake = new Map(SAMPLE_MIDI.map((m) => [m, { m }]));
    let worst = 0;
    for (let m = SAMPLE_MIDI[0] - 2; m <= SAMPLE_MIDI[SAMPLE_MIDI.length - 1] + 2; m++) {
      const s = nearestSample(fake, m);
      worst = Math.max(worst, Math.abs(12 * Math.log2(s.rate)), Math.abs(s.sample.m + 12 * Math.log2(s.rate) - m));
    }
    return { size: set.size, cached: again === set, dur: buf.duration, ch: buf.numberOfChannels, sr: buf.sampleRate, firstMs, missing: missing.size, worst, none: nearestSample(new Map(), 60) };
  }).then(async (x) => ({ ...x, warns: logs.filter((l) => l.startsWith('warning') && l.includes('does_not_exist')).length })));
  console.log('SAMPLES', JSON.stringify(r), 'bytes', total);
  assert.ok(r.size >= 14, 'samples decoded');
  assert.ok(r.cached, 'cached');
  assert.ok(r.dur > 2.5, `sample length ${r.dur}`);
  assert.equal(r.sr, 44100);
  assert.equal(r.missing, 0, 'missing set resolves empty, never rejects');
  assert.equal(r.warns, 1, 'warns once per failed set');
  assert.ok(r.worst <= 2.0001, `max pitch shift ${r.worst}`);
  assert.equal(r.none, null);
});

test('hiphop: keys are really the samples, re-pitched to the right notes (within 25 cents)', { timeout: 300000 }, async () => {
  const r = await withPage((page) => page.evaluate(async (src) => {
    const H = new Function(`${src}; return { peakHz, centsToClasses };`)();
    const { renderLoop } = await import('/src/audio.js');
    const { getGenre } = await import('/src/genres.js');
    const { createEmptySong } = await import('/src/song.js');
    const { loadSampleSet, nearestSample } = await import('/src/synth/samples.js');
    const g = getGenre('hiphop');
    const set = await loadSampleSet('electric_piano_1');
    const barDur = 60 / g.bpm * 4;
    const rows = [];
    for (const sr of [44100, 48000]) {
      for (const p of sr === 44100 ? [0, 1, 2] : [0]) {
        const song = createEmptySong(g); song.progression = p; song.chords[0] = true;
        const buf = await renderLoop(song, g, sr, { only: ['chord'] });
        const x = new Float32Array(buf.length);
        for (let i = 0; i < x.length; i++) x[i] = (buf.getChannelData(0)[i] + buf.getChannelData(1)[i]) / 2;
        for (let bar = 0; bar < 4; bar++) {
          const ch = g.progressions[p][bar % g.progressions[p].length], root = g.keyMidi + ch.root;
          const triad = [root, root + (ch.minor ? 3 : 4), root + 7];
          const f = H.peakHz(x, sr, Math.round((bar * barDur + 0.08) * sr), Math.round(0.8 * sr));
          rows.push({ sr, p, bar, triad, f, cents: H.centsToClasses(f, triad), shifts: triad.map((m) => 12 * Math.log2(nearestSample(set, m).rate)) });
        }
      }
    }
    return rows;
  }, HELPERS));
  const seenRoots = new Set();
  for (const x of r) {
    seenRoots.add(x.triad[0]);
    console.log('PITCH', `sr=${x.sr} prog=${x.p} bar=${x.bar} triad=${x.triad} peak=${x.f.toFixed(1)}Hz off=${x.cents.toFixed(1)}c shifts=${x.shifts.map((s) => s.toFixed(0))}`);
    assert.ok(Math.abs(x.cents) <= 25, `peak ${x.f} Hz is ${x.cents} cents from the triad ${x.triad}`);
    assert.ok(x.f > 100 && x.f < 1500);
  }
  assert.ok(seenRoots.size >= 3, `need >= 3 different chord roots, got ${[...seenRoots]}`);
  assert.ok(r.some((x) => x.shifts.some((s) => Math.abs(s) >= 0.99)), 'at least one chord needs the maximum pitch shift');
});

test('hiphop: a blocked sample fetch falls back to synthesis (still stereo, never silent, never throws)', { timeout: 300000 }, async () => {
  const run = (blockAudio) => withPage((page, logs) => page.evaluate(async (src) => {
    const H = new Function(`${src}; return { analyse, mid, bands };`)();
    const { renderLoop } = await import('/src/audio.js');
    const { getGenre } = await import('/src/genres.js');
    const { createStarterSong } = await import('/src/song.js');
    const { loadSampleSet } = await import('/src/synth/samples.js');
    const g = getGenre('hiphop');
    const size = (await loadSampleSet('electric_piano_1')).size;
    let error = null, a = null, keys = null;
    try {
      a = H.analyse(await renderLoop(createStarterSong(g), g));
      const k = await renderLoop(createStarterSong(g), g, 44100, { only: ['chord'] });
      const m = H.mid(k);
      keys = { zero: m.every((v) => v === 0), lo: H.bands(m, 44100) };
    } catch (e) { error = String(e); }
    return { size, error, a, keys };
  }, HELPERS).then((x) => ({ ...x, warned: logs.some((l) => l.startsWith('warning')) })), { blockAudio });
  const ok = await run(false), blocked = await run(true);
  console.log('FALLBACK sizes', ok.size, blocked.size, 'blocked rms', blocked.a?.rms.toFixed(3), 'warned', blocked.warned);
  assert.equal(blocked.error, null);
  assert.equal(blocked.size, 0);
  assert.ok(ok.size >= 14);
  assert.equal(blocked.a.channels, 2);
  assert.equal(blocked.a.len, 15 * 44100);
  assert.ok(blocked.a.rms > 0.05, `fallback rms ${blocked.a.rms}`);
  assert.ok(blocked.a.peak <= 1);
  assert.equal(blocked.keys.zero, false, 'keys fall back to synth, not silence');
  assert.ok(blocked.warned, 'a console warning explains the fallback');
  // The sampled render differs from the synth fallback in its spectrum (so samples really are in use).
  const d = ok.keys.lo.vec.reduce((acc, v, i) => acc + Math.abs(v - blocked.keys.lo.vec[i]), 0);
  console.log('FALLBACK keys band vectors sampled', JSON.stringify(ok.keys.lo.vec.map((v) => +v.toFixed(3))), 'synth', JSON.stringify(blocked.keys.lo.vec.map((v) => +v.toFixed(3))), 'L1', d.toFixed(3));
  assert.ok(d > 0.1, `sampled and fallback keys should sound different, d=${d}`);
});

test('hiphop: the 808 bass carries phone-audible harmonics (150-1200 Hz) AND real sub energy', { timeout: 300000 }, async () => {
  const r = await withPage((page) => page.evaluate(async (src) => {
    const H = new Function(`${src}; return { mid, bands, rngOf };`)();
    const { renderLoop } = await import('/src/audio.js');
    const { getGenre } = await import('/src/genres.js');
    const { createStarterSong, createEmptySong, randomizeSong } = await import('/src/song.js');
    const g = getGenre('hiphop');
    const out = {};
    const starter = createStarterSong(g);
    out.starter = H.bands(H.mid(await renderLoop(starter, g, 44100, { only: ['bass'] })), 44100);
    out.random = H.bands(H.mid(await renderLoop(randomizeSong(g, H.rngOf(5)), g, 44100, { only: ['bass'] })), 44100);
    const kickOnly = createEmptySong(g); kickOnly.drums.kick = starter.drums.kick;
    out.kick = H.bands(H.mid(await renderLoop(kickOnly, g, 44100, { only: ['kick'] })), 44100);
    return out;
  }, HELPERS));
  console.log('BASS bands', JSON.stringify(r));
  for (const k of ['starter', 'random']) {
    assert.ok(r[k].phone >= 0.2, `${k} bass 150-1200 Hz share ${r[k].phone}`);
    assert.ok(r[k].lo >= 0.2, `${k} bass < 100 Hz share ${r[k].lo}`);
  }
  assert.ok(r.kick.phone >= 0.1 && r.kick.lo >= 0.2, `kick shares ${JSON.stringify(r.kick)}`);
});

test('hiphop: 16th-note swing delays odd steps by about (2*swing-1) steps, even steps stay on the grid', { timeout: 300000 }, async () => {
  const r = await withPage((page) => page.evaluate(async () => {
    const { renderLoop } = await import('/src/audio.js');
    const { getGenre } = await import('/src/genres.js');
    const { createEmptySong } = await import('/src/song.js');
    const g = getGenre('hiphop');
    const sr = 44100, stepDur = 60 / g.bpm / 4;
    const onsets = (buf, steps, frac) => { // first sample >= frac * local peak, per step, in ms from the straight grid
      const d = buf.getChannelData(0), res = [];
      for (const k of steps) {
        const a = Math.max(0, Math.round((k * stepDur - 0.02) * sr)), b = Math.round((k * stepDur + 0.12) * sr);
        let pk = 0;
        for (let i = a; i < b; i++) pk = Math.max(pk, Math.abs(d[i]));
        let i = a; while (i < b && Math.abs(d[i]) < frac * pk) i++;
        res.push((i / sr - k * stepDur) * 1000);
      }
      return res;
    };
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    const hats = createEmptySong(g); hats.drums.hat = hats.drums.hat.map(() => true);
    const hb = await renderLoop(hats, g, sr, { only: ['hat'] });
    const all = Array.from({ length: 64 }, (_, i) => i);
    const hat = onsets(hb, all, 0.25);
    const kickAt = async (steps) => { const s = createEmptySong(g); for (const k of steps) s.drums.kick[k] = true; return renderLoop(s, g, sr, { only: ['kick'] }); };
    const evenK = await kickAt([0, 4, 8, 12]), oddK = await kickAt([1, 5, 9, 13]);
    const ks = (steps) => [0, 1, 2, 3].flatMap((bar) => steps.map((k) => bar * 16 + k));
    const kEven = onsets(evenK, ks([0, 4, 8, 12]), 0.1), kOdd = onsets(oddK, ks([1, 5, 9, 13]), 0.1);
    return {
      swing: g.sound.rich.swing, stepMs: stepDur * 1000,
      hatEven: mean(hat.filter((_, i) => i % 2 === 0)), hatOdd: mean(hat.filter((_, i) => i % 2 === 1)),
      hatEvenSpread: Math.max(...hat.filter((_, i) => i % 2 === 0)) - Math.min(...hat.filter((_, i) => i % 2 === 0)),
      kickEven: mean(kEven), kickOdd: mean(kOdd),
    };
  }));
  const expected = (2 * r.swing - 1) * r.stepMs;
  console.log('SWING expected ms', expected.toFixed(1), 'hat odd-even', (r.hatOdd - r.hatEven).toFixed(1), 'kick odd-even', (r.kickOdd - r.kickEven).toFixed(1), JSON.stringify(r));
  assert.ok(r.swing >= 0.55 && r.swing <= 0.66, `swing ${r.swing}`);
  assert.ok(Math.abs(r.hatOdd - r.hatEven - expected) < 6, `hat swing ${r.hatOdd - r.hatEven} vs ${expected}`);
  assert.ok(Math.abs(r.kickOdd - r.kickEven - expected) < 6, `kick swing ${r.kickOdd - r.kickEven} vs ${expected}`);
  // Chromium's compressor adds ~6.5 ms of look-ahead latency to everything, so "on the grid" means 0..12 ms.
  assert.ok(r.hatEven > 0 && r.hatEven < 12 && r.kickEven > 0 && r.kickEven < 12, 'even steps stay on the grid');
  assert.ok(r.hatEvenSpread < 4, `even-step hat onsets are steady, spread ${r.hatEvenSpread}`);
});

test('credits: the app links to /credits.html, which names FluidR3 and CC BY 3.0', { timeout: 60000 }, async () => {
  const server = await startServer();
  const browser = await chromium.launch({ args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.route('**/api/me', (route) => route.fulfill({ contentType: 'application/json', body: '{"member":false}' }));
    await page.goto(`${server.url}/?lang=en`);
    const link = page.locator('#credits-link');
    await link.waitFor();
    assert.equal(await link.getAttribute('href'), '/credits.html');
    assert.match(await link.textContent(), /Credits/);
    await page.locator('[data-genre="lofi"]').click();
    await page.locator('#editor').waitFor();
    assert.equal(await page.locator('#credits-link').count(), 1, 'link stays in the editor too');
    const res = await fetch(`${server.url}/credits.html`);
    assert.equal(res.status, 200);
    const html = await res.text();
    for (const s of ['CC BY 3.0', 'FluidR3', 'Frank Wen', 'gleitz/midi-js-soundfonts', 'https://creativecommons.org/licenses/by/3.0/']) assert.ok(html.includes(s), s);
  } finally {
    await browser.close();
    await server.close();
  }
});
