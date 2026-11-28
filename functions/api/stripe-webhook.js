// POST /api/stripe-webhook : Stripe sends plan changes here. The signature is checked first; then the subscription
// is fetched fresh from Stripe (so events arriving out of order or twice still leave the right state) and saved.
// Events to send: checkout.session.completed, customer.subscription.created / updated / deleted, invoice.paid, invoice.payment_failed
import { stripe, saveSubscription, verifyStripeSignature } from '../../paylib/shared.js';

export async function onRequestPost({ request, env }) {
  const body = await request.text();
  if (!(await verifyStripeSignature(body, request.headers.get('Stripe-Signature'), env.STRIPE_WEBHOOK_SECRET))) {
    return new Response('bad signature', { status: 400 });
  }
  let ev;
  try { ev = JSON.parse(body); } catch { return new Response('bad body', { status: 400 }); }
  const o = (ev && ev.data && ev.data.object) || {};
  const type = String((ev && ev.type) || '');
  let subId = null;
  if (type.startsWith('customer.subscription.')) subId = o.id;
  else if (type === 'checkout.session.completed' && o.mode === 'subscription') subId = o.subscription;
  else if (type.startsWith('invoice.')) subId = o.subscription || (o.parent && o.parent.subscription_details && o.parent.subscription_details.subscription);
  if (!subId || typeof subId !== 'string') return new Response('ignored');
  try {
    const sub = await stripe(env, 'GET', 'subscriptions/' + encodeURIComponent(subId));
    return new Response(await saveSubscription(env, sub));
  } catch (e) {
    console.error('[webhook]', e.message);
    return new Response('error', { status: 500 }); // Stripe retries later
  }
}
