export function isGenreUnlocked(genre, entitlement) {
  return genre.free || Boolean(entitlement?.member);
}
