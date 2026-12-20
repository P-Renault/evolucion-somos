import 'dotenv/config';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { supabase } from './supabase.mjs';
import { decryptCredentials } from './crypto.mjs';

const POLL_MS = Math.max(15, Number(process.env.POLL_INTERVAL_SECONDS || 60)) * 1000;
const MAX_MESSAGES = Math.max(1, Number(process.env.MAX_MESSAGES_PER_CYCLE || 250));
const IMAP = { host: 'imap.secureserver.net', port: 993, secure: true };
const AI_CORE_URL = (process.env.NUVORA_AI_CORE_URL || '').replace(/\/$/, '');
const AI_PROCESSING_ENABLED = process.env.NUVORA_MAIL_AI_PROCESSING_ENABLED === 'true';
const AI_PROCESSING_FROM = process.env.NUVORA_MAIL_AI_PROCESSING_FROM || '';
const AI_BATCH_SIZE = Math.max(1, Math.min(10, Number(process.env.NUVORA_MAIL_AI_BATCH_SIZE || 5)));
const WORKER_SECRET = process.env.NUVORA_WORKER_SECRET || '';
const WORKER_ID = `titan-${process.env.GITHUB_RUN_ID || process.pid}`;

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
          headers: { date: receivedAt, message_id: parsed.messageId || null, references, 'auto-submitted': parsed.headers?.get?.('auto-submitted') || null, precedence: parsed.headers?.get?.('precedence') || null },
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


function isAutomatedOrUnsafeMessage(message, account) {
  const from = String(message.from_email || '').trim().toLowerCase();
  const subject = String(message.subject || '').toLowerCase();
  const headers = message.headers || {};
  const autoSubmitted = String(headers['auto-submitted'] || headers['Auto-Submitted'] || '').toLowerCase();
  const precedence = String(headers.precedence || headers['Precedence'] || '').toLowerCase();
  const own = String(account.email_address || '').trim().toLowerCase();
  return !from || from === own || /^(no[-_.]?reply|mailer-daemon|postmaster)@/.test(from)
    || /undeliverable|delivery status notification|mail delivery failed|automatic reply|respuesta automática/.test(subject)
    || (autoSubmitted && autoSubmitted !== 'no') || /bulk|junk|list/.test(precedence);
}

async function processMailQueue(accounts) {
  if (!AI_PROCESSING_ENABLED) return { enabled: false, processed: 0 };
  if (!AI_CORE_URL || !WORKER_SECRET) throw new Error('Falta NUVORA_AI_CORE_URL o NUVORA_WORKER_SECRET; procesamiento IA detenido.');
  const activationDate = new Date(AI_PROCESSING_FROM);
  if (!AI_PROCESSING_FROM || Number.isNaN(activationDate.getTime())) {
    throw new Error('NUVORA_MAIL_AI_PROCESSING_FROM debe ser una fecha ISO explícita; se evita procesar el backlog histórico.');
  }
  const accountById = new Map(accounts.map(a => [a.id, a]));
  const { data: pending, error } = await supabase.from('crm_mail_processing')
    .select('id,workspace_id,message_id,attempts')
    .eq('status', 'pending').gte('created_at', activationDate.toISOString())
    .lte('available_at', new Date().toISOString()).order('created_at', { ascending: true }).limit(AI_BATCH_SIZE);
  if (error) throw new Error(`No se pudo consultar la cola de correo: ${error.message}`);
  let processed = 0;
  for (const job of pending || []) {
    const now = new Date().toISOString();
    const { data: claimed, error: claimError } = await supabase.from('crm_mail_processing').update({
      status: 'processing', locked_at: now, locked_by: WORKER_ID,
      started_at: now, attempts: Number(job.attempts || 0) + 1
    }).eq('id', job.id).eq('status', 'pending').select('id').maybeSingle();
    if (claimError || !claimed) continue;
    try {
      const { data: message, error: messageError } = await supabase.from('crm_mail_messages')
        .select('id,workspace_id,account_id,thread_id,from_email,from_name,to_recipients,subject,body_text,body_html,headers,received_at,direction')
        .eq('id', job.message_id).eq('workspace_id', job.workspace_id).maybeSingle();
      if (messageError) throw messageError;
      if (!message || message.direction !== 'inbound') throw new Error('Mensaje no disponible o no entrante.');
      const account = accountById.get(message.account_id);
      if (!account) throw new Error('Cuenta de correo asociada no encontrada.');
      if (isAutomatedOrUnsafeMessage(message, account)) {
        await supabase.from('crm_mail_processing').update({ status: 'skipped', decision: 'ignore', completed_at: new Date().toISOString(), locked_at: null, locked_by: null, error_message: 'Remitente o mensaje automatizado/no apto.' }).eq('id', job.id);
        processed++;
        continue;
      }
      const { data: config, error: configError } = await supabase.from('crm_mail_agent_config')
        .select('enabled,auto_send_enabled,allowed_categories,blocked_action_types,confidence_threshold,max_replies_per_thread,system_instructions')
        .eq('workspace_id', job.workspace_id).maybeSingle();
      if (configError) throw configError;
      if (!config?.enabled) {
        await supabase.from('crm_mail_processing').update({ status: 'skipped', decision: 'ignore', completed_at: new Date().toISOString(), locked_at: null, locked_by: null, error_message: 'Agente de correo deshabilitado.' }).eq('id', job.id);
        processed++;
        continue;
      }
      const prompt = [
        'Redacta una propuesta de respuesta de correo en español para Somos Software.',
        'Devuelve únicamente el texto de respuesta listo para revisión. No afirmes que realizaste pagos, cambios, reservas, facturación, descuentos ni acciones externas.',
        'No inventes precios, plazos, disponibilidad ni compromisos. Si faltan datos, solicita aclaración.',
        `Remitente: ${message.from_name || ''} <${message.from_email}>`,
        `Asunto: ${message.subject || '(Sin asunto)'}`,
        `Mensaje recibido:\n${String(message.body_text || '').slice(0, 12000)}`,
        config.system_instructions ? `Instrucciones de la empresa:\n${String(config.system_instructions).slice(0, 4000)}` : ''
      ].filter(Boolean).join('\n\n');
      const aiResponse = await fetch(`${AI_CORE_URL}/v1/internal/chat`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-nuvora-worker-secret': WORKER_SECRET },
        body: JSON.stringify({ workspace_id: job.workspace_id, agent_id: 'coordinator', message: prompt })
      });
      const payload = await aiResponse.json().catch(() => ({}));
      if (!aiResponse.ok) throw new Error(`AI Core HTTP ${aiResponse.status}: ${payload?.error?.message || 'respuesta no válida'}`);
      const draft = String(payload?.response || '').trim();
      if (!draft) throw new Error('AI Core devolvió una respuesta vacía.');
      const subject = /^re:\s*/i.test(message.subject || '') ? message.subject : `Re: ${message.subject || '(Sin asunto)'}`;
      const { error: saveError } = await supabase.from('crm_mail_processing').update({
        status: 'completed', decision: 'draft', response_subject: subject, response_text: draft,
        model_used: 'nuvora-ai-core', completed_at: new Date().toISOString(), locked_at: null,
        locked_by: null, error_message: null
      }).eq('id', job.id).eq('locked_by', WORKER_ID);
      if (saveError) throw saveError;
      await audit(job.workspace_id, account.id, 'titan.ai.draft.created', { processing_id: job.id, message_id: message.id, auto_send_enabled: Boolean(config.auto_send_enabled), dispatched: false });
      processed++;
    } catch (err) {
      const messageText = String(err?.message || err).slice(0, 1500);
      const attempts = Number(job.attempts || 0) + 1;
      await supabase.from('crm_mail_processing').update({
        status: attempts >= 5 ? 'dead_letter' : 'pending', attempts,
        available_at: new Date(Date.now() + Math.min(300000, 15000 * (2 ** Math.min(attempts, 4)))).toISOString(),
        locked_at: null, locked_by: null, error_message: messageText
      }).eq('id', job.id).eq('locked_by', WORKER_ID);
      console.error(`AI mail job ${job.id}: ${messageText}`);
    }
  }
  return { enabled: true, processed };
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
  try {
    const queueResult = await processMailQueue(accounts);
    console.log(JSON.stringify({ operation: 'mail-ai-drafts', ...queueResult }));
  } catch (err) {
    console.error('Procesamiento IA de correo detenido:', err.message || err);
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
