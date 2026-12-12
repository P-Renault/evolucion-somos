import { createClient } from "jsr:@supabase/supabase-js@2";

const VERIFY_TOKEN = Deno.env.get("WHATSAPP_WEBHOOK_VERIFY_TOKEN") || "";
const APP_SECRET = Deno.env.get("META_APP_SECRET") || "";
const WABA_ID = Deno.env.get("WHATSAPP_BUSINESS_ACCOUNT_ID") || "";
const PHONE_NUMBER_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const supabase = SUPABASE_URL && SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } })
  : null;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}
function cleanPhone(value: unknown) { return String(value || "").replace(/[^0-9]/g, ""); }
function messageBody(message: any) {
  if (message?.type === "text") return message.text?.body || null;
  if (message?.type === "image") return message.image?.caption || "[Imagen recibida]";
  if (message?.type === "video") return message.video?.caption || "[Video recibido]";
  if (message?.type === "audio") return "[Audio recibido]";
  if (message?.type === "document") return message.document?.filename ? `[Documento: ${message.document.filename}]` : "[Documento recibido]";
  if (message?.type === "sticker") return "[Sticker recibido]";
  if (message?.type === "location") return "[Ubicación recibida]";
  if (message?.type === "contacts") return "[Contacto recibido]";
  return `[${message?.type || "Mensaje recibido"}]`;
}
async function verifySignature(req: Request, raw: string) {
  // En producción se recomienda configurar META_APP_SECRET para exigir firma.
  if (!APP_SECRET) return true;
  const header = req.headers.get("x-hub-signature-256") || "";
  if (!header.startsWith("sha256=")) return false;
  const expected = header.slice(7);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(APP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const actual = Array.from(signature).map(byte => byte.toString(16).padStart(2, "0")).join("");
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
async function ensureContact(phone: string, name: string | null) {
  if (!supabase) throw new Error("Supabase service role no está configurado.");
  const { data: existing, error: lookupError } = await supabase.from("contacts")
    .select("id,name").eq("phone", phone).maybeSingle();
  if (lookupError) throw new Error(`Error buscando contacto WhatsApp: ${lookupError.message}`);
  if (existing?.id) {
    if (name && (!existing.name || existing.name === phone)) {
      const { error: updateError } = await supabase.from("contacts").update({ name }).eq("id", existing.id);
      if (updateError) throw new Error(`Error actualizando nombre del contacto: ${updateError.message}`);
    }
    return existing.id as string;
  }
  const { data, error } = await supabase.from("contacts")
    .insert({ phone, name: name || phone, contact_type: "Prospecto", source: "WhatsApp" })
    .select("id").single();
  if (error || !data?.id) {
    // Resolver una posible carrera de dos webhooks creando el mismo contacto.
    const { data: raced } = await supabase.from("contacts").select("id").eq("phone", phone).maybeSingle();
    if (raced?.id) return raced.id as string;
    throw new Error(`No fue posible asociar el contacto WhatsApp: ${error?.message || "contacto no encontrado"}`);
  }
  return data.id as string;
}
async function syncConversation(args: {
  contactId: string; phone: string; businessPhone: string | null;
  phoneNumberId: string; wabaId: string; timestamp: string; direction: "inbound" | "outbound";
}) {
  if (!supabase) throw new Error("Supabase service role no está configurado.");
  const { data, error } = await supabase.rpc("whatsapp_sync_conversation", {
    p_contact_id: args.contactId,
    p_phone_number: args.phone,
    p_business_phone: args.businessPhone,
    p_phone_number_id: args.phoneNumberId,
    p_waba_id: args.wabaId,
    p_message_timestamp: args.timestamp,
    p_direction: args.direction,
  });
  if (error || !data) throw new Error(`No fue posible sincronizar la conversación: ${error?.message || "sin ID de conversación"}`);
  return data as string;
}

Deno.serve(async (req) => {
  if (req.method === "GET") {
    const url = new URL(req.url);
    if (url.searchParams.get("check") === "health") {
      return json({
        ok: !!supabase && !!VERIFY_TOKEN && !!APP_SECRET,
        service: "whatsapp-webhook",
        verify_configured: !!VERIFY_TOKEN,
        signature_configured: !!APP_SECRET,
        waba_configured: !!WABA_ID,
        phone_number_id_configured: !!PHONE_NUMBER_ID,
        supabase_configured: !!supabase,
        checks: { database_client: !!supabase, meta_signature: !!APP_SECRET, verification_token: !!VERIFY_TOKEN },
      });
    }
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    if (mode === "subscribe" && token && token === VERIFY_TOKEN) return new Response(challenge || "", { status: 200 });
    return json({ ok: false, error: "Webhook verification failed." }, 403);
  }
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);
  if (!supabase) return json({ ok: false, error: "Supabase service role no está configurado." }, 503);
  if (!APP_SECRET) return json({ ok: false, error: "META_APP_SECRET no está configurado; se rechazan webhooks sin verificación de firma." }, 503);

  const raw = await req.text();
  if (!(await verifySignature(req, raw))) return json({ ok: false, error: "Invalid webhook signature." }, 403);

  let eventId: string | null = null;
  try {
    const payload = JSON.parse(raw);
    if (payload?.object !== "whatsapp_business_account") return json({ ok: true, ignored: true });

    // Guardar el evento antes de procesarlo para conservar trazabilidad.
    const firstChange = payload?.entry?.[0]?.changes?.[0];
    const eventInsert = await supabase.from("whatsapp_webhook_events").insert({
      waba_id: payload?.entry?.[0]?.id || WABA_ID || null,
      phone_number_id: firstChange?.value?.metadata?.phone_number_id || PHONE_NUMBER_ID || null,
      field: firstChange?.field || null,
      received_at: new Date().toISOString(),
      payload,
      processing_status: "received",
      error_message: null,
    }).select("id").single();
    if (eventInsert.error) throw new Error(`No fue posible registrar el evento: ${eventInsert.error.message}`);
    eventId = eventInsert.data.id;

    let processedMessages = 0;
    let processedStatuses = 0;
    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        const value = change?.value || {};
        const metadataPhone = cleanPhone(value?.metadata?.display_phone_number);
        const phoneNumberId = String(value?.metadata?.phone_number_id || PHONE_NUMBER_ID || "");
        const wabaId = String(entry?.id || WABA_ID || "");
        if (PHONE_NUMBER_ID && phoneNumberId && phoneNumberId !== PHONE_NUMBER_ID) continue;

        for (const message of value.messages || []) {
          const phone = cleanPhone(message.from);
          if (!phone || !message.id) continue;
          const contactName = value.contacts?.find((contact: any) => cleanPhone(contact?.wa_id) === phone)?.profile?.name || null;
          const timestamp = message.timestamp ? new Date(Number(message.timestamp) * 1000).toISOString() : new Date().toISOString();
          const contactId = await ensureContact(phone, contactName);
          const conversationId = await syncConversation({
            contactId, phone, businessPhone: metadataPhone || null,
            phoneNumberId, wabaId, timestamp, direction: "inbound",
          });
          const { error } = await supabase.from("whatsapp_messages").upsert({
            phone_number: phone,
            direction: "inbound",
            message_type: message.type || "unknown",
            body: messageBody(message),
            wamid: message.id,
            status: "received",
            contact_name: contactName,
            message_timestamp: timestamp,
            conversation_id: conversationId,
            phone_number_id: phoneNumberId || null,
            waba_id: wabaId || null,
            raw: { ...message, metadata_phone: metadataPhone, metadata: value.metadata || {} },
          }, { onConflict: "wamid" });
          if (error) throw new Error(`whatsapp_messages inbound: ${error.message}`);
          processedMessages++;
        }

        for (const status of value.statuses || []) {
          if (!status?.id) continue;
          // Merge JSON existente para no destruir el payload original del mensaje.
          const { data: existing, error: readError } = await supabase.from("whatsapp_messages")
            .select("raw").eq("wamid", status.id).maybeSingle();
          if (readError) throw new Error(`whatsapp_messages status lookup: ${readError.message}`);
          const mergedRaw = { ...(existing?.raw || {}), latest_status: status };
          const { error } = await supabase.from("whatsapp_messages")
            .update({ status: status.status || null, raw: mergedRaw })
            .eq("wamid", status.id);
          if (error) throw new Error(`whatsapp_messages status: ${error.message}`);
          processedStatuses++;
        }
      }
    }
    await supabase.from("whatsapp_webhook_events")
      .update({ processing_status: "processed", error_message: null }).eq("id", eventId);
    return json({ ok: true, event_id: eventId, processed_messages: processedMessages, processed_statuses: processedStatuses });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (eventId && supabase) {
      await supabase.from("whatsapp_webhook_events")
        .update({ processing_status: "error", error_message: message }).eq("id", eventId);
    }
    return json({ ok: false, event_id: eventId, error: message }, 500);
  }
});
