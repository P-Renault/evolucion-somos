
import { createClient } from "jsr:@supabase/supabase-js@2";

const GRAPH_VERSION = Deno.env.get("META_GRAPH_VERSION") || "v26.0";
const ACCESS_TOKEN = Deno.env.get("WHATSAPP_ACCESS_TOKEN") || "";
const WABA_ID = Deno.env.get("WHATSAPP_BUSINESS_ACCOUNT_ID") || "";
const PHONE_NUMBER_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") || "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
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

async function graph(path: string, init: RequestInit = {}, accessToken: string = ACCESS_TOKEN) {
  return fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...(init.headers || {}),
    },
  });
}

async function persistOutbound(
  phone: string,
  message: string,
  wamid: string | null,
  meta: unknown,
  phoneNumberId: string = PHONE_NUMBER_ID,
  wabaId: string = WABA_ID,
) {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    throw new Error(
      `CONFIG_SUPABASE_INCOMPLETA: SUPABASE_URL=${!!SUPABASE_URL}, SUPABASE_SERVICE_ROLE_KEY=${!!SERVICE_ROLE_KEY}`,
    );
  }
  if (!wamid) {
    throw new Error("Meta no devolvió wamid; no se puede garantizar persistencia idempotente.");
  }

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const timestamp = new Date().toISOString();

  // 1) Guardar primero el mensaje. Así un fallo posterior al sincronizar
  // contacto/conversación no provoca que el mensaje aceptado por Meta se pierda.
  console.info("[WA_PERSIST] etapa=guardar_mensaje", { phone, wamid });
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
      phone_number_id: phoneNumberId,
      waba_id: wabaId,
      raw: meta,
    }, { onConflict: "wamid" });

  if (saveError) {
    throw new Error(`Meta aceptó el mensaje, pero falló whatsapp_messages.upsert: ${saveError.message}`);
  }

  // 2) Sincronización secundaria. El mensaje ya está persistido aunque esto falle.
  try {
    console.info("[WA_PERSIST] etapa=buscar_contacto", { phone, wamid });
    const { data: existingContact, error: lookupError } = await admin
      .from("contacts")
      .select("id")
      .eq("phone", phone)
      .maybeSingle();

    if (lookupError) throw new Error(`Búsqueda de contacto: ${lookupError.message}`);

    let contactId = existingContact?.id as string | undefined;
    if (!contactId) {
      console.info("[WA_PERSIST] etapa=crear_contacto", { phone, wamid });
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

    console.info("[WA_PERSIST] etapa=sincronizar_conversacion", { contactId, phone, wamid });
    const { data: conversationId, error: conversationError } = await admin.rpc(
      "whatsapp_sync_conversation",
      {
        p_contact_id: contactId,
        p_phone_number: phone,
        p_business_phone: null,
        p_phone_number_id: phoneNumberId,
        p_waba_id: wabaId,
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

    console.info("[WA_PERSIST] etapa=completada", { phone, wamid, conversationId });
  } catch (syncError) {
    console.error("[WHATSAPP_CONVERSATION_SYNC_WARNING]", JSON.stringify({
      phone,
      wamid,
      error: syncError instanceof Error ? syncError.message : String(syncError),
    }));
  }
}

async function diagnoseReception() {
  const database: Record<string, {
    ok: boolean;
    error?: string;
    count?: number | null;
  }> = {};

  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    for (const table of [
      "contacts",
      "whatsapp_messages",
      "whatsapp_webhook_events",
    ]) {
      database[table] = {
        ok: false,
        error: "Falta SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en los secretos de la función.",
      };
    }
  } else {
    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    for (const table of [
      "contacts",
      "whatsapp_messages",
      "whatsapp_webhook_events",
    ]) {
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
    const response = await graph(`${requestWabaId}/subscribed_apps`, {}, requestAccessToken);
    const meta = await response.json().catch(() => ({}));

    if (!response.ok) {
      return {
        ok: false,
        subscribed: false,
        database,
        meta_error: meta?.error || {
          message: "Meta rechazó la consulta de suscripción.",
        },
        meta_status: response.status,
        diagnostic: meta?.error || null,
      };
    }

    const apps = Array.isArray(meta?.data) ? meta.data : [];
    const subscribed = apps.length > 0;

    return {
      ok: databaseOk && subscribed,
      subscribed,
      database,
      apps,
      reception_note: "La suscripción WABA y las tablas están comprobadas. La entrega real se confirma al recibir un mensaje de prueba en whatsapp-webhook.",
    };
  } catch (error) {
    return {
      ok: false,
      subscribed: false,
      database,
      meta_error: {
        message: error instanceof Error ? error.message : String(error),
      },
      meta_status: null,
    };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method === "GET") {
    const url = new URL(req.url);

    if (url.searchParams.get("check") === "meta") {
      if (!ACCESS_TOKEN || !WABA_ID) {
        return json({
          ok: false,
          code: "WHATSAPP_CONFIG_MISSING",
        }, 503);
      }

      const response = await graph(
        `${WABA_ID}?fields=id,name,phone_numbers{id,display_phone_number,verified_name,quality_rating}`,
      );

      const body = await response.json().catch(() => ({}));

      if (!response.ok) {
        return json({
          ok: false,
          code: "META_ERROR",
          meta: body,
        }, response.status);
      }

      return json({
        ok: true,
        service: "whatsapp-api",
        meta: {
          connected: true,
          waba_id: body.id,
          name: body.name,
          phone_numbers: body.phone_numbers?.data || [],
        },
      });
    }

    return json({
      ok: true,
      service: "whatsapp-api",
      status: "ready",
    });
  }

  if (req.method !== "POST") {
    return json({
      ok: false,
      code: "METHOD_NOT_ALLOWED",
    }, 405);
  }

  try {
    if (!SUPABASE_URL || !ANON_KEY) {
      return json({
        ok: false,
        code: "SUPABASE_CONFIG_MISSING",
      }, 503);
    }

    const authClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: {
        headers: {
          Authorization: req.headers.get("Authorization") || "",
        },
      },
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const { data: userData, error: userError } =
      await authClient.auth.getUser();

    if (userError || !userData?.user) {
      return json({
        ok: false,
        code: "AUTH_REQUIRED",
      }, 401);
    }


    const body = await req.json().catch(() => ({}));
    const action = body?.action;

    // Per-request tenant credentials: never keep tenant tokens in mutable globals.
    let requestAccessToken = ACCESS_TOKEN;
    let requestWabaId = WABA_ID;
    let requestPhoneNumberId = PHONE_NUMBER_ID;
    let tenantConnectionId: string | null = null;
    let tenantWorkspaceId: string | null = null;

    if (body?.connection_id || body?.workspace_id) {
      if (!body?.connection_id || !body?.workspace_id || !SERVICE_ROLE_KEY) {
        return json({ ok: false, code: "TENANT_CONNECTION_CONTEXT_INVALID" }, 400);
      }
      const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: workspace, error: workspaceError } = await admin
        .from("sm_workspaces").select("id,owner_user_id")
        .eq("id", body.workspace_id).maybeSingle();
      if (workspaceError || !workspace) return json({ ok: false, code: "WORKSPACE_NOT_FOUND" }, 404);
      let authorized = workspace.owner_user_id === userData.user.id;
      if (!authorized) {
        const { data: membership, error: membershipError } = await admin
          .from("crm_workspace_member_roles").select("role_code")
          .eq("workspace_id", body.workspace_id).eq("user_id", userData.user.id).maybeSingle();
        if (membershipError) return json({ ok: false, code: "WORKSPACE_AUTHORIZATION_CHECK_FAILED" }, 500);
        authorized = !!membership && ["owner", "admin"].includes(String(membership.role_code || "").toLowerCase());
      }
      if (!authorized) return json({ ok: false, code: "WORKSPACE_FORBIDDEN" }, 403);
      const { data: connection, error: connectionError } = await admin
        .from("crm_integration_connections").select("id,workspace_id,provider,status")
        .eq("id", body.connection_id).eq("workspace_id", body.workspace_id)
        .eq("provider", "whatsapp_cloud").maybeSingle();
      if (connectionError || !connection) return json({ ok: false, code: "WHATSAPP_CONNECTION_NOT_FOUND" }, 404);
      if (["revoked", "paused", "error"].includes(String(connection.status || "").toLowerCase())) {
        return json({ ok: false, code: "WHATSAPP_CONNECTION_NOT_AVAILABLE" }, 409);
      }
      const { data: stored, error: storedError } = await admin.rpc(
        "crm_integration_get_connection_credentials",
        { p_connection_id: body.connection_id, p_workspace_id: body.workspace_id },
      );
      if (storedError || !stored?.credentials) {
        console.error("[WA_TENANT_CREDENTIAL_LOAD_FAILED]", {
          connection_id: body.connection_id, workspace_id: body.workspace_id,
          error: storedError?.message || "credentials missing",
        });
        return json({ ok: false, code: "WHATSAPP_CREDENTIALS_UNAVAILABLE" }, 503);
      }
      requestAccessToken = String(stored.credentials.access_token || "");
      requestWabaId = String(stored.credentials.waba_id || "");
      requestPhoneNumberId = String(stored.credentials.phone_number_id || "");
      if (!requestAccessToken || !requestWabaId || !requestPhoneNumberId) {
        return json({ ok: false, code: "WHATSAPP_CREDENTIALS_INCOMPLETE" }, 422);
      }
      tenantConnectionId = String(body.connection_id);
      tenantWorkspaceId = String(body.workspace_id);
    }


    if (action === "reception_diagnostic") {
      return json(await diagnoseReception());
    }

    if (!requestAccessToken || !requestWabaId || !requestPhoneNumberId) {
      return json({
        ok: false,
        code: "WHATSAPP_CONFIG_MISSING",
        error: "Configura WHATSAPP_ACCESS_TOKEN, WHATSAPP_BUSINESS_ACCOUNT_ID y WHATSAPP_PHONE_NUMBER_ID.",
      }, 503);
    }

    if (action === "check_meta") {
      const response = await graph(
        `${requestPhoneNumberId}?fields=id,display_phone_number,verified_name,quality_rating`,
        {}, requestAccessToken,
      );

      const meta = await response.json().catch(() => ({}));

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

    if (action === "check_subscription") {
      const response = await graph(`${requestWabaId}/subscribed_apps`, {}, requestAccessToken);
      const meta = await response.json().catch(() => ({}));

      if (!response.ok) {
        return json({
          ok: false,
          code: "META_SUBSCRIPTION_ERROR",
          error: meta?.error?.message || "No fue posible consultar la suscripción del WABA.",
          meta,
        }, response.status);
      }

      const apps = Array.isArray(meta?.data) ? meta.data : [];

      return json({
        ok: true,
        subscribed: apps.length > 0,
        apps,
      });
    }

    if (action === "subscribe_waba") {
      const response = await graph(
        `${requestWabaId}/subscribed_apps`,
        {
          method: "POST",
          body: JSON.stringify({}),
        },
        requestAccessToken,
      );

      const meta = await response.json().catch(() => ({}));

      if (!response.ok) {
        return json({
          ok: false,
          code: "META_SUBSCRIBE_ERROR",
          error: meta?.error?.message || "Meta rechazó la suscripción del WABA.",
          meta,
        }, response.status);
      }

      return json({
        ok: true,
        subscribed: true,
        meta,
      });
    }

    if (action === "send_text") {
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

      const response = await graph(
        `${requestPhoneNumberId}/messages`,
        {
          method: "POST",
          body: JSON.stringify({
            messaging_product: "whatsapp",
            to,
            type: "text",
            text: {
              preview_url: false,
              body: message,
            },
          }),
        },
        requestAccessToken,
      );

      const meta = await response.json().catch(() => ({}));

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
        await persistOutbound(to, message, wamid, meta, requestPhoneNumberId, requestWabaId);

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
        const persistenceStack = persistError instanceof Error
          ? persistError.stack
          : undefined;

        // Diagnóstico explícito: Supabase Edge Function Logs > whatsapp-api.
        // No registrar tokens, claves, contenido del mensaje ni datos sensibles.
        console.error("[WHATSAPP_PERSISTENCE_ERROR]", JSON.stringify({
          code: "MESSAGE_PERSISTENCE_FAILED",
          message: persistenceMessage,
          stack: persistenceStack,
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
            stage: persistenceMessage.startsWith("CONFIG_SUPABASE_INCOMPLETA")
              ? "configuration"
              : persistenceMessage.includes("buscar")
                ? "contact_lookup"
                : persistenceMessage.includes("contacto")
                  ? "contact_insert"
                  : persistenceMessage.includes("conversación")
                    ? "conversation_sync"
                    : persistenceMessage.includes("persistencia local")
                      ? "message_upsert"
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

    return json({
      ok: false,
      code: "UNKNOWN_ACTION",
      error: "Acción no soportada.",
    }, 400);
  } catch (error) {
    return json({
      ok: false,
      code: "INTERNAL_ERROR",
      error: error instanceof Error ? error.message : String(error),
    }, 500);
  }
});
