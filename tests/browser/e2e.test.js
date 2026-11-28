import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { startServer } from './server.js';

let server, browser;
before(async () => {
  server = await startServer();
  browser = await chromium.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
});
after(async () => { await browser?.close(); await server?.close(); });

test('full free flow on a phone with no login: genre -> cells -> play -> jacket -> title -> video -> share (download)', { timeout: 90000 }, async () => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, acceptDownloads: true });
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  const origin = new URL(server.url).origin;
  page.on('request', (r) => { if (!r.url().startsWith(origin) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) problems.push(`external request: ${r.url()}`); });

  // The 15 s real-time recording is covered by video.test.js; stub it here to keep the flow fast.
  await page.route('**/src/video.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `export async function exportMp4({ onProgress }) { onProgress?.(1); return new Blob(['mp4'], { type: 'video/mp4' }); }`,
  }));
  await page.route('**/api/me', (route) => route.fulfill({ contentType: 'application/json', body: '{"member":false}' }));

  await page.goto(`${server.url}/?lang=en`);
  await page.locator('[data-genre="lofi"]').click();
  await page.locator('#editor').waitFor();
  for (const step of [1, 5, 9]) await page.locator(`[data-part="kick"][data-step="${step}"]`).click();
  await page.locator('#play').click();
  await page.waitForFunction(() => document.querySelector('.cell.playhead'));
  await page.locator('#play').click(); // stop
  await page.locator('[data-jacket-pattern="2"]').click();
  await page.locator('[data-jacket-color="6"]').click();
  await page.locator('#title-mode-random').click();
  await page.locator('#title-reroll').click();
  await page.locator('#export-btn').click();
  await page.locator('#share-btn').waitFor();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.locator('#share-btn').click()]);
  assert.match(dl.suggestedFilename(), /\.mp4$/);
  await page.locator('#share-status').waitFor();
  assert.deepEqual(problems, []);
  await ctx.close();
});

test('the web app manifest and icons are served and the manifest is valid', async () => {
  const res = await fetch(`${server.url}/manifest.webmanifest`);
  assert.equal(res.status, 200);
  const m = await res.json();
  assert.equal(m.display, 'standalone');
  assert.ok(m.name && m.short_name && m.start_url);
  for (const icon of m.icons) assert.equal((await fetch(new URL(icon.src, server.url))).status, 200, icon.src);
  assert.ok(m.icons.some((i) => i.sizes === '192x192') && m.icons.some((i) => i.sizes === '512x512'));
});

test('every Japanese string in src/app.js goes through L(ja, en)', async () => {
  const { readFile } = await import('node:fs/promises');
  const lines = (await readFile(new URL('../../public/src/app.js', import.meta.url), 'utf8')).split('\n');
  const jp = /[぀-ヿ一-鿿]/;
  const bad = lines.map((l, i) => [l, i + 1]).filter(([l]) => jp.test(l) && !/L\(['"`]/.test(l) && !/\bja:/.test(l) && !l.includes("'日本語'") /* a language's own name is never translated */ && !l.trim().startsWith('//'));
  assert.deepEqual(bad.map(([, n]) => n), [], 'lines with bare Japanese text');
});
