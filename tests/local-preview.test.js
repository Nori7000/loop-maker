import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPreview } from '../tools/local-preview.mjs';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'loops-'));
  writeFileSync(join(dir, 'manifest.json'), '{"genre":"hiphop","from":"local-folder"}');
  writeFileSync(join(dir, 'drums-1.mp3'), 'LOCAL-AUDIO');
  const secret = mkdtempSync(join(tmpdir(), 'secret-'));
  writeFileSync(join(secret, 'x.txt'), 'SECRET');
  return { dir, secret };
}

test('serves public/ and shadows /audio/loops/<genre>/ with the given local folder', async () => {
  const { dir } = fixture();
  const srv = await startPreview({ genre: 'hiphop', loopsDir: dir, port: 0 });
  try {
    const home = await fetch(`${srv.url}/`);
    assert.equal(home.status, 200);
    assert.match(await home.text(), /LoopMaker/);
    const m = await (await fetch(`${srv.url}/audio/loops/hiphop/manifest.json`)).json();
    assert.equal(m.from, 'local-folder', 'the local folder wins over public/');
    assert.equal(await (await fetch(`${srv.url}/audio/loops/hiphop/drums-1.mp3`)).text(), 'LOCAL-AUDIO');
    assert.equal((await fetch(`${srv.url}/audio/loops/hiphop/missing.mp3`)).status, 404);
  } finally { await srv.close(); }
});

test('other genres still come from public/, and the server is read-only and local only', async () => {
  const { dir } = fixture();
  const srv = await startPreview({ genre: 'hiphop', loopsDir: dir, port: 0 });
  try {
    assert.match(srv.url, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/);
    assert.equal((await fetch(`${srv.url}/audio/loops/lofi/manifest.json`)).status, 404);
    assert.equal((await fetch(`${srv.url}/audio/loops/hiphop/manifest.json`, { method: 'PUT', body: 'x' })).status, 405);
  } finally { await srv.close(); }
});

test('path traversal out of the loops folder or out of public/ is refused', async () => {
  const { dir, secret } = fixture();
  const srv = await startPreview({ genre: 'hiphop', loopsDir: dir, port: 0 });
  try {
    for (const p of ['/audio/loops/hiphop/..%2f..%2fx.txt', '/audio/loops/hiphop/%2e%2e/%2e%2e/etc/passwd', `/audio/loops/hiphop/..%2f${encodeURIComponent(secret)}%2fx.txt`, '/..%2f..%2fREADME.md', '/%2e%2e/package.json']) {
      const r = await fetch(`${srv.url}${p}`);
      assert.ok([400, 403, 404].includes(r.status), `${p} -> ${r.status}`);
      assert.doesNotMatch(await r.text(), /SECRET|"name": "loop-maker"/);
    }
  } finally { await srv.close(); }
});

test('refuses to start without a genre or with a loops folder that has no manifest', async () => {
  await assert.rejects(startPreview({ loopsDir: tmpdir(), port: 0 }));
  await assert.rejects(startPreview({ genre: 'hiphop', loopsDir: mkdtempSync(join(tmpdir(), 'empty-')), port: 0 }));
  await assert.rejects(startPreview({ genre: '../x', loopsDir: tmpdir(), port: 0 }));
});
