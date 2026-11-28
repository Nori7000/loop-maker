import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { startServer } from './server.js';

let server, browser;
before(async () => {
  server = await startServer();
  browser = await chromium.launch({ args: ['--no-sandbox'] });
});
after(async () => { await browser?.close(); await server?.close(); });

async function newPage(route) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('pageerror', e.message));
  if (route) await route(page);
  await page.goto(server.url + '/spike/blank.html');
  return page;
}

test('5 photo jackets and 8 text colors are exported, and every image file is served', async () => {
  const page = await newPage();
  const r = await page.evaluate(async () => {
    const m = await import('/src/jacket.js');
    const status = await Promise.all(m.JACKET_IMAGES.map((j) => fetch(j.src).then((x) => x.status)));
    return { n: m.JACKET_IMAGES.length, keys: Object.keys(m.JACKET_IMAGES[0]).sort(), c: m.TEXT_COLORS.length, status, tc: Object.keys(m.TEXT_COLORS[0]).sort() };
  });
  assert.equal(r.n, 5);
  assert.deepEqual(r.keys, ['alt', 'id', 'src']);
  assert.equal(r.c, 8);
  assert.deepEqual(r.tc, ['fg', 'id']);
  assert.deepEqual(r.status, [200, 200, 200, 200, 200]);
  await page.close();
});

test('after preloadJackets the 5 photos draw as 5 different, deterministic, fully opaque images', async () => {
  const page = await newPage();
  const r = await page.evaluate(async () => {
    const { preloadJackets, drawJacket, JACKET_IMAGES } = await import('/src/jacket.js');
    await preloadJackets();
    const urls = [];
    let same = true, opaque = true;
    for (let i = 0; i < JACKET_IMAGES.length; i++) {
      const cv = document.createElement('canvas'); cv.width = cv.height = 240;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      drawJacket(ctx, 240, { image: i, textColor: 0 });
      const first = cv.toDataURL();
      drawJacket(ctx, 240, { image: i, textColor: 0 });
      if (first !== cv.toDataURL()) same = false;
      const d = ctx.getImageData(0, 0, 240, 240).data;
      for (let k = 3; k < d.length; k += 4) if (d[k] !== 255) { opaque = false; break; }
      urls.push(first);
    }
    return { distinct: new Set(urls).size, same, opaque };
  });
  assert.equal(r.distinct, 5);
  assert.equal(r.same, true);
  assert.equal(r.opaque, true);
  await page.close();
});

test('the photo is what is drawn: the picture matches the image file, not a drawn pattern', async () => {
  const page = await newPage();
  const diff = await page.evaluate(async () => {
    const { preloadJackets, drawJacket, JACKET_IMAGES } = await import('/src/jacket.js');
    await preloadJackets();
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    drawJacket(ctx, 64, { image: 2, textColor: 0 });
    const a = ctx.getImageData(0, 0, 64, 64).data;
    const img = new Image(); img.src = JACKET_IMAGES[2].src; await img.decode();
    const ref = document.createElement('canvas'); ref.width = ref.height = 64;
    const rc = ref.getContext('2d', { willReadFrequently: true }); rc.drawImage(img, 0, 0, 64, 64);
    const b = rc.getImageData(0, 0, 64, 64).data;
    let total = 0; for (let i = 0; i < a.length; i += 4) total += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    return total / (64 * 64 * 3);
  });
  assert.ok(diff < 6, `mean channel difference ${diff}`);
  await page.close();
});

test('before the images are loaded, drawJacket still draws an opaque fallback instead of a blank square', async () => {
  const page = await newPage();
  const r = await page.evaluate(async () => {
    const { drawJacket } = await import('/src/jacket.js');
    const out = [];
    for (let i = 0; i < 5; i++) {
      const cv = document.createElement('canvas'); cv.width = cv.height = 120;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      drawJacket(ctx, 120, { image: i, textColor: 0 });
      const d = ctx.getImageData(0, 0, 120, 120).data;
      let opaque = true; for (let k = 3; k < d.length; k += 4) if (d[k] !== 255) { opaque = false; break; }
      out.push(opaque);
    }
    return out;
  });
  assert.deepEqual(r, [true, true, true, true, true]);
  await page.close();
});

test('if an image fails to load, preloadJackets still resolves and drawJacket falls back', async () => {
  const page = await newPage((p) => p.route('**/img/jackets/rainy-window.webp', (r) => r.fulfill({ status: 404, body: '' })));
  const r = await page.evaluate(async () => {
    const { preloadJackets, drawJacket, getJacketImage } = await import('/src/jacket.js');
    await preloadJackets();
    const cv = document.createElement('canvas'); cv.width = cv.height = 100;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    drawJacket(ctx, 100, { image: 2, textColor: 0 });
    return { missing: getJacketImage(2) === null, loaded: getJacketImage(0) !== null, a: ctx.getImageData(50, 50, 1, 1).data[3] };
  });
  assert.equal(r.missing, true);
  assert.equal(r.loaded, true);
  assert.equal(r.a, 255);
  await page.close();
});

test('recommendedJacket gives every genre a valid photo and text color', async () => {
  const page = await newPage();
  const r = await page.evaluate(async () => {
    const { recommendedJacket, JACKET_IMAGES, TEXT_COLORS } = await import('/src/jacket.js');
    const { GENRES } = await import('/src/genres.js');
    return {
      ok: GENRES.every((g) => { const j = recommendedJacket(g); return Number.isInteger(j.image) && j.image >= 0 && j.image < JACKET_IMAGES.length && Number.isInteger(j.textColor) && j.textColor >= 0 && j.textColor < TEXT_COLORS.length; }),
      lofi: JACKET_IMAGES[recommendedJacket(GENRES.find((g) => g.id === 'lofi')).image].id,
      edm: JACKET_IMAGES[recommendedJacket(GENRES.find((g) => g.id === 'edm')).image].id,
    };
  });
  assert.equal(r.ok, true);
  assert.equal(r.lofi, 'rainy-window');
  assert.equal(r.edm, 'neon-drive');
  await page.close();
});
