import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { startServer } from './server.js';
import { routeConfig } from './config-stub.js';

let server, browser, ctx, page, meCalls;
before(async () => {
  server = await startServer();
  browser = await chromium.launch({ args: ['--no-sandbox'] });
});
after(async () => { await browser?.close(); await server?.close(); });
beforeEach(async () => {
  await ctx?.close();
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await routeConfig(ctx);
  page = await ctx.newPage();
  meCalls = 0;
});

const stubMe = (member) => page.route('**/api/me', (route) => { meCalls++; return route.fulfill({ json: { member } }); });
const draftOf = () => page.evaluate(() => localStorage.getItem('loopmaker.draft.v1'));

test('logged out: a locked genre shows the prompt and leaves the saved draft untouched', async () => {
  await stubMe(false);
  await page.goto(`${server.url}/?lang=en`);
  await page.locator('[data-genre="lofi"]').click();
  await page.locator('[data-part="kick"][data-step="1"]').click();
  await page.locator('#back').click();
  const before = await draftOf();
  assert.ok(before);
  await page.locator('[data-genre="edm"]').click();
  assert.equal(await page.locator('#member-prompt').isVisible(), true);
  assert.equal(await page.locator('#upgrade-btn').isVisible(), true);
  assert.match(await page.locator('#member-prompt').innerText(), /480/);
  assert.equal(await page.locator('#member-prompt a[href="/tokushoho.html"]').count(), 1);
  assert.equal(await page.locator('#editor').count(), 0);
  assert.equal(await draftOf(), before);
  assert.equal(await page.locator('#manage-btn').count(), 0);
});

test('after returning from checkout the draft is restored and the member check is repeated', async () => {
  await stubMe(false);
  await page.goto(`${server.url}/?lang=en`);
  await page.locator('[data-genre="lofi"]').click();
  await page.locator('[data-part="kick"][data-step="3"]').click();
  const saved = await draftOf();
  await page.unroute('**/api/me');
  await stubMe(true);
  const callsBefore = meCalls;
  await page.goto(`${server.url}/?lang=en&checkout=success`);
  await page.locator('#editor').waitFor();
  assert.equal(await draftOf(), saved);
  assert.equal(await page.locator('[data-part="kick"][data-step="3"]').getAttribute('data-value'), 'on');
  await page.locator('#manage-btn').waitFor();
  assert.ok(meCalls > callsBefore, 'entitlement re-fetched');
  assert.equal(new URL(page.url()).searchParams.has('checkout'), false);
  await page.locator('#back').click();
  await page.locator('[data-genre="edm"]').click();
  await page.locator('#editor').waitFor();
  assert.equal(await page.locator('#member-prompt').count(), 0);
});
