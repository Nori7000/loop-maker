export const TITLE_MAX = 20;

const len = (s) => Array.from(s).length;

export function clampTitle(s) {
  const flat = String(s ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  return Array.from(flat).slice(0, TITLE_MAX).join('').trim();
}

export function generateTitle(genre, lang, rng) {
  const w = genre.titleWords[lang] ?? genre.titleWords.en;
  const pick = (list) => list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
  const join = lang === 'ja' ? '' : ' ';
  let title = '';
  for (let i = 0; i < 10; i++) {
    title = `${pick(w.adj)}${join}${pick(w.noun)}`;
    if (len(title) <= TITLE_MAX) return title;
  }
  return clampTitle(title);
}

export function resolveTitle(draftTitle, genre, lang, rng) {
  const text = clampTitle(draftTitle?.text);
  return text || generateTitle(genre, lang, rng);
}
