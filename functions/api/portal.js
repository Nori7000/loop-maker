// POST /api/portal : opens the Stripe billing portal (change card, see receipts, cancel).
import { json, siteUrl, getUser, getRow, stripe, checkEnv, errCode } from '../../paylib/shared.js';

export async function onRequestPost({ request, env }) {
  try {
    checkEnv(env);
    const user = await getUser(request, env);
    if (!user) return json({ error: 'login required' }, 401);
    const lang = (await request.json().catch(() => ({}))).lang === 'en' ? 'en' : 'ja';
    const row = await getRow(env, user.id);
    if (!row || !row.stripe_customer_id) return json({ error: 'no plan' }, 404);
    const p = await stripe(env, 'POST', 'billing_portal/sessions', { customer: row.stripe_customer_id, return_url: siteUrl(env) + '/', locale: lang });
    return json({ url: p.url });
  } catch (e) {
    console.error('[portal]', e.message);
    return json({ error: errCode(e) }, 500);
  }
}
