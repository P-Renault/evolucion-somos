import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const htmlHeaders = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function redirectResult(ok: boolean, title: string, message: string): Response {
  const app = Deno.env.get("NUVORA_APP_URL") || "https://somossoftware.net/crm.html";
  const target = new URL(app);
  target.searchParams.set("social_oauth", ok ? "success" : "error");
  target.searchParams.set("social_provider", "instagram");
  target.searchParams.set("social_title", title);
  target.searchParams.set("social_message", message);
  return new Response(null, { status: 302, headers: { ...htmlHeaders, Location: target.toString() } });
}

function keyBytes(secret: string): Uint8Array {
  const s = secret.trim();
  const h = s.replace(/^(hex:|0x)/i, "");
  if (/^(?:[0-9a-f]{32}|[0-9a-f]{48}|[0-9a-f]{64})$/i.test(h)) {
    return Uint8Array.from(h.match(/.{2}/g)!.map((x) => parseInt(x, 16)));
  }
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(s)) {
    try {
      const b = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      if ([16, 24, 32].includes(b.length)) return b;
    } catch { /* fallback to UTF-8 */ }
  }
  const b = new TextEncoder().encode(s);
  if (![16, 24, 32].includes(b.length)) {
    throw new Error("META_TOKEN_ENCRYPTION_KEY debe representar 16, 24 o 32 bytes AES.");
  }
  return b;
}

async function encryptToken(token: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", keyBytes(secret), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, new TextEncoder().encode(token),
  );
  const hex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
  return `v1.${hex(iv)}.${hex(new Uint8Array(cipher))}`;
}

async function graphGet(version: string, path: string, token: string): Promise<any> {
  const url = new URL(`https://graph.facebook.com/${version}/${path.replace(/^\/+/, "")}`);
  url.searchParams.set("access_token", token);
  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) {
    throw new Error(data.error?.message || `Meta Graph API HTTP ${response.status}`);
  }
  return data;
}

async function getAssignedInstagram(version: string, token: string): Promise<any[]> {
  const all: any[] = [];
  let next: string | null =
    `https://graph.facebook.com/${version}/me/assigned_instagram_accounts?fields=id,username,name&limit=100`;
  for (let i = 0; next && i < 20; i++) {
    const u = new URL(next);
    if (u.hostname !== "graph.facebook.com") throw new Error("Paginación Meta no válida.");
    u.searchParams.set("access_token", token);
    const r = await fetch(u);
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.error) throw new Error(d.error?.message || `Instagram accounts HTTP ${r.status}`);
    if (Array.isArray(d.data)) all.push(...d.data);
    next = typeof d.paging?.next === "string" ? d.paging.next : null;
  }
  return all;
}

async function saveConnection(db: any, workspaceId: string, platform: "facebook" | "instagram",
  id: string, name: string, token: string, encryptionKey: string, scopes: string[],
  metadata: Record<string, unknown>) {
  const now = new Date().toISOString();
  const encrypted = await encryptToken(token, encryptionKey);
  const row = {
    workspace_id: workspaceId,
    platform,
    external_account_id: id,
    account_name: name,
    token_secret_ref: `encrypted:sm_connections:${workspaceId}:${platform}:${id}`,
    encrypted_access_token: encrypted,
    token_expires_at: null,
    scopes,
    status: "connected",
    connected_at: now,
    last_verified_at: now,
    last_error: null,
    metadata,
    updated_at: now,
  };
  const { error } = await db.from("sm_connections").upsert(row, {
    onConflict: "workspace_id,platform,external_account_id",
  });
  if (error) throw new Error(`Error guardando ${platform} ${id}: ${error.message}`);
}

Deno.serve(async (req) => {
  let stage = "callback_received";
  try {
    if (req.method !== "GET") return redirectResult(false, "Método no permitido", "Meta debe invocar el callback mediante GET.");

    const url = new URL(req.url);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state") || "";
    const oauthError = url.searchParams.get("error_description") || url.searchParams.get("error");
    if (oauthError) return redirectResult(false, "Autorización cancelada", oauthError.slice(0, 500));
    if (!code || !state) return redirectResult(false, "Respuesta OAuth incompleta", "Meta no entregó code y state.");

    stage = "configuration";
    const supabaseUrl = Deno.env.get("PROJECT_URL") || Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("PROJECT_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const appId = Deno.env.get("META_APP_ID");
    const appSecret = Deno.env.get("META_APP_SECRET");
    const encryptionKey = Deno.env.get("META_TOKEN_ENCRYPTION_KEY");
    const redirectUri = Deno.env.get("META_OAUTH_REDIRECT_URI")?.trim();
    const version = Deno.env.get("META_GRAPH_VERSION") || "v27.0";
    const missing = Object.entries({
      SUPABASE_URL: supabaseUrl, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
      META_APP_ID: appId, META_APP_SECRET: appSecret,
      META_TOKEN_ENCRYPTION_KEY: encryptionKey, META_OAUTH_REDIRECT_URI: redirectUri,
    }).filter(([, v]) => !v?.trim()).map(([k]) => k);
    if (missing.length) throw new Error(`Secrets faltantes: ${missing.join(", ")}`);

    stage = "consume_state";
    const db = createClient(supabaseUrl!, serviceKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
    const stateHash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
    const now = new Date().toISOString();

    const { data: stateRow, error: stateError } = await db.from("sm_oauth_states")
      .update({ used_at: now })
      .eq("state_hash", stateHash)
      .in("provider", ["instagram_unified_login", "facebook_login"])
      .is("used_at", null)
      .gt("expires_at", now)
      .select("id,workspace_id,user_id,provider")
      .maybeSingle();

    if (stateError) throw new Error(`No se pudo validar state: ${stateError.message}`);
    if (!stateRow) throw new Error("State inválido, vencido o ya utilizado.");

    const platform = stateRow.provider === "facebook_login" ? "facebook" : "instagram";

    stage = "exchange_code";
    const tokenUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
    tokenUrl.searchParams.set("client_id", appId!);
    tokenUrl.searchParams.set("client_secret", appSecret!);
    tokenUrl.searchParams.set("redirect_uri", redirectUri!);
    tokenUrl.searchParams.set("code", code);
    const tokenResponse = await fetch(tokenUrl);
    const tokenData = await tokenResponse.json().catch(() => ({}));
    if (!tokenResponse.ok || tokenData.error || !tokenData.access_token) {
      throw new Error(tokenData.error?.message || `Intercambio OAuth rechazado (HTTP ${tokenResponse.status}).`);
    }
    const userToken = String(tokenData.access_token);

    stage = "inspect_permissions";
    let scopes: string[] = [];
    try {
      const debugUrl = new URL(`https://graph.facebook.com/${version}/debug_token`);
      debugUrl.searchParams.set("input_token", userToken);
      debugUrl.searchParams.set("access_token", `${appId}|${appSecret}`);
      const debugResponse = await fetch(debugUrl);
      const debug = await debugResponse.json().catch(() => ({}));
      if (!debugResponse.ok || debug.error) {
        throw new Error(debug.error?.message || `debug_token HTTP ${debugResponse.status}`);
      }
      scopes = Array.isArray(debug.data?.scopes) ? debug.data.scopes.filter((x: unknown) => typeof x === "string") : [];
    } catch (e) {
      console.warn("META_DEBUG_TOKEN_UNAVAILABLE", e instanceof Error ? e.message : "unknown");
    }

    let saved = 0;
    if (platform === "instagram") {
      stage = "fetch_assigned_instagram_accounts";
      const me = await graphGet(version, "me?fields=id,client_business_id", userToken);
      const accounts = await getAssignedInstagram(version, userToken);
      if (!accounts.length) {
        throw new Error("No hay cuentas de Instagram asignadas a esta configuración de inicio de sesión. Revisa los activos incluidos en META_LOGIN_CONFIG_ID.");
      }
      stage = "save_instagram_connections";
      for (const account of accounts) {
        if (!account?.id) continue;
        await saveConnection(db, stateRow.workspace_id, "instagram", String(account.id),
          account.username ? `@${account.username}` : (account.name || "Instagram profesional"),
          userToken, encryptionKey!, scopes, {
            auth_mode: "instagram_unified_login",
            username: account.username || null,
            meta_business_id: me.client_business_id ? String(me.client_business_id) : null,
            meta_system_user_id: me.id ? String(me.id) : null,
          });
        saved++;
      }
    } else {
      stage = "fetch_facebook_pages";
      const pages = await graphGet(version,
        "me/accounts?fields=id,name,access_token,tasks,instagram_business_account{id,username}&limit=100",
        userToken);
      const pageList = Array.isArray(pages.data) ? pages.data : [];
      if (!pageList.length) {
        throw new Error("Facebook no devolvió páginas. Revisa que la configuración META_FACEBOOK_LOGIN_CONFIG_ID incluya páginas y el permiso pages_show_list.");
      }
      stage = "save_facebook_and_instagram_connections";
      for (const page of pageList) {
        if (!page?.id || !page?.access_token) continue;
        const pageToken = String(page.access_token);
        await saveConnection(db, stateRow.workspace_id, "facebook", String(page.id),
          page.name || "Página de Facebook", pageToken, encryptionKey!, scopes, {
            auth_mode: "facebook_login",
            page_id: String(page.id),
            tasks: Array.isArray(page.tasks) ? page.tasks : [],
          });
        saved++;

        const ig = page.instagram_business_account;
        if (ig?.id) {
          await saveConnection(db, stateRow.workspace_id, "instagram", String(ig.id),
            ig.username ? `@${ig.username}` : "Instagram profesional",
            pageToken, encryptionKey!, scopes, {
              auth_mode: "facebook_login",
              page_id: String(page.id),
              page_name: page.name || null,
              username: ig.username || null,
            });
          saved++;
        }
      }
    }

    if (!saved) throw new Error("La autorización terminó, pero no se pudo guardar ninguna cuenta.");
    console.info("META_OAUTH_CONNECTION_SUCCESS", {
      workspace_id: stateRow.workspace_id, platform, saved,
    });
    return redirectResult(true, "Meta conectado", `Conexión completada. Se guardaron ${saved} cuenta(s).`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Error inesperado.";
    console.error("META_OAUTH_CALLBACK_ERROR", { stage, message });
    return redirectResult(false, "No se pudo completar la conexión", `Etapa ${stage}: ${message}`);
  }
});
