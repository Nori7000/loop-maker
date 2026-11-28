import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import { startServer } from './server.js';

for (const forceConvert of [false, true]) test(`exportMp4 returns an MP4 (forceConvert=${forceConvert})`, { timeout: 400000 }, async () => {
  const server = await startServer();
  const browser = await chromium.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage();
    page.on('pageerror', (e) => console.error('pageerror', e.message));
    await page.goto(server.url + '/spike/blank.html');
    const startedLoad = [];
    page.on('request', (r) => { if (r.url().includes('/vendor/ffmpeg/')) startedLoad.push(r.url()); });
    const result = await page.evaluate(async (forceConvert) => {
      const { exportMp4 } = await import('/src/video.js');
      const sr = 44100;
      const ctx = new AudioContext({ sampleRate: sr });
      const audio = ctx.createBuffer(1, sr * 15, sr);
      const d = audio.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = 0.3 * Math.sin(2 * Math.PI * 440 * i / sr);
      const t0 = performance.now();
      const blob = await exportMp4({
        audio, forceConvert,
        drawFrame: (c, t) => { c.fillStyle = `hsl(${t * 24}, 70%, 50%)`; c.fillRect(0, 0, 1080, 1920); },
      });
      const ms = performance.now() - t0;
      const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
      const v = document.createElement('video');
      v.muted = true; v.src = URL.createObjectURL(blob);
      await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('video load error')); });
      return {
        type: blob.type, size: blob.size, ms,
        ftyp: String.fromCharCode(...head.slice(4, 8)),
        duration: v.duration, w: v.videoWidth, h: v.videoHeight,
        directMp4: MediaRecorder.isTypeSupported('video/mp4'),
      };
    }, forceConvert);
    console.log('RESULT', forceConvert, JSON.stringify(result), 'ffmpegRequests', startedLoad.length);
    if (!result.directMp4 || forceConvert === false) {
      // lazy: ffmpeg only fetched when conversion is needed
      assert.equal(startedLoad.length > 0, !result.directMp4 || forceConvert);
    }
    assert.equal(result.type, 'video/mp4');
    assert.equal(result.ftyp, 'ftyp');
    assert.ok(Math.abs(result.duration - 15) <= 0.5, `duration ${result.duration}`);
    assert.equal(result.w, 1080);
    assert.equal(result.h, 1920);
  } finally {
    await browser.close();
    await server.close();
  }
});

test('exportMp4 uses a provided audioContext, creates no other one, and leaves it open', { timeout: 60000 }, async () => {
  const server = await startServer();
  const browser = await chromium.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage();
    await page.goto(server.url + '/spike/blank.html');
    const r = await page.evaluate(async () => {
      let made = 0;
      const Real = window.AudioContext;
      window.AudioContext = class extends Real { constructor(...a) { super(...a); made++; } };
      const { exportMp4 } = await import('/src/video.js');
      const shared = new window.AudioContext({ sampleRate: 44100 });
      const before = made;
      const audio = shared.createBuffer(1, 44100 * 15, 44100);
      const blob = await exportMp4({ audio, audioContext: shared, drawFrame: (c) => { c.fillStyle = '#123'; c.fillRect(0, 0, 1080, 1920); } });
      return { extra: made - before, state: shared.state, size: blob.size };
    });
    assert.equal(r.extra, 0);
    assert.notEqual(r.state, 'closed');
    assert.ok(r.size > 1000);
  } finally {
    await browser.close();
    await server.close();
  }
});
