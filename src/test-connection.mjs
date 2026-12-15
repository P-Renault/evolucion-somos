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
if (accountError) throw new Error(`No se pudo consultar la cuenta Titan: ${accountError.message}`);
if (!account) throw new Error(`No existe la cuenta ${email} en el workspace indicado.`);

const { data: secret, error: secretError } = await supabase.from('crm_mail_account_secrets')
  .select('credentials_ciphertext,credentials_key_version')
  .eq('workspace_id', workspaceId).eq('account_id', account.id).maybeSingle();
if (secretError) throw new Error(`No se pudieron consultar las credenciales: ${secretError.message}`);
if (!secret?.credentials_ciphertext) throw new Error('No hay credenciales cifradas. Ejecuta provision y verifica que haya finalizado correctamente.');
if (secret.credentials_key_version !== 1) throw new Error('Versión de cifrado no compatible.');
let password;
try { ({ password } = decryptCredentials(secret.credentials_ciphertext)); }
catch (error) { throw new Error(`No se pudo descifrar la contraseña. Verifica que MAIL_ENCRYPTION_KEY coincida con la usada en provision. ${error.message}`); }
if (!password) throw new Error('La credencial descifrada no contiene una contraseña.');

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

if (!imapOk || !smtpOk) throw new Error('No se validaron ambos protocolos.');
const now = new Date().toISOString();
const { error: updateError } = await supabase.from('crm_mail_accounts').update({ connection_status: 'connected', last_error: null, updated_at: now }).eq('id', account.id).eq('workspace_id', workspaceId);
if (updateError) throw new Error(`Conexiones correctas, pero no se pudo actualizar el estado de la cuenta: ${updateError.message}`);
const { error: auditError } = await supabase.from('crm_mail_audit_logs').insert({ workspace_id: workspaceId, account_id: account.id, actor_type: 'system', event_type: 'titan.connection.test.success', details: { imap: true, smtp: true, sent_test_message: false } });
if (auditError) throw new Error(`Conexiones correctas, pero falló el registro de auditoría: ${auditError.message}`);
console.log('Resultado: conexión Titan validada por IMAP y SMTP.');
