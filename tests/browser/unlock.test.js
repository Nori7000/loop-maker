import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { startServer } from './server.js';
import { routeConfig } from './config-stub.js';

let server, browser;
before(async () => {
  server = await startServer();
  browser = await chromium.launch({ args: ['--no-sandbox'] });
});
after(async () => { await browser?.close(); await server?.close(); });

async function open(overrides) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (overrides) await routeConfig(page, overrides);
  await page.route('**/api/me', (r) => r.fulfill({ json: { member: false } }));
  await page.goto(`${server.url}/?lang=en`);
  return { ctx, page, errors };
}

test('the shipped config.js has the trial switch on (every genre open while the app is being evaluated)', async () => {
  const { UNLOCK_ALL_GENRES } = await import('../../public/config.js');
  assert.equal(UNLOCK_ALL_GENRES, true);
});

test('with UNLOCK_ALL_GENRES on: no genre is locked, a member genre opens the editor, and a trial note shows', async () => {
  const { ctx, page, errors } = await open({ UNLOCK_ALL_GENRES: true });
  assert.equal(await page.locator('[data-genre].locked').count(), 0);
  assert.equal(await page.locator('#demo-note').isVisible(), true);
  await page.locator('[data-genre="edm"]').click();
  await page.locator('#editor').waitFor();
  assert.equal(await page.locator('#member-prompt').count(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test('with UNLOCK_ALL_GENRES off: the member genres are locked again and there is no trial note', async () => {
  const { ctx, page } = await open({ UNLOCK_ALL_GENRES: false });
  const locked = await page.locator('[data-genre].locked').evaluateAll((els) => els.map((e) => e.dataset.genre));
  assert.deepEqual(locked, ['edm', 'hiphop', 'citypop']);
  assert.equal(await page.locator('#demo-note').count(), 0);
  await page.locator('[data-genre="edm"]').click();
  assert.equal(await page.locator('#member-prompt').isVisible(), true);
  await ctx.close();
});
