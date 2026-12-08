import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { startServer } from './server.js';
import { routeConfig } from './config-stub.js';

let server, browser, ctx, page, errors;
before(async () => {
  server = await startServer();
  browser = await chromium.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
});
after(async () => { await browser?.close(); await server?.close(); });
beforeEach(async () => {
  await ctx?.close();
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, serviceWorkers: 'block' }); // the app's service worker would bypass page.route
  await routeConfig(ctx, { UNLOCK_ALL_GENRES: true });
  await ctx.addInitScript(() => {
    window.__ctxs = [];
    const Real = window.AudioContext;
    window.AudioContext = class extends Real { constructor(...a) { super(...a); window.__ctxs.push(this); } };
  });
  page = await ctx.newPage();
  await page.route('**/api/me', (r) => r.fulfill({ json: { member: false } }));
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) errors.push(m.text()); });
});

const open = () => page.goto(`${server.url}/?lang=en`);
const chip = (part, variant) => page.locator(`[data-mix-part="${part}"] [data-variant="${variant}"]`);
const pressed = (part) => page.locator(`[data-mix-part="${part}"] [data-variant][aria-pressed="true"]`).evaluateAll((els) => els.map((e) => e.dataset.variant));
const openHiphop = async () => { await open(); await page.locator('[data-genre="hiphop"]').click(); await page.locator('#mixer').waitFor(); };

test('hip-hop opens the mixer: 4 part rows, each with 3 variants and "none"; defaults are drums, bass and keys 1, no lead', async () => {
  await openHiphop();
  for (const part of ['drums', 'bass', 'keys', 'lead']) {
    const ids = await page.locator(`[data-mix-part="${part}"] [data-variant]`).evaluateAll((els) => els.map((e) => e.dataset.variant));
    assert.equal(ids.length, 4, part);
    assert.equal(ids.at(-1), 'none');
  }
  assert.deepEqual([await pressed('drums'), await pressed('bass'), await pressed('keys'), await pressed('lead')], [['d1'], ['b1'], ['k1'], ['none']]);
  assert.equal(await page.locator('[data-part="kick"]').count(), 0, 'no step grid');
  assert.deepEqual(errors, []);
});

test('tapping a variant selects it, and the selection survives a reload', async () => {
  await openHiphop();
  await chip('drums', 'd3').click();
  await chip('lead', 'l2').click();
  await chip('bass', 'none').click();
  assert.deepEqual([await pressed('drums'), await pressed('bass'), await pressed('lead')], [['d3'], ['none'], ['l2']]);
  await open();
  await page.locator('#mixer').waitFor();
  assert.deepEqual([await pressed('drums'), await pressed('bass'), await pressed('lead')], [['d3'], ['none'], ['l2']]);
});

test('the first Play tap creates and starts one AudioContext, shows a busy state while loading, then Stop', async () => {
  await openHiphop();
  assert.equal(await page.evaluate(() => window.__ctxs.length), 0, 'no AudioContext before the first tap');
  await page.locator('#play').click();
  await page.waitForFunction(() => window.__ctxs.length === 1 && window.__ctxs[0].state === 'running');
  await page.waitForSelector('#play:not([aria-busy="true"])', { timeout: 15000 });
  assert.match(await page.locator('#play').textContent(), /Stop/);
  assert.equal(await page.evaluate(() => window.__ctxs.length), 1);
  await chip('drums', 'd2').click(); // switching while playing must not throw or create contexts
  await page.waitForTimeout(500);
  assert.equal(await page.evaluate(() => window.__ctxs.length), 1);
  await page.locator('#play').click();
  assert.match(await page.locator('#play').textContent(), /Play/);
  assert.deepEqual(errors, []);
});

test('"Surprise me" changes the selection and keeps it valid', async () => {
  await openHiphop();
  const seen = new Set();
  for (let i = 0; i < 12; i++) {
    await page.locator('#mix-random').click();
    seen.add(JSON.stringify([await pressed('drums'), await pressed('bass'), await pressed('keys'), await pressed('lead')]));
  }
  assert.ok(seen.size > 3, `only ${seen.size} different mixes`);
  for (const part of ['drums', 'bass', 'keys', 'lead']) assert.equal((await pressed(part)).length, 1, part);
});

test('a saved mix that names a variant the manifest no longer has falls back to the defaults', async () => {
  await open();
  await page.evaluate(() => localStorage.setItem('loopmaker.draft.v1', JSON.stringify({
    genreId: 'hiphop', mix: { drums: 'd9', bass: 'b1', keys: null, lead: null },
    jacket: { image: 2, textColor: 0 }, title: { mode: 'random', text: 'x' },
  })));
  await open();
  await page.locator('#mixer').waitFor();
  assert.deepEqual([await pressed('drums'), await pressed('bass'), await pressed('keys'), await pressed('lead')], [['d1'], ['b1'], ['k1'], ['none']]);
});

test('an old step-sequencer draft for hip-hop is converted to a mix and keeps its jacket and title', async () => {
  await open();
  await page.evaluate(async () => {
    const { createStarterSong } = await import('/src/song.js');
    const { getGenre } = await import('/src/genres.js');
    localStorage.setItem('loopmaker.draft.v1', JSON.stringify({ song: createStarterSong(getGenre('hiphop')), jacket: { image: 4, textColor: 3 }, title: { mode: 'own', text: 'My old beat' } }));
  });
  await open();
  await page.locator('#mixer').waitFor();
  const d = await page.evaluate(() => JSON.parse(localStorage.getItem('loopmaker.draft.v1')));
  assert.equal(d.song, undefined);
  assert.equal(d.genreId, 'hiphop');
  assert.deepEqual(d.jacket, { image: 4, textColor: 3 });
  assert.equal(d.title.text, 'My old beat');
});

test('if the manifest cannot be loaded hip-hop opens the step sequencer instead, with no error', async () => {
  await page.route('**/audio/loops/hiphop/manifest.json', (r) => r.abort());
  await open();
  await page.locator('[data-genre="hiphop"]').click();
  await page.locator('#editor').waitFor();
  assert.ok(await page.locator('[data-part="kick"]').count() > 0);
  assert.equal(await page.locator('#mixer').count(), 0);
  assert.deepEqual(errors, []);
});

test('a mix of "none" everywhere disables export and shows the hint', async () => {
  await openHiphop();
  for (const part of ['drums', 'bass', 'keys', 'lead']) await chip(part, 'none').click();
  assert.equal(await page.locator('#export-btn').isDisabled(), true);
  assert.equal(await page.locator('#export-hint').isVisible(), true);
  await chip('drums', 'd1').click();
  assert.equal(await page.locator('#export-btn').isDisabled(), false);
});

test('export right after opening the genre waits for the loops and hands the video code a 2-channel 15 s mix', async () => {
  await page.goto(server.url + '/spike/blank.html');
  await page.evaluate(async () => {
    const { createApp } = await import('/src/app.js');
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
    window.__args = null;
    createApp(document.getElementById('app'), {
      exportVideo: async (a) => { window.__args = { ch: a.audio.numberOfChannels, len: a.audio.length, sr: a.audio.sampleRate, hasCtx: a.audioContext instanceof AudioContext, frame: typeof a.drawFrame }; a.onProgress?.(1); return new Blob(['mp4'], { type: 'video/mp4' }); },
    });
  });
  await page.locator('[data-genre="hiphop"]').click();
  await page.locator('#export-btn').click(); // immediately, loops may still be loading
  await page.locator('#share-btn').waitFor({ timeout: 30000 });
  assert.deepEqual(await page.evaluate(() => window.__args), { ch: 2, len: 15 * 44100, sr: 44100, hasCtx: true, frame: 'function' });
  assert.deepEqual(errors, []);
});

// Opens hip-hop in an app instance the test controls (blank page + createApp) so it can reach the mixer and stub the video export.
async function openControlled({ exportStub = true } = {}) {
  await page.goto(server.url + '/spike/blank.html');
  await page.evaluate(async ({ exportStub }) => {
    const { createApp } = await import('/src/app.js');
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
    window.__exportCalls = 0;
    window.__app = createApp(document.getElementById('app'), exportStub ? {
      exportVideo: async (a) => { window.__exportCalls++; a.onProgress?.(1); return new Blob(['mp4'], { type: 'video/mp4' }); },
    } : {});
  }, { exportStub });
  await page.locator('[data-genre="hiphop"]').click();
  await page.locator('#mixer').waitFor();
}

test('a chip tapped while the loops are still loading is the one that gets played', async () => {
  await page.route('**/audio/loops/hiphop/*.mp3', async (r) => { await new Promise((res) => setTimeout(res, 700)); await r.continue(); }); // slow network: loading takes a while
  await openControlled();
  await page.locator('#play').click();
  await page.waitForSelector('#play[aria-busy="true"]');
  await chip('drums', 'd3').click(); // during "Preparing sound…"
  await page.waitForSelector('#play:not([aria-busy="true"])', { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.__app.mixer().mix.drums), 'd3');
  await page.locator('#play').click(); // stop
});

test('a loop that cannot be loaded is flagged, a note is shown, and a video of only missing parts is refused', async () => {
  await page.route('**/audio/loops/hiphop/drums-2.mp3', (r) => r.fulfill({ status: 404, body: 'nope' }));
  await openControlled();
  assert.equal(await page.locator('#mix-note').count(), 0, 'no note while everything loads');
  await chip('drums', 'd2').click();
  await page.waitForSelector('#mix-note');
  assert.equal(await chip('drums', 'd2').getAttribute('data-missing'), 'true');
  assert.equal(await chip('drums', 'd1').getAttribute('data-missing'), null);
  for (const part of ['bass', 'keys', 'lead']) await chip(part, 'none').click(); // only the missing drums remain
  await page.locator('#export-btn').click();
  await page.locator('#export-error').waitFor({ timeout: 15000 });
  assert.equal(await page.evaluate(() => window.__exportCalls), 0, 'nothing was exported');
  await chip('drums', 'd1').click();
  await page.waitForSelector('#mix-note', { state: 'detached' });
});

test('the mixer header shows the manifest tempo, and an empty mix gets a mixer-specific hint', async () => {
  const real = JSON.parse(await (await fetch(`${server.url}/audio/loops/hiphop/manifest.json`)).text());
  await page.route('**/audio/loops/hiphop/manifest.json', (r) => r.fulfill({ json: { ...real, bpm: 96, bars: 6 } }));
  await open();
  await page.locator('[data-genre="hiphop"]').click();
  await page.locator('#mixer').waitFor();
  assert.match(await page.locator('#mixer .bar strong').first().textContent(), /96 BPM/);
  for (const part of ['drums', 'bass', 'keys', 'lead']) await chip(part, 'none').click();
  assert.match(await page.locator('#export-hint').textContent(), /parts/i);
  assert.doesNotMatch(await page.locator('#export-hint').textContent(), /cells/i);
});

test('?loops=<genre> opens the mixer for a sequencer genre when loops exist for it (local stage-1 preview); without the flag it stays a sequencer', async () => {
  // serve the hip-hop loops under the lofi name, the way tools/local-preview.mjs serves a genre that is not published yet
  const real = JSON.parse(await (await fetch(`${server.url}/audio/loops/hiphop/manifest.json`)).text());
  await page.route('**/audio/loops/lofi/**', async (r) => {
    const name = new URL(r.request().url()).pathname.split('/').pop();
    if (name === 'manifest.json') return r.fulfill({ json: { ...real, genre: 'lofi' } });
    const res = await fetch(`${server.url}/audio/loops/hiphop/${name}`);
    return r.fulfill({ status: res.status, contentType: 'audio/mpeg', body: Buffer.from(await res.arrayBuffer()) });
  });
  await page.goto(`${server.url}/?lang=en`);
  await page.locator('[data-genre="lofi"]').click();
  await page.locator('#editor').waitFor();
  assert.equal(await page.locator('#mixer').count(), 0, 'no flag: sequencer');
  await page.evaluate(() => localStorage.clear()); // the sequencer draft from the first visit would reopen its editor
  await page.goto(`${server.url}/?lang=en&loops=lofi`);
  await page.locator('[data-genre="lofi"]').click();
  await page.locator('#mixer').waitFor();
  assert.equal(await page.locator('[data-mix-part="drums"] [data-variant]').count(), 4);
  assert.deepEqual(errors, []);
});
