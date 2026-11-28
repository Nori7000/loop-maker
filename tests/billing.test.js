import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getEntitlement, startCheckout, openPortal, verifyEmailCode, AUTH_KEY } from '../public/src/billing.js';

const store = new Map();
beforeEach(() => {
  store.clear();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
});

test('getEntitlement is {member:false} when fetch rejects', async () => {
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  assert.deepEqual(await getEntitlement(), { member: false });
});

test('getEntitlement is {member:false} when the server returns 500', async () => {
  globalThis.fetch = async () => new Response('boom', { status: 500 });
  assert.deepEqual(await getEntitlement(), { member: false });
});

test('getEntitlement is {member:false} for a malformed body', async () => {
  globalThis.fetch = async () => new Response('not json', { status: 200 });
  assert.deepEqual(await getEntitlement(), { member: false });
});

test('getEntitlement is {member:true} only for member === true', async () => {
  globalThis.fetch = async () => Response.json({ member: true });
  assert.deepEqual(await getEntitlement(), { member: true });
  globalThis.fetch = async () => Response.json({ member: 'yes' });
  assert.deepEqual(await getEntitlement(), { member: false });
});

test('getEntitlement sends the stored token as a bearer header', async () => {
  store.set(AUTH_KEY, JSON.stringify({ access_token: 'tok', refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600 }));
  let seen;
  globalThis.fetch = async (url, init) => { seen = init?.headers?.Authorization; return Response.json({ member: true }); };
  await getEntitlement();
  assert.equal(seen, 'Bearer tok');
});

test('startCheckout / openPortal refuse non-https redirect targets', async () => {
  store.set(AUTH_KEY, JSON.stringify({ access_token: 'tok', refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600 }));
  globalThis.fetch = async () => Response.json({ url: 'javascript:alert(1)' });
  globalThis.location = { assign() { throw new Error('should not navigate'); } };
  await assert.rejects(startCheckout());
  await assert.rejects(openPortal());
});

test('startCheckout navigates to the https url from the server', async () => {
  store.set(AUTH_KEY, JSON.stringify({ access_token: 'tok', refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600 }));
  globalThis.fetch = async () => Response.json({ url: 'https://checkout.stripe.com/c/pay/x' });
  let to;
  globalThis.location = { assign: (u) => { to = u; } };
  await startCheckout();
  assert.equal(to, 'https://checkout.stripe.com/c/pay/x');
});

const CFG = { url: 'https://sb.test', key: 'anon-key' };

test('verifyEmailCode posts the 6-digit code to /auth/v1/verify and stores the session', async () => {
  let seen;
  globalThis.fetch = async (url, init) => {
    seen = { url, body: JSON.parse(init.body), apikey: init.headers.apikey };
    return Response.json({ access_token: 'A', refresh_token: 'R', expires_in: 3600 });
  };
  await verifyEmailCode(' me@example.com ', '123456', CFG);
  assert.equal(seen.url, 'https://sb.test/auth/v1/verify');
  assert.deepEqual(seen.body, { type: 'email', email: 'me@example.com', token: '123456' });
  assert.equal(seen.apikey, 'anon-key');
  const saved = JSON.parse(store.get(AUTH_KEY));
  assert.equal(saved.access_token, 'A');
  assert.equal(saved.refresh_token, 'R');
});

test('verifyEmailCode rejects a malformed code or email without calling fetch', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({}); };
  await assert.rejects(verifyEmailCode('me@example.com', '12', CFG));
  await assert.rejects(verifyEmailCode('me@example.com', 'abcdef', CFG));
  await assert.rejects(verifyEmailCode('not-an-email', '123456', CFG));
  assert.equal(calls, 0);
});

test('verifyEmailCode rejects on a refused code and stores nothing', async () => {
  globalThis.fetch = async () => new Response('{"msg":"expired"}', { status: 403 });
  await assert.rejects(verifyEmailCode('me@example.com', '123456', CFG));
  assert.equal(store.get(AUTH_KEY), undefined);
});

test('verifyEmailCode rejects when login is not configured', async () => {
  globalThis.fetch = async () => Response.json({ access_token: 'A' });
  await assert.rejects(verifyEmailCode('me@example.com', '123456', { url: '', key: '' }));
  assert.equal(store.get(AUTH_KEY), undefined);
});
