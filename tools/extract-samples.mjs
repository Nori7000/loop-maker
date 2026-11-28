// One-off: extract a subset of notes from midi-js-soundfonts (FluidR3_GM, CC BY 3.0) *-mp3.js files
// into public/audio/fluidr3/<instrument>/<Note>.mp3 (bytes are copied as-is, no re-encoding).
// usage: node tools/extract-samples.mjs <dir-with-*-mp3.js> electric_piano_1 vibraphone
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const NOTES = ['A2', 'C3', 'Eb3', 'Gb3', 'A3', 'C4', 'Eb4', 'Gb4', 'A4', 'C5', 'Eb5', 'Gb5', 'A5', 'C6', 'Eb6'];
const [src, ...sets] = process.argv.slice(2);
for (const set of sets) {
  const text = readFileSync(join(src, `${set}-mp3.js`), 'utf8');
  const dir = join(import.meta.dirname, '..', 'public', 'audio', 'fluidr3', set);
  mkdirSync(dir, { recursive: true });
  for (const n of NOTES) {
    const m = text.match(new RegExp(`"${n}": "data:audio/mp3;base64,([^"]+)"`));
    if (!m) throw new Error(`${set}: note ${n} missing`);
    writeFileSync(join(dir, `${n}.mp3`), Buffer.from(m[1], 'base64'));
  }
}
