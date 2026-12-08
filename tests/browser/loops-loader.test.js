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

const tone = (f, a = 0.5) => (i, sr) => a * Math.sin((2 * Math.PI * f * i) / sr);

// Serves a manifest plus WAV files (name -> bytes) for genre "testg" and counts requests per path.
async function newPage(files = {}, manifest = testManifest()) {
  const page = await browser.newPage();
  const hits = {};
  const warnings = [];
  page.on('console', (m) => { if (m.type() === 'warning') warnings.push(m.text()); });
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  await page.route('**/audio/loops/testg/**', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    hits[name] = (hits[name] ?? 0) + 1;
    if (name === 'manifest.json') return route.fulfill({ contentType: 'application/json', body: JSON.stringify(manifest) });
    if (name in files) return route.fulfill({ contentType: 'audio/wav', body: files[name] });
    return route.fulfill({ status: 404, body: 'nope' });
  });
  await page.goto(server.url + '/spike/blank.html');
  return { page, hits, warnings };
}

test('loadLoop returns buffers of exactly 15 s: 15 s as is, 15.5 s with the excess folded onto the start, 14 s zero-padded', async () => {
  const click = (at) => (i, sr) => (Math.abs(i / sr - at) < 0.02 ? 0.9 : 0);
  const files = {
    'd1.wav': wavBytes({ seconds: 15, fn: tone(220) }),
    'd2.wav': wavBytes({ seconds: 15.5, fn: click(15.25) }),
    'd3.wav': wavBytes({ seconds: 14, fn: tone(220) }),
  };
  const { page } = await newPage(files);
  const r = await page.evaluate(async () => {
    const { loadLoop } = await import('/src/loops/loader.js');
    const energy = (b, from, to) => { const d = b.getChannelData(0); let s = 0; for (let i = Math.floor(from * b.sampleRate); i < Math.floor(to * b.sampleRate); i++) s += d[i] * d[i]; return s; };
    const out = {};
    for (const id of ['d1', 'd2', 'd3']) {
      const b = await loadLoop('testg', 'drums', id, 44100);
      out[id] = { len: b.length, ch: b.numberOfChannels, sr: b.sampleRate };
      if (id === 'd2') { out.foldedAt025 = energy(b, 0.2, 0.3); out.restQuiet = energy(b, 5, 6); }
      if (id === 'd3') out.padQuiet = energy(b, 14.1, 15);
    }
    return out;
  });
  for (const id of ['d1', 'd2', 'd3']) assert.deepEqual(r[id], { len: 15 * 44100, ch: 1, sr: 44100 }, id);
  assert.ok(r.foldedAt025 > 1, `fold energy ${r.foldedAt025}`);
  assert.ok(r.restQuiet < 1e-6);
  assert.ok(r.padQuiet < 1e-6);
  await page.close();
});

test('stereo files keep both channels', async () => {
  const { page } = await newPage({ 'd1.wav': wavBytes({ seconds: 15, channels: 2, fn: (i, sr, c) => tone(c ? 330 : 220)(i, sr) }) });
  const ch = await page.evaluate(async () => (await (await import('/src/loops/loader.js')).loadLoop('testg', 'drums', 'd1')).numberOfChannels);
  assert.equal(ch, 2);
  await page.close();
});

test('a 404, a garbage file and an unknown variant return null without throwing, warning once each', async () => {
  const { page, warnings } = await newPage({ 'd2.wav': Buffer.from('this is not audio at all') });
  const r = await page.evaluate(async () => {
    const { loadLoop } = await import('/src/loops/loader.js');
    return [await loadLoop('testg', 'drums', 'd1'), await loadLoop('testg', 'drums', 'd1'), await loadLoop('testg', 'drums', 'd2'), await loadLoop('testg', 'drums', 'd9')];
  });
  assert.deepEqual(r, [null, null, null, null]);
  assert.equal(warnings.filter((w) => w.includes('d1')).length, 1, 'd1 warned once');
  assert.equal(warnings.filter((w) => w.includes('d2')).length, 1, 'd2 warned once');
  await page.close();
});

test('the cache holds at most 8 buffers, keeps the most recent, and does not refetch cached loops', async () => {
  const files = {};
  for (const p of ['d', 'b', 'k', 'l']) for (const n of [1, 2, 3]) files[`${p}${n}.wav`] = wavBytes({ seconds: 15, fn: tone(100 * n) });
  const { page, hits } = await newPage(files);
  const r = await page.evaluate(async () => {
    const m = await import('/src/loops/loader.js');
    const order = [['drums', 'd1'], ['drums', 'd2'], ['drums', 'd3'], ['bass', 'b1'], ['bass', 'b2'], ['bass', 'b3'], ['keys', 'k1'], ['keys', 'k2'], ['keys', 'k3'], ['lead', 'l1'], ['lead', 'l2'], ['lead', 'l3']];
    for (const [p, id] of order) await m.loadLoop('testg', p, id);
    return { size: m.loopCacheSize(), max: m.LOOP_CACHE_MAX };
  });
  assert.equal(r.max, 8);
  assert.ok(r.size <= 8, `cache size ${r.size}`);
  const before = { ...hits };
  await page.evaluate(async () => { const m = await import('/src/loops/loader.js'); for (const [p, id] of [['keys', 'k3'], ['lead', 'l1'], ['lead', 'l3']]) await m.loadLoop('testg', p, id); });
  for (const f of ['k3.wav', 'l1.wav', 'l3.wav']) assert.equal(hits[f], before[f], `${f} was refetched`);
  await page.evaluate(async () => { const m = await import('/src/loops/loader.js'); await m.loadLoop('testg', 'drums', 'd1'); }); // evicted long ago
  assert.equal(hits['d1.wav'], before['d1.wav'] + 1, 'evicted loop is fetched again');
  assert.ok(await page.evaluate(async () => (await import('/src/loops/loader.js')).loopCacheSize()) <= 8);
  await page.close();
});

test('concurrent loads of the same loop share one request, and clearLoopCache empties the cache', async () => {
  const { page, hits } = await newPage({ 'd1.wav': wavBytes({ seconds: 15, fn: tone(220) }) });
  const size = await page.evaluate(async () => {
    const m = await import('/src/loops/loader.js');
    await Promise.all([m.loadLoop('testg', 'drums', 'd1'), m.loadLoop('testg', 'drums', 'd1'), m.loadLoop('testg', 'drums', 'd1')]);
    const before = m.loopCacheSize();
    m.clearLoopCache();
    return [before, m.loopCacheSize()];
  });
  assert.equal(hits['d1.wav'], 1);
  assert.deepEqual(size, [1, 0]);
  await page.close();
});

test('loadManifest returns the manifest once (cached), and null with one warning for a 404 or an invalid manifest', async () => {
  const ok = await newPage();
  const r = await ok.page.evaluate(async () => {
    const m = await import('/src/loops/loader.js');
    const a = await m.loadManifest('testg'); const b = await m.loadManifest('testg');
    return { bpm: a.bpm, same: a === b, missing: await m.loadManifest('nothere') };
  });
  assert.equal(r.bpm, 64); assert.equal(r.same, true); assert.equal(r.missing, null);
  assert.equal(ok.hits['manifest.json'], 1);
  await ok.page.close();

  const bad = await newPage({}, testManifest('testg', { bpm: 100 }));
  assert.equal(await bad.page.evaluate(async () => (await import('/src/loops/loader.js')).loadManifest('testg')), null);
  assert.equal(bad.warnings.filter((w) => w.includes('testg')).length, 1);
  await bad.page.close();
});
