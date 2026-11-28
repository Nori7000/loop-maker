// Serves a replacement public/config.js so a browser test does not depend on the real settings.
const DEFAULTS = { WATERMARK_FOR_FREE: true, PRICE_JPY: 480, SUPABASE_URL: '', SUPABASE_ANON_KEY: '', UNLOCK_ALL_GENRES: false };

export function configModule(overrides = {}) {
  return Object.entries({ ...DEFAULTS, ...overrides }).map(([k, v]) => `export const ${k} = ${JSON.stringify(v)};`).join('\n');
}

export function routeConfig(target, overrides) {
  return target.route('**/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: configModule(overrides) }));
}
