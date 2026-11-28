// GET /api/me : { member: boolean }. Always false when not logged in or when anything fails.
import { json, getUser, getRow, checkEnv, isLive } from '../../paylib/shared.js';

export async function onRequestGet({ request, env }) {
  try {
    if (!request.headers.get('Authorization')) return json({ member: false });
    checkEnv(env, ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']);
    const user = await getUser(request, env);
    if (!user) return json({ member: false });
    return json({ member: isLive(await getRow(env, user.id)) });
  } catch (e) {
    console.error('[me]', e.message);
    return json({ member: false });
  }
}
