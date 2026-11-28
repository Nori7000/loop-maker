// POST /api/checkout : starts Stripe Checkout for the monthly plan and returns its URL.
// A user who already has a live plan gets the billing portal instead (nobody can subscribe twice).
import { json, siteUrl, getUser, getRow, stripe, checkEnv, errCode, isLive } from '../../paylib/shared.js';

export async function onRequestPost({ request, env }) {
  try {
    checkEnv(env);
    const user = await getUser(request, env);
    if (!user) return json({ error: 'login required' }, 401);
    const lang = (await request.json().catch(() => ({}))).lang === 'en' ? 'en' : 'ja';
    const row = await getRow(env, user.id);
    const site = siteUrl(env);
    if (isLive(row) && row.stripe_customer_id) {
      const p = await stripe(env, 'POST', 'billing_portal/sessions', { customer: row.stripe_customer_id, return_url: site + '/', locale: lang });
      return json({ url: p.url });
    }
    const params = {
      mode: 'subscription',
      line_items: [{ price: env.STRIPE_PRICE_ID, quantity: 1 }],
      success_url: site + '/?checkout=success',
      cancel_url: site + '/?checkout=cancel',
      client_reference_id: user.id,
      metadata: { user_id: user.id },
      subscription_data: { metadata: { user_id: user.id } },
      locale: lang,
    };
    if (row && row.stripe_customer_id) params.customer = row.stripe_customer_id;
    else params.customer_email = user.email;
    const s = await stripe(env, 'POST', 'checkout/sessions', params);
    return json({ url: s.url });
  } catch (e) {
    console.error('[checkout]', e.message);
    return json({ error: errCode(e) }, 500);
  }
}
