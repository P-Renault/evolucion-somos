import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

// Native SUPABASE_URL is kept unchanged. A standalone Docker worker is NOT
// running inside Supabase Edge Runtime, so SUPABASE_SECRET_KEYS is not injected
// there. Supply the sb_secret_... value as SUPABASE_SECRET_KEY in the host's
// secret manager. Never put it in the CRM/browser bundle.
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  throw new Error('Configura SUPABASE_URL y SUPABASE_SECRET_KEY en el gestor de secretos del host del worker.');
}
if (!/^https:\/\//i.test(url)) throw new Error('SUPABASE_URL debe ser una URL HTTPS válida.');

export const supabase = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { headers: { 'X-Client-Info': 'nuvora-ai-mail-titan-worker/0.2.0' } }
});
