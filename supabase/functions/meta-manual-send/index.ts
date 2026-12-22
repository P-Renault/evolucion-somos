import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Self-contained Meta token decryption. Kept inside this function so the
// Supabase Dashboard editor can bundle index.ts without resolving _shared files.
function cleanSecret(secret: string): string {
  let value = String(secret ?? "").trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1).trim();
  return value;
}
function keyCandidates(secret: string): Uint8Array[] {
  const value = cleanSecret(secret);
  if (!value) throw new Error("META_TOKEN_ENCRYPTION_KEY_MISSING");
  const candidates: Uint8Array[] = [];
  const add = (bytes: Uint8Array) => {
    if ([16, 24, 32].includes(bytes.length) && !candidates.some((x) => x.length === bytes.length && x.every((v, i) => v === bytes[i]))) candidates.push(bytes);
  };
  const hexValue = value.replace(/^(?:hex:|0x)/i, "");
  if (/^(?:[0-9a-f]{32}|[0-9a-f]{48}|[0-9a-f]{64})$/i.test(hexValue)) {
    add(Uint8Array.from(hexValue.match(/.{2}/g)!.map((b) => parseInt(b, 16))));
    add(new TextEncoder().encode(value));
    return candidates;
  }
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    try { add(Uint8Array.from(atob(value), (c) => c.charCodeAt(0))); } catch { /* try UTF-8 */ }
  }
  add(new TextEncoder().encode(value));
  if (!candidates.length) throw new Error("META_TOKEN_ENCRYPTION_KEY_INVALID");
  return candidates;
}
function hexToBytes(value: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) throw new Error("TOKEN_CIPHERTEXT_INVALID");
  return Uint8Array.from(value.match(/.{2}/g)!.map((x) => parseInt(x, 16)));
}
async function decryptWithCandidates(ciphertext: string, candidates: Uint8Array[]): Promise<string> {
  const parts = ciphertext.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") throw new Error("TOKEN_CIPHERTEXT_INVALID");
  const iv = hexToBytes(parts[1]);
  const encrypted = hexToBytes(parts[2]);
  if (iv.length !== 12) throw new Error("TOKEN_CIPHERTEXT_INVALID");
  for (const raw of candidates) {
    try {
      const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
      const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, encrypted);
      return new TextDecoder().decode(clear);
    } catch { /* try the next compatible key representation */ }
  }
  throw new Error("TOKEN_DECRYPTION_FAILED");
}
async function decryptMetaTokenWithRotation(ciphertext: string, currentSecret: string, previousSecret = ""): Promise<string> {
  const current = keyCandidates(currentSecret);
  try { return await decryptWithCandidates(ciphertext, [current[0]]); } catch {
    if (current.length > 1) { try { return await decryptWithCandidates(ciphertext, current.slice(1)); } catch { /* try previous key */ } }
  }
  if (previousSecret && cleanSecret(previousSecret) !== cleanSecret(currentSecret)) {
    try {
      const previous = keyCandidates(previousSecret);
      try { return await decryptWithCandidates(ciphertext, [previous[0]]); } catch {
        if (previous.length > 1) return await decryptWithCandidates(ciphertext, previous.slice(1));
      }
    } catch { /* controlled failure below */ }
  }
  throw new Error("TOKEN_DECRYPTION_FAILED");
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function splitText(text: string, max: number): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf(" ", max);
    if (cut < Math.floor(max * 0.6)) cut = max;
    chunks.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  try {
    const authorization = req.headers.get("Authorization") || "";
    if (!authorization.startsWith("Bearer ")) return json({ ok: false, error: "AUTH_REQUIRED" }, 401);

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!supabaseUrl || !anonKey || !serviceKey) {
      console.error("META_MANUAL_SEND_CONFIG_MISSING");
      return json({ ok: false, error: "SERVER_CONFIGURATION_ERROR" }, 500);
    }

    // Validate the caller and resolve workspace-scoped records using the caller JWT,
    // so the project's RLS policies remain the first authorization boundary.
    const userDb = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await userDb.auth.getUser();
    const user = authData?.user;
    if (authError || !user) return json({ ok: false, error: "INVALID_SESSION" }, 401);

    const body = await req.json().catch(() => ({}));
    const workspaceId = String(body.workspace_id || "").trim();
    const accountId = String(body.account_id || "").trim();
    const provider = String(body.provider || "").trim().toLowerCase();
    const conversationId = String(body.external_conversation_id || "").trim();
    const recipientId = String(body.recipient_id || "").trim();
    const messageText = String(body.message_text || "").trim();
    const draftMessageId = String(body.draft_message_id || "").trim();

    if (!workspaceId || !accountId || !conversationId || !recipientId || !messageText) {
      return json({ ok: false, error: "MISSING_REQUIRED_FIELDS" }, 400);
    }
    if (provider !== "facebook" && provider !== "instagram") {
      return json({ ok: false, error: "UNSUPPORTED_PROVIDER" }, 400);
    }
    if (messageText.length > 8000) return json({ ok: false, error: "MESSAGE_TOO_LONG" }, 400);

    const { data: visibleAccount, error: visibleAccountError } = await userDb
      .from("crm_integration_accounts")
      .select("id,workspace_id,connection_id,provider,external_account_id,status")
      .eq("id", accountId).eq("workspace_id", workspaceId).eq("provider", provider)
      .eq("status", "active").maybeSingle();
    if (visibleAccountError || !visibleAccount) {
      return json({ ok: false, error: "WORKSPACE_ACCOUNT_ACCESS_DENIED" }, 403);
    }
    const { data: visibleConnection, error: visibleConnectionError } = await userDb
      .from("crm_integration_connections")
      .select("id,workspace_id,provider,status")
      .eq("id", visibleAccount.connection_id).eq("workspace_id", workspaceId)
      .eq("provider", provider).eq("status", "connected").maybeSingle();
    if (visibleConnectionError || !visibleConnection || visibleConnection.id !== visibleAccount.connection_id) {
      return json({ ok: false, error: "WORKSPACE_CONNECTION_ACCESS_DENIED" }, 403);
    }
    if (draftMessageId) {
      const { data: visibleDraft, error: draftAccessError } = await userDb.from("meta_ai_messages")
        .select("id,status,direction,workspace_id,provider,account_id,external_conversation_id")
        .eq("id", draftMessageId).eq("workspace_id", workspaceId).eq("provider", provider)
        .eq("account_id", accountId).eq("external_conversation_id", conversationId)
        .eq("direction", "outbound").maybeSingle();
      if (draftAccessError || !visibleDraft || !["draft", "approved", "failed"].includes(String(visibleDraft.status))) {
        return json({ ok: false, error: "DRAFT_ACCESS_DENIED_OR_NOT_PENDING" }, 403);
      }
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: account, error: accountError } = await admin.from("crm_integration_accounts")
      .select("id,workspace_id,connection_id,provider,external_account_id,status")
      .eq("id", accountId).eq("workspace_id", workspaceId).eq("provider", provider)
      .eq("status", "active").single();
    if (accountError || !account) throw new Error("META_ACCOUNT_NOT_ACTIVE");
    const { data: connection, error: connectionError } = await admin.from("crm_integration_connections")
      .select("id,workspace_id,provider,status")
      .eq("id", account.connection_id).eq("workspace_id", workspaceId)
      .eq("provider", provider).eq("status", "connected").single();
    if (connectionError || !connection) throw new Error("META_CONNECTION_NOT_ACTIVE");

    const { data: smConnection, error: tokenError } = await admin.from("sm_connections")
      .select("encrypted_access_token,status,external_account_id")
      .eq("workspace_id", workspaceId).eq("platform", provider)
      .eq("external_account_id", account.external_account_id).maybeSingle();
    if (tokenError || !smConnection?.encrypted_access_token || smConnection.status !== "connected") {
      throw new Error("META_TOKEN_NOT_AVAILABLE");
    }
    const encryptionKey = Deno.env.get("META_TOKEN_ENCRYPTION_KEY") || "";
    if (!encryptionKey) throw new Error("META_TOKEN_ENCRYPTION_KEY_MISSING");
    const token = await decryptMetaTokenWithRotation(
      smConnection.encrypted_access_token,
      encryptionKey,
      Deno.env.get("META_TOKEN_ENCRYPTION_KEY_PREVIOUS") || "",
    );

    const { data: agentConfig, error: agentError } = await admin.from("nuvora_ai_agent_workspace_config")
      .select("company_id").eq("workspace_id", workspaceId).eq("agent_code", "coordinator").maybeSingle();
    if (agentError || !agentConfig?.company_id) throw new Error("WORKSPACE_COMPANY_NOT_FOUND");

    const graphVersion = Deno.env.get("META_GRAPH_API_VERSION") || "v26.0";
    const chunks = provider === "instagram" ? splitText(messageText, 1000) : splitText(messageText, 2000);
    const sent: Array<{ message_id: string; text: string }> = [];
    for (const chunk of chunks) {
      const response = await fetch(
        `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(account.external_account_id)}/messages`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ recipient: { id: recipientId }, message: { text: chunk }, messaging_type: "RESPONSE" }),
          signal: AbortSignal.timeout(30000),
        },
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result?.message_id) {
        const graphError = result?.error || {};
        console.error("META_MANUAL_SEND_GRAPH_ERROR", {
          provider, status: response.status, code: graphError.code ?? null,
          subcode: graphError.error_subcode ?? null, message: graphError.message ?? "Graph API error",
          fbtrace_id: graphError.fbtrace_id ?? null,
        });
        throw new Error("META_GRAPH_SEND_REJECTED");
      }
      sent.push({ message_id: String(result.message_id), text: chunk });
    }

    const insertedRows = sent.map((item) => ({
      workspace_id: workspaceId,
      company_id: agentConfig.company_id,
      account_id: account.id,
      connection_id: connection.id,
      provider,
      external_conversation_id: conversationId,
      external_message_id: `manual:${item.message_id}`,
      direction: "outbound",
      sender_id: account.external_account_id,
      recipient_id: recipientId,
      message_text: item.text,
      status: "sent",
      provider_message_id: item.message_id,
      sent_at: new Date().toISOString(),
      metadata: { source: "manual_composer", sent_by: user.id },
    }));
    let persistError: { code?: string; message?: string } | null = null;
    if (draftMessageId) {
      const combinedText = messageText;
      const { error } = await admin.from("meta_ai_messages").update({
        message_text: combinedText,
        status: "sent",
        provider_message_id: sent[0]?.message_id || null,
        sent_at: new Date().toISOString(),
        metadata: { source: "approved_ai_draft", sent_by: user.id, provider_message_ids: sent.map((x) => x.message_id) },
      }).eq("id", draftMessageId).eq("workspace_id", workspaceId).eq("provider", provider)
        .eq("account_id", accountId).eq("external_conversation_id", conversationId)
        .eq("direction", "outbound");
      persistError = error;
    } else {
      const { error } = await admin.from("meta_ai_messages").insert(insertedRows);
      persistError = error;
    }
    if (persistError) {
      console.error("META_MANUAL_SEND_PERSIST_FAILED", { code: persistError.code, message: persistError.message });
      return json({ ok: true, sent: sent.length, persisted: false, warning: "MESSAGE_SENT_BUT_HISTORY_SAVE_FAILED" }, 200);
    }

    return json({ ok: true, sent: sent.length, persisted: true, message_ids: sent.map((x) => x.message_id) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "UNKNOWN_ERROR";
    console.error("META_MANUAL_SEND_FAILED", { error: message });
    const clientError = ["META_ACCOUNT_NOT_ACTIVE", "META_CONNECTION_NOT_ACTIVE", "META_TOKEN_NOT_AVAILABLE", "META_TOKEN_ENCRYPTION_KEY_MISSING", "WORKSPACE_COMPANY_NOT_FOUND", "META_GRAPH_SEND_REJECTED", "TOKEN_DECRYPTION_FAILED"].includes(message);
    return json({ ok: false, error: clientError ? message : "META_MANUAL_SEND_FAILED" }, clientError ? 400 : 500);
  }
});
