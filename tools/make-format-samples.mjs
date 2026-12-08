// Generates the same periodic 15.000 s test loop in several file formats for public/spike/loop-format.html.
// Usage: node tools/make-format-samples.mjs   (needs ffmpeg with libmp3lame, aac, flac, libopus)
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../public/spike/loop-format/', import.meta.url));
const SR = 44100, N = 15 * SR;

// 110 Hz and 220 Hz fit a whole number of cycles into 15 s, and a click starts every 0.9375 s (64 BPM),
// so the signal is exactly periodic: the end continues into the start with no step.
export function referenceSignal() {
  const x = new Float32Array(N);
  for (let i = 0; i < N; i++) x[i] = 0.25 * Math.sin((2 * Math.PI * 110 * i) / SR) + 0.1 * Math.sin((2 * Math.PI * 220 * i) / SR);
  for (let k = 0; k < 16; k++) {
    const at = Math.round(k * 0.9375 * SR);
    for (let j = 0; j < 40; j++) x[(at + j) % N] += 0.6 * Math.exp(-j / 12);
  }
  return x;
}

function wav(x) {
  const buf = Buffer.alloc(44 + x.length * 2);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + x.length * 2, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2);
  return buf;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'loop.wav'), wav(referenceSignal()));
  const jobs = {
    'loop.mp3': ['-c:a', 'libmp3lame', '-b:a', '128k'],
    'loop.m4a': ['-c:a', 'aac', '-b:a', '128k'],
    'loop.flac': ['-c:a', 'flac'],
    'loop.opus.ogg': ['-c:a', 'libopus', '-b:a', '96k'],
    'loop.opus.webm': ['-c:a', 'libopus', '-b:a', '96k'],
  };
  for (const [file, args] of Object.entries(jobs)) {
    rmSync(join(OUT, file), { force: true });
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', join(OUT, 'loop.wav'), ...args, join(OUT, file)], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${file}: ${r.stderr}`);
    console.log('wrote', file);
  }
}
