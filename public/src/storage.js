import { GENRES } from './genres.js';
import { STEPS } from './song.js';
import { JACKET_IMAGES, TEXT_COLORS } from './jacket.js';

export const DRAFT_KEY = 'loopmaker.draft.v1';

const row = (a, ok) => Array.isArray(a) && a.length === STEPS && a.every(ok);
const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;

function isValidDraft(d) {
  const s = d?.song;
  const genre = GENRES.find((g) => g.id === s?.genreId);
  if (!genre) return false;
  if (!isInt(s.progression, 0, genre.progressions.length - 1)) return false;
  const bool = (v) => typeof v === 'boolean';
  if (!['kick', 'snare', 'hat'].every((p) => row(s.drums?.[p], bool))) return false;
  if (!row(s.chords, bool)) return false;
  if (!row(s.bass, (v) => v === null || isInt(v, 0, 2))) return false;
  if (!row(s.melody, (v) => v === null || isInt(v, 0, genre.scale.length - 1))) return false;
  if (!isInt(d.jacket?.image, 0, JACKET_IMAGES.length - 1) || !isInt(d.jacket?.textColor, 0, TEXT_COLORS.length - 1)) return false;
  if (!['own', 'random'].includes(d.title?.mode) || typeof d.title.text !== 'string') return false;
  return true;
}

export function saveDraft(draft) {
  try { globalThis.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* storage unavailable */ }
}

export function loadDraft() {
  try {
    const raw = globalThis.localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    return isValidDraft(d) ? d : null;
  } catch {
    return null;
  }
}
