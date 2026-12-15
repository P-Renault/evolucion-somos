import 'dotenv/config';
import { ImapFlow } from 'imapflow';
import nodemailer from 'nodemailer';
import { supabase } from './supabase.mjs';
import { decryptCredentials } from './crypto.mjs';

const workspaceId = process.env.WORKSPACE_ID;
const email = (process.env.TITAN_EMAIL || '').trim().toLowerCase();
if (!workspaceId || !email) throw new Error('Faltan WORKSPACE_ID o TITAN_EMAIL.');

const { data: account, error: accountError } = await supabase.from('crm_mail_accounts')
  .select('id,workspace_id,email_address')
  .eq('workspace_id', workspaceId).ilike('email_address', email).maybeSingle();
if (accountError) throw accountError;
if (!account) throw new Error('La cuenta no está aprovisionada. Ejecuta npm run connect primero.');

const { data: secret, error: secretError } = await supabase.from('crm_mail_account_secrets')
  .select('credentials_ciphertext,credentials_key_version')
  .eq('workspace_id', workspaceId).eq('account_id', account.id).single();
if (secretError) throw secretError;
if (secret.credentials_key_version !== 1) throw new Error('Versión de cifrado no compatible.');
const { password } = decryptCredentials(secret.credentials_ciphertext);

const imap = new ImapFlow({ host: 'imap.secureserver.net', port: 993, secure: true, auth: { user: email, pass: password }, logger: false, socketTimeout: 20000, greetingTimeout: 15000 });
let imapOk = false;
let smtpOk = false;
try {
  await imap.connect();
  const lock = await imap.getMailboxLock('INBOX');
  try { imapOk = true; console.log('IMAP: autenticación y acceso a INBOX correctos.'); }
  finally { lock.release(); }
} finally { await imap.logout().catch(() => {}); }

const smtp = nodemailer.createTransport({ host: 'smtpout.secureserver.net', port: 465, secure: true, auth: { user: email, pass: password }, connectionTimeout: 20000, greetingTimeout: 15000, socketTimeout: 20000 });
try { await smtp.verify(); smtpOk = true; console.log('SMTP: conexión y autenticación correctas (no se envió ningún correo).'); }
finally { smtp.close(); }

if (imapOk && smtpOk) {
  const now = new Date().toISOString();
  const { error } = await supabase.from('crm_mail_accounts').update({ connection_status: 'connected', last_error: null, updated_at: now }).eq('id', account.id).eq('workspace_id', workspaceId);
  if (error) throw error;
  await supabase.from('crm_mail_audit_logs').insert({ workspace_id: workspaceId, account_id: account.id, actor_type: 'system', event_type: 'titan.connection.test.success', details: { imap: true, smtp: true, sent_test_message: false } });
  console.log('Resultado: conexión Titan validada.');
} else {
  throw new Error('No se validaron ambos protocolos.');
}
