// Client side of login (Supabase magic link over the GoTrue REST API), member check and Stripe redirects.
// No runtime dependency. The session lives in localStorage under AUTH_KEY.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';
import { getLang } from './i18n.js';

export const AUTH_KEY = 'loopmaker.auth';

const store = () => globalThis.localStorage;
const sb = (path) => `${String(SUPABASE_URL).replace(/\/+$/, '')}${path}`;
const nowSec = () => Math.floor(Date.now() / 1000);

function readAuth() {
  try {
    const a = JSON.parse(store().getItem(AUTH_KEY));
    return a && typeof a.access_token === 'string' && a.access_token ? a : null;
  } catch { return null; }
}
function writeAuth(a) { try { store().setItem(AUTH_KEY, JSON.stringify(a)); } catch { /* storage unavailable */ } }
export function logout() { try { store().removeItem(AUTH_KEY); } catch { /* ignore */ } }
export const isLoggedIn = () => readAuth() !== null;

function fromTokens(t) {
  const expiresIn = Number(t.expires_in) || 3600;
  return { access_token: t.access_token, refresh_token: t.refresh_token || '', expires_at: Number(t.expires_at) || nowSec() + expiresIn };
}

// Call once at startup: when the page was opened from the magic link, the tokens are in the URL hash.
// Stores them and removes them from the address bar (and history) right away.
export function consumeLoginRedirect() {
  const loc = globalThis.location;
  if (!loc || !loc.hash || !loc.hash.includes('access_token=')) return false;
  const p = new URLSearchParams(loc.hash.slice(1));
  const access = p.get('access_token');
  if (!access) return false;
  writeAuth(fromTokens({ access_token: access, refresh_token: p.get('refresh_token'), expires_in: p.get('expires_in'), expires_at: p.get('expires_at') }));
  try { globalThis.history.replaceState(null, '', loc.pathname + loc.search); } catch { /* ignore */ }
  return true;
}

// Returns a usable access token, refreshing it if it is about to expire. null when logged out.
async function accessToken() {
  const a = readAuth();
  if (!a) return null;
  if (a.expires_at > nowSec() + 30) return a.access_token;
  if (!a.refresh_token || !SUPABASE_URL) { logout(); return null; }
  try {
    const r = await fetch(sb('/auth/v1/token?grant_type=refresh_token'), {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY }, body: JSON.stringify({ refresh_token: a.refresh_token }),
    });
    if (!r.ok) { if (r.status === 400 || r.status === 401) logout(); return null; }
    const t = await r.json();
    if (!t.access_token) return null;
    writeAuth(fromTokens(t));
    return t.access_token;
  } catch { return null; }
}

// Sends a magic link to the address. Resolves when the mail was requested; rejects on any failure.
export async function sendMagicLink(email) {
  const addr = String(email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) throw new Error('invalid email');
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) throw new Error('login not configured');
  const redirect = encodeURIComponent(`${globalThis.location.origin}/`);
  const r = await fetch(sb(`/auth/v1/otp?redirect_to=${redirect}`), {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY }, body: JSON.stringify({ email: addr, create_user: true }),
  });
  if (!r.ok) throw new Error('login failed');
}

// Finishes login with the 6-digit code from the same email (works where the magic link cannot return to this
// page: iOS Home Screen apps, mail apps' in-app browsers). cfg is injectable for tests.
export async function verifyEmailCode(email, code, cfg = { url: SUPABASE_URL, key: SUPABASE_ANON_KEY }) {
  const addr = String(email || '').trim();
  const token = String(code || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) throw new Error('invalid email');
  if (!/^\d{6,10}$/.test(token)) throw new Error('invalid code');
  if (!cfg.url || !cfg.key) throw new Error('login not configured');
  const r = await fetch(`${String(cfg.url).replace(/\/+$/, '')}/auth/v1/verify`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: cfg.key }, body: JSON.stringify({ type: 'email', email: addr, token }),
  });
  if (!r.ok) throw new Error('code refused');
  const t = await r.json();
  if (!t.access_token) throw new Error('no session');
  writeAuth(fromTokens(t));
}

// { member: boolean }. Every failure (offline, 4xx/5xx, bad body) means "not a member".
export async function getEntitlement() {
  try {
    const token = await accessToken();
    const r = await fetch('/api/me', { headers: token ? { Authorization: `Bearer ${token}` } : {}, cache: 'no-store' });
    if (!r.ok) return { member: false };
    const j = await r.json();
    return { member: j?.member === true };
  } catch {
    return { member: false };
  }
}

async function redirectTo(endpoint) {
  const token = await accessToken();
  if (!token) throw new Error('login required');
  const r = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ lang: getLang() }),
  });
  if (!r.ok) throw new Error(`request failed: ${r.status}`);
  const { url } = await r.json();
  if (typeof url !== 'string' || !url.startsWith('https://')) throw new Error('bad redirect');
  globalThis.location.assign(url);
}

export const startCheckout = () => redirectTo('/api/checkout');
export const openPortal = () => redirectTo('/api/portal');
