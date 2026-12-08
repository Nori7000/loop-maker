import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const SRC = readFileSync(fileURLToPath(new URL('../public/service-worker.js', import.meta.url)), 'utf8');

// Runs the service worker in a sandbox and returns a function that reports whether it would answer a request itself.
function loadSw() {
  const listeners = {};
  const self = { location: { origin: 'https://app.test' }, addEventListener: (t, f) => { listeners[t] = f; }, skipWaiting() {}, clients: { claim() {} } };
  const caches = { open: async () => ({ match: async () => undefined, put: async () => {} }), keys: async () => [], delete: async () => true };
  vm.runInNewContext(SRC, { self, caches, URL, fetch: async () => ({ ok: true, clone() { return this; } }), Promise });
  return (url, method = 'GET') => {
    let answered = false;
    listeners.fetch({ request: { url, method }, respondWith: () => { answered = true; } });
    return answered;
  };
}

test('the service worker answers the app shell itself', () => {
  const answers = loadSw();
  for (const p of ['/', '/src/app.js', '/style.css', '/config.js']) assert.equal(answers(`https://app.test${p}`), true, p);
});

test('it never touches API calls, ffmpeg files, other origins, non-GET requests, or recorded loops and their manifests', () => {
  const answers = loadSw();
  for (const p of ['/api/me', '/vendor/ffmpeg/core/ffmpeg-core.wasm.part0', '/audio/loops/hiphop/manifest.json', '/audio/loops/hiphop/drums-1.mp3', '/audio/loops/hiphop/PROVENANCE.json']) {
    assert.equal(answers(`https://app.test${p}`), false, p);
  }
  assert.equal(answers('https://other.test/src/app.js'), false);
  assert.equal(answers('https://app.test/src/app.js', 'POST'), false);
});

test('the cache name was bumped so caches holding old manifests and loops are deleted on activation', () => {
  assert.match(SRC, /const CACHE = 'loopmaker-v([2-9]|\d{2,})'/);
});
