import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const htmlHeaders = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store, max-age=0", "X-Content-Type-Options": "nosniff" };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
function page(title: string, message: string, ok = false) {
  const appUrl = Deno.env.get("NUVORA_APP_URL") || "https://somossoftware.net/crm.html";
  const target = new URL(appUrl);
  target.searchParams.set("social_oauth", ok ? "success" : "error");
  target.searchParams.set("social_provider", "instagram");
  target.searchParams.set("social_message", message.slice(0, 240));
  target.searchParams.set("social_title", title.slice(0, 80));
  console.info("IG_OAUTH_CALLBACK_REDIRECT", { outcome: ok ? "success" : "error", destination: target.origin + target.pathname });
  return new Response(null, { status: 302, headers: { ...htmlHeaders, Location: target.toString() } });
}
const hex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
async function encryptToken(token: string, secret: string) {
  const raw = secret.length === 64 && /^[0-9a-f]{64}$/i.test(secret)
    ? Uint8Array.from(secret.match(/.{2}/g)!.map((x) => parseInt(x, 16)))
    : new TextEncoder().encode(secret);
  if (![16, 24, 32].includes(raw.length)) throw new Error("La clave de cifrado debe tener 16, 24 o 32 bytes; se recomienda 32 bytes hexadecimales.");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(token));
  return `v1.${hex(iv)}.${hex(new Uint8Array(encrypted))}`;
}
async function graphGet(version: string, path: string, token: string) {
  const url = new URL(`https://graph.facebook.com/${version}/${path.replace(/^\//, "")}`);
  url.searchParams.set("access_token", token);
  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) throw new Error(data.error?.message || `Meta Graph API respondió HTTP ${response.status}.`);
  return data;
}
async function listAssignedInstagramAccounts(version: string, token: string) {
  const accounts: any[] = [];
  let next: string | null = `https://graph.facebook.com/${version}/me/assigned_instagram_accounts?fields=id,username,name&limit=100`;
  for (let pageNo = 0; next && pageNo < 20; pageNo++) {
    const url = new URL(next);
    if (url.hostname !== "graph.facebook.com") throw new Error("Meta devolvió una URL de paginación no válida.");
    url.searchParams.set("access_token", token);
    const response = await fetch(url);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.error) throw new Error(data.error?.message || `No se pudieron consultar las cuentas de Instagram (HTTP ${response.status}).`);
    if (Array.isArray(data.data)) accounts.push(...data.data);
    next = typeof data.paging?.next === "string" ? data.paging.next : null;
  }
  return accounts;
}

Deno.serve(async (req) => {
  if (req.method !== "GET") return page("Método no permitido", "El callback OAuth requiere GET.");
  const url = new URL(req.url);
  console.info("IG_OAUTH_CALLBACK_RECEIVED", { has_code: url.searchParams.has("code"), has_state: url.searchParams.has("state"), has_error: url.searchParams.has("error") });
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") || "";
  const oauthError = url.searchParams.get("error_description") || url.searchParams.get("error");
  if (oauthError) return page("Autorización cancelada", "Meta no completó la autorización. Regresa a NUVORA e inténtalo nuevamente.");
  if (!code || !state) return page("Respuesta incompleta", "Meta no entregó el código o el estado OAuth.");

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const appId = Deno.env.get("META_APP_ID");
  const appSecret = Deno.env.get("META_APP_SECRET");
  const redirectUri = Deno.env.get("META_OAUTH_REDIRECT_URI")?.trim().replace(/\/+$/, "");
  const encryptionKey = Deno.env.get("META_TOKEN_ENCRYPTION_KEY");
  const version = Deno.env.get("META_GRAPH_VERSION") || "v27.0";
  const missingSecrets = [
    ["SUPABASE_URL", supabaseUrl],
    ["SUPABASE_SERVICE_ROLE_KEY", serviceKey],
    ["META_APP_ID", appId],
    ["META_APP_SECRET", appSecret],
    ["META_OAUTH_REDIRECT_URI", redirectUri],
    ["META_TOKEN_ENCRYPTION_KEY", encryptionKey],
  ].filter(([, value]) => !value).map(([name]) => name);

  if (missingSecrets.length) {
    // Nunca registrar valores de secretos.
    console.error("IG_OAUTH_CALLBACK_CONFIG_MISSING", { missing: missingSecrets });
    return page(
      "Configuración incompleta",
      `Faltan variables de entorno en Supabase: ${missingSecrets.join(", ")}.`
    );
  }

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const stateDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
  const stateHash = hex(new Uint8Array(stateDigest));
  console.info("IG_OAUTH_STATE_LOOKUP_STARTED", {
    provider: "instagram_unified_login",
    state_length: state.length,
    state_hash_prefix: stateHash.slice(0, 10),
  });

  // Consumo atómico: una sola petición puede reclamar un estado aún vigente.
  const { data: stateRow, error: consumeError } = await db.from("sm_oauth_states")
    .update({ used_at: new Date().toISOString() })
    .eq("state_hash", stateHash)
    .eq("provider", "instagram_unified_login")
    .is("used_at", null)
    .gt("expires_at", new Date().toISOString())
    .select("id,workspace_id,user_id,expires_at")
    .maybeSingle();

  if (consumeError) {
    console.error("IG_OAUTH_STATE_CONSUME_DB_ERROR", {
      code: consumeError.code || null,
      message: consumeError.message,
      details: consumeError.details || null,
      hint: consumeError.hint || null,
    });
    return page("Error al validar autorización", "Supabase no pudo validar el estado OAuth. Revisa los registros de meta-oauth-callback.");
  }

  if (!stateRow) {
    console.error("IG_OAUTH_STATE_NOT_FOUND", {
      provider: "instagram_unified_login",
      state_hash_prefix: stateHash.slice(0, 10),
      reason: "No se encontró un estado coincidente, vigente y sin usar.",
    });
    return page("Autorización no reconocida", "El estado OAuth no coincide con una solicitud vigente. Inicia la conexión nuevamente desde NUVORA.");
  }

  console.info("IG_OAUTH_STATE_CONSUMED", {
    state_id: stateRow.id,
    workspace_id: stateRow.workspace_id,
    user_id: stateRow.user_id,
  });

  try {
    // Unified Login devuelve un Business Integration System User access token.
    // No se aplica fb_exchange_token: no es el flujo de token corto de Instagram Login.
    const tokenUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
    tokenUrl.searchParams.set("client_id", appId);
    tokenUrl.searchParams.set("client_secret", appSecret);
    tokenUrl.searchParams.set("redirect_uri", redirectUri);
    tokenUrl.searchParams.set("code", code);
    const tokenResponse = await fetch(tokenUrl);
    const tokenData = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || tokenData.error || !tokenData.access_token) {
      throw new Error(tokenData.error?.message || "Meta no pudo intercambiar el código de autorización.");
    }
    const accessToken = String(tokenData.access_token);

    const me = await graphGet(version, "me?fields=id,client_business_id", accessToken);
    const assigned = await listAssignedInstagramAccounts(version, accessToken);
    if (!assigned.length) {
      throw new Error("Meta no devolvió cuentas de Instagram asignadas. Revisa que la cuenta profesional esté seleccionada como activo en la configuración Unified Login y que se haya concedido instagram_basic.");
    }

    // Registrar los permisos reales del token cuando Meta permite inspeccionarlos.
    let grantedScopes: string[] = [];
    let scopeInspection = "unavailable";
    try {
      const debugUrl = new URL(`https://graph.facebook.com/${version}/debug_token`);
      debugUrl.searchParams.set("input_token", accessToken);
      debugUrl.searchParams.set("access_token", `${appId}|${appSecret}`);
      const debugResponse = await fetch(debugUrl);
      const debug = await debugResponse.json().catch(() => ({}));
      if (!debugResponse.ok || debug.error) throw new Error(debug.error?.message || "No se pudieron inspeccionar los permisos del token.");
      grantedScopes = Array.isArray(debug.data?.scopes) ? debug.data.scopes.filter((x: unknown) => typeof x === "string") : [];
      scopeInspection = "verified";
    } catch (e) {
      console.warn("IG_UNIFIED_SCOPE_INSPECTION_UNAVAILABLE", e instanceof Error ? e.message : "unknown");
    }

    const encrypted = await encryptToken(accessToken, encryptionKey);
    const now = new Date().toISOString();
    let saved = 0;
    for (const account of assigned) {
      if (!account?.id) continue;
      const accountId = String(account.id);
      const row = {
        workspace_id: stateRow.workspace_id,
        platform: "instagram",
        external_account_id: accountId,
        account_name: account.username ? `@${account.username}` : (account.name || "Instagram profesional"),
        token_secret_ref: `encrypted:sm_connections:${stateRow.workspace_id}:instagram:${accountId}`,
        encrypted_access_token: encrypted,
        token_expires_at: null,
        scopes: grantedScopes,
        status: "connected",
        connected_at: now,
        last_verified_at: now,
        last_error: null,
        metadata: {
          username: account.username || null,
          name: account.name || null,
          client_business_id: me.client_business_id ? String(me.client_business_id) : null,
          meta_system_user_id: me.id ? String(me.id) : null,
          token_type: "business_integration_system_user",
          token_expiry: "not_returned_by_unified_login",
          scope_inspection: scopeInspection,
        },
      };
      const { error } = await db.from("sm_connections").upsert(row, { onConflict: "workspace_id,platform,external_account_id" });
      if (error) throw new Error(`No se pudo guardar la cuenta ${accountId}: ${error.message}`);
      saved++;
    }
    if (!saved) throw new Error("Meta no devolvió identificadores de cuentas de Instagram utilizables.");
    return page("Instagram conectado", `Autorización completada. Se conectaron ${saved} cuenta(s) profesional(es) al espacio de trabajo.`, true);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Error inesperado al conectar Instagram.";
    console.error("IG_UNIFIED_CALLBACK_ERROR", message);
    // No mostrar respuestas internas de Graph API al usuario final.
    return page("No se pudo completar la conexión", "Meta no permitió completar la conexión. Revisa los registros de meta-oauth-callback en Supabase y verifica los permisos y activos de la configuración.");
  }
});
