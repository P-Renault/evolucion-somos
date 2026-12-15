import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

// These are the GitHub Actions secret names selected for NUVORA AI MAIL.
// Keep credentials server-side; never expose them in the CRM frontend.
const url = process.env.PROJECT_URL;
const key = process.env.PROJECT_SECRET_KEY;
if (!url || !key) {
  throw new Error('Configura PROJECT_URL y PROJECT_SECRET_KEY en GitHub Actions Secrets.');
}
if (!/^https:\/\//i.test(url)) throw new Error('PROJECT_URL debe ser una URL HTTPS válida.');

export const supabase = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { headers: { 'X-Client-Info': 'nuvora-ai-mail-titan-worker/0.2.0' } }
});
