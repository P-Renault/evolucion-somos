
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
// Cifrado AES-GCM integrado: permite desplegar esta función desde el Dashboard
// sin depender de un módulo externo en ../_shared. Mantiene el formato v1 compatible.
function cleanEncryptionSecret(secret: string): string {
  let value = String(secret ?? "").trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

function encryptionKeyBytes(secret: string): Uint8Array {
  const value = cleanEncryptionSecret(secret);
  if (!value) throw new Error("META_TOKEN_ENCRYPTION_KEY está vacía.");
  const hexValue = value.replace(/^(?:hex:|0x)/i, "");
  if (/^(?:[0-9a-f]{32}|[0-9a-f]{48}|[0-9a-f]{64})$/i.test(hexValue)) {
    return Uint8Array.from(hexValue.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
  }
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    try {
      const decoded = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
      if ([16, 24, 32].includes(decoded.length)) return decoded;
    } catch { /* continuar con UTF-8 */ }
  }
  const utf8 = new TextEncoder().encode(value);
  if ([16, 24, 32].includes(utf8.length)) return utf8;
  throw new Error(`Clave AES inválida: ${utf8.length} bytes. Debe representar 16, 24 o 32 bytes.`);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function encryptMetaToken(token: string, secret: string): Promise<string> {
  const rawKey = encryptionKeyBytes(secret);
  const key = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(token),
  );
  return `v1.${bytesToHex(iv)}.${bytesToHex(new Uint8Array(encrypted))}`;
}

/* =========================================================
   CONFIGURACIÓN Y UTILIDADES
========================================================= */

const htmlHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

const hex = (bytes: Uint8Array) =>
  Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[char]!));

/* =========================================================
   RESPUESTA Y RETORNO AL CRM
========================================================= */

function page(
  title: string,
  message: string,
  ok = false,
): Response {
  // Destino único y explícito del CRM. No depender de un secret que pueda
  // estar apuntando a login, localhost o a otro despliegue.
  const appUrl = "https://somossoftware.net/crm.html";

  const target = new URL(appUrl);
  target.searchParams.set("social_oauth", ok ? "success" : "error");
  target.searchParams.set("social_provider", "instagram");
  target.searchParams.set("social_title", title.slice(0, 100));
  target.searchParams.set("social_message", message.slice(0, 300));

  const destination = target.toString();
  const safeDestination = escapeHtml(destination);
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  const color = ok ? "#15803d" : "#b91c1c";

  console.info("IG_OAUTH_CALLBACK_REDIRECT", {
    result: ok ? "success" : "error",
    destination: target.origin + target.pathname,
    redirect_mode: "html_location_replace",
    provider: "instagram",
  });

  // Responder HTML y navegar en el mismo contexto del navegador evita
  // depender del manejo de redirects 302 entre proveedores/navegadores.
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="refresh" content="0;url=${safeDestination}">
<meta name="robots" content="noindex,nofollow">
<title>${safeTitle}</title>
</head>
<body style="font:16px system-ui;background:#f8fafc;padding:32px;color:#0f172a">
<main style="max-width:540px;margin:auto;background:white;padding:28px;border-radius:16px">
<h2>${safeTitle}</h2>
<p style="color:${color}">${safeMessage}</p>
<p>Volviendo a NUVORA…</p>
<p><a id="crm-return" href="${safeDestination}">Continuar a NUVORA</a></p>
</main>
<script>
  // replace evita dejar el callback como página anterior al volver atrás.
  window.location.replace(${JSON.stringify(destination)});
</script>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      ...htmlHeaders,
      "Content-Security-Policy":
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      "Referrer-Policy": "no-referrer",
    },
  });
}
/* =========================================================
   CIFRADO DEL TOKEN
========================================================= */

async function encryptToken(token: string, secret: string): Promise<string> {
  return await encryptMetaToken(token, secret);
}

/* =========================================================
   META GRAPH API
========================================================= */

async function graphGet(
  version: string,
  path: string,
  token: string,
): Promise<any> {
  const url = new URL(
    `https://graph.facebook.com/${version}/${path.replace(/^\//, "")}`,
  );

  url.searchParams.set("access_token", token);

  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));

  if (!response.ok || data.error) {
    throw new Error(
      data.error?.message ||
      `Meta Graph API respondió HTTP ${response.status}.`,
    );
  }

  return data;
}

/* =========================================================
   CUENTAS PROFESIONALES DE INSTAGRAM
========================================================= */

async function listAssignedInstagramAccounts(
  version: string,
  token: string,
): Promise<any[]> {
  const accounts: any[] = [];

  let next: string | null =
    `https://graph.facebook.com/${version}/me/assigned_instagram_accounts?fields=id,username,name&limit=100`;

  for (let pageNo = 0; next && pageNo < 20; pageNo++) {
    const url = new URL(next);

    if (url.hostname !== "graph.facebook.com") {
      throw new Error(
        "Meta devolvió una URL de paginación no válida.",
      );
    }

    url.searchParams.set("access_token", token);

    const response = await fetch(url);
    const data = await response.json().catch(() => ({}));

    if (!response.ok || data.error) {
      throw new Error(
        data.error?.message ||
        `No se pudieron consultar las cuentas de Instagram (HTTP ${response.status}).`,
      );
    }

    if (Array.isArray(data.data)) {
      accounts.push(...data.data);
    }

    next =
      typeof data.paging?.next === "string"
        ? data.paging.next
        : null;
  }

  return accounts;
}

/* =========================================================
   CALLBACK PRINCIPAL
========================================================= */

Deno.serve(async (req: Request): Promise<Response> => {
  let stage = "callback_received";
  try {
    stage = "validate_method";
    /* -----------------------------------------------------
       1. VALIDAR MÉTODO
    ----------------------------------------------------- */

    if (req.method !== "GET") {
      return page(
        "Método no permitido",
        "El callback OAuth requiere una solicitud GET.",
      );
    }

    const url = new URL(req.url);

    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state") || "";

    const oauthError =
      url.searchParams.get("error_description") ||
      url.searchParams.get("error");

    console.info("IG_OAUTH_CALLBACK_RECEIVED", {
      has_code: Boolean(code),
      has_state: Boolean(state),
      has_oauth_error: Boolean(oauthError),
      method: req.method,
    });

    stage = "read_meta_response";
    /* -----------------------------------------------------
       2. RESPUESTAS DE META
    ----------------------------------------------------- */

    if (oauthError) {
      console.warn("IG_OAUTH_AUTHORIZATION_CANCELLED");

      return page(
        "Autorización cancelada",
        "Meta no completó la autorización. Regresa a NUVORA e inténtalo nuevamente.",
      );
    }

    if (!code || !state) {
      console.error("IG_OAUTH_CALLBACK_MISSING_PARAMETERS", {
        has_code: Boolean(code),
        has_state: Boolean(state),
      });

      return page(
        "Respuesta incompleta",
        "Meta no entregó el código o el estado OAuth. Inicia nuevamente la conexión desde NUVORA.",
      );
    }

    stage = "read_configuration";
    /* -----------------------------------------------------
       3. LEER SECRETOS
    ----------------------------------------------------- */

    const supabaseUrl = Deno.env.get("PROJECT_URL") || Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("PROJECT_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    const appId = Deno.env.get("META_APP_ID");
    const appSecret = Deno.env.get("META_APP_SECRET");

    const encryptionKey =
      Deno.env.get("META_TOKEN_ENCRYPTION_KEY");

    const version =
      Deno.env.get("META_GRAPH_VERSION") || "v27.0";

    // Debe coincidir exactamente con el redirect_uri
    // utilizado al iniciar el proceso OAuth.
    const redirectUri =
      Deno.env.get("META_OAUTH_REDIRECT_URI") ||
      (supabaseUrl
        ? `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/meta-oauth-callback`
        : "");

    stage = "validate_configuration";
    /* -----------------------------------------------------
       4. VALIDAR CONFIGURACIÓN
    ----------------------------------------------------- */

    const requiredSecrets: Record<string, string | undefined> = {
      SUPABASE_URL: supabaseUrl,
      SUPABASE_SERVICE_ROLE_KEY: serviceKey,
      META_APP_ID: appId,
      META_APP_SECRET: appSecret,
      META_TOKEN_ENCRYPTION_KEY: encryptionKey,
      META_OAUTH_REDIRECT_URI: redirectUri,
    };

    const missingSecrets = Object.entries(requiredSecrets)
      .filter(([, value]) => !value || !value.trim())
      .map(([name]) => name);

    if (missingSecrets.length > 0) {
      console.error("IG_OAUTH_CALLBACK_CONFIG_MISSING", {
        missing: missingSecrets,
      });

      return page(
        "Configuración incompleta",
        `La configuración de conexión está incompleta. Variables pendientes: ${missingSecrets.join(", ")}.`,
      );
    }

    console.info("IG_OAUTH_CALLBACK_CONFIG_OK", {
      graph_version: version,
      redirect_uri_configured: true,
    });

    stage = "create_supabase_client";
    /* -----------------------------------------------------
       5. CONECTAR CON SUPABASE
    ----------------------------------------------------- */

    const db = createClient(
      supabaseUrl!,
      serviceKey!,
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
      },
    );

    stage = "consume_oauth_state";
    /* -----------------------------------------------------
       6. VALIDAR Y CONSUMIR ESTADO OAUTH
       Consumo atómico: una sola petición puede utilizarlo.
    ----------------------------------------------------- */

    const stateDigest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(state),
    );

    const stateHash = hex(new Uint8Array(stateDigest));

    const now = new Date().toISOString();

    // Diagnóstico separado: identificar por qué no coincide el estado antes
    // de intentar consumirlo. Nunca registrar el state original ni su hash.
    const { data: matchingState, error: lookupError } = await db
      .from("sm_oauth_states")
      .select("id,workspace_id,user_id,provider,expires_at,used_at")
      .eq("state_hash", stateHash)
      .maybeSingle();

    if (lookupError) {
      console.error("IG_OAUTH_STATE_LOOKUP_DB_ERROR", {
        code: lookupError.code,
        message: lookupError.message,
        details: lookupError.details,
        hint: lookupError.hint,
      });
      return page(
        "Error de validación",
        "No fue posible consultar el estado OAuth en la base de datos.",
      );
    }

    if (!matchingState) {
      console.error("IG_OAUTH_STATE_HASH_NOT_FOUND", {
        provider_expected: "instagram_unified_login",
        state_hash_length: stateHash.length,
        database_url_host: new URL(supabaseUrl!).host,
      });
      return page(
        "Estado OAuth no encontrado",
        "El estado recibido no existe en la base de datos utilizada por el callback. Verifica que ambas funciones usen el mismo proyecto y las mismas credenciales de Supabase.",
      );
    }

    if (matchingState.provider !== "instagram_unified_login") {
      console.error("IG_OAUTH_STATE_PROVIDER_MISMATCH", {
        state_id: matchingState.id,
        provider_found: matchingState.provider,
        provider_expected: "instagram_unified_login",
      });
      return page(
        "Proveedor OAuth incorrecto",
        "El estado existe, pero fue creado para otro proveedor OAuth.",
      );
    }

    if (matchingState.used_at) {
      console.error("IG_OAUTH_STATE_ALREADY_USED", {
        state_id: matchingState.id,
        used_at: matchingState.used_at,
      });
      return page(
        "Solicitud OAuth ya utilizada",
        "Este estado ya fue procesado. Inicia una nueva conexión desde NUVORA.",
      );
    }

    if (!matchingState.expires_at || new Date(matchingState.expires_at).getTime() <= Date.now()) {
      console.error("IG_OAUTH_STATE_EXPIRED", {
        state_id: matchingState.id,
        expires_at: matchingState.expires_at,
        callback_time: now,
      });
      return page(
        "Solicitud OAuth expirada",
        "El estado de autorización venció. Inicia nuevamente la conexión desde NUVORA.",
      );
    }

    // Consumo atómico: evita que dos callbacks procesen el mismo estado.
    const {
      data: stateRow,
      error: consumeError,
    } = await db
      .from("sm_oauth_states")
      .update({ used_at: now })
      .eq("id", matchingState.id)
      .eq("state_hash", stateHash)
      .eq("provider", "instagram_unified_login")
      .is("used_at", null)
      .gt("expires_at", now)
      .select("id,workspace_id,user_id,expires_at")
      .maybeSingle();

    if (consumeError) {
      console.error("IG_OAUTH_STATE_CONSUME_DB_ERROR", {
        code: consumeError.code,
        message: consumeError.message,
        details: consumeError.details,
        hint: consumeError.hint,
      });
      return page(
        "Error de validación",
        "No fue posible consumir el estado OAuth en la base de datos.",
      );
    }

    if (!stateRow) {
      console.error("IG_OAUTH_STATE_ATOMIC_CONSUME_FAILED", {
        state_id: matchingState.id,
        reason: "changed_between_lookup_and_consume",
      });
      return page(
        "Estado OAuth no disponible",
        "El estado cambió o fue procesado por otra solicitud. Inicia nuevamente la conexión desde NUVORA.",
      );
    }

    console.info("IG_OAUTH_STATE_CONSUMED", {
      workspace_id: stateRow.workspace_id,
      state_id: stateRow.id,
    });

    stage = "exchange_code_for_token";
    /* -----------------------------------------------------
       7. INTERCAMBIAR CÓDIGO POR TOKEN
    ----------------------------------------------------- */

    const tokenUrl = new URL(
      `https://graph.facebook.com/${version}/oauth/access_token`,
    );

    tokenUrl.searchParams.set("client_id", appId!);
    tokenUrl.searchParams.set("client_secret", appSecret!);
    tokenUrl.searchParams.set("redirect_uri", redirectUri);
    tokenUrl.searchParams.set("code", code);

    const tokenResponse = await fetch(tokenUrl);

    const tokenData = await tokenResponse.json().catch(() => ({}));

    if (
      !tokenResponse.ok ||
      tokenData.error ||
      !tokenData.access_token
    ) {
      console.error("IG_OAUTH_TOKEN_EXCHANGE_ERROR", {
        http_status: tokenResponse.status,
        meta_error_code: tokenData.error?.code || null,
        meta_error_type: tokenData.error?.type || null,
        meta_error_message:
          tokenData.error?.message || "Token no recibido.",
      });

      throw new Error(
        tokenData.error?.message ||
        "Meta no pudo intercambiar el código de autorización.",
      );
    }

    const accessToken = String(tokenData.access_token);

    console.info("IG_OAUTH_TOKEN_EXCHANGE_OK");

    stage = "fetch_instagram_accounts";
    /* -----------------------------------------------------
       8. CONSULTAR IDENTIDAD Y ACTIVOS
    ----------------------------------------------------- */

    const me = await graphGet(
      version,
      "me?fields=id,client_business_id",
      accessToken,
    );

    const assigned = await listAssignedInstagramAccounts(
      version,
      accessToken,
    );

    if (!assigned.length) {
      throw new Error(
        "Meta no devolvió cuentas de Instagram asignadas. Revisa que la cuenta profesional esté seleccionada como activo en la configuración Unified Login y que se haya concedido instagram_basic.",
      );
    }

    console.info("IG_OAUTH_ACCOUNTS_RECEIVED", {
      count: assigned.length,
    });

    stage = "inspect_permissions";
    /* -----------------------------------------------------
       9. INSPECCIONAR PERMISOS
    ----------------------------------------------------- */

    let grantedScopes: string[] = [];
    let scopeInspection = "unavailable";

    try {
      const debugUrl = new URL(
        `https://graph.facebook.com/${version}/debug_token`,
      );

      debugUrl.searchParams.set("input_token", accessToken);
      debugUrl.searchParams.set(
        "access_token",
        `${appId}|${appSecret}`,
      );

      const debugResponse = await fetch(debugUrl);

      const debug = await debugResponse.json().catch(() => ({}));

      if (!debugResponse.ok || debug.error) {
        throw new Error(
          debug.error?.message ||
          "No se pudieron inspeccionar los permisos del token.",
        );
      }

      grantedScopes = Array.isArray(debug.data?.scopes)
        ? debug.data.scopes.filter(
            (scope: unknown) => typeof scope === "string",
          )
        : [];

      scopeInspection = "verified";

    } catch (error) {
      console.warn("IG_UNIFIED_SCOPE_INSPECTION_UNAVAILABLE", {
        message: error instanceof Error
          ? error.message
          : "unknown",
      });
    }

    stage = "encrypt_access_token";
    /* -----------------------------------------------------
       10. CIFRAR TOKEN
    ----------------------------------------------------- */

    const encrypted = await encryptToken(
      accessToken,
      encryptionKey!,
    );

    stage = "save_connections";
    /* -----------------------------------------------------
       11. GUARDAR CONEXIONES
    ----------------------------------------------------- */

    const connectedAt = new Date().toISOString();

    let saved = 0;

    for (const account of assigned) {
      if (!account?.id) continue;

      const accountId = String(account.id);

      const row = {
        workspace_id: stateRow.workspace_id,
        platform: "instagram",
        external_account_id: accountId,

        account_name: account.username
          ? `@${account.username}`
          : (account.name || "Instagram profesional"),

        token_secret_ref:
          `encrypted:sm_connections:${stateRow.workspace_id}:instagram:${accountId}`,

        encrypted_access_token: encrypted,
        token_expires_at: null,

        scopes: grantedScopes,

        status: "connected",
        connected_at: connectedAt,
        last_verified_at: connectedAt,
        last_error: null,

        metadata: {
          username: account.username || null,
          name: account.name || null,

          client_business_id: me.client_business_id
            ? String(me.client_business_id)
            : null,

          meta_system_user_id: me.id
            ? String(me.id)
            : null,

          token_type: "business_integration_system_user",
          token_expiry: "not_returned_by_unified_login",
          scope_inspection: scopeInspection,
        },
      };

      const { error: saveError } = await db
        .from("sm_connections")
        .upsert(row, {
          onConflict: "workspace_id,platform,external_account_id",
        });

      if (saveError) {
        console.error("IG_OAUTH_CONNECTION_SAVE_ERROR", {
          account_id: accountId,
          code: saveError.code,
          message: saveError.message,
          details: saveError.details,
        });

        throw new Error(
          `No se pudo guardar la cuenta ${accountId}: ${saveError.message}`,
        );
      }

      saved++;
    }

    if (!saved) {
      throw new Error(
        "Meta no devolvió identificadores de cuentas de Instagram utilizables.",
      );
    }

    stage = "complete";
    /* -----------------------------------------------------
       12. FINALIZACIÓN EXITOSA
    ----------------------------------------------------- */

    console.info("IG_OAUTH_CONNECTION_SUCCESS", {
      workspace_id: stateRow.workspace_id,
      accounts_saved: saved,
    });

    return page(
      "Instagram conectado",
      `Autorización completada. Se conectaron ${saved} cuenta(s) profesional(es) al espacio de trabajo.`,
      true,
    );

  } catch (error) {

    /* -----------------------------------------------------
       13. MANEJO CENTRALIZADO DE ERRORES
    ----------------------------------------------------- */

    const message = error instanceof Error
      ? error.message
      : "Error inesperado al conectar Instagram.";

    console.error("IG_UNIFIED_CALLBACK_ERROR", {
      stage,
      message,
      name: error instanceof Error ? error.name : "UnknownError",
    });

    return page(
      "No se pudo completar la conexión",
      "Meta no permitió completar la conexión. Revisa los registros de meta-oauth-callback en Supabase.",
    );
  }
});
