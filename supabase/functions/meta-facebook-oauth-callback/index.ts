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


const headers = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store, max-age=0", "X-Content-Type-Options": "nosniff" };
const hex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

function page(title: string, message: string, ok = false) {
  const appUrl = Deno.env.get("NUVORA_APP_URL") || "https://somossoftware.net/crm.html";
  try {
    const target = new URL(appUrl);
    target.searchParams.set("social_oauth", ok ? "success" : "error");
    target.searchParams.set("social_provider", "facebook");
    target.searchParams.set("social_title", title.slice(0, 80));
    target.searchParams.set("social_message", message.slice(0, 240));
    return new Response(null, { status: 302, headers: { ...headers, Location: target.toString() } });
  } catch {
    return new Response(`<!doctype html><html lang="es"><meta charset="utf-8"><title>${escapeHtml(title)}</title><body><h2>${escapeHtml(title)}</h2><p>${escapeHtml(message)}</p></body></html>`, { headers });
  }
}

async function encryptToken(token: string, secret: string): Promise<string> {
  return await encryptMetaToken(token, secret);
}

async function graphGet(version: string, path: string, token?: string) {
  const url = new URL(`https://graph.facebook.com/${version}/${path.replace(/^\/+/, "")}`);
  if (token) url.searchParams.set("access_token", token);
  const response = await fetch(url);
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) throw new Error(data.error?.message || `Meta Graph API respondió HTTP ${response.status}.`);
  return data;
}

async function listPages(version: string, token: string) {
  const pages: any[] = [];
  let next: string | null = `https://graph.facebook.com/${version}/me/accounts?fields=id,name,access_token,tasks,category,link&limit=100&access_token=${encodeURIComponent(token)}`;
  for (let n = 0; next && n < 20; n++) {
    const url = new URL(next);
    if (url.hostname !== "graph.facebook.com") throw new Error("Paginación de Meta no válida.");
    const response = await fetch(url);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.error) throw new Error(data.error?.message || `No se pudieron consultar las páginas (HTTP ${response.status}).`);
    if (Array.isArray(data.data)) pages.push(...data.data);
    next = typeof data.paging?.next === "string" ? data.paging.next : null;
  }
  return pages;
}

Deno.serve(async (req) => {
  if (req.method !== "GET") return page("Método no permitido", "El callback OAuth requiere GET.");
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") || "";
  const oauthError = url.searchParams.get("error_description") || url.searchParams.get("error");
  if (oauthError) return page("Autorización cancelada", "Meta no completó la autorización. Regresa a NUVORA e inténtalo nuevamente.");
  if (!code || !state) return page("Respuesta incompleta", "Meta no entregó el código o el estado OAuth.");

  const supabaseUrl = Deno.env.get("PROJECT_URL") || Deno.env.get("SUPABASE_URL");
  const service = Deno.env.get("PROJECT_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const appId = Deno.env.get("META_APP_ID");
  const appSecret = Deno.env.get("META_APP_SECRET");
  const encryptionKey = Deno.env.get("META_TOKEN_ENCRYPTION_KEY");
  const version = Deno.env.get("META_GRAPH_VERSION") || "v27.0";
  const redirectUri = `${(supabaseUrl || "").replace(/\/+$/, "")}/functions/v1/meta-facebook-oauth-callback`;
  if (!supabaseUrl || !service || !appId || !appSecret || !encryptionKey) {
    return page("Configuración incompleta", "Faltan secretos requeridos en Supabase para conectar Facebook.");
  }

  const db = createClient(supabaseUrl, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
  const stateHash = hex(new Uint8Array(digest));
  const now = new Date().toISOString();
  const { data: stateRow, error: stateError } = await db.from("sm_oauth_states")
    .update({ used_at: now }).eq("state_hash", stateHash).eq("provider", "facebook_login")
    .is("used_at", null).gt("expires_at", now)
    .select("id,workspace_id,user_id").maybeSingle();
  if (stateError || !stateRow) return page("Solicitud OAuth no válida", "El estado no coincide, ya fue utilizado o expiró. Inicia nuevamente la conexión desde NUVORA.");

  try {
    const tokenUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
    tokenUrl.searchParams.set("client_id", appId);
    tokenUrl.searchParams.set("client_secret", appSecret);
    tokenUrl.searchParams.set("redirect_uri", redirectUri);
    tokenUrl.searchParams.set("code", code);
    const shortToken = await fetch(tokenUrl);
    const shortData = await shortToken.json().catch(() => ({}));
    if (!shortToken.ok || shortData.error || !shortData.access_token) throw new Error(shortData.error?.message || "Meta no entregó un token de acceso.");

    // Cambiar el token de usuario de corta duración por uno de larga duración.
    const exchangeUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
    exchangeUrl.searchParams.set("grant_type", "fb_exchange_token");
    exchangeUrl.searchParams.set("client_id", appId);
    exchangeUrl.searchParams.set("client_secret", appSecret);
    exchangeUrl.searchParams.set("fb_exchange_token", String(shortData.access_token));
    const exchangeResponse = await fetch(exchangeUrl);
    const exchangeData = await exchangeResponse.json().catch(() => ({}));
    const userToken = exchangeResponse.ok && exchangeData.access_token
      ? String(exchangeData.access_token)
      : String(shortData.access_token);

    const [me, pages, permissionData] = await Promise.all([
      graphGet(version, "me?fields=id,name", userToken),
      listPages(version, userToken),
      graphGet(version, "me/permissions", userToken).catch(() => ({ data: [] })),
    ]);
    if (!pages.length) throw new Error("No se encontraron páginas administradas. Verifica que tu usuario tenga acceso a una Página de Facebook y concede pages_show_list.");

    const grantedScopes = Array.isArray(permissionData.data)
      ? permissionData.data.filter((x: any) => x.status === "granted").map((x: any) => x.permission)
      : [];
    const connectedAt = new Date().toISOString();
    let saved = 0;
    for (const pageAccount of pages) {
      if (!pageAccount?.id || !pageAccount?.access_token) continue;
      const pageId = String(pageAccount.id);
      const encrypted = await encryptToken(String(pageAccount.access_token), encryptionKey);
      const row = {
        workspace_id: stateRow.workspace_id,
        platform: "facebook",
        external_account_id: pageId,
        account_name: pageAccount.name || "Facebook Page",
        token_secret_ref: `encrypted:sm_connections:${stateRow.workspace_id}:facebook:${pageId}`,
        encrypted_access_token: encrypted,
        token_expires_at: null,
        scopes: grantedScopes,
        status: "connected",
        connected_at: connectedAt,
        last_verified_at: connectedAt,
        last_error: null,
        metadata: {
          page_id: pageId,
          page_name: pageAccount.name || null,
          category: pageAccount.category || null,
          link: pageAccount.link || `https://www.facebook.com/${pageId}`,
          tasks: Array.isArray(pageAccount.tasks) ? pageAccount.tasks : [],
          facebook_user_id: me.id ? String(me.id) : null,
          facebook_user_name: me.name || null,
          user_token_expires_in: exchangeData.expires_in || shortData.expires_in || null,
          token_type: "facebook_page_access_token",
          scope_inspection: "me/permissions",
        },
      };
      const { error } = await db.from("sm_connections").upsert(row, {
        onConflict: "workspace_id,platform,external_account_id",
      });
      if (error) throw new Error(`No se pudo guardar la página ${pageId}: ${error.message}`);
      saved++;
    }
    if (!saved) throw new Error("Meta no devolvió páginas con tokens utilizables.");
    return page("Facebook conectado", `Se conectaron ${saved} página(s) de Facebook al workspace.`, true);
  } catch (error) {
    console.error("FB_OAUTH_CALLBACK_ERROR", { message: error instanceof Error ? error.message : "unknown" });
    return page("No se pudo conectar Facebook", error instanceof Error ? error.message : "Error inesperado al conectar Facebook.");
  }
});
