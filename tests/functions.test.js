import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { onRequestPost as webhook } from '../functions/api/stripe-webhook.js';
import { onRequestGet as me } from '../functions/api/me.js';
import { onRequestPost as checkout } from '../functions/api/checkout.js';

const SECRET = 'whsec_test_fixed_secret';
const UID = '123e4567-e89b-42d3-a456-426614174000';
const env = {
  SITE_URL: 'https://example.test', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PRICE_ID: 'price_x', STRIPE_WEBHOOK_SECRET: SECRET,
  SUPABASE_URL: 'https://proj.supabase.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service',
};
const sign = (body, t = Math.floor(Date.now() / 1000), secret = SECRET) =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
const post = (body, sig) => new Request('https://x.test/api/stripe-webhook', { method: 'POST', body, headers: sig ? { 'Stripe-Signature': sig } : {} });

test('webhook rejects a missing signature with 400', async () => {
  const res = await webhook({ request: post('{"type":"ping"}'), env });
  assert.equal(res.status, 400);
});

test('webhook rejects a wrong-secret signature with 400', async () => {
  const body = '{"type":"ping"}';
  const res = await webhook({ request: post(body, sign(body, undefined, 'whsec_other')), env });
  assert.equal(res.status, 400);
});

test('webhook rejects a tampered body with 400', async () => {
  const sig = sign('{"type":"ping"}');
  const res = await webhook({ request: post('{"type":"pong"}', sig), env });
  assert.equal(res.status, 400);
});

test('webhook rejects an old timestamp (replay) with 400', async () => {
  const body = '{"type":"ping"}';
  const res = await webhook({ request: post(body, sign(body, Math.floor(Date.now() / 1000) - 3600)), env });
  assert.equal(res.status, 400);
});

test('webhook rejects everything when the secret is not configured', async () => {
  const body = '{"type":"ping"}';
  const res = await webhook({ request: post(body, sign(body, undefined, '')), env: { ...env, STRIPE_WEBHOOK_SECRET: '' } });
  assert.equal(res.status, 400);
});

test('webhook accepts a validly signed event it does not care about', async () => {
  const body = JSON.stringify({ type: 'ping', data: { object: {} } });
  const res = await webhook({ request: post(body, sign(body)), env });
  assert.equal(res.status, 200);
});

test('webhook saves the subscription status to Supabase for a signed subscription event', async () => {
  const body = JSON.stringify({ type: 'customer.subscription.updated', data: { object: { id: 'sub_1' } } });
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', body: init.body });
    if (String(url).startsWith('https://api.stripe.com/v1/subscriptions/sub_1')) {
      return Response.json({ id: 'sub_1', customer: 'cus_1', status: 'active', current_period_end: 2000000000, cancel_at_period_end: false, metadata: { user_id: UID } });
    }
    if (String(url).includes('/rest/v1/subscriptions') && (init.method || 'GET') === 'GET') return Response.json([]);
    return new Response(null, { status: 201 });
  };
  try {
    const res = await webhook({ request: post(body, sign(body)), env });
    assert.equal(res.status, 200);
  } finally { globalThis.fetch = realFetch; }
  const write = calls.find((c) => c.method === 'POST' && c.url.includes('/rest/v1/subscriptions'));
  assert.ok(write, 'wrote to Supabase');
  const row = JSON.parse(write.body);
  assert.equal(row.user_id, UID);
  assert.equal(row.status, 'active');
  assert.equal(row.stripe_customer_id, 'cus_1');
});

test('webhook ignores a subscription whose metadata has no valid user id', async () => {
  const body = JSON.stringify({ type: 'customer.subscription.updated', data: { object: { id: 'sub_2' } } });
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET' });
    return Response.json({ id: 'sub_2', customer: 'cus_2', status: 'active', metadata: { user_id: "x'; drop" } });
  };
  try {
    const res = await webhook({ request: post(body, sign(body)), env });
    assert.equal(res.status, 200);
  } finally { globalThis.fetch = realFetch; }
  assert.equal(calls.some((c) => c.url.includes('supabase')), false);
});

test('/api/me is {member:false} without a login and never calls Supabase', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('no network expected'); };
  try {
    const res = await me({ request: new Request('https://x.test/api/me'), env });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { member: false });
  } finally { globalThis.fetch = realFetch; }
});

test('/api/me is {member:false} when the config is missing or Supabase fails', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('x', { status: 500 });
  try {
    const req = () => new Request('https://x.test/api/me', { headers: { Authorization: 'Bearer t' } });
    assert.deepEqual(await (await me({ request: req(), env })).json(), { member: false });
    assert.deepEqual(await (await me({ request: req(), env: {} })).json(), { member: false });
  } finally { globalThis.fetch = realFetch; }
});

test('/api/me is {member:true} for a live subscription of the logged-in user', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return Response.json({ id: UID, email: 'a@b.test' });
    return Response.json([{ user_id: UID, status: 'active', current_period_end: new Date(Date.now() + 86400000).toISOString() }]);
  };
  try {
    const res = await me({ request: new Request('https://x.test/api/me', { headers: { Authorization: 'Bearer t' } }), env });
    assert.deepEqual(await res.json(), { member: true });
  } finally { globalThis.fetch = realFetch; }
});

test('/api/me is {member:false} for an expired subscription', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).includes('/auth/v1/user')) return Response.json({ id: UID });
    return Response.json([{ user_id: UID, status: 'active', current_period_end: new Date(Date.now() - 1000).toISOString() }]);
  };
  try {
    const res = await me({ request: new Request('https://x.test/api/me', { headers: { Authorization: 'Bearer t' } }), env });
    assert.deepEqual(await res.json(), { member: false });
  } finally { globalThis.fetch = realFetch; }
});

test('/api/checkout requires a login (401)', async () => {
  const res = await checkout({ request: new Request('https://x.test/api/checkout', { method: 'POST', body: '{}' }), env });
  assert.equal(res.status, 401);
});
