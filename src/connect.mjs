import 'dotenv/config';
import { supabase } from './supabase.mjs';
import { encryptCredentials } from './crypto.mjs';

const workspaceId = process.env.WORKSPACE_ID;
const email = (process.env.TITAN_EMAIL || '').trim().toLowerCase();
const password = process.env.TITAN_EMAIL_PASSWORD;
const displayName = process.env.TITAN_DISPLAY_NAME || null;

if (!workspaceId || !email || !password) {
  console.error('Faltan WORKSPACE_ID, TITAN_EMAIL o TITAN_EMAIL_PASSWORD en .env.');
  process.exit(1);
}

const accountPayload = {
  workspace_id: workspaceId,
  provider: 'titan',
  email_address: email,
  display_name: displayName,
  connection_status: 'pending',
  auth_type: 'imap_smtp',
  metadata: {
    provider_hosting: 'godaddy_titan',
    imap: { host: 'imap.secureserver.net', port: 993, secure: true },
    smtp: { host: 'smtpout.secureserver.net', port: 465, secure: true }
  }
};

const { data: existing, error: lookupError } = await supabase
  .from('crm_mail_accounts')
  .select('id')
  .eq('workspace_id', workspaceId)
  .ilike('email_address', email)
  .maybeSingle();
if (lookupError) throw lookupError;

const accountQuery = existing
  ? supabase.from('crm_mail_accounts').update(accountPayload).eq('id', existing.id).eq('workspace_id', workspaceId)
  : supabase.from('crm_mail_accounts').insert(accountPayload);
const { data: account, error: accountError } = await accountQuery
  .select('id,workspace_id,email_address,connection_status')
  .single();
if (accountError) throw accountError;

const ciphertext = encryptCredentials({ password });
const { error: secretError } = await supabase.from('crm_mail_account_secrets').upsert({
  workspace_id: workspaceId,
  account_id: account.id,
  credentials_ciphertext: ciphertext,
  credentials_key_version: 1,
  updated_at: new Date().toISOString()
}, { onConflict: 'workspace_id,account_id' });
if (secretError) throw secretError;

const { error: syncError } = await supabase.from('crm_mail_sync_state').upsert({
  workspace_id: workspaceId,
  account_id: account.id,
  sync_status: 'idle',
  next_sync_at: new Date().toISOString(),
  updated_at: new Date().toISOString()
}, { onConflict: 'workspace_id,account_id' });
if (syncError) throw syncError;

console.log(JSON.stringify({ ok: true, account_id: account.id, email: account.email_address, status: 'pending', next: 'Ejecuta npm run worker para validar IMAP y comenzar la sincronización.' }, null, 2));
