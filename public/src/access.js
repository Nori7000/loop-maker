import { UNLOCK_ALL_GENRES } from '../config.js';

export function isGenreUnlocked(genre, entitlement, unlockAll = UNLOCK_ALL_GENRES) {
  return unlockAll || genre.free || Boolean(entitlement?.member);
}
