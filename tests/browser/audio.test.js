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

test('renderLoop: every genre starter song is a clean, loopable 15 s buffer', { timeout: 300000 }, async () => {
  const results = await withPage((page) => page.evaluate(async () => {
    const { renderLoop, LOOP_SECONDS } = await import('/src/audio.js');
    const { GENRES } = await import('/src/genres.js');
    const { createStarterSong, createEmptySong } = await import('/src/song.js');
    const out = [];
    for (const g of GENRES) {
      const t0 = performance.now();
      const buf = await renderLoop(createStarterSong(g), g);
      const ms = performance.now() - t0;
      const d = buf.getChannelData(0);
      let max = 0, sum = 0, jump = 0;
      for (let i = 0; i < d.length; i++) {
        const a = Math.abs(d[i]);
        if (a > max) max = a;
        sum += d[i] * d[i];
      }
      // largest sample-to-sample jump across the wrap (8 samples either side)
      const W = 8, n = d.length;
      for (let k = -W; k < W; k++) jump = Math.max(jump, Math.abs(d[(n + k + 1) % n] - d[(n + k) % n]));
      const eb = await renderLoop(createEmptySong(g), g);
      const ed = eb.getChannelData(0);
      let emax = 0;
      for (let i = 0; i < ed.length; i++) emax = Math.max(emax, Math.abs(ed[i]));
      out.push({ id: g.id, len: buf.length, sr: buf.sampleRate, max, rms: Math.sqrt(sum / d.length), wrap: Math.abs(d[d.length - 1] - d[0]), jump, ms, emax, elen: eb.length, LOOP_SECONDS });
    }
    return out;
  }));
  assert.ok(results.length > 0);
  for (const r of results) {
    console.log('RENDER', r.id, `${Math.round(r.ms)}ms`, `max=${r.max.toFixed(3)} rms=${r.rms.toFixed(3)} wrap=${r.wrap.toFixed(4)} jump=${r.jump.toFixed(4)}`);
    assert.equal(r.LOOP_SECONDS, 15);
    assert.equal(r.len, 15 * 44100, r.id);
    assert.equal(r.elen, 15 * 44100, r.id);
    assert.ok(r.max <= 1, `${r.id} max ${r.max}`);
    assert.ok(r.wrap < 0.2, `${r.id} wrap ${r.wrap}`);
    assert.ok(r.jump < 0.2, `${r.id} jump ${r.jump}`);
    assert.ok(r.rms > 0.01, `${r.id} rms ${r.rms}`);
    assert.ok(r.emax < 1e-6, `${r.id} empty max ${r.emax}`);
  }
});

test('renderLoop: a chord on the last step rings past the end and folds onto the start', { timeout: 120000 }, async () => {
  const r = await withPage((page) => page.evaluate(async () => {
    const { renderLoop } = await import('/src/audio.js');
    const { GENRES } = await import('/src/genres.js');
    const { createEmptySong } = await import('/src/song.js');
    const g = GENRES[0];
    const song = createEmptySong(g);
    song.chords[15] = true; // last step of every bar, including the final bar
    const buf = await renderLoop(song, g);
    const d = buf.getChannelData(0);
    const stepDur = 60 / g.bpm / 4;
    // Fold region: first ~stepDur*3 of the loop contains only wrapped tail from the final-bar chord.
    const n = Math.floor(stepDur * 3 * buf.sampleRate);
    let m = 0;
    for (let i = 0; i < n; i++) m = Math.max(m, Math.abs(d[i]));
    return { len: buf.length, headMax: m };
  }));
  assert.equal(r.len, 15 * 44100);
  assert.ok(r.headMax > 0.001, `tail not folded, head max ${r.headMax}`);
});

test('createPlayer: loops the buffer, position stays in [0,1), stop resets playing', { timeout: 60000 }, async () => {
  const r = await withPage((page) => page.evaluate(async () => {
    const { createPlayer } = await import('/src/audio.js');
    const ctx = new AudioContext({ sampleRate: 44100 });
    const buf = ctx.createBuffer(1, 44100 * 15, 44100);
    const created = [];
    const orig = ctx.createBufferSource.bind(ctx);
    ctx.createBufferSource = () => { const s = orig(); created.push(s); return s; };
    const p = createPlayer(ctx);
    const before = { playing: p.playing, pos: p.position() };
    await p.start(buf);
    const during = { playing: p.playing };
    const positions = [];
    for (let i = 0; i < 5; i++) { await new Promise((res) => setTimeout(res, 100)); positions.push(p.position()); }
    const loop = created.map((s) => s.loop);
    p.stop();
    return { before, during, positions, loop, after: { playing: p.playing, pos: p.position() } };
  }));
  assert.equal(r.before.playing, false);
  assert.equal(r.during.playing, true);
  assert.deepEqual(r.loop, [true]);
  for (const x of r.positions) assert.ok(x >= 0 && x < 1, `position ${x}`);
  assert.equal(r.after.playing, false);
  assert.ok(r.after.pos >= 0 && r.after.pos < 1);
});
