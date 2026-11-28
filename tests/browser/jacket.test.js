import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { startServer } from './server.js';

let server, browser, page;
before(async () => {
  server = await startServer();
  browser = await chromium.launch({ args: ['--no-sandbox'] });
  page = await browser.newPage();
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  await page.goto(server.url + '/spike/blank.html');
});
after(async () => { await browser?.close(); await server?.close(); });

test('6 patterns x 8 colors are exported', async () => {
  const r = await page.evaluate(async () => {
    const m = await import('/src/jacket.js');
    return { p: m.JACKET_PATTERNS.length, c: m.JACKET_COLORS.length, keys: Object.keys(m.JACKET_COLORS[0]) };
  });
  assert.equal(r.p, 6);
  assert.equal(r.c, 8);
  assert.deepEqual(r.keys.sort(), ['bg', 'fg', 'id']);
});

test('all 48 combinations draw > 5% pixels different from the background, deterministically', async () => {
  const result = await page.evaluate(async () => {
    const { drawJacket, JACKET_PATTERNS, JACKET_COLORS } = await import('/src/jacket.js');
    const S = 300;
    const out = [];
    for (let p = 0; p < JACKET_PATTERNS.length; p++) {
      for (let c = 0; c < JACKET_COLORS.length; c++) {
        const cv = document.createElement('canvas'); cv.width = cv.height = S;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        drawJacket(ctx, S, { pattern: p, color: c });
        const first = cv.toDataURL();
        const ref = document.createElement('canvas'); ref.width = ref.height = 1;
        const rc = ref.getContext('2d'); rc.fillStyle = JACKET_COLORS[c].bg; rc.fillRect(0, 0, 1, 1);
        const [br, bg, bb] = rc.getImageData(0, 0, 1, 1).data;
        const d = ctx.getImageData(0, 0, S, S).data;
        let diff = 0;
        for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - br) + Math.abs(d[i + 1] - bg) + Math.abs(d[i + 2] - bb) > 30) diff++;
        drawJacket(ctx, S, { pattern: p, color: c });
        out.push({ p, c, frac: diff / (S * S), same: first === cv.toDataURL() });
      }
    }
    return out;
  });
  assert.equal(result.length, 48);
  for (const r of result) {
    assert.ok(r.frac > 0.05, `pattern ${r.p} color ${r.c} frac ${r.frac}`);
    assert.ok(r.same, `pattern ${r.p} color ${r.c} not deterministic`);
  }
});

test('the 6 patterns look different for the same color', async () => {
  const n = await page.evaluate(async () => {
    const { drawJacket } = await import('/src/jacket.js');
    const set = new Set();
    for (let p = 0; p < 6; p++) {
      const cv = document.createElement('canvas'); cv.width = cv.height = 200;
      drawJacket(cv.getContext('2d'), 200, { pattern: p, color: 0 });
      set.add(cv.toDataURL());
    }
    return set.size;
  });
  assert.equal(n, 6);
});

test('recommendedJacket returns the genre jacket indexes', async () => {
  const r = await page.evaluate(async () => {
    const { recommendedJacket } = await import('/src/jacket.js');
    const { getGenre } = await import('/src/genres.js');
    return recommendedJacket(getGenre('citypop'));
  });
  assert.deepEqual(r, { pattern: 0, color: 7 });
});
