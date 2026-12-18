
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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

export async function encryptMetaToken(token: string, secret: string): Promise<string> {
  const raw = keyCandidates(secret)[0];
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(token));
  return `v1.${toHex(iv)}.${toHex(new Uint8Array(encrypted))}`;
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
  const appUrl =
    Deno.env.get("NUVORA_APP_URL") ||
    "https://somossoftware.net/crm.html";

  try {
    const target = new URL(appUrl);

    target.searchParams.set(
      "social_oauth",
      ok ? "success" : "error",
    );

    target.searchParams.set("social_provider", "instagram");
    target.searchParams.set("social_title", title);
    target.searchParams.set("social_message", message);

    console.info("IG_OAUTH_CALLBACK_REDIRECT", {
      result: ok ? "success" : "error",
      stage: ok ? "complete" : "redirect_error",
      destination: target.origin + target.pathname,
    });

    return new Response(null, {
      status: 302,
      headers: {
        ...htmlHeaders,
        Location: target.toString(),
      },
    });
  } catch (error) {
    console.error("IG_OAUTH_REDIRECT_ERROR", {
      message: error instanceof Error
        ? error.message
        : "Invalid CRM URL",
    });

    const color = ok ? "#15803d" : "#b91c1c";

    const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
</head>
<body style="font:16px system-ui;background:#f8fafc;padding:32px;color:#0f172a">
<main style="max-width:540px;margin:auto;background:white;padding:28px;border-radius:16px">
<h2>${escapeHtml(title)}</h2>
<p style="color:${color}">${escapeHtml(message)}</p>
<p>Puedes cerrar esta ventana y volver a NUVORA Social Media.</p>
</main>
</body>
</html>`;

    return new Response(html, {
      status: 200,
      headers: htmlHeaders,
    });
  }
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

    const {
      data: stateRow,
      error: consumeError,
    } = await db
      .from("sm_oauth_states")
      .update({ used_at: now })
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
        "No fue posible validar la solicitud OAuth en la base de datos.",
      );
    }

    if (!stateRow) {
      console.error("IG_OAUTH_STATE_NOT_FOUND", {
        provider: "instagram_unified_login",
        state_hash_length: stateHash.length,
      });

      return page(
        "Solicitud OAuth no válida",
        "El estado no coincide, ya fue utilizado o expiró. Inicia nuevamente la conexión desde NUVORA.",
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
