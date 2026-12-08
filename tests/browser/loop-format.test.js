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

test('the loop-format page measures every format and reports offset, length and wrap error', { timeout: 60000 }, async () => {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(server.url + '/spike/loop-format.html');
  await page.waitForFunction(() => window.__formatResults, null, { timeout: 40000 });
  const rows = await page.evaluate(() => window.__formatResults);
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual(rows.map((r) => r.id), ['wav', 'mp3', 'm4a', 'flac', 'ogg-opus', 'webm-opus']);
  for (const r of rows) {
    if (r.ok) for (const k of ['length', 'expected', 'offset', 'wrapError', 'errorDb']) assert.equal(typeof r[k], 'number', `${r.id}.${k}`);
    else assert.equal(typeof r.error, 'string', `${r.id} failed without a reason`);
    assert.equal(await page.locator(`#results tr[data-id="${r.id}"]`).count(), 1, `${r.id} row in the table`);
  }
  // control: WAV is exact and seamless
  assert.equal(byId.wav.ok, true);
  assert.equal(byId.wav.length, byId.wav.expected);
  assert.equal(byId.wav.offset, 0);
  assert.ok(byId.wav.wrapError < 0.02, `wav wrap error ${byId.wav.wrapError}`);
  // Chromium decodes these; the table shows what each one needs
  for (const id of ['mp3', 'flac']) assert.equal(byId[id].ok, true, id);
  assert.equal(byId.flac.offset, 0, 'FLAC is lossless and gapless');
  assert.ok(byId.flac.errorDb < -60, `flac error ${byId.flac.errorDb} dB`);
  assert.ok(['gapless', 'trim'].includes(byId.mp3.verdict.split(':')[0]), byId.mp3.verdict);
  assert.deepEqual(errors, []);
  await page.close();
});
