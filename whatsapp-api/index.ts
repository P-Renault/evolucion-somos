import { createClient } from "jsr:@supabase/supabase-js@2";

const GRAPH_VERSION = Deno.env.get("META_GRAPH_VERSION") || "v26.0";
const ACCESS_TOKEN = Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "";
const WABA_ID = Deno.env.get("WHATSAPP_BUSINESS_ACCOUNT_ID") || "";
const PHONE_NUMBER_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ||
  Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function cleanPhone(value: unknown) {
  return String(value || "").replace(/[^0-9]/g, "");
}

function adminClient() {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    throw new Error("CONFIG_SUPABASE_INCOMPLETA: faltan SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY.");
  }
  return createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function graph(path: string, init: RequestInit = {}) {
  if (!ACCESS_TOKEN) throw new Error("Falta WHATSAPP_ACCESS_TOKEN en los secretos de whatsapp-api.");
  return await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${ACCESS_TOKEN}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
}

async function graphJson(path: string, init: RequestInit = {}) {
  const response = await graph(path, init);
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

async function persistOutbound(
  phone: string,
  message: string,
  wamid: string | null,
  meta: unknown,
) {
  if (!wamid) {
    throw new Error("Meta no devolvió wamid; no se puede garantizar persistencia idempotente.");
  }

  const admin = adminClient();
  const timestamp = new Date().toISOString();

  // Persistir primero el mensaje aceptado por Meta. La sincronización posterior
  // es secundaria y no debe provocar que se pierda el registro del envío.
  const { error: saveError } = await admin
    .from("whatsapp_messages")
    .upsert({
      phone_number: phone,
      direction: "outbound",
      message_type: "text",
      body: message,
      wamid,
      status: "sent",
      contact_name: null,
      message_timestamp: timestamp,
      conversation_id: null,
      phone_number_id: PHONE_NUMBER_ID,
      waba_id: WABA_ID,
      raw: meta,
    }, { onConflict: "wamid" });

  if (saveError) {
    throw new Error(`Meta aceptó el mensaje, pero falló whatsapp_messages.upsert: ${saveError.message}`);
  }

  try {
    const { data: existingContact, error: lookupError } = await admin
      .from("contacts")
      .select("id")
      .eq("phone", phone)
      .maybeSingle();

    if (lookupError) throw new Error(`Búsqueda de contacto: ${lookupError.message}`);

    let contactId = existingContact?.id as string | undefined;
    if (!contactId) {
      const { data: inserted, error: insertError } = await admin
        .from("contacts")
        .insert({ phone, name: phone, contact_type: "Prospecto", source: "WhatsApp" })
        .select("id")
        .single();

      if (insertError || !inserted?.id) {
        const { data: raced, error: racedError } = await admin
          .from("contacts")
          .select("id")
          .eq("phone", phone)
          .maybeSingle();
        if (racedError || !raced?.id) {
          throw new Error(`Creación de contacto: ${insertError?.message || racedError?.message || "sin contacto"}`);
        }
        contactId = raced.id;
      } else {
        contactId = inserted.id;
      }
    }

    const { data: conversationId, error: conversationError } = await admin.rpc(
      "whatsapp_sync_conversation",
      {
        p_contact_id: contactId,
        p_phone_number: phone,
        p_business_phone: null,
        p_phone_number_id: PHONE_NUMBER_ID,
        p_waba_id: WABA_ID,
        p_message_timestamp: timestamp,
        p_direction: "outbound",
      },
    );

    if (conversationError || !conversationId) {
      throw new Error(`Sincronización de conversación: ${conversationError?.message || "RPC no devolvió ID"}`);
    }

    const { error: linkError } = await admin
      .from("whatsapp_messages")
      .update({ conversation_id: conversationId })
      .eq("wamid", wamid);

    if (linkError) throw new Error(`Asociación de conversación: ${linkError.message}`);
  } catch (syncError) {
    console.error("[WHATSAPP_CONVERSATION_SYNC_WARNING]", JSON.stringify({
      phone,
      wamid,
      error: syncError instanceof Error ? syncError.message : String(syncError),
    }));
  }
}

async function diagnoseReception() {
  const database: Record<string, { ok: boolean; error?: string; count?: number | null }> = {};
  const tables = ["contacts", "whatsapp_messages", "whatsapp_webhook_events"];

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    for (const table of tables) {
      database[table] = {
        ok: false,
        error: "Falta SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en los secretos de la función.",
      };
    }
  } else {
    const admin = adminClient();
    for (const table of tables) {
      const { count, error } = await admin
        .from(table)
        .select("*", { count: "exact", head: true });
      database[table] = error
        ? { ok: false, error: error.message }
        : { ok: true, count: count ?? 0 };
    }
  }

  const databaseOk = Object.values(database).every((item) => item.ok);
  if (!ACCESS_TOKEN || !WABA_ID) {
    return {
      ok: false,
      subscribed: false,
      database,
      meta_error: {
        message: "Faltan WHATSAPP_ACCESS_TOKEN o WHATSAPP_BUSINESS_ACCOUNT_ID en los secretos de whatsapp-api.",
      },
      meta_status: null,
    };
  }

  try {
    const { response, data: meta } = await graphJson(`${WABA_ID}/subscribed_apps`);
    if (!response.ok) {
      return {
        ok: false,
        subscribed: false,
        database,
        meta_error: meta?.error || { message: "Meta rechazó la consulta de suscripción." },
        meta_status: response.status,
      };
    }

    const apps = Array.isArray(meta?.data) ? meta.data : [];
    const subscribed = apps.length > 0;
    return {
      ok: databaseOk && subscribed,
      subscribed,
      database,
      apps,
      reception_note: "La consulta confirma la suscripción WABA y la disponibilidad de las tablas. La entrega real se confirma con eventos recibidos por whatsapp-webhook.",
    };
  } catch (error) {
    return {
      ok: false,
      subscribed: false,
      database,
      meta_error: { message: error instanceof Error ? error.message : String(error) },
      meta_status: null,
    };
  }
}

async function authenticateUser(req: Request) {
  const authorization = req.headers.get("Authorization") || "";
  if (!SUPABASE_URL || !ANON_KEY || !authorization.startsWith("Bearer ")) {
    return { user: null, error: "No se recibió un token de sesión Bearer." };
  }

  const authClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await authClient.auth.getUser();
  if (error || !data?.user) {
    return { user: null, error: error?.message || "Sesión inválida o expirada." };
  }
  return { user: data.user, error: null };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  if (req.method === "GET") {
    const url = new URL(req.url);

    if (url.searchParams.get("check") === "meta") {
      if (!ACCESS_TOKEN || !WABA_ID) {
        return json({ ok: false, code: "WHATSAPP_CONFIG_MISSING" }, 503);
      }
      const { response, data } = await graphJson(
        `${WABA_ID}?fields=id,name,phone_numbers{id,display_phone_number,verified_name,quality_rating}`,
      );
      if (!response.ok) {
        return json({ ok: false, code: "META_ERROR", meta: data }, response.status);
      }
      return json({
        ok: true,
        service: "whatsapp-api",
        meta: {
          connected: true,
          waba_id: data.id,
          name: data.name,
          phone_numbers: data.phone_numbers?.data || [],
        },
      });
    }

    return json({ ok: true, service: "whatsapp-api", status: "ready" });
  }

  if (req.method !== "POST") {
    return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);
  }

  try {
    if (!SUPABASE_URL || !ANON_KEY) {
      return json({ ok: false, code: "SUPABASE_CONFIG_MISSING" }, 503);
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");

    // Solo estas acciones son de consulta: no envían mensajes ni modifican
    // suscripciones. Se permite ejecutarlas con la clave pública del proyecto,
    // para que el diagnóstico funcione incluso desde herramientas sin sesión.
    // Las operaciones que modifican datos siguen exigiendo usuario autenticado.
    const readOnlyActions = new Set([
      "reception_diagnostic",
      "check_subscription",
      "check_meta",
    ]);

    if (readOnlyActions.has(action)) {
      const suppliedApiKey = req.headers.get("apikey") || "";
      if (!suppliedApiKey || suppliedApiKey !== ANON_KEY) {
        return json({
          ok: false,
          code: "API_KEY_REQUIRED",
          error: "La consulta requiere la clave pública apikey del proyecto Supabase.",
        }, 401);
      }
    } else {
      const auth = await authenticateUser(req);
      if (!auth.user) {
        return json({
          ok: false,
          code: "AUTH_REQUIRED",
          error: "Inicia sesión en el CRM y vuelve a ejecutar la acción.",
        }, 401);
      }
    }

    if (action === "reception_diagnostic") {
      return json(await diagnoseReception());
    }

    if (action === "check_subscription") {
      if (!ACCESS_TOKEN || !WABA_ID) {
        return json({
          ok: false,
          code: "WHATSAPP_CONFIG_MISSING",
          error: "Faltan WHATSAPP_ACCESS_TOKEN o WHATSAPP_BUSINESS_ACCOUNT_ID.",
        }, 503);
      }
      const { response, data: meta } = await graphJson(`${WABA_ID}/subscribed_apps`);
      if (!response.ok) {
        return json({
          ok: false,
          code: "META_SUBSCRIPTION_ERROR",
          error: meta?.error?.message || "No fue posible consultar la suscripción del WABA.",
          meta,
        }, response.status);
      }
      const apps = Array.isArray(meta?.data) ? meta.data : [];
      return json({ ok: true, subscribed: apps.length > 0, apps });
    }

    if (action === "check_meta") {
      if (!ACCESS_TOKEN || !PHONE_NUMBER_ID) {
        return json({ ok: false, code: "WHATSAPP_CONFIG_MISSING" }, 503);
      }
      const { response, data: meta } = await graphJson(
        `${PHONE_NUMBER_ID}?fields=id,display_phone_number,verified_name,quality_rating`,
      );
      if (!response.ok) {
        return json({
          ok: false,
          code: "META_ERROR",
          error: meta?.error?.message || "Meta error",
          meta,
        }, response.status);
      }
      return json({ ok: true, meta });
    }

    if (action === "subscribe_waba") {
      if (!ACCESS_TOKEN || !WABA_ID) {
        return json({ ok: false, code: "WHATSAPP_CONFIG_MISSING" }, 503);
      }
      const { response, data: meta } = await graphJson(
        `${WABA_ID}/subscribed_apps`,
        { method: "POST", body: JSON.stringify({}) },
      );
      if (!response.ok) {
        return json({
          ok: false,
          code: "META_SUBSCRIBE_ERROR",
          error: meta?.error?.message || "Meta rechazó la suscripción del WABA.",
          meta,
        }, response.status);
      }
      return json({ ok: true, subscribed: true, meta });
    }

    if (action === "send_text") {
      if (!ACCESS_TOKEN || !WABA_ID || !PHONE_NUMBER_ID) {
        return json({
          ok: false,
          code: "WHATSAPP_CONFIG_MISSING",
          error: "Configura WHATSAPP_ACCESS_TOKEN, WHATSAPP_BUSINESS_ACCOUNT_ID y WHATSAPP_PHONE_NUMBER_ID.",
        }, 503);
      }

      const to = cleanPhone(body?.to);
      const message = String(body?.message || "").trim();
      if (!/^\d{8,15}$/.test(to)) {
        return json({
          ok: false,
          code: "INVALID_PHONE",
          error: "Número inválido. Usa formato internacional sin + ni espacios.",
        }, 400);
      }
      if (!message || message.length > 4096) {
        return json({
          ok: false,
          code: "INVALID_MESSAGE",
          error: "El mensaje debe tener entre 1 y 4096 caracteres.",
        }, 400);
      }

      const { response, data: meta } = await graphJson(`${PHONE_NUMBER_ID}/messages`, {
        method: "POST",
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to,
          type: "text",
          text: { preview_url: false, body: message },
        }),
      });

      if (!response.ok) {
        return json({
          ok: false,
          code: "META_SEND_ERROR",
          error: meta?.error?.message || "Meta rechazó el mensaje.",
          meta,
        }, response.status);
      }

      const wamid = meta?.messages?.[0]?.id || null;
      try {
        await persistOutbound(to, message, wamid, meta);
        return json({
          ok: true,
          accepted_by_meta: true,
          persisted: true,
          to,
          wamid,
          meta,
        });
      } catch (persistError) {
        const persistenceMessage = persistError instanceof Error
          ? persistError.message
          : String(persistError);
        console.error("[WHATSAPP_PERSISTENCE_ERROR]", JSON.stringify({
          code: "MESSAGE_PERSISTENCE_FAILED",
          message: persistenceMessage,
          to,
          wamid,
          phone_number_id: PHONE_NUMBER_ID || null,
          waba_id: WABA_ID || null,
          timestamp: new Date().toISOString(),
          meta_accepted: true,
        }));
        return json({
          ok: true,
          accepted_by_meta: true,
          persisted: false,
          code: "MESSAGE_PERSISTENCE_FAILED",
          warning: persistenceMessage,
          diagnostic: {
            stage: persistenceMessage.includes("CONFIG_SUPABASE_INCOMPLETA")
              ? "configuration"
              : persistenceMessage.includes("whatsapp_messages.upsert")
                ? "message_upsert"
                : persistenceMessage.includes("contact")
                  ? "contact_sync"
                  : persistenceMessage.includes("conversación")
                    ? "conversation_sync"
                    : "unknown",
            wamid,
            timestamp: new Date().toISOString(),
          },
          to,
          wamid,
          meta,
        }, 202);
      }
    }

    return json({ ok: false, code: "UNKNOWN_ACTION", error: "Acción no soportada." }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("[WHATSAPP_API_ERROR]", message);
    return json({ ok: false, code: "INTERNAL_ERROR", error: message }, 500);
  }
});
