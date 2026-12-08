// Local-only preview of the app with loops that are NOT inside public/ (stage-1 listening to ACE-derived audio).
//   node tools/local-preview.mjs --genre hiphop --loops assets-src/hiphop/out [--port 8080]
// Serves public/ read-only on 127.0.0.1, but answers /audio/loops/<genre>/** from the given folder instead.
// Nothing is written anywhere, and the folder is never copied into public/ (so it can never be deployed by accident).
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.png': 'image/png',
  '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
};

// Resolves a URL path inside root; returns null when it would leave root.
function inside(root, rel) {
  const base = resolve(root);
  const full = resolve(base, `.${rel.startsWith('/') ? rel : `/${rel}`}`);
  return full === base || full.startsWith(base + sep) ? full : null;
}

export async function startPreview({ genre, loopsDir, port = 8080 } = {}) {
  if (!genre || !/^[a-z0-9-]+$/.test(genre)) throw new Error('--genre is required (letters, digits and dashes)');
  if (!loopsDir || !existsSync(join(loopsDir, 'manifest.json'))) throw new Error(`no manifest.json in ${loopsDir}`);
  const prefix = `/audio/loops/${genre}/`;
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
      let path;
      try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
      if (path.includes('\0')) { res.writeHead(400).end(); return; }
      const file = path.startsWith(prefix) ? inside(loopsDir, path.slice(prefix.length)) : inside(PUBLIC, path === '/' ? '/index.html' : path);
      if (!file) { res.writeHead(403).end(); return; }
      if (!(await stat(file)).isFile()) { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(req.method === 'HEAD' ? undefined : await readFile(file));
    } catch { res.writeHead(404).end('not found'); }
  });
  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
  startPreview({ genre: arg('genre'), loopsDir: arg('loops'), port: Number(arg('port') ?? 8080) })
    .then((s) => console.log(`Preview: ${s.url}  (loops for "${arg('genre')}" come from ${arg('loops')}; Ctrl+C to stop)`))
    .catch((e) => { console.error(e.message); process.exit(1); });
}
