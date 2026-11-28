const KEY = 'loopmaker.lang';
const OK = new Set(['ja', 'en']);
let current = null;

function safeGet(key) {
  try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; }
}

function resolveInitial() {
  const q = new URLSearchParams(globalThis.location?.search ?? '').get('lang');
  if (OK.has(q)) return q;
  const saved = safeGet(KEY);
  if (OK.has(saved)) return saved;
  const nav = String(globalThis.navigator?.language ?? '').toLowerCase();
  return nav.startsWith('en') ? 'en' : 'ja';
}

export function getLang() {
  if (!current) current = resolveInitial();
  return current;
}

export function setLang(lang) {
  if (!OK.has(lang)) return;
  current = lang;
  try { globalThis.localStorage?.setItem(KEY, lang); } catch { /* storage unavailable */ }
}

export function L(ja, en) {
  return getLang() === 'en' ? en : ja;
}
