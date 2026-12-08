// Renders placeholder loops for the hip-hop mixer from LoopMaker's own synth engine.
// Usage: node tools/placeholder-loops.mjs     (needs Playwright's Chromium and ffmpeg on PATH)
// Output: public/audio/loops/hiphop/{manifest.json,PROVENANCE.json,*.mp3}. Safe to re-run.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startServer } from '../tests/browser/server.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const OUT = fileURLToPath(new URL('../public/audio/loops/hiphop/', import.meta.url));
const GENRE = 'hiphop';
const SR = 44100;
const SEEDS = [101, 202, 303];
const LETTERS = ['A', 'B', 'C'];
const PARTS = {
  drums: { prefix: 'd', voices: ['kick', 'snare', 'hat'] },
  bass: { prefix: 'b', voices: ['bass'] },
  keys: { prefix: 'k', voices: ['chord'] },
  lead: { prefix: 'l', voices: ['lead'] },
};

function wav16(left, right) {
  const n = left.length, buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
  const clamp = (x) => Math.max(-1, Math.min(1, x));
  for (let i = 0; i < n; i++) { buf.writeInt16LE(Math.round(clamp(left[i]) * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(clamp(right[i]) * 32767), 46 + i * 4); }
  return buf;
}

function loudness(file) {
  const r = spawnSync('ffmpeg', ['-nostats', '-i', file, '-af', 'ebur128=framelog=quiet', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = [...r.stderr.matchAll(/I:\s+(-?\d+(?:\.\d+)?)\s+LUFS/g)].pop();
  return m ? Number(m[1]) : -23;
}

for (const f of readdirSync(OUT, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name)) rmSync(join(OUT, f), { force: true });
mkdirSync(OUT, { recursive: true });

const server = await startServer();
const browser = await chromium.launch({ args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
const parts = {}, entries = [];
try {
  const page = await browser.newPage();
  await page.goto(server.url + '/spike/blank.html');
  for (const [part, spec] of Object.entries(PARTS)) {
    parts[part] = [];
    for (let n = 0; n < SEEDS.length; n++) {
      const id = `${spec.prefix}${n + 1}`;
      const file = `${part}-${n + 1}.mp3`;
      const b64 = await page.evaluate(async ({ seed, voices, genreId, sr }) => {
        const { renderLoop } = await import('/src/audio.js');
        const { getGenre } = await import('/src/genres.js');
        const { randomizeSong } = await import('/src/song.js');
        let a = seed; // mulberry32
        const rng = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
        const genre = getGenre(genreId);
        const song = { ...randomizeSong(genre, rng), progression: 0 }; // one progression everywhere so any combination is in tune
        const buf = await renderLoop(song, genre, sr, { only: voices });
        const pack = (c) => { const bytes = new Uint8Array(buf.getChannelData(c).buffer.slice(0)); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
        return { l: pack(0), r: pack(buf.numberOfChannels > 1 ? 1 : 0) };
      }, { seed: SEEDS[n] + part.length, voices: spec.voices, genreId: GENRE, sr: SR });
      const f32 = (s) => new Float32Array(Buffer.from(s, 'base64').buffer.slice(0));
      const wavPath = join(OUT, `${part}-${n + 1}.wav`);
      writeFileSync(wavPath, wav16(f32(b64.l), f32(b64.r)));
      const enc = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', wavPath, '-b:a', '128k', '-ar', String(SR), join(OUT, file)], { encoding: 'utf8' });
      rmSync(wavPath);
      if (enc.status !== 0) throw new Error(`ffmpeg failed: ${enc.stderr}`);
      parts[part].push({ id, file, label: { ja: LETTERS[n], en: LETTERS[n] }, lufs: Number(loudness(join(OUT, file)).toFixed(1)) });
      entries.push({ file, part, variant: id, source: 'placeholder', generator: "LoopMaker's own synth engine (public/src/audio.js, rich engine)", genre: GENRE, seed: SEEDS[n] + part.length, progression: 0, createdAt: new Date().toISOString() });
      console.log('wrote', file);
    }
  }
} finally {
  await browser.close();
  await server.close();
}
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify({ genre: GENRE, source: 'placeholder', bpm: 64, bars: 4, key: 'Gm', seconds: 15, sampleRate: SR, parts }, null, 2) + '\n');
writeFileSync(join(OUT, 'PROVENANCE.json'), JSON.stringify({ note: 'Placeholder loops rendered from LoopMaker\'s own engine. No third-party audio.', entries }, null, 2) + '\n');
