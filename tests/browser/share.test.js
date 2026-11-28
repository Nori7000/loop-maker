import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { startServer } from './server.js';

let server, browser, ctx, page, errors;
before(async () => {
  server = await startServer();
  browser = await chromium.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
});
after(async () => { await browser?.close(); await server?.close(); });

async function fresh() {
  await ctx?.close();
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  page = await ctx.newPage();
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '/spike/blank.html');
}

// Runs shareVideo with a stubbed navigator.share / canShare and returns its result.
async function runShare({ share, canShare }) {
  return page.evaluate(async ({ share, canShare }) => {
    const { shareVideo } = await import('/src/share.js');
    const set = (k, v) => Object.defineProperty(navigator, k, { value: v, configurable: true });
    set('share', share === 'none' ? undefined : share === 'abort' ? async () => { throw new DOMException('x', 'AbortError'); }
      : share === 'denied' ? async () => { throw new DOMException('x', 'NotAllowedError'); } : async () => {});
    set('canShare', canShare === 'none' ? undefined : () => canShare);
    return shareVideo(new Blob(['x'], { type: 'video/mp4' }), 'My: Song/1');
  }, { share, canShare });
}

test('without navigator.share, shareVideo downloads the file and resolves "downloaded"', async () => {
  await fresh();
  const [dl, result] = await Promise.all([page.waitForEvent('download'), runShare({ share: 'none', canShare: 'none' })]);
  assert.equal(result, 'downloaded');
  assert.equal(dl.suggestedFilename(), 'My Song1.mp4');
});

test('when files cannot be shared, shareVideo downloads', async () => {
  await fresh();
  const [, result] = await Promise.all([page.waitForEvent('download'), runShare({ share: 'ok', canShare: false })]);
  assert.equal(result, 'downloaded');
});

test('a cancelled share sheet resolves "cancelled" and does not download', async () => {
  await fresh();
  let downloaded = false;
  page.on('download', () => { downloaded = true; });
  assert.equal(await runShare({ share: 'abort', canShare: true }), 'cancelled');
  await page.waitForTimeout(200);
  assert.equal(downloaded, false);
});

test('a successful share resolves "shared"', async () => {
  await fresh();
  assert.equal(await runShare({ share: 'ok', canShare: true }), 'shared');
});

test('if the share sheet is refused (not a cancel), it falls back to a download', async () => {
  await fresh();
  const [, result] = await Promise.all([page.waitForEvent('download'), runShare({ share: 'denied', canShare: true })]);
  assert.equal(result, 'downloaded');
});

test('drawFrame keeps a 100-character title inside x 60..1020 and the free watermark is optional', async () => {
  await fresh();
  const r = await page.evaluate(async () => {
    const { drawFrame } = await import('/src/videoFrame.js');
    const render = (title, watermark) => {
      const c = document.createElement('canvas'); c.width = 1080; c.height = 1920;
      const x = c.getContext('2d', { willReadFrequently: true });
      drawFrame(x, 7.5, { title, jacket: { image: 1, textColor: 0 }, watermark });
      return x.getImageData(0, 0, 1080, 1920).data;
    };
    const diffOutside = (a, b, x0, x1) => {
      let n = 0;
      for (let y = 0; y < 1920; y++) for (let x = 0; x < 1080; x++) {
        if (x >= x0 && x <= x1) continue;
        const i = (y * 1080 + x) * 4;
        if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) n++;
      }
      return n;
    };
    const long = render('あ'.repeat(100), false), none = render('', false);
    const wm = render('', true);
    let wmDiff = 0;
    for (let i = 0; i < wm.length; i += 4) if (wm[i] !== none[i] || wm[i + 1] !== none[i + 1]) wmDiff++;
    const titleDiff = (() => { let n = 0; for (let i = 0; i < long.length; i += 4) if (long[i] !== none[i]) n++; return n; })();
    return { outside: diffOutside(long, none, 60, 1020), titleDiff, wmDiff };
  });
  assert.equal(r.outside, 0, 'title pixels outside the safe margin');
  assert.ok(r.titleDiff > 500, 'title is actually drawn');
  assert.ok(r.wmDiff > 200, 'watermark is drawn when asked');
});

test('app: Make video exports then Share downloads when sharing is unavailable', async () => {
  await fresh();
  await page.evaluate(async () => {
    const { createApp } = await import('/src/app.js');
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
    window.__exportArgs = null;
    window.__ctxCount = 0;
    const Real = window.AudioContext;
    window.AudioContext = class extends Real { constructor(...a) { super(...a); window.__ctxCount++; } };
    createApp(document.getElementById('app'), {
      exportVideo: async (args) => { window.__exportArgs = Object.keys(args).sort(); window.__gotCtx = args.audioContext instanceof Real; args.onProgress?.(1); return new Blob(['mp4'], { type: 'video/mp4' }); },
    });
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
  });
  await page.locator('[data-genre="lofi"]').click();
  await page.locator('#export-btn').click();
  await page.locator('#share-btn').waitFor();
  assert.deepEqual(await page.evaluate(() => window.__exportArgs), ['audio', 'audioContext', 'drawFrame', 'onProgress']);
  assert.equal(await page.evaluate(() => window.__gotCtx), true, 'export receives an AudioContext made in the tap');
  assert.equal(await page.evaluate(() => window.__ctxCount), 1, 'no second AudioContext is created');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#share-btn').click()]);
  assert.match(dl.suggestedFilename(), /\.mp4$/);
  await page.locator('#share-status').waitFor();
  assert.deepEqual(errors, []);
});

test('saveVideo downloads the file with a safe name and never opens the share sheet', async () => {
  await fresh();
  const [dl, r] = await Promise.all([
    page.waitForEvent('download'),
    page.evaluate(async () => {
      const { saveVideo } = await import('/src/share.js');
      window.__shared = 0;
      Object.defineProperty(navigator, 'share', { value: async () => { window.__shared++; }, configurable: true });
      Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
      return saveVideo(new Blob(['x'], { type: 'video/mp4' }), 'My: Song/1');
    }),
  ]);
  assert.equal(r, 'downloaded');
  assert.equal(dl.suggestedFilename(), 'My Song1.mp4');
  assert.equal(await page.evaluate(() => window.__shared), 0);
});

test('app: a finished video offers Save and the TikTok steps; Save downloads without the share sheet', async () => {
  await fresh();
  await page.evaluate(async () => {
    const { createApp } = await import('/src/app.js');
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
    window.__shared = 0;
    createApp(document.getElementById('app'), {
      exportVideo: async (args) => { args.onProgress?.(1); return new Blob(['mp4'], { type: 'video/mp4' }); },
    });
    Object.defineProperty(navigator, 'share', { value: async () => { window.__shared++; }, configurable: true });
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
  });
  await page.locator('[data-genre="lofi"]').click();
  assert.equal(await page.locator('#tiktok-guide').count(), 0, 'no guide before a video exists');
  await page.locator('#export-btn').click();
  await page.locator('#share-btn').waitFor();
  assert.equal(await page.locator('#tiktok-guide').isVisible(), true);
  assert.equal(await page.locator('#tiktok-guide li').count(), 3);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#save-btn').click()]);
  assert.match(dl.suggestedFilename(), /\.mp4$/);
  await page.locator('#share-status').waitFor();
  assert.equal(await page.evaluate(() => window.__shared), 0);
  assert.deepEqual(errors, []);
});
