import 'dotenv/config';
import { supabase } from './supabase.mjs';
import { encryptCredentials } from './crypto.mjs';

const workspaceId = process.env.WORKSPACE_ID;
const email = (process.env.TITAN_EMAIL || '').trim().toLowerCase();
const password = process.env.TITAN_EMAIL_PASSWORD;
const displayName = process.env.TITAN_DISPLAY_NAME || null;

function fail(message, error) {
  console.error(message, error?.message || error || '');
  process.exit(1);
}

if (!workspaceId || !email || !password) {
  fail('Faltan WORKSPACE_ID, TITAN_EMAIL o TITAN_EMAIL_PASSWORD. No se aprovisionó ninguna credencial.');
}

try {
  // Resolve the existing account without creating duplicates.
  const { data: matches, error: lookupError } = await supabase
    .from('crm_mail_accounts')
    .select('id,workspace_id,email_address')
    .eq('workspace_id', workspaceId)
    .ilike('email_address', email)
    .limit(2);
  if (lookupError) throw new Error(`No se pudo localizar la cuenta Titan: ${lookupError.message}`);
  if (!matches?.length) throw new Error(`No existe la cuenta ${email} en crm_mail_accounts para el workspace indicado.`);
  if (matches.length > 1) throw new Error(`Hay ${matches.length} cuentas duplicadas para ${email} en el workspace. Se requiere resolver el duplicado antes de aprovisionar.`);
  const account = matches[0];

  const ciphertext = encryptCredentials({ password });
  const now = new Date().toISOString();

  // Table primary key is (workspace_id, account_id).
  const { data: savedSecret, error: secretError } = await supabase
    .from('crm_mail_account_secrets')
    .upsert({
      workspace_id: workspaceId,
      account_id: account.id,
      credentials_ciphertext: ciphertext,
      credentials_key_version: 1,
      updated_at: now
    }, { onConflict: 'workspace_id,account_id' })
    .select('workspace_id,account_id,credentials_key_version,updated_at')
    .single();
  if (secretError) throw new Error(`No se pudo guardar la credencial cifrada: ${secretError.message}`);
  if (!savedSecret?.account_id || savedSecret.account_id !== account.id) {
    throw new Error('Supabase no confirmó la escritura de la credencial Titan.');
  }

  // Read-after-write verifies that the secret is really available to the worker.
  const { data: verified, error: verifyError } = await supabase
    .from('crm_mail_account_secrets')
    .select('account_id,credentials_key_version,credentials_ciphertext')
    .eq('workspace_id', workspaceId)
    .eq('account_id', account.id)
    .maybeSingle();
  if (verifyError) throw new Error(`La credencial se guardó, pero no pudo verificarse: ${verifyError.message}`);
  if (!verified?.credentials_ciphertext || verified.account_id !== account.id || verified.credentials_key_version !== 1) {
    throw new Error('La verificación posterior a la escritura no encontró la credencial cifrada.');
  }

  const { error: syncError } = await supabase.from('crm_mail_sync_state').upsert({
    workspace_id: workspaceId,
    account_id: account.id,
    sync_status: 'idle',
    next_sync_at: now,
    last_error: null,
    updated_at: now
  }, { onConflict: 'workspace_id,account_id' });
  if (syncError) throw new Error(`Credencial guardada, pero no se pudo inicializar el estado de sincronización: ${syncError.message}`);

  const { error: accountUpdateError } = await supabase.from('crm_mail_accounts')
    .update({ connection_status: 'pending', last_error: null, updated_at: now })
    .eq('workspace_id', workspaceId)
    .eq('id', account.id);
  if (accountUpdateError) throw new Error(`Credencial guardada, pero no se pudo actualizar el estado de la cuenta: ${accountUpdateError.message}`);

  console.log(JSON.stringify({
    ok: true,
    operation: 'provision',
    account_id: account.id,
    email: account.email_address,
    credential_saved: true,
    credential_verified: true,
    key_version: verified.credentials_key_version,
    next: 'Ejecuta la operación test para validar IMAP y SMTP.'
  }, null, 2));
} catch (error) {
  fail('ERROR DE APROVISIONAMIENTO TITAN:', error);
}
