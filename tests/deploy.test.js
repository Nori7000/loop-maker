import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const LIMIT = 25 * 1024 * 1024; // Cloudflare Pages: maximum size of one file

async function* walk(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p); else yield p;
  }
}

test('every file in public/ is under Cloudflare Pages\' 25 MiB per-file limit', async () => {
  const tooBig = [];
  for await (const f of walk(PUBLIC)) if ((await stat(f)).size >= LIMIT) tooBig.push(f);
  assert.deepEqual(tooBig, []);
});

test('public/ holds the app and none of the server, schema or planning files', async () => {
  const top = (await readdir(PUBLIC)).sort();
  for (const must of ['index.html', 'src', 'config.js', 'manifest.webmanifest', '_headers']) assert.ok(top.includes(must), must);
  for (const mustNot of ['functions', 'paylib', 'supabase', 'docs', 'tests']) assert.ok(!top.includes(mustNot), mustNot);
});
