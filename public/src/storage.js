import { GENRES } from './genres.js';
import { STEPS } from './song.js';
import { JACKET_IMAGES, TEXT_COLORS } from './jacket.js';

export const DRAFT_KEY = 'loopmaker.draft.v1';

const row = (a, ok) => Array.isArray(a) && a.length === STEPS && a.every(ok);
const isInt = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;

const PART_IDS = ['drums', 'bass', 'keys', 'lead'];
const isMix = (m) => m !== null && typeof m === 'object' && !Array.isArray(m)
  && Object.keys(m).length === PART_IDS.length && PART_IDS.every((p) => m[p] === null || (typeof m[p] === 'string' && /^[dbkl]\d$/.test(m[p])));

function isValidSong(s) {
  const genre = GENRES.find((g) => g.id === s?.genreId);
  if (!genre) return false;
  if (!isInt(s.progression, 0, genre.progressions.length - 1)) return false;
  const bool = (v) => typeof v === 'boolean';
  if (!['kick', 'snare', 'hat'].every((p) => row(s.drums?.[p], bool))) return false;
  if (!row(s.chords, bool)) return false;
  if (!row(s.bass, (v) => v === null || isInt(v, 0, 2))) return false;
  if (!row(s.melody, (v) => v === null || isInt(v, 0, genre.scale.length - 1))) return false;
  return true;
}

// A draft is either a step-sequencer song or a loop mix (with its genreId), never both.
function isValidDraft(d) {
  if (d === null || typeof d !== 'object') return false;
  const hasSong = d.song !== undefined, hasMix = d.mix !== undefined;
  if (hasSong === hasMix) return false;
  if (hasSong && !isValidSong(d.song)) return false;
  if (hasMix && (!isMix(d.mix) || GENRES.find((g) => g.id === d.genreId)?.engine !== 'loops')) return false;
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
