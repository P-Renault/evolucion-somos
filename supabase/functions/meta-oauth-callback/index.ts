import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const headers = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
function page(title: string, message: string, ok = false) {
  const color = ok ? "#15803d" : "#b91c1c";
  return new Response(`<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><body style="font:16px system-ui;background:#f8fafc;padding:40px;color:#0f172a"><main style="max-width:520px;margin:auto;background:white;padding:28px;border-radius:16px"><h2>${title}</h2><p style="color:${color}">${message}</p><p> Puedes cerrar esta ventana y volver a NUVORA Social Media.</p></main></body></html>`, { status: ok ? 200 : 400, headers });
}
const hex = (b: Uint8Array) => Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
async function encryptToken(token: string, secret: string) {
  const raw = secret.length === 64 && /^[0-9a-f]{64}$/i.test(secret) ? Uint8Array.from(secret.match(/.{2}/g)!.map((x) => parseInt(x, 16))) : new TextEncoder().encode(secret);
  if (![16, 24, 32].includes(raw.length)) throw new Error("META_TOKEN_ENCRYPTION_KEY debe tener 16, 24 o 32 bytes (recomendado 32). Si usa hexadecimal, debe tener 64 caracteres.");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(token));
  return `v1.${hex(iv)}.${hex(new Uint8Array(ciphertext))}`;
}
async function graphGet(version: string, path: string, token: string) {
  const u = new URL(`https://graph.facebook.com/${version}/${path}`);
  u.searchParams.set("access_token", token);
  const r = await fetch(u);
  const data = await r.json().catch(() => ({}));
  if (!r.ok || data.error) throw new Error(data.error?.message || `Meta Graph API HTTP ${r.status}`);
  return data;
}

Deno.serve(async (req) => {
  if (req.method !== "GET") return page("Método no permitido", "El callback OAuth requiere GET.");
  const u = new URL(req.url);
  const code = u.searchParams.get("code");
  const state = u.searchParams.get("state") || "";
  const oauthError = u.searchParams.get("error_description") || u.searchParams.get("error");
  if (oauthError) return page("Autorización cancelada", "Meta no completó la autorización. Regresa a NUVORA e inténtalo nuevamente.");
  if (!code || !state) return page("Respuesta incompleta", "Meta no entregó el código o el estado OAuth.");

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const appId = Deno.env.get("META_APP_ID")!;
  const appSecret = Deno.env.get("META_APP_SECRET")!;
  const redirectUri = Deno.env.get("META_OAUTH_REDIRECT_URI")!;
  const encryptionKey = Deno.env.get("META_TOKEN_ENCRYPTION_KEY")!;
  const version = Deno.env.get("META_GRAPH_VERSION") || "v27.0";
  if (!supabaseUrl || !serviceKey || !appId || !appSecret || !redirectUri || !encryptionKey) return page("Configuración incompleta", "Faltan secretos requeridos en Supabase.");

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const stateDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
  const stateHash = hex(new Uint8Array(stateDigest));
  const { data: stateRow, error: stateError } = await db.from("sm_oauth_states").select("id,workspace_id,user_id,expires_at,used_at").eq("state_hash", stateHash).eq("provider", "facebook_login").maybeSingle();
  if (stateError || !stateRow || stateRow.used_at || new Date(stateRow.expires_at).getTime() < Date.now()) return page("Autorización expirada", "La solicitud ya se utilizó o venció. Inicia la conexión nuevamente desde NUVORA.");
  const { error: consumeError } = await db.from("sm_oauth_states").update({ used_at: new Date().toISOString() }).eq("id", stateRow.id).is("used_at", null);
  if (consumeError) return page("No se pudo validar la solicitud", "Vuelve a iniciar la conexión desde NUVORA.");

  try {
    const tokenUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
    tokenUrl.searchParams.set("client_id", appId);
    tokenUrl.searchParams.set("client_secret", appSecret);
    tokenUrl.searchParams.set("redirect_uri", redirectUri);
    tokenUrl.searchParams.set("code", code);
    const tokenResponse = await fetch(tokenUrl);
    const tokenData = await tokenResponse.json();
    if (!tokenResponse.ok || tokenData.error || !tokenData.access_token) throw new Error(tokenData.error?.message || "No se pudo intercambiar el código OAuth.");

    const exchangeUrl = new URL(`https://graph.facebook.com/${version}/oauth/access_token`);
    exchangeUrl.searchParams.set("grant_type", "fb_exchange_token");
    exchangeUrl.searchParams.set("client_id", appId);
    exchangeUrl.searchParams.set("client_secret", appSecret);
    exchangeUrl.searchParams.set("fb_exchange_token", tokenData.access_token);
    const exchangeResponse = await fetch(exchangeUrl);
    const longData = await exchangeResponse.json();
    if (!exchangeResponse.ok || longData.error || !longData.access_token) throw new Error(longData.error?.message || "No se pudo extender el token de usuario.");
    const userToken = longData.access_token as string;
    const expiresAt = longData.expires_in ? new Date(Date.now() + Number(longData.expires_in) * 1000).toISOString() : null;
    const me = await graphGet(version, "me?fields=id,name", userToken);
    const accounts = await graphGet(version, `${me.id}/accounts?fields=id,name,access_token,tasks,instagram_business_account{id,username,name}&limit=100`, userToken);
    const pages = Array.isArray(accounts.data) ? accounts.data : [];
    if (!pages.length) throw new Error("No se encontraron páginas administradas. Verifica pages_show_list y el acceso de la persona a la página.");

    let saved = 0;
    for (const p of pages) {
      if (!p.id || !p.access_token) continue;
      const pageToken = p.access_token as string;
      const encryptedPage = await encryptToken(pageToken, encryptionKey);
      const pageRow = {
        workspace_id: stateRow.workspace_id,
        platform: "facebook",
        external_account_id: String(p.id),
        account_name: p.name || "Facebook Page",
        token_secret_ref: `encrypted:sm_connections:${stateRow.workspace_id}:facebook:${p.id}`,
        encrypted_access_token: encryptedPage,
        token_expires_at: expiresAt,
        scopes: ["pages_show_list", "pages_read_engagement", "pages_manage_posts"],
        status: "connected",
        connected_at: new Date().toISOString(),
        last_verified_at: new Date().toISOString(),
        metadata: { tasks: p.tasks || [], facebook_user_id: me.id },
      };
      const { error: pageError } = await db.from("sm_connections").upsert(pageRow, { onConflict: "workspace_id,platform,external_account_id" });
      if (pageError) throw new Error(`No se pudo guardar la página de Facebook: ${pageError.message}`);
      saved++;

      const ig = p.instagram_business_account;
      if (ig?.id) {
        const encryptedIg = await encryptToken(pageToken, encryptionKey);
        const igRow = {
          workspace_id: stateRow.workspace_id,
          platform: "instagram",
          external_account_id: String(ig.id),
          account_name: ig.username ? `@${ig.username}` : (ig.name || "Instagram profesional"),
          token_secret_ref: `encrypted:sm_connections:${stateRow.workspace_id}:instagram:${ig.id}`,
          encrypted_access_token: encryptedIg,
          token_expires_at: expiresAt,
          scopes: ["instagram_basic", "instagram_content_publish", "pages_show_list"],
          status: "connected",
          connected_at: new Date().toISOString(),
          last_verified_at: new Date().toISOString(),
          metadata: { facebook_page_id: String(p.id), username: ig.username || null },
        };
        const { error: igError } = await db.from("sm_connections").upsert(igRow, { onConflict: "workspace_id,platform,external_account_id" });
        if (igError) throw new Error(`No se pudo guardar la cuenta de Instagram: ${igError.message}`);
        saved++;
      }
    }
    return page("Meta conectado", `Autorización completada. Se guardaron ${saved} conexión(es) en el espacio de trabajo.`, true);
  } catch (error) {
    console.error("META_OAUTH_CALLBACK_ERROR", error instanceof Error ? error.message : "Unknown error");
    return page("No se pudo completar la conexión", error instanceof Error ? error.message : "Error inesperado. Revisa los registros de la función.");
  }
});
