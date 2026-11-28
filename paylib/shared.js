// Shared helpers for the server functions (Cloudflare Pages Functions in functions/api/).
// Secrets come from the hosting project's environment variables, never from this repository.
//   SITE_URL                   e.g. https://loopmaker.pages.dev (used for Stripe return URLs; never taken from the request)
//   STRIPE_SECRET_KEY          Stripe secret or restricted key
//   STRIPE_PRICE_ID            the monthly price (price_...)
//   STRIPE_WEBHOOK_SECRET      signing secret of the webhook endpoint (whsec_...)
//   SUPABASE_URL               Project URL (same as SUPABASE_URL in config.js)
//   SUPABASE_ANON_KEY          public anon key (same as in config.js)
//   SUPABASE_SERVICE_ROLE_KEY  secret service_role key: reads and writes the subscriptions table

export class PayError extends Error {
  constructor(code, detail) { super(code + (detail ? ' ' + detail : '')); this.code = code; }
}
export const errCode = (e) => (e && e.code) || 'unknown';

export const ENV_NAMES = ['SITE_URL', 'STRIPE_SECRET_KEY', 'STRIPE_PRICE_ID', 'STRIPE_WEBHOOK_SECRET', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
export function checkEnv(env, names = ENV_NAMES) {
  for (const n of names) {
    const v = env[n];
    if (!v) throw new PayError('missing:' + n);
    if (v !== v.trim()) throw new PayError('spaces:' + n);
  }
}

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

export const siteUrl = (env) => String(env.SITE_URL || '').replace(/\/+$/, '');
const sbUrl = (env) => String(env.SUPABASE_URL || '').replace(/\/+$/, '');

// The user who sent the request, found from their Supabase login token (never trusted from the body).
export async function getUser(request, env) {
  const m = /^Bearer (.+)$/.exec(request.headers.get('Authorization') || '');
  if (!m) return null;
  const r = await fetch(sbUrl(env) + '/auth/v1/user', { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: 'Bearer ' + m[1] } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? u : null;
}

function adminHeaders(env) {
  const k = env.SUPABASE_SERVICE_ROLE_KEY;
  return { apikey: k, Authorization: 'Bearer ' + k, 'Content-Type': 'application/json' };
}

export async function getRow(env, userId) {
  const r = await fetch(sbUrl(env) + '/rest/v1/subscriptions?select=*&user_id=eq.' + encodeURIComponent(userId), { headers: adminHeaders(env) });
  if (!r.ok) throw new PayError('supabase:' + r.status);
  return (await r.json())[0] || null;
}

export async function saveRow(env, row) {
  const r = await fetch(sbUrl(env) + '/rest/v1/subscriptions?on_conflict=user_id', {
    method: 'POST',
    headers: { ...adminHeaders(env), Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new PayError('supabase:' + r.status);
}

// Stripe REST API with form-encoded parameters (nested objects and arrays as a[b][0][c]=v)
function form(obj, prefix, out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}
export async function stripe(env, method, path, params) {
  const r = await fetch('https://api.stripe.com/v1/' + path, {
    method,
    headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params ? form(params).toString() : undefined,
  });
  const j = await r.json();
  if (!r.ok) throw new PayError('stripe:' + r.status + ':' + ((j.error && (j.error.code || j.error.type)) || 'error'));
  return j;
}

// The plan is running: paid-up (or trialing / in the grace period) and the period has not ended.
export const isLive = (row) =>
  !!(row && ['active', 'trialing', 'past_due'].includes(row.status) && row.current_period_end && new Date(row.current_period_end) > new Date());

// ---- Stripe webhook signature (header "t=...,v1=...", HMAC-SHA256 of "t.payload") ----
const enc = (s) => new TextEncoder().encode(s);
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export async function verifyStripeSignature(payload, header, secret, toleranceSec = 300) {
  if (!header || !secret) return false;
  let t = null; const sigs = [];
  for (const part of header.split(',')) {
    const i = part.indexOf('=');
    const k = part.slice(0, i), v = part.slice(i + 1);
    if (k === 't') t = v; else if (k === 'v1' && v) sigs.push(v);
  }
  if (!t || !sigs.length || !(Math.abs(Date.now() / 1000 - Number(t)) <= toleranceSec)) return false;
  const key = await crypto.subtle.importKey('raw', enc(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = hex(await crypto.subtle.sign('HMAC', key, enc(`${t}.${payload}`)));
  return sigs.some((s) => sameText(s, mac));
}

const LIVE_STATUS = ['active', 'trialing'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Writes one Stripe subscription to the subscriptions table for the user named in its metadata.
// Returns 'ok', 'no user', or 'older plan' (an ended plan never overwrites a newer live one).
export async function saveSubscription(env, sub) {
  const userId = sub.metadata && sub.metadata.user_id;
  if (!userId || !UUID.test(userId)) return 'no user';
  const cur = await getRow(env, userId);
  if (cur && cur.stripe_subscription_id && cur.stripe_subscription_id !== sub.id && LIVE_STATUS.includes(cur.status) && !LIVE_STATUS.includes(sub.status)) return 'older plan';
  const end = sub.current_period_end || (sub.items && sub.items.data && sub.items.data[0] && sub.items.data[0].current_period_end);
  await saveRow(env, {
    user_id: userId,
    stripe_customer_id: sub.customer,
    stripe_subscription_id: sub.id,
    status: sub.status,
    current_period_end: end ? new Date(end * 1000).toISOString() : null,
    cancel_at_period_end: !!(sub.cancel_at_period_end || sub.cancel_at),
    updated_at: new Date().toISOString(),
  });
  return 'ok';
}
