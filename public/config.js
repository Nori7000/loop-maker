// Product settings. Secrets never live here (they come from environment variables on the server).
export const WATERMARK_FOR_FREE = true; // small "Made with LoopMaker" mark on videos from free users
export const PRICE_JPY = 480; // shown in the member prompt; the real price is set on the Stripe price
// Public values only (safe to ship to the browser). Fill in after creating the Supabase project.
export const SUPABASE_URL = ''; // e.g. https://xxxx.supabase.co
export const SUPABASE_ANON_KEY = ''; // the public anon key, not the service_role key
