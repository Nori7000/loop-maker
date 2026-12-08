// Loop manifests: which recorded 15-second loops a genre offers for each part.
export const PARTS = ['drums', 'bass', 'keys', 'lead'];
const PREFIX = { drums: 'd', bass: 'b', keys: 'k', lead: 'l' };
const MAX_VARIANTS = 4;

export const manifestUrl = (genreId) => `/audio/loops/${genreId}/manifest.json`;
export const loopUrl = (genreId, file) => `/audio/loops/${genreId}/${file}`;

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isStr = (x) => typeof x === 'string' && x.length > 0;

export function validateManifest(m) {
  if (!isObj(m)) return ['manifest must be an object'];
  const e = [];
  if (!isStr(m.genre)) e.push('genre missing');
  if (!['placeholder', 'ace'].includes(m.source)) e.push(`source must be placeholder or ace (got ${m.source})`);
  if (!Number.isInteger(m.bpm) || m.bpm <= 0 || m.bpm % 16 !== 0) e.push(`bpm ${m.bpm} must be a multiple of 16`);
  else if (m.bars !== m.bpm / 16) e.push(`bars ${m.bars} must be bpm / 16 = ${m.bpm / 16}`);
  if (m.seconds !== 15) e.push(`seconds must be 15 (got ${m.seconds})`);
  if (!isStr(m.key)) e.push('key missing');
  if (!Number.isInteger(m.sampleRate) || m.sampleRate <= 0) e.push('sampleRate must be a positive integer');
  if (!isObj(m.parts)) return [...e, 'parts missing'];
  const seen = new Set();
  for (const part of PARTS) {
    const list = m.parts[part];
    if (!Array.isArray(list)) { e.push(`parts.${part} missing`); continue; }
    if (list.length < 1) e.push(`parts.${part} needs at least 1 variant`);
    if (list.length > MAX_VARIANTS) e.push(`parts.${part} has more than ${MAX_VARIANTS} variants`);
    for (const v of list) {
      if (!isObj(v)) { e.push(`parts.${part} has a non-object variant`); continue; }
      if (typeof v.id !== 'string' || !new RegExp(`^${PREFIX[part]}\\d$`).test(v.id)) e.push(`parts.${part} id "${v.id}" must look like ${PREFIX[part]}1`);
      if (seen.has(v.id)) e.push(`duplicate id ${v.id}`);
      seen.add(v.id);
      if (!isStr(v.file) || v.file.startsWith('/') || v.file.includes('..') || /^[a-z]+:/i.test(v.file)) e.push(`${v.id}: file must be a relative path`);
      if (!isStr(v.label?.ja) || !isStr(v.label?.en)) e.push(`${v.id}: label needs ja and en`);
      if (typeof v.lufs !== 'number' || !Number.isFinite(v.lufs)) e.push(`${v.id}: lufs must be a number`);
    }
  }
  return e;
}

export function defaultMix(m) {
  return { drums: m.parts.drums[0]?.id ?? null, bass: m.parts.bass[0]?.id ?? null, keys: m.parts.keys[0]?.id ?? null, lead: null };
}

export function randomMix(m, rng) {
  const mix = {};
  for (const part of PARTS) {
    const ids = m.parts[part].map((v) => v.id);
    const i = Math.min(ids.length, Math.floor(rng() * (ids.length + 1))); // index ids.length means "none"
    mix[part] = i === ids.length ? null : ids[i];
  }
  return mix;
}

export function isValidMix(m, mix) {
  if (!isObj(mix)) return false;
  const keys = Object.keys(mix);
  if (keys.length !== PARTS.length || !PARTS.every((p) => keys.includes(p))) return false;
  return PARTS.every((p) => mix[p] === null || m.parts[p].some((v) => v.id === mix[p]));
}
