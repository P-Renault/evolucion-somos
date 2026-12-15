import 'dotenv/config';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { supabase } from './supabase.mjs';
import { decryptCredentials } from './crypto.mjs';

const POLL_MS = Math.max(15, Number(process.env.POLL_INTERVAL_SECONDS || 60)) * 1000;
const MAX_MESSAGES = Math.max(1, Number(process.env.MAX_MESSAGES_PER_CYCLE || 250));
const IMAP = { host: 'imap.secureserver.net', port: 993, secure: true };

function addrList(value) {
  return (value?.value || []).map(x => ({ email: x.address || '', name: x.name || '' }));
}
function safeHeader(value) {
  return typeof value === 'string' ? value.slice(0, 1000) : '';
}

async function audit(workspaceId, accountId, eventType, details = {}) {
  const { error } = await supabase.from('crm_mail_audit_logs').insert({
    workspace_id: workspaceId, account_id: accountId, actor_type: 'provider', event_type: eventType, details
  });
  if (error) console.error('audit:', error.message);
}

async function syncAccount(account) {
  const { data: secret, error: secretError } = await supabase
    .from('crm_mail_account_secrets')
    .select('credentials_ciphertext,credentials_key_version')
    .eq('workspace_id', account.workspace_id)
    .eq('account_id', account.id)
    .maybeSingle();

  if (secretError) throw new Error(`No se pudieron consultar las credenciales Titan: ${secretError.message}`);
  if (!secret) throw new Error('Falta la credencial cifrada de Titan. Ejecuta la operación provision.');
  if (!secret.credentials_ciphertext) throw new Error('El registro de credenciales existe, pero credentials_ciphertext está vacío.');
  if (secret.credentials_key_version !== 1) throw new Error('Versión de clave de cifrado no compatible.');

  let credentials;
  try {
    credentials = decryptCredentials(secret.credentials_ciphertext);
  } catch (error) {
    throw new Error(`No se pudo descifrar la credencial Titan. Comprueba que MAIL_ENCRYPTION_KEY sea la misma usada en provision. Detalle: ${error.message}`);
  }
  if (!credentials?.password) throw new Error('La credencial descifrada no contiene una contraseña.');

  const { data: cursor, error: cursorReadError } = await supabase.from('crm_mail_sync_state').select('*')
    .eq('workspace_id', account.workspace_id).eq('account_id', account.id).maybeSingle();
  if (cursorReadError) throw new Error(`No se pudo leer el cursor de sincronización: ${cursorReadError.message}`);

  const client = new ImapFlow({
    ...IMAP,
    auth: { user: account.email_address, pass: credentials.password },
    logger: false,
    socketTimeout: 45000,
    greetingTimeout: 20000
  });

  await client.connect();
  try {
    const lock = await client.getMailboxLock('INBOX');
    try {
      const mailbox = client.mailbox;
      const uidValidity = Number(mailbox.uidValidity || 0);
      let lastUid = Number(cursor?.last_uid || 0);
      if (Number(cursor?.imap_uid_validity || 0) !== uidValidity) lastUid = 0;
      const range = `${lastUid + 1}:*`;
      let processed = 0;
      let maxUid = lastUid;

      for await (const item of client.fetch(range, { uid: true, source: true, envelope: true, internalDate: true, flags: true }, { uid: true })) {
        if (processed >= MAX_MESSAGES) break;
        if (!item.source) continue;
        const parsed = await simpleParser(item.source);
        const messageId = safeHeader(parsed.messageId) || `${uidValidity}-${item.uid}`;
        const references = Array.isArray(parsed.references) ? parsed.references : (parsed.references ? [parsed.references] : []);
        const threadKey = references[0] || safeHeader(parsed.inReplyTo) || messageId;
        const from = parsed.from?.value?.[0] || {};
        const receivedAt = (parsed.date || item.internalDate || new Date()).toISOString();
        const threadPayload = {
          workspace_id: account.workspace_id,
          account_id: account.id,
          provider_thread_id: threadKey,
          subject: parsed.subject || '(Sin asunto)',
          participants: [...addrList(parsed.from), ...addrList(parsed.to), ...addrList(parsed.cc)],
          last_message_at: receivedAt,
          updated_at: new Date().toISOString()
        };
        const { data: thread, error: threadError } = await supabase.from('crm_mail_threads')
          .upsert(threadPayload, { onConflict: 'workspace_id,account_id,provider_thread_id' })
          .select('id').single();
        if (threadError) throw threadError;

        const messagePayload = {
          workspace_id: account.workspace_id,
          account_id: account.id,
          thread_id: thread.id,
          provider_message_id: messageId,
          internet_message_id: parsed.messageId || null,
          in_reply_to: parsed.inReplyTo || null,
          direction: 'inbound',
          delivery_status: 'received',
          from_email: from.address || null,
          from_name: from.name || null,
          to_recipients: addrList(parsed.to),
          cc_recipients: addrList(parsed.cc),
          bcc_recipients: addrList(parsed.bcc),
          subject: parsed.subject || '(Sin asunto)',
          body_text: parsed.text || '',
          body_html: typeof parsed.html === 'string' ? parsed.html : null,
          headers: { date: receivedAt, message_id: parsed.messageId || null, references },
          provider_metadata: { uid: item.uid, uid_validity: uidValidity, flags: [...(item.flags || [])] },
          received_at: receivedAt
        };
        const { data: stored, error: messageError } = await supabase.from('crm_mail_messages')
          .upsert(messagePayload, { onConflict: 'workspace_id,account_id,provider_message_id', ignoreDuplicates: true })
          .select('id').maybeSingle();
        if (messageError) throw messageError;
        if (stored?.id) {
          const { error: processingError } = await supabase.from('crm_mail_processing').upsert({
            workspace_id: account.workspace_id,
            message_id: stored.id,
            run_number: 1,
            status: 'pending',
            idempotency_key: `mail:${account.id}:${messageId}:1`
          }, { onConflict: 'workspace_id,message_id,run_number', ignoreDuplicates: true });
          if (processingError) throw processingError;
        }
        maxUid = Math.max(maxUid, Number(item.uid));
        processed++;
      }

      const now = new Date().toISOString();
      const { error: cursorError } = await supabase.from('crm_mail_sync_state').upsert({
        workspace_id: account.workspace_id,
        account_id: account.id,
        imap_uid_validity: uidValidity,
        last_uid: maxUid,
        last_sync_at: now,
        next_sync_at: new Date(Date.now() + POLL_MS).toISOString(),
        sync_status: 'success',
        last_error: null,
        updated_at: now
      }, { onConflict: 'workspace_id,account_id' });
      if (cursorError) throw cursorError;
      const { error: accountUpdateError } = await supabase.from('crm_mail_accounts').update({
        connection_status: 'connected', last_sync_at: now, last_error: null, updated_at: now
      }).eq('id', account.id).eq('workspace_id', account.workspace_id);
      if (accountUpdateError) throw accountUpdateError;
      await audit(account.workspace_id, account.id, 'titan.imap.sync.success', { processed, last_uid: maxUid, uid_validity: uidValidity });
      console.log(`[${account.email_address}] sincronización correcta: ${processed} mensajes nuevos.`);
      return { account: account.email_address, ok: true, processed };
    } finally { lock.release(); }
  } finally { await client.logout().catch(() => {}); }
}

async function runCycle() {
  const { data: accounts, error } = await supabase.from('crm_mail_accounts')
    .select('id,workspace_id,email_address,connection_status,provider,auth_type')
    .eq('provider', 'titan').neq('connection_status', 'disabled');
  if (error) throw new Error(`No se pudieron cargar las cuentas Titan: ${error.message}`);
  if (!accounts?.length) throw new Error('No hay cuentas Titan habilitadas para sincronizar.');

  const results = [];
  for (const account of accounts) {
    try {
      results.push(await syncAccount(account));
    } catch (err) {
      const message = String(err?.message || err).slice(0, 1500);
      console.error(`[${account.email_address}] ERROR: ${message}`);
      const authError = /auth|login|password|credential|descifr|credencial/i.test(message);
      const status = authError ? 'reauth_required' : 'error';
      const now = new Date().toISOString();
      const { error: accountUpdateError } = await supabase.from('crm_mail_accounts').update({
        connection_status: status, last_error: message, updated_at: now
      }).eq('id', account.id).eq('workspace_id', account.workspace_id);
      if (accountUpdateError) console.error('No se pudo actualizar crm_mail_accounts:', accountUpdateError.message);
      const { error: stateError } = await supabase.from('crm_mail_sync_state').upsert({
        workspace_id: account.workspace_id, account_id: account.id, sync_status: status,
        last_error: message, next_sync_at: new Date(Date.now() + Math.min(POLL_MS * 5, 300000)).toISOString(), updated_at: now
      }, { onConflict: 'workspace_id,account_id' });
      if (stateError) console.error('No se pudo actualizar crm_mail_sync_state:', stateError.message);
      await audit(account.workspace_id, account.id, 'titan.imap.sync.error', { error: message });
      results.push({ account: account.email_address, ok: false, error: message });
    }
  }
  const failed = results.filter(x => !x.ok);
  console.log(JSON.stringify({ operation: 'sync', accounts: results.length, succeeded: results.length - failed.length, failed: failed.length, results }, null, 2));
  if (failed.length) throw new Error(`${failed.length} de ${results.length} cuenta(s) Titan fallaron. Revisa el detalle anterior.`);
  return results;
}

const runOnce = process.argv.includes('--once');
if (runOnce) {
  console.log('NUVORA Titan worker: ejecución única.');
  await runCycle();
  console.log('NUVORA Titan worker: ciclo único finalizado.');
} else {
  console.log(`NUVORA Titan worker iniciado. Intervalo: ${POLL_MS / 1000}s.`);
  let stopping = false;
  let timer;
  process.on('SIGTERM', () => { stopping = true; if (timer) clearTimeout(timer); console.log('SIGTERM recibido; cerrando worker después del ciclo actual.'); });
  process.on('SIGINT', () => { stopping = true; if (timer) clearTimeout(timer); console.log('SIGINT recibido; cerrando worker después del ciclo actual.'); });
  while (!stopping) {
    await runCycle().catch(err => console.error('Ciclo:', err.message || err));
    if (!stopping) await new Promise(resolve => { timer = setTimeout(resolve, POLL_MS); });
  }
  console.log('NUVORA Titan worker detenido limpiamente.');
}
