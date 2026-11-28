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
  ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  await ctx.addInitScript(() => {
    window.__ctxs = [];
    window.__resumeCalls = 0;
    const Real = window.AudioContext;
    window.AudioContext = class extends Real {
      constructor(...a) { super(...a); window.__ctxs.push(this); }
      resume() { window.__resumeCalls++; return super.resume(); }
    };
  });
  await routeConfig(ctx);
  page = await ctx.newPage();
  await page.route('**/api/me', (route) => route.fulfill({ json: { member: false } })); // no backend in the static test server
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
});

const open = (q = '?lang=en') => page.goto(`${server.url}/${q}`);
const cell = (part, step) => page.locator(`[data-part="${part}"][data-step="${step}"]`);

test('genre screen lists 5 genres; the 3 member genres are locked', async () => {
  await open();
  assert.equal(await page.locator('[data-genre]').count(), 5);
  const locked = await page.locator('[data-genre].locked').evaluateAll((els) => els.map((e) => e.dataset.genre));
  assert.deepEqual(locked, ['edm', 'hiphop', 'citypop']);
});

test('tapping a locked genre shows the member prompt, no editor, and leaves the draft alone', async () => {
  await open();
  await page.locator('[data-genre="edm"]').click();
  assert.equal(await page.locator('#member-prompt').isVisible(), true);
  assert.equal(await page.locator('#editor').count(), 0);
  assert.equal(await page.evaluate(() => localStorage.getItem('loopmaker.draft.v1')), null);
});

test('a kick cell toggles and the song survives a reload', async () => {
  await open();
  await page.locator('[data-genre="lofi"]').click();
  await page.locator('#editor').waitFor();
  assert.equal(await cell('kick', 1).getAttribute('data-value'), '');
  await cell('kick', 1).click();
  assert.equal(await cell('kick', 1).getAttribute('data-value'), 'on');
  await open();
  await page.locator('#editor').waitFor();
  assert.equal(await cell('kick', 1).getAttribute('data-value'), 'on');
});

test('bass and melody cells cycle through their values and back to off', async () => {
  await open();
  await page.locator('[data-genre="lofi"]').click();
  await page.locator('#editor').waitFor();
  const seen = [];
  for (let i = 0; i < 4; i++) { await cell('bass', 7).click(); seen.push(await cell('bass', 7).getAttribute('data-value')); }
  assert.deepEqual(seen, ['0', '1', '2', '']);
});

test('no AudioContext exists before the first tap; the first Play tap creates one and it runs', async () => {
  await open();
  await page.locator('[data-genre="lofi"]').click();
  await page.locator('#editor').waitFor();
  assert.equal(await page.evaluate(() => window.__ctxs.length), 0);
  await page.locator('#play').click();
  await page.waitForFunction(() => window.__ctxs.length === 1 && window.__ctxs[0].state === 'running');
  assert.deepEqual(errors, []);
});

test('an all-off song plays without errors and disables export with a hint', async () => {
  await open();
  await page.locator('[data-genre="lofi"]').click();
  await page.locator('#editor').waitFor();
  await page.locator('#clear').click();
  assert.equal(await page.locator('#export-btn').isDisabled(), true);
  assert.equal(await page.locator('#export-hint').isVisible(), true);
  await page.locator('#play').click();
  await page.waitForTimeout(500);
  assert.deepEqual(errors, []);
  await page.locator('#random').click();
  assert.equal(await page.locator('#export-btn').isDisabled(), false);
  assert.equal(await page.locator('#export-hint').isVisible(), false);
});

test('a corrupt draft starts on the genre screen without errors', async () => {
  await open();
  await page.evaluate(() => localStorage.setItem('loopmaker.draft.v1', '{bad'));
  await open();
  assert.equal(await page.locator('[data-genre]').count(), 5);
  assert.deepEqual(errors, []);
});

test('cells are at least 44 px tall and fit the 390 px viewport without sideways scrolling', async () => {
  await open();
  await page.locator('[data-genre="pop"]').click();
  await page.locator('#editor').waitFor();
  const box = await cell('kick', 0).boundingBox();
  assert.ok(box.height >= 44, `height ${box.height}`);
  assert.ok(box.width >= 40, `width ${box.width}`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
});

test('jacket picker and title controls update and persist the draft', async () => {
  await open();
  await page.locator('[data-genre="lofi"]').click();
  await page.locator('#editor').waitFor();
  await page.locator('[data-text-color="3"]').click();
  await page.locator('[data-jacket-image="4"]').click();
  await page.locator('#title-mode-own').click();
  await page.locator('#title-input').fill('あ'.repeat(40));
  assert.equal(Array.from(await page.locator('#title-input').inputValue()).length, 20);
  await page.locator('#title-mode-random').click();
  const t1 = await page.locator('#title-text').textContent();
  assert.ok(t1.length > 0);
  await page.locator('#title-reroll').click();
  const draft = await page.evaluate(() => JSON.parse(localStorage.getItem('loopmaker.draft.v1')));
  assert.equal(draft.jacket.textColor, 3);
  assert.equal(draft.jacket.image, 4);
  assert.equal(draft.title.mode, 'random');
  assert.ok(draft.title.text.length > 0);
  assert.deepEqual(errors, []);
});

test('Play sets the iOS audio session to "playback" so the silent switch does not mute the loop', async () => {
  await page.addInitScript(() => { Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' }, configurable: true }); });
  await open();
  await page.locator('[data-genre="lofi"]').click();
  await page.locator('#editor').waitFor();
  await page.locator('#play').click();
  await page.waitForFunction(() => navigator.audioSession.type === 'playback');
});

test('tapping Back while the loop is still rendering never leaves music playing on the genre screen', async () => {
  await page.addInitScript(() => {
    window.__active = 0;
    const start = AudioBufferSourceNode.prototype.start, stop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.start = function (...a) { if (!this.__counted) { this.__counted = true; window.__active++; } return start.apply(this, a); };
    AudioBufferSourceNode.prototype.stop = function (...a) { if (this.__counted && !this.__stopped) { this.__stopped = true; window.__active--; } return stop.apply(this, a); };
  });
  await open();
  await page.locator('[data-genre="pop"]').click();
  await page.locator('#editor').waitFor();
  await page.locator('#play').click();
  await page.locator('#back').click();
  await page.waitForTimeout(2500);
  assert.equal(await page.evaluate(() => window.__active), 0);
  assert.deepEqual(errors, []);
});

test('email-code login: after the mail is requested a code field appears and a valid code logs in inside the same page', async () => {
  await routeConfig(page, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'anon' });
  await page.route('https://sb.test/**', (r) => {
    const u = r.request().url();
    if (u.includes('/auth/v1/otp')) return r.fulfill({ contentType: 'application/json', body: '{}' });
    if (u.includes('/auth/v1/verify')) return r.fulfill({ contentType: 'application/json', body: '{"access_token":"A","refresh_token":"R","expires_in":3600}' });
    return r.fulfill({ status: 404, body: '' });
  });
  await page.route('**/api/me', (r) => r.fulfill({ contentType: 'application/json', body: '{"member":false}' }));
  await open();
  await page.locator('[data-genre="edm"]').click();
  await page.locator('#login-email').fill('me@example.com');
  await page.locator('#upgrade-btn').click();
  await page.locator('#login-code').waitFor();
  await page.locator('#login-code').fill('123456');
  await page.locator('#verify-btn').click();
  await page.locator('#login-email').waitFor({ state: 'detached' });
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('loopmaker.auth'))).access_token, 'A');
  assert.deepEqual(errors, []);
});

test('while a slow genre is being rendered Play shows a busy state, then switches to Stop', async () => {
  await routeConfig(page, { UNLOCK_ALL_GENRES: true });
  await open();
  await page.locator('[data-genre="edm"]').click();
  await page.locator('#editor').waitFor();
  await page.locator('#play').click();
  await page.waitForSelector('#play[aria-busy="true"]', { timeout: 2000 });
  assert.equal(await page.locator('#play').isDisabled(), true);
  await page.waitForSelector('#play:not([aria-busy="true"])', { timeout: 30000 });
  assert.match(await page.locator('#play').textContent(), /Stop/);
  assert.equal(await page.locator('#play').isDisabled(), false);
  assert.deepEqual(errors, []);
});
