import { createClient } from "https://esm.sh/@supabase/supabase-js@2";


// AES-GCM Meta token decryption embedded for Supabase Dashboard deployments.
function cleanSecret(secret: string): string {
  let value = String(secret ?? "").trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function keyCandidates(secret: string): Uint8Array[] {
  const value = cleanSecret(secret);
  if (!value) throw new Error("META_TOKEN_ENCRYPTION_KEY está vacía.");
  const candidates: Uint8Array[] = [];
  const add = (bytes: Uint8Array) => {
    if ([16, 24, 32].includes(bytes.length) && !candidates.some((x) =>
      x.length === bytes.length && x.every((v, i) => v === bytes[i]))) candidates.push(bytes);
  };
  const hexValue = value.replace(/^(?:hex:|0x)/i, "");
  if (/^(?:[0-9a-f]{32}|[0-9a-f]{48}|[0-9a-f]{64})$/i.test(hexValue)) {
    add(Uint8Array.from(hexValue.match(/.{2}/g)!.map((b) => parseInt(b, 16))));
    // Legacy deployments treated hex text itself as raw UTF-8 AES material.
    add(new TextEncoder().encode(value));
    return candidates;
  }
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    try {
      const decoded = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
      add(decoded);
    } catch { /* fall through to UTF-8 */ }
  }
  add(new TextEncoder().encode(value));
  if (!candidates.length) {
    const length = new TextEncoder().encode(value).length;
    throw new Error(`Clave AES inválida: ${length} bytes. Debe representar 16, 24 o 32 bytes.`);
  }
  return candidates;
}

function hexToBytes(value: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) throw new Error("Formato hexadecimal de token cifrado inválido.");
  return Uint8Array.from(value.match(/.{2}/g)!.map((x) => parseInt(x, 16)));
}
function toHex(value: Uint8Array): string {
  return Array.from(value).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function decryptWithCandidates(ciphertext: string, candidates: Uint8Array[]): Promise<string> {
  const parts = ciphertext.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") throw new Error("Formato de token cifrado no compatible.");
  const iv = hexToBytes(parts[1]);
  const encrypted = hexToBytes(parts[2]);
  if (iv.length !== 12) throw new Error("Vector IV AES-GCM inválido.");
  let lastError: unknown;
  for (const raw of candidates) {
    try {
      const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
      const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, encrypted);
      return new TextDecoder().decode(clear);
    } catch (error) { lastError = error; }
  }
  throw lastError instanceof Error ? lastError : new Error("No se pudo descifrar el token Meta.");
}

export async function decryptMetaTokenWithRotation(
  ciphertext: string,
  currentSecret: string,
  previousSecret = "",
): Promise<{ token: string; migrated: boolean; keyFormat: "current" | "legacy-current" | "previous" | "legacy-previous" }> {
  const currentCandidates = keyCandidates(currentSecret);
  try {
    const token = await decryptWithCandidates(ciphertext, [currentCandidates[0]]);
    return { token, migrated: false, keyFormat: "current" };
  } catch {
    if (currentCandidates.length > 1) {
      try {
        const token = await decryptWithCandidates(ciphertext, currentCandidates.slice(1));
        return { token, migrated: true, keyFormat: "legacy-current" };
      } catch { /* try a valid previous key */ }
    }
    if (previousSecret && cleanSecret(previousSecret) !== cleanSecret(currentSecret)) {
      let previousCandidates: Uint8Array[] = [];
      try { previousCandidates = keyCandidates(previousSecret); }
      catch (error) {
        console.warn("META_PREVIOUS_ENCRYPTION_KEY_IGNORED", {
          reason: error instanceof Error ? error.message : "Clave anterior inválida",
        });
      }
      if (previousCandidates.length) {
        try {
          const token = await decryptWithCandidates(ciphertext, [previousCandidates[0]]);
          return { token, migrated: true, keyFormat: "previous" };
        } catch {
          if (previousCandidates.length > 1) {
            try {
              const token = await decryptWithCandidates(ciphertext, previousCandidates.slice(1));
              return { token, migrated: true, keyFormat: "legacy-previous" };
            } catch { /* return a controlled error below */ }
          }
        }
      }
    }
    throw new Error("TOKEN_DECRYPTION_FAILED: el token no se pudo descifrar con la clave actual ni con los formatos heredados compatibles. Si fue cifrado con una clave distinta que ya no está disponible, será necesario renovar la autorización Meta para guardar un token nuevo.");
  }
}


const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function extractInboundMessages(payload: any): any[] {
  const value = payload?.change?.value || {};
  return Array.isArray(value.messages) ? value.messages : [];
}

async function dispatchWhatsAppToAi(db: any, event: any, account: any, dispatchResult: any) {
  const enabled = (Deno.env.get("NUVORA_WHATSAPP_AI_PROCESSING_ENABLED") || "false").toLowerCase() === "true";
  if (!enabled) return { ai_status: "disabled" };
  const aiCoreUrl = (Deno.env.get("NUVORA_AI_CORE_URL") || "").replace(/\/+$/, "");
  const workerSecret = Deno.env.get("NUVORA_WORKER_SECRET") || "";
  if (!aiCoreUrl || !workerSecret) throw new Error("WHATSAPP_AI_CONFIG_MISSING");

  const messages = extractInboundMessages(event.payload);
  const textMessages = messages.filter((message: any) => message?.type === "text" && typeof message?.text?.body === "string" && message.text.body.trim());
  if (!textMessages.length) return { ai_status: "no_supported_text_message" };

  const { data: agentConfig, error: configError } = await db.from("nuvora_ai_agent_workspace_config")
    .select("company_id,enabled").eq("workspace_id", event.workspace_id).eq("agent_code", "coordinator").maybeSingle();
  if (configError) throw new Error("WHATSAPP_AI_AGENT_CONFIG_FAILED: " + configError.message);
  if (!agentConfig?.company_id || agentConfig.enabled !== true) throw new Error("WHATSAPP_AI_COORDINATOR_NOT_ENABLED");

  const results: any[] = [];
  for (const incoming of textMessages) {
    const wamid = String(incoming.id || "");
    if (!wamid) continue;
    const { data: storedMessage, error: messageError } = await db.from("whatsapp_messages")
      .select("id,conversation_id,body,message_timestamp,phone_number")
      .eq("wamid", wamid).eq("direction", "inbound").maybeSingle();
    if (messageError) throw new Error("WHATSAPP_AI_MESSAGE_LOOKUP_FAILED: " + messageError.message);
    if (!storedMessage?.id || !storedMessage.conversation_id) continue;

    const { data: existingDraft, error: draftLookupError } = await db.from("whatsapp_ai_drafts")
      .select("id,status").eq("inbound_message_id", storedMessage.id).maybeSingle();
    if (draftLookupError) throw new Error("WHATSAPP_AI_DRAFT_LOOKUP_FAILED: " + draftLookupError.message);
    if (existingDraft) {
      results.push({ message_id: storedMessage.id, draft_id: existingDraft.id, status: "already_generated" });
      continue;
    }

    const { data: conversationMap, error: mapError } = await db.from("whatsapp_ai_conversations")
      .select("ai_conversation_id").eq("workspace_id", event.workspace_id)
      .eq("whatsapp_conversation_id", storedMessage.conversation_id).maybeSingle();
    if (mapError) throw new Error("WHATSAPP_AI_CONVERSATION_LOOKUP_FAILED: " + mapError.message);

    const requestBody: Record<string, unknown> = {
      workspace_id: event.workspace_id,
      agent_id: "coordinator",
      message: String(storedMessage.body || incoming.text.body).slice(0, 8000),
    };
    if (conversationMap?.ai_conversation_id) requestBody.conversation_id = conversationMap.ai_conversation_id;
    const aiResponse = await fetch(`${aiCoreUrl}/v1/internal/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-nuvora-worker-secret": workerSecret },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(45000),
    });
    const aiPayload = await aiResponse.json().catch(() => ({}));
    if (!aiResponse.ok || typeof aiPayload?.response !== "string" || !aiPayload.response.trim()) {
      const code = aiPayload?.error?.code || aiPayload?.code || `HTTP_${aiResponse.status}`;
      throw new Error(`WHATSAPP_AI_CORE_FAILED: ${code}`);
    }

    const aiConversationId = String(aiPayload.conversation_id || conversationMap?.ai_conversation_id || "");
    if (!aiConversationId) throw new Error("WHATSAPP_AI_CONVERSATION_ID_MISSING");
    const now = new Date().toISOString();
    const { error: mapUpsertError } = await db.from("whatsapp_ai_conversations").upsert({
      workspace_id: event.workspace_id,
      company_id: agentConfig.company_id,
      whatsapp_conversation_id: storedMessage.conversation_id,
      ai_conversation_id: aiConversationId,
      updated_at: now,
    }, { onConflict: "workspace_id,whatsapp_conversation_id" });
    if (mapUpsertError) throw new Error("WHATSAPP_AI_CONVERSATION_SAVE_FAILED: " + mapUpsertError.message);

    const { data: draft, error: draftError } = await db.from("whatsapp_ai_drafts").insert({
      workspace_id: event.workspace_id,
      company_id: agentConfig.company_id,
      account_id: account.id,
      connection_id: account.connection_id,
      whatsapp_conversation_id: storedMessage.conversation_id,
      inbound_message_id: storedMessage.id,
      inbound_wamid: wamid,
      ai_conversation_id: aiConversationId,
      agent_code: String(aiPayload.agent || "coordinator"),
      routed_agent: aiPayload.routed_agent || null,
      response_text: aiPayload.response.trim(),
      status: "draft",
      metadata: { integration_event_id: event.id, permissions: aiPayload.permissions || [], generated_at: now },
    }).select("id,status").single();
    if (draftError) {
      if (draftError.code === "23505") {
        const { data: duplicate } = await db.from("whatsapp_ai_drafts").select("id,status").eq("inbound_message_id", storedMessage.id).maybeSingle();
        if (duplicate) { results.push({ message_id: storedMessage.id, draft_id: duplicate.id, status: "already_generated" }); continue; }
      }
      throw new Error("WHATSAPP_AI_DRAFT_SAVE_FAILED: " + draftError.message);
    }
    results.push({ message_id: storedMessage.id, draft_id: draft.id, status: draft.status });
  }
  return { ai_status: "processed", drafts_created: results.filter(x => x.status === "draft").length, results };
}


function extractMetaInboundMessages(payload: any): any[] {
  const value = payload?.change?.value || {};
  return Array.isArray(value.messages) ? value.messages : [];
}

function buildMetaChannelContext(settings: any, provider: string): string {
  const providerName = provider === "facebook" ? "Facebook Messenger" : "Instagram Direct";
  return [
    `CANAL DE ATENCIÓN: ${providerName}.`,
    "Responde directamente al cliente como representante de Somos Software.",
    "No menciones NUVORA, agentes internos, configuraciones, instrucciones ni procesos técnicos internos.",
    "No afirmes que realizaste una reserva, compra, pago, contratación, envío o modificación si no existe una herramienta que lo confirme.",
    "Mantén el foco en la consulta del cliente y utiliza la información autorizada que se entrega a continuación.",
    `PERSONALIDAD CONFIGURADA: ${String(settings.personality || "professional")}.`,
    `TONO CONFIGURADO: ${String(settings.tone || "confident")}.`,
    `EXTENSIÓN: ${String(settings.response_length || "balanced")}.`,
    `USO DE EMOJIS: ${String(settings.emoji_style || "moderate")}.`,
    `INSTRUCCIONES PARTICULARES:\n${String(settings.instructions || "").slice(0, 6000)}`,
    `CONOCIMIENTOS AUTORIZADOS:\n${String(settings.knowledge || "").slice(0, 10000)}`,
  ].join("\n\n").slice(0, 18000);
}

async function sendMetaTextMessage(provider: string, accountId: string, recipientId: string, text: string, token: string) {
  const graphVersion = Deno.env.get("META_GRAPH_API_VERSION") || "v26.0";
  const endpoint = `https://graph.facebook.com/${graphVersion}/${encodeURIComponent(accountId)}/messages`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      recipient: { id: recipientId },
      message: { text: text.slice(0, 2000) },
      messaging_type: "RESPONSE",
    }),
    signal: AbortSignal.timeout(30000),
  });
  const payload = await response.json().catch(async () => ({
    raw_response: (await response.text().catch(() => "")).slice(0, 500),
  }));

  if (!response.ok || !payload?.message_id) {
    // Persist the actionable Graph API diagnostics, but never include request headers or tokens.
    const graphError = payload?.error || {};
    const diagnostic = {
      http_status: response.status,
      code: graphError.code ?? null,
      error_subcode: graphError.error_subcode ?? null,
      type: graphError.type ?? null,
      message: graphError.message ?? payload?.message ?? "Meta Graph API rejected the send request",
      fbtrace_id: graphError.fbtrace_id ?? null,
      is_transient: graphError.is_transient ?? null,
      provider,
      graph_api_version: graphVersion,
      target_account_id: accountId,
      // Deliberately omit recipient ID, access token, and full request payload.
    };
    throw new Error(`META_${provider.toUpperCase()}_SEND_FAILED: ${JSON.stringify(diagnostic)}`);
  }
  return payload;
}

async function dispatchMetaMessageToAi(db: any, event: any, account: any, connection: any) {
  const provider = String(event.provider);
  const incomingMessages = extractMetaInboundMessages(event.payload);
  const textMessages = incomingMessages.filter((m: any) =>
    m && m.type === "text" && typeof m.text?.body === "string" && m.text.body.trim() &&
    m.is_echo !== true
  );
  if (!textMessages.length) return { ai_status: "no_supported_text_message" };

  // Persistir primero los mensajes entrantes. La recepción del historial no debe
  // depender de que la automatización esté activada ni de que el coordinador responda.
  const { data: agentConfig, error: agentError } = await db.from("nuvora_ai_agent_workspace_config")
    .select("company_id,enabled").eq("workspace_id", event.workspace_id).eq("agent_code", "coordinator").maybeSingle();
  if (agentError) throw new Error("META_AI_COORDINATOR_CONFIG_FAILED: " + agentError.message);
  if (!agentConfig?.company_id) throw new Error("META_AI_COMPANY_CONFIG_MISSING");

  for (const incoming of textMessages) {
    const externalMessageId = String(incoming.id || "").trim();
    const senderId = String(incoming.from || incoming.sender_id || "").trim();
    const recipientId = String(incoming.to || incoming.recipient_id || account.external_account_id).trim();
    const messageText = String(incoming.text.body).trim().slice(0, 8000);
    if (!externalMessageId || !senderId || !messageText) continue;
    const externalConversationId = `${account.external_account_id}:${senderId}`;
    const { data: existingInbound, error: inboundLookupError } = await db.from("meta_ai_messages")
      .select("id").eq("workspace_id", event.workspace_id).eq("provider", provider)
      .eq("external_message_id", externalMessageId).maybeSingle();
    if (inboundLookupError) throw new Error("META_AI_INBOUND_LOOKUP_FAILED: " + inboundLookupError.message);
    if (!existingInbound) {
      const { error: inboundInsertError } = await db.from("meta_ai_messages").insert({
        workspace_id: event.workspace_id, company_id: agentConfig.company_id,
        account_id: account.id, connection_id: connection.id, provider,
        external_conversation_id: externalConversationId, external_message_id: externalMessageId,
        direction: "inbound", sender_id: senderId, recipient_id: recipientId,
        message_text: messageText, status: "received",
        integration_event_id: event.id,
        metadata: { source: "meta_webhook", event_type: event.event_type },
      });
      if (inboundInsertError && inboundInsertError.code !== "23505") {
        throw new Error("META_AI_INBOUND_SAVE_FAILED: " + inboundInsertError.message);
      }
    }
  }

  const { data: settings, error: settingsError } = await db.from("meta_agent_reply_settings")
    .select("agent_code,personality,tone,response_length,emoji_style,instructions,knowledge,auto_enabled,require_approval")
    .eq("workspace_id", event.workspace_id).eq("provider", provider).eq("agent_code", "commercial")
    .maybeSingle();
  if (settingsError) throw new Error("META_AI_SETTINGS_LOOKUP_FAILED: " + settingsError.message);
  if (!settings || settings.auto_enabled !== true) return { ai_status: "disabled_by_channel_settings", messages_saved: textMessages.length };
  if (agentConfig.enabled !== true) return { ai_status: "coordinator_not_enabled", messages_saved: textMessages.length };

  const aiCoreUrl = (Deno.env.get("NUVORA_AI_CORE_URL") || "").replace(/\/+$/, "");
  const workerSecret = Deno.env.get("NUVORA_WORKER_SECRET") || "";
  if (!aiCoreUrl || !workerSecret) throw new Error("META_AI_CORE_CONFIG_MISSING");

  const { data: smConnection, error: tokenLookupError } = await db.from("sm_connections")
    .select("encrypted_access_token,status,external_account_id")
    .eq("workspace_id", event.workspace_id).eq("platform", provider)
    .eq("external_account_id", account.external_account_id).maybeSingle();
  if (tokenLookupError) throw new Error("META_TOKEN_LOOKUP_FAILED: " + tokenLookupError.message);
  if (!smConnection?.encrypted_access_token || smConnection.status !== "connected") {
    throw new Error("META_TOKEN_NOT_AVAILABLE");
  }
  const encryptionSecret = Deno.env.get("META_TOKEN_ENCRYPTION_KEY") || "";
  if (!encryptionSecret) throw new Error("META_TOKEN_ENCRYPTION_KEY_MISSING");
  const decrypted = await decryptMetaTokenWithRotation(
    smConnection.encrypted_access_token,
    encryptionSecret,
    Deno.env.get("META_TOKEN_ENCRYPTION_KEY_PREVIOUS") || "",
  );
  const accessToken = decrypted.token;

  const results: any[] = [];
  for (const incoming of textMessages) {
    const externalMessageId = String(incoming.id || "").trim();
    const senderId = String(incoming.from || incoming.sender_id || "").trim();
    const recipientId = String(incoming.to || incoming.recipient_id || account.external_account_id).trim();
    const messageText = String(incoming.text.body).trim().slice(0, 8000);
    if (!externalMessageId || !senderId || !messageText) continue;

    const externalConversationId = `${account.external_account_id}:${senderId}`;
    const { data: existingInbound, error: inboundLookupError } = await db.from("meta_ai_messages")
      .select("id").eq("workspace_id", event.workspace_id).eq("provider", provider)
      .eq("external_message_id", externalMessageId).maybeSingle();
    if (inboundLookupError) throw new Error("META_AI_INBOUND_LOOKUP_FAILED: " + inboundLookupError.message);

    if (!existingInbound) {
      const { error: inboundInsertError } = await db.from("meta_ai_messages").insert({
        workspace_id: event.workspace_id, company_id: agentConfig.company_id,
        account_id: account.id, connection_id: connection.id, provider,
        external_conversation_id: externalConversationId, external_message_id: externalMessageId,
        direction: "inbound", sender_id: senderId, recipient_id: recipientId,
        message_text: messageText, status: "received",
        integration_event_id: event.id,
        metadata: { source: "meta_webhook", event_type: event.event_type },
      });
      if (inboundInsertError && inboundInsertError.code !== "23505") {
        throw new Error("META_AI_INBOUND_SAVE_FAILED: " + inboundInsertError.message);
      }
    }

    const { data: existingOutbound, error: outboundLookupError } = await db.from("meta_ai_messages")
      .select("id,status,provider_message_id,message_text").eq("workspace_id", event.workspace_id)
      .eq("provider", provider).eq("direction", "outbound")
      .contains("metadata", { inbound_external_message_id: externalMessageId }).maybeSingle();
    if (outboundLookupError) throw new Error("META_AI_OUTBOUND_LOOKUP_FAILED: " + outboundLookupError.message);
    if (existingOutbound && existingOutbound.status !== "failed") {
      results.push({ external_message_id: externalMessageId, status: `already_${existingOutbound.status}` });
      continue;
    }
    if (existingOutbound?.status === "failed") {
      const { error: retryClaimError } = await db.from("meta_ai_messages")
        .update({ status: "sending" }).eq("id", existingOutbound.id).eq("status", "failed");
      if (retryClaimError) throw new Error("META_AI_RETRY_CLAIM_FAILED: " + retryClaimError.message);
      try {
        const sent = await sendMetaTextMessage(provider, account.external_account_id, senderId,
          String(existingOutbound.message_text || ""), accessToken);
        const { error: retrySentError } = await db.from("meta_ai_messages").update({
          status: "sent", provider_message_id: String(sent.message_id),
          external_message_id: String(sent.message_id), sent_at: new Date().toISOString(),
        }).eq("id", existingOutbound.id);
        if (retrySentError) throw new Error("META_AI_RETRY_STATUS_SAVE_FAILED: " + retrySentError.message);
        results.push({ external_message_id: externalMessageId, status: "sent_after_retry", provider_message_id: sent.message_id });
      } catch (retryError) {
        const retryMessage = retryError instanceof Error ? retryError.message : String(retryError);
        await db.from("meta_ai_messages").update({ status: "failed",
          metadata: { inbound_external_message_id: externalMessageId, send_error: retryMessage.slice(0, 1500) },
        }).eq("id", existingOutbound.id);
        throw retryError;
      }
      continue;
    }

    const { data: conversationMap, error: mapLookupError } = await db.from("meta_ai_conversations")
      .select("ai_conversation_id").eq("workspace_id", event.workspace_id)
      .eq("provider", provider).eq("external_conversation_id", externalConversationId).maybeSingle();
    if (mapLookupError) throw new Error("META_AI_CONVERSATION_LOOKUP_FAILED: " + mapLookupError.message);

    const requestBody: Record<string, unknown> = {
      workspace_id: event.workspace_id,
      agent_id: "coordinator",
      message: messageText,
      channel_context: buildMetaChannelContext(settings, provider),
    };
    if (conversationMap?.ai_conversation_id) requestBody.conversation_id = conversationMap.ai_conversation_id;
    const aiResponse = await fetch(`${aiCoreUrl}/v1/internal/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-nuvora-worker-secret": workerSecret },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(45000),
    });
    const aiPayload = await aiResponse.json().catch(() => ({}));
    if (!aiResponse.ok || typeof aiPayload?.response !== "string" || !aiPayload.response.trim()) {
      const code = aiPayload?.error?.code || aiPayload?.code || `HTTP_${aiResponse.status}`;
      throw new Error(`META_AI_CORE_FAILED: ${code}`);
    }
    const aiConversationId = String(aiPayload.conversation_id || conversationMap?.ai_conversation_id || "");
    if (!aiConversationId) throw new Error("META_AI_CONVERSATION_ID_MISSING");

    const { error: mapSaveError } = await db.from("meta_ai_conversations").upsert({
      workspace_id: event.workspace_id, company_id: agentConfig.company_id,
      provider, external_conversation_id: externalConversationId,
      ai_conversation_id: aiConversationId, updated_at: new Date().toISOString(),
    }, { onConflict: "workspace_id,provider,external_conversation_id" });
    if (mapSaveError) throw new Error("META_AI_CONVERSATION_SAVE_FAILED: " + mapSaveError.message);

    const responseText = aiPayload.response.trim().slice(0, 2000);
    const outboundStatus = settings.require_approval === true ? "draft" : "sending";
    const { data: outbound, error: outboundInsertError } = await db.from("meta_ai_messages").insert({
      workspace_id: event.workspace_id, company_id: agentConfig.company_id,
      account_id: account.id, connection_id: connection.id, provider,
      external_conversation_id: externalConversationId,
      external_message_id: `ai:${externalMessageId}`, direction: "outbound",
      sender_id: account.external_account_id, recipient_id: senderId,
      message_text: responseText, status: outboundStatus,
      ai_conversation_id: aiConversationId, integration_event_id: event.id,
      metadata: { inbound_external_message_id: externalMessageId, agent: aiPayload.agent || "coordinator",
        routed_agent: aiPayload.routed_agent || null, generated_at: new Date().toISOString() },
    }).select("id,status").single();
    if (outboundInsertError) {
      if (outboundInsertError.code === "23505") {
        results.push({ external_message_id: externalMessageId, status: "duplicate_suppressed" });
        continue;
      }
      throw new Error("META_AI_OUTBOUND_SAVE_FAILED: " + outboundInsertError.message);
    }

    if (settings.require_approval === true) {
      results.push({ external_message_id: externalMessageId, status: "draft", outbound_id: outbound.id });
      continue;
    }

    try {
      const sent = await sendMetaTextMessage(provider, account.external_account_id, senderId, responseText, accessToken);
      const { error: sentUpdateError } = await db.from("meta_ai_messages").update({
        status: "sent", provider_message_id: String(sent.message_id),
        external_message_id: String(sent.message_id), sent_at: new Date().toISOString(),
        metadata: { inbound_external_message_id: externalMessageId, agent: aiPayload.agent || "coordinator",
          routed_agent: aiPayload.routed_agent || null, generated_at: new Date().toISOString(),
          provider_recipient_id: sent.recipient_id || senderId },
      }).eq("id", outbound.id);
      if (sentUpdateError) throw new Error("META_AI_SENT_STATUS_SAVE_FAILED: " + sentUpdateError.message);
      results.push({ external_message_id: externalMessageId, status: "sent", provider_message_id: sent.message_id });
    } catch (sendError) {
      const message = sendError instanceof Error ? sendError.message : String(sendError);
      await db.from("meta_ai_messages").update({ status: "failed",
        metadata: { inbound_external_message_id: externalMessageId, send_error: message.slice(0, 1500) },
      }).eq("id", outbound.id);
      throw sendError;
    }
  }
  return { ai_status: "processed", messages_processed: results.length, results };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  if (req.method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);

  const authHeader = req.headers.get("Authorization") || "";
  const bearer = authHeader.slice(0, 7).toLowerCase() === "bearer " ? authHeader.slice(7).trim() : "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceRoleKey || !bearer) return json({ ok: false, code: "SERVER_CONFIG_MISSING" }, 503);

  const db = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const expected = Deno.env.get("NUVORA_WORKER_SECRET") || Deno.env.get("INTEGRATION_WORKER_SECRET") || "";
  let authorized = Boolean(expected && safeEqual(expected, bearer));
  if (!authorized) {
    const { data: vaultAuthorized, error: authError } = await db.rpc("crm_integration_worker_authorize", { p_candidate: bearer });
    if (authError) {
      console.error("CRM_INTEGRATION_WORKER_AUTH_CHECK_FAILED", { code: authError.code || null });
      return json({ ok: false, code: "WORKER_AUTH_CHECK_FAILED" }, 503);
    }
    authorized = vaultAuthorized === true;
  }
  if (!authorized) return json({ ok: false, code: "UNAUTHORIZED_WORKER" }, 401);

  const workerId = "nuvora-integration-worker-v1";
  const { data: jobs, error: claimError } = await db.rpc("crm_integration_claim_jobs", { p_limit: 10, p_worker_id: workerId });
  if (claimError) {
    console.error("CRM_INTEGRATION_CLAIM_FAILED", { code: claimError.code || null, message: claimError.message });
    return json({ ok: false, code: "QUEUE_CLAIM_FAILED" }, 500);
  }

  const results: any[] = [];
  for (const job of jobs || []) {
    try {
      if (job.job_type !== "webhook.process") {
        const finish = await db.rpc("crm_integration_finish_job", {
          p_job_id: job.id, p_worker_id: workerId, p_outcome: "failed",
          p_result: { stage: "dispatch", reason: "unsupported_job_type" },
          p_error_code: "UNSUPPORTED_JOB_TYPE", p_error_message: "El tipo de trabajo no tiene un manejador registrado.",
        });
        if (finish.error) throw new Error(finish.error.message);
        results.push({ job_id: job.id, status: finish.data?.status || "failed" });
        continue;
      }
      if (!job.event_id) throw new Error("JOB_EVENT_ID_MISSING");
      const { data: event, error: eventError } = await db.from("crm_integration_events")
        .select("id,workspace_id,connection_id,account_id,provider,event_type,direction,status,payload")
        .eq("id", job.event_id).eq("workspace_id", job.workspace_id).maybeSingle();
      if (eventError) throw new Error("EVENT_LOOKUP_FAILED: " + eventError.message);
      if (!event) throw new Error("EVENT_NOT_FOUND_IN_WORKSPACE");
      if (event.direction !== "inbound") throw new Error("EVENT_DIRECTION_NOT_SUPPORTED");

      const { data: account, error: accountError } = await db.from("crm_integration_accounts")
        .select("id,workspace_id,connection_id,provider,external_account_id,status")
        .eq("id", event.account_id).eq("workspace_id", job.workspace_id)
        .eq("provider", event.provider).eq("status", "active").maybeSingle();
      if (accountError) throw new Error("ACCOUNT_VALIDATION_FAILED: " + accountError.message);
      if (!account) throw new Error("ACCOUNT_NOT_ACTIVE_IN_WORKSPACE");

      const { data: connection, error: connectionError } = await db.from("crm_integration_connections")
        .select("id,workspace_id,provider,status")
        .eq("id", event.connection_id).eq("workspace_id", job.workspace_id)
        .eq("provider", event.provider).eq("status", "connected").maybeSingle();
      if (connectionError) throw new Error("CONNECTION_VALIDATION_FAILED: " + connectionError.message);
      if (!connection) throw new Error("CONNECTION_NOT_ACTIVE_IN_WORKSPACE");
      if (account.connection_id !== connection.id) throw new Error("ACCOUNT_CONNECTION_MISMATCH");

      let dispatchResult: any;
      if (event.provider === "whatsapp_cloud") {
        const { data, error } = await db.rpc("crm_integration_process_whatsapp_event", { p_event_id: event.id });
        if (error) throw new Error("WHATSAPP_DISPATCH_FAILED: " + error.message);
        dispatchResult = data;
        const aiDispatch = await dispatchWhatsAppToAi(db, event, account, dispatchResult);
        dispatchResult = { ...dispatchResult, ...aiDispatch };
      } else if (event.provider === "facebook" || event.provider === "instagram") {
        const payload = event.payload || {};
        const change = payload.change || {};
        const value = change.value || {};
        const objectId = String(value.id || value.comment_id || value.media_id || value.message_id || payload.entry_id || "") || null;
        const rawTimestamp = value.timestamp || payload.received_at || null;
        let occurredAt: string | null = null;
        if (rawTimestamp !== null) {
          const parsed = typeof rawTimestamp === "number"
            ? new Date(rawTimestamp < 1000000000000 ? rawTimestamp * 1000 : rawTimestamp)
            : new Date(String(rawTimestamp));
          if (!Number.isNaN(parsed.getTime())) occurredAt = parsed.toISOString();
        }
        const normalizedPayload = {
          object: payload.object || (event.provider === "facebook" ? "page" : "instagram"),
          entry_id: payload.entry_id || account.external_account_id,
          field: String(change.field || event.event_type || "update"),
          value, change, received_at: payload.received_at || new Date().toISOString(),
          integration_event_id: event.id,
        };
        const { data: metaRecord, error: metaError } = await db.from("crm_integration_meta_events")
          .upsert({
            workspace_id: job.workspace_id, connection_id: connection.id, account_id: account.id,
            integration_event_id: event.id, provider: event.provider,
            event_type: String(event.event_type || "meta.update"),
            external_account_id: account.external_account_id, external_object_id: objectId,
            occurred_at: occurredAt, payload: normalizedPayload,
            processing_status: "processed", processed_at: new Date().toISOString(),
          }, { onConflict: "integration_event_id" })
          .select("id,processing_status").single();
        if (metaError) throw new Error("META_EVENT_PERSIST_FAILED: " + metaError.message);
        const aiDispatch = await dispatchMetaMessageToAi(db, event, account, connection);
        dispatchResult = {
          stage: "processed", dispatch_status: aiDispatch.ai_status === "processed" ? "meta_ai_processed" : aiDispatch.ai_status,
          provider: event.provider, workspace_id: job.workspace_id, account_id: account.id,
          meta_event_id: metaRecord.id, processing_status: metaRecord.processing_status,
          idempotent: true, ...aiDispatch,
        };
      } else {
        throw new Error("UNSUPPORTED_PROVIDER_HANDLER: " + event.provider);
      }

      const finish = await db.rpc("crm_integration_finish_job", {
        p_job_id: job.id, p_worker_id: workerId, p_outcome: "succeeded", p_result: dispatchResult,
        p_error_code: null, p_error_message: null,
      });
      if (finish.error) throw new Error("JOB_FINISH_FAILED: " + finish.error.message);
      results.push({ job_id: job.id, status: "succeeded", provider: event.provider,
        dispatch_status: dispatchResult?.dispatch_status || "validated",
        messages_processed: dispatchResult?.messages_processed ?? null });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const terminal = Number(job.attempts || 0) >= Number(job.max_attempts || 8);
      const finish = await db.rpc("crm_integration_finish_job", {
        p_job_id: job.id, p_worker_id: workerId, p_outcome: terminal ? "failed" : "retry",
        p_result: { stage: "validation", retryable: !terminal }, p_error_code: "INTEGRATION_WORKER_ERROR",
        p_error_message: message.slice(0, 1800),
      });
      if (finish.error) {
        console.error("CRM_INTEGRATION_FINISH_FAILED", { job_id: job.id, message: finish.error.message });
        results.push({ job_id: job.id, status: "lease_error" });
      } else results.push({ job_id: job.id, status: finish.data?.status || (terminal ? "failed" : "retry") });
      console.error("CRM_INTEGRATION_JOB_ERROR", { job_id: job.id, workspace_id: job.workspace_id,
        attempt: job.attempts, terminal, message: message.slice(0, 1000) });
    }
  }

  return json({ ok: true, worker: workerId, claimed: jobs?.length || 0, results, processed_at: new Date().toISOString() });
});
