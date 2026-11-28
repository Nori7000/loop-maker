import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getEntitlement, startCheckout, openPortal, AUTH_KEY } from '../src/billing.js';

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
