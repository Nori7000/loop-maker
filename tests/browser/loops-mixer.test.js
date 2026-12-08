import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { startServer } from './server.js';
import { wavBytes, testManifest } from './wav.js';

let server, browser;
before(async () => {
  server = await startServer();
  browser = await chromium.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
});
after(async () => { await browser?.close(); await server?.close(); });

const SR = 44100;
const sine = (f, a, sign = 1) => (i, sr) => sign * a * Math.sin((2 * Math.PI * f * i) / sr);
const impulse = (a) => (i) => (i === 0 ? a : 0);
// 128 BPM = 8 bars of 1.875 s (not a whole number of samples, on purpose).
const manifest = () => testManifest('testg', { bpm: 128, bars: 8 });
const BAR = 15 / 8;

// Page-side helpers. The mixer is observed through its optional `destination` option: an AudioWorklet
// (runs on the audio thread, so a busy main thread cannot drop samples) records the left channel.
const PAGE_HELPERS = `
window.__h = {
  async capture(ctx) {
    const src = 'class Rec extends AudioWorkletProcessor {' +
      'constructor(){super();this.chunks=[];this.port.onmessage=()=>{this.port.postMessage(this.chunks);this.chunks=[];};}' +
      'process(inputs){const ch=inputs[0][0];this.chunks.push(ch?Float32Array.from(ch):new Float32Array(128));return true;}}' +
      'registerProcessor("rec",Rec);';
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
    const node = new AudioWorkletNode(ctx, 'rec', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], channelCount: 2, channelCountMode: 'explicit' });
    node.connect(ctx.destination);
    return {
      node,
      async stop() {
        const chunks = await new Promise((res) => { node.port.onmessage = (e) => res(e.data); node.port.postMessage('flush'); });
        const out = new Float32Array(chunks.length * 128);
        chunks.forEach((c, i) => out.set(c, i * 128));
        node.disconnect();
        return out;
      },
    };
  },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};
`;

async function newPage(files = {}, mf = manifest()) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(PAGE_HELPERS);
  await page.route('**/audio/loops/testg/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    if (name === 'manifest.json') return route.fulfill({ contentType: 'application/json', body: JSON.stringify(mf) });
    if (name in files) return route.fulfill({ contentType: 'audio/wav', body: files[name] });
    return route.fulfill({ status: 404, body: 'nope' });
  });
  await page.goto(server.url + '/spike/blank.html');
  return { page, errors };
}

const wav = (fn) => wavBytes({ seconds: 15, fn });

// A set of fixtures: per part, an impulse at loop offset 0 plus a slow-ish tone
// is not needed here; each test builds the files it needs.
const clockBass = () => wav(impulse(0.5)); // single sample at loop offset 0: the test's clock for "start time"

test('all chosen parts start on the same sample: four impulses at loop offset 0 arrive as one summed sample', async () => {
  const files = {
    'd1.wav': wav(impulse(0.5)), 'b1.wav': wav(impulse(0.4)), 'k1.wav': wav(impulse(0.3)), 'l1.wav': wav(impulse(0.2)),
  };
  const { page, errors } = await newPage(files);
  const r = await page.evaluate(async () => {
    const { createMixer, PART_GAIN } = await import('/src/loops/mixer.js');
    const ctx = new AudioContext({ sampleRate: 44100 });
    const cap = await window.__h.capture(ctx);
    const mixer = createMixer(ctx, { destination: cap.node });
    await mixer.load('testg');
    await mixer.setMix({ drums: 'd1', bass: 'b1', keys: 'k1', lead: 'l1' });
    await mixer.start();
    await window.__h.sleep(900);
    mixer.stop();
    const out = await cap.stop();
    const hits = [];
    for (let i = 0; i < out.length; i++) if (Math.abs(out[i]) > 1e-6) hits.push([i, out[i]]);
    const expected = 0.7 * (0.5 * PART_GAIN.drums + 0.4 * PART_GAIN.bass + 0.3 * PART_GAIN.keys + 0.2 * PART_GAIN.lead);
    return { hits, expected, playing: mixer.playing };
  });
  assert.equal(r.hits.length, 1, `expected one non-zero sample, got ${JSON.stringify(r.hits)}`);
  assert.ok(Math.abs(r.hits[0][1] - r.expected) < 0.01, `summed impulse ${r.hits[0][1]} vs ${r.expected}`);
  assert.equal(r.playing, false);
  assert.deepEqual(errors, []);
  await page.close();
});

// Shared page-side analysis for the switch tests. Parts: bass b1 = clock impulse at offset 0; drums are +/-/half sines of one frequency.
const switchFiles = () => ({
  'b1.wav': clockBass(),
  'd1.wav': wav(sine(100.2, 0.5, 1)),
  'd2.wav': wav(sine(100.2, 0.5, -1)),
  'd3.wav': wav(sine(100.2, 0.25, 1)),
});

// Runs a scenario in the page; `script` receives { mixer, ctx, sleep } and may call setMix. Returns analysis data.
async function runSwitch(page, scenario) {
  return page.evaluate(async (scenarioSrc) => {
    const { createMixer } = await import('/src/loops/mixer.js');
    const ctx = new AudioContext({ sampleRate: 44100 });
    const cap = await window.__h.capture(ctx);
    const mixer = createMixer(ctx, { destination: cap.node });
    await mixer.load('testg');
    await mixer.setMix({ drums: 'd1', bass: 'b1', keys: null, lead: null });
    await mixer.start();
    const t0 = performance.now();
    await new Function('mixer', 'sleep', `return (async () => { ${scenarioSrc} })()`)(mixer, window.__h.sleep);
    const wait = 1.875 * 1000 * 2.3 - (performance.now() - t0); // run into the second bar and a bit beyond
    if (wait > 0) await window.__h.sleep(wait);
    mixer.stop();
    const out = await cap.stop();
    const sr = 44100;
    let n0 = 0; while (n0 < out.length && Math.abs(out[n0]) < 0.05) n0++; // the bass impulse = loop offset 0
    // projection of out onto the reference sine of the loop, over [from, to) seconds of loop time
    const proj = (from, to) => {
      let sxy = 0, sxx = 0;
      for (let i = Math.round(from * sr); i < Math.round(to * sr); i++) { const ref = Math.sin(2 * Math.PI * 100.2 * i / sr); const y = out[n0 + i]; sxy += y * ref; sxx += ref * ref; }
      return sxy / sxx;
    };
    // first 1 ms window (from 0.3 s on) whose projection on the reference sine is negative or small relative to the start
    const base = proj(0.2, 0.3);
    let switchAt = null;
    const scanEnd = Math.min(4.3, (out.length - n0) / sr - 0.1); // under load the capture can end early: do not mistake its end for a switch
    for (let i = Math.round(0.3 * sr); i < Math.round(scanEnd * sr); i += 44) {
      let sxy = 0, sxx = 0;
      for (let j = i; j < i + 44; j++) { const ref = Math.sin(2 * Math.PI * 100.2 * j / sr); sxy += out[n0 + j] * ref; sxx += ref * ref; }
      if (sxx > 0.5 && Math.abs(sxy / sxx - base) > Math.abs(base) * 0.5) { switchAt = (i + 22) / sr; break; }
    }
    return { n0, base, switchAt, before: proj(0.3, 1.8), after: proj(2.0, 3.6), len: out.length / sr,
      out: Array.from(out.subarray(n0 + Math.round(1.7 * sr), n0 + Math.round(2.1 * sr))) };
  }, scenario);
}

test('setMix while playing switches only at the next bar boundary (within 10 ms), with no click', async () => {
  const { page, errors } = await newPage(switchFiles());
  const r = await runSwitch(page, `await sleep(300); await mixer.setMix({ drums: 'd2', bass: 'b1', keys: null, lead: null });`);
  assert.ok(Math.abs(r.base - 0.35) < 0.02, `drums level before ${r.base}`);
  assert.ok(r.switchAt !== null, 'a switch was heard');
  const errMs = Math.abs(r.switchAt - BAR) * 1000;
  console.log(`# switch time error ${errMs.toFixed(2)} ms (switch heard at ${(r.switchAt * 1000).toFixed(1)} ms, bar start ${(BAR * 1000).toFixed(1)} ms)`);
  assert.ok(errMs < 10, `switch ${errMs} ms from the bar start`);
  assert.ok(Math.abs(r.before - 0.35) < 0.02, `before ${r.before}`);
  assert.ok(Math.abs(r.after + 0.35) < 0.02, `after ${r.after}`);
  // click: largest sample-to-sample jump around the switch
  let jump = 0; for (let i = 1; i < r.out.length; i++) jump = Math.max(jump, Math.abs(r.out[i] - r.out[i - 1]));
  console.log(`# max sample jump around the switch ${jump.toFixed(4)}`);
  assert.ok(jump < 0.2, `jump ${jump}`);
  assert.deepEqual(errors, []);
  await page.close();
});

test('two setMix calls inside one bar: the last one wins and the first is never heard', async () => {
  const { page, errors } = await newPage(switchFiles());
  const r = await runSwitch(page, `
    const a = mixer.setMix({ drums: 'd2', bass: 'b1', keys: null, lead: null });
    await sleep(100);
    const b = mixer.setMix({ drums: 'd3', bass: 'b1', keys: null, lead: null });
    await Promise.all([a, b]);`);
  assert.ok(Math.abs(r.before - 0.35) < 0.02, `before ${r.before}`);
  assert.ok(Math.abs(r.after - 0.175) < 0.02, `after ${r.after} (d3 is 0.25 * 0.7)`);
  assert.ok(Math.abs(r.switchAt - BAR) * 1000 < 10);
  assert.deepEqual(errors, []);
  await page.close();
});

test('setMix while stopped is stored and applies on start; position runs 0..1; stop silences and resets', async () => {
  const { page, errors } = await newPage(switchFiles());
  const r = await page.evaluate(async () => {
    const { createMixer } = await import('/src/loops/mixer.js');
    const ctx = new AudioContext({ sampleRate: 44100 });
    const cap = await window.__h.capture(ctx);
    const mixer = createMixer(ctx, { destination: cap.node });
    await mixer.load('testg');
    await mixer.setMix({ drums: 'd1', bass: 'b1', keys: null, lead: null });
    await mixer.setMix({ drums: 'd2', bass: 'b1', keys: null, lead: null }); // stopped: just stored
    const before = { playing: mixer.playing, pos: mixer.position() };
    await mixer.start();
    const ctxs = ctx.state;
    await window.__h.sleep(700);
    const pos = mixer.position();
    mixer.stop();
    const out = await cap.stop();
    let n0 = 0; while (n0 < out.length && Math.abs(out[n0]) < 0.05) n0++;
    let sxy = 0, sxx = 0;
    for (let i = Math.round(0.2 * 44100); i < Math.round(0.6 * 44100); i++) { const ref = Math.sin(2 * Math.PI * 100.2 * i / 44100); sxy += out[n0 + i] * ref; sxx += ref * ref; }
    return { before, ctxs, pos, level: sxy / sxx, after: { playing: mixer.playing, pos: mixer.position() } };
  });
  assert.deepEqual(r.before, { playing: false, pos: 0 });
  assert.equal(r.ctxs, 'running');
  assert.ok(Math.abs(r.level + 0.35) < 0.02, `d2 (inverted) heard from the start, level ${r.level}`);
  assert.ok(r.pos > 0.02 && r.pos < 0.1, `position after ~0.75 s is ${r.pos}`);
  assert.deepEqual(r.after, { playing: false, pos: 0 });
  assert.deepEqual(errors, []);
  await page.close();
});

test('an empty mix is silent', async () => {
  const { page } = await newPage(switchFiles());
  const peak = await page.evaluate(async () => {
    const { createMixer } = await import('/src/loops/mixer.js');
    const ctx = new AudioContext({ sampleRate: 44100 });
    const cap = await window.__h.capture(ctx);
    const mixer = createMixer(ctx, { destination: cap.node });
    await mixer.load('testg');
    await mixer.setMix({ drums: null, bass: null, keys: null, lead: null });
    await mixer.start();
    await window.__h.sleep(500);
    const playing = mixer.playing;
    mixer.stop();
    const out = await cap.stop();
    let peak = 0; for (const x of out) peak = Math.max(peak, Math.abs(x));
    return { peak, playing, n: out.length };
  });
  assert.equal(peak.playing, true);
  assert.ok(peak.n > 10000);
  assert.equal(peak.peak, 0);
  await page.close();
});

test('a variant whose file 404s lands in missing; the other parts keep playing and nothing throws', async () => {
  const files = { 'b1.wav': clockBass(), 'k1.wav': wav(sine(100.2, 0.5)) }; // no d2.wav
  const { page, errors } = await newPage(files);
  const r = await page.evaluate(async () => {
    const { createMixer } = await import('/src/loops/mixer.js');
    const ctx = new AudioContext({ sampleRate: 44100 });
    const cap = await window.__h.capture(ctx);
    const mixer = createMixer(ctx, { destination: cap.node });
    await mixer.load('testg');
    let threw = null;
    try {
      await mixer.setMix({ drums: 'd2', bass: 'b1', keys: 'k1', lead: null });
      await mixer.start();
      await window.__h.sleep(600);
    } catch (e) { threw = String(e); }
    const missing = [...mixer.missing];
    const playing = mixer.playing;
    mixer.stop();
    const out = await cap.stop();
    let n0 = 0; while (n0 < out.length && Math.abs(out[n0]) < 0.05) n0++;
    let sxy = 0, sxx = 0;
    for (let i = Math.round(0.2 * 44100); i < Math.round(0.5 * 44100); i++) { const ref = Math.sin(2 * Math.PI * 100.2 * i / 44100); sxy += out[n0 + i] * ref; sxx += ref * ref; }
    return { threw, missing, playing, keysLevel: sxy / sxx, clockFound: n0 < out.length };
  });
  assert.equal(r.threw, null);
  assert.deepEqual(r.missing, ['drums:d2']);
  assert.equal(r.playing, true);
  assert.equal(r.clockFound, true, 'bass kept playing');
  assert.ok(Math.abs(r.keysLevel - 0.5 * 0.8 * 0.7) < 0.02, `keys level ${r.keysLevel}`);
  assert.deepEqual(errors, []);
  await page.close();
});

const renderFiles = () => ({
  'd1.wav': wav(sine(220, 0.3)), 'b1.wav': wav(sine(110, 0.3)), 'k1.wav': wav(sine(330, 0.2)), 'l1.wav': wav(sine(440, 0.2)),
});

test('renderMix: 2 channels, exactly 15 s, peak <= 1, seamless seam, RMS within 1 dB of the offline sum of the live parts and of live playback', async () => {
  const { page, errors } = await newPage(renderFiles());
  const r = await page.evaluate(async () => {
    const { createMixer, renderMix, PART_GAIN } = await import('/src/loops/mixer.js');
    const { loadLoop } = await import('/src/loops/loader.js');
    const mix = { drums: 'd1', bass: 'b1', keys: 'k1', lead: 'l1' };
    const buf = await renderMix('testg', mix, 44100);
    const rms = (a, from = 0, to = a.length) => { let s = 0; for (let i = from; i < to; i++) s += a[i] * a[i]; return Math.sqrt(s / (to - from)); };
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    let peak = 0; for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    // the live parts, summed offline with the same gains
    const off = new OfflineAudioContext(2, 15 * 44100, 44100);
    const master = off.createGain(); master.gain.value = 0.7; master.connect(off.destination);
    for (const [part, id] of Object.entries(mix)) {
      const g = off.createGain(); g.gain.value = PART_GAIN[part]; g.connect(master);
      const s = off.createBufferSource(); s.buffer = await loadLoop('testg', part, id, 44100); s.connect(g); s.start(0);
    }
    const sum = (await off.startRendering()).getChannelData(0);
    // live playback, 1 s window
    const ctx = new AudioContext({ sampleRate: 44100 });
    const cap = await window.__h.capture(ctx);
    const mixer = createMixer(ctx, { destination: cap.node });
    await mixer.load('testg'); await mixer.setMix(mix); await mixer.start();
    await window.__h.sleep(1500); mixer.stop();
    const live = await cap.stop();
    const db = (a, b) => 20 * Math.log10(a / b);
    return {
      ch: buf.numberOfChannels, len: buf.length, sr: buf.sampleRate, peak,
      seam: Math.max(Math.abs(L[0] - L[L.length - 1]), Math.abs(R[0] - R[R.length - 1])),
      dbSum: db(rms(L), rms(sum)), dbLive: db(rms(L), rms(live, 22050, live.length - 22050)), lr: rms(L) / rms(R),
    };
  });
  assert.equal(r.ch, 2);
  assert.equal(r.len, 15 * 44100);
  assert.equal(r.sr, 44100);
  assert.ok(r.peak <= 1 && r.peak > 0.1, `peak ${r.peak}`);
  assert.ok(r.seam < 0.2, `seam jump ${r.seam}`);
  console.log(`# renderMix vs offline sum ${r.dbSum.toFixed(3)} dB, vs live capture ${r.dbLive.toFixed(3)} dB`);
  assert.ok(Math.abs(r.dbSum) <= 1, `RMS differs from the offline sum by ${r.dbSum} dB`);
  assert.ok(Math.abs(r.dbLive) <= 1, `RMS differs from live by ${r.dbLive} dB`);
  assert.ok(Math.abs(r.lr - 1) < 1e-6, 'mono loops reach both channels equally');
  assert.deepEqual(errors, []);
  await page.close();
});

test('renderMix of an empty mix, and with a missing variant, is exactly zero for the silent parts', async () => {
  const { page } = await newPage(renderFiles());
  const r = await page.evaluate(async () => {
    const { renderMix } = await import('/src/loops/mixer.js');
    const peak = (b) => { let p = 0; for (let c = 0; c < b.numberOfChannels; c++) for (const x of b.getChannelData(c)) p = Math.max(p, Math.abs(x)); return p; };
    const empty = await renderMix('testg', { drums: null, bass: null, keys: null, lead: null });
    const missing = await renderMix('testg', { drums: 'd2', bass: null, keys: null, lead: null });
    const noManifest = await renderMix('nothere', { drums: 'd1', bass: null, keys: null, lead: null });
    return { e: [empty.numberOfChannels, empty.length, peak(empty)], m: peak(missing), n: [noManifest.length, peak(noManifest)] };
  });
  assert.deepEqual(r.e, [2, 15 * 44100, 0]);
  assert.equal(r.m, 0);
  assert.deepEqual(r.n, [15 * 44100, 0]);
  await page.close();
});

test('switching a part away and back inside one bar leaves it playing (d1 -> d2 -> d1, and d1 -> none -> d1)', async () => {
  for (const [name, middle] of [['d2', `{ drums: 'd2', bass: 'b1', keys: null, lead: null }`], ['none', `{ drums: null, bass: 'b1', keys: null, lead: null }`]]) {
    const { page, errors } = await newPage(switchFiles());
    const r = await runSwitch(page, `
      await sleep(300); await mixer.setMix(${middle});
      await sleep(250); await mixer.setMix({ drums: 'd1', bass: 'b1', keys: null, lead: null });`);
    assert.ok(Math.abs(r.before - 0.35) < 0.02, `${name}: before ${r.before}`);
    assert.ok(Math.abs(r.after - 0.35) < 0.02, `${name}: after the bar line the drums level is ${r.after}, expected 0.35`);
    assert.equal(r.switchAt, null, `${name}: nothing should change audibly`);
    assert.deepEqual(errors, []);
    await page.close();
  }
});

test('the mixer never schedules a switch closer than 60 ms to now (Safari clocks are coarse): a change just before a bar line waits for the next one', async () => {
  const { page, errors } = await newPage(switchFiles());
  // 1.875 s is the first bar line; ask for the change at ~1.83 s (45 ms before it): too late, so it must land on the 2nd bar line (3.75 s)
  const r = await runSwitch(page, `await sleep(1830); await mixer.setMix({ drums: 'd2', bass: 'b1', keys: null, lead: null });`);
  assert.ok(r.before > 0.3, `drums still d1 around the first bar line (${r.before})`);
  assert.ok(r.switchAt === null || r.switchAt > 3.5, `the switch was heard at ${r.switchAt} s, expected the 2nd bar line (3.75 s) or later`);
  assert.deepEqual(errors, []);
  await page.close();
});

test('the mixer exposes its stored selection as `mix` (a copy), before and after start', async () => {
  const { page, errors } = await newPage(switchFiles());
  const r = await page.evaluate(async () => {
    const { createMixer } = await import('/src/loops/mixer.js');
    const ctx = new AudioContext({ sampleRate: 44100 });
    const mixer = createMixer(ctx);
    await mixer.load('testg');
    await mixer.setMix({ drums: 'd2', bass: 'b1', keys: null, lead: null });
    const a = mixer.mix; a.drums = 'hacked';
    return { mix: mixer.mix, empty: createMixer(ctx).mix };
  });
  assert.deepEqual(r.mix, { drums: 'd2', bass: 'b1', keys: null, lead: null });
  assert.deepEqual(r.empty, { drums: null, bass: null, keys: null, lead: null });
  assert.deepEqual(errors, []);
  await page.close();
});
