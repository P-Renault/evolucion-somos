import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("NUVORA_APP_ORIGIN") || "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const randomHex = (bytes = 32) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)))
  .map((b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const appId = Deno.env.get("META_APP_ID");
  const redirectUri = Deno.env.get("META_OAUTH_REDIRECT_URI")?.trim().replace(/\/+$/, "");
  const configId = Deno.env.get("META_LOGIN_CONFIG_ID")?.trim();
  if (!supabaseUrl || !anon || !service || !appId || !redirectUri || !configId) {
    console.error("IG_OAUTH_CONFIG_MISSING", {
      supabase_url: !!supabaseUrl, anon_key: !!anon, service_key: !!service,
      app_id: !!appId, redirect_uri: !!redirectUri, config_id: !!configId,
    });
    return json({ ok: false, code: "SERVER_CONFIG_MISSING" }, 500);
  }
  // Meta App ID y Unified Login Configuration ID son identificadores numéricos.
  // Fallar aquí evita enviar a Meta una URL inválida que luego aparece como "URL blocked".
  if (!/^\d+$/.test(appId.trim()) || !/^\d+$/.test(configId)) {
    console.error("IG_OAUTH_CONFIG_INVALID", {
      app_id_numeric: /^\d+$/.test(appId.trim()),
      config_id_numeric: /^\d+$/.test(configId),
    });
    return json({ ok: false, code: "META_APP_OR_CONFIG_ID_INVALID" }, 500);
  }
  let parsedRedirect: URL;
  try {
    parsedRedirect = new URL(redirectUri);
    if (parsedRedirect.protocol !== "https:" || parsedRedirect.username || parsedRedirect.password || parsedRedirect.search || parsedRedirect.hash) {
      throw new Error("invalid redirect URI shape");
    }
  } catch {
    console.error("IG_OAUTH_REDIRECT_URI_INVALID", { redirect_uri: redirectUri });
    return json({ ok: false, code: "META_REDIRECT_URI_INVALID" }, 500);
  }

  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return json({ ok: false, code: "AUTH_REQUIRED" }, 401);
  const auth = createClient(supabaseUrl, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await auth.auth.getUser(authHeader.slice(7));
  if (authError || !authData.user) return json({ ok: false, code: "INVALID_SESSION" }, 401);

  let body: { workspace_id?: string };
  try { body = await req.json(); } catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }
  const workspaceId = body.workspace_id;
  if (!workspaceId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId)) {
    return json({ ok: false, code: "WORKSPACE_REQUIRED" }, 400);
  }

  const db = createClient(supabaseUrl, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: member, error: memberError } = await db.from("sm_members")
    .select("role").eq("workspace_id", workspaceId).eq("user_id", authData.user.id).maybeSingle();
  if (memberError || !member) return json({ ok: false, code: "WORKSPACE_FORBIDDEN" }, 403);
  if (!["owner", "admin"].includes(member.role)) return json({ ok: false, code: "ADMIN_ROLE_REQUIRED" }, 403);

  console.info("IG_OAUTH_START", {
    user_id: authData.user.id,
    workspace_id: workspaceId,
    app_id: appId.trim(),
    config_id: configId,
    redirect_uri: redirectUri,
  });

  const state = randomHex(32);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
  const stateHash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const { error: stateError } = await db.from("sm_oauth_states").insert({
    state_hash: stateHash,
    workspace_id: workspaceId,
    user_id: authData.user.id,
    provider: "instagram_unified_login",
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  });
  if (stateError) {
    console.error("IG_UNIFIED_STATE_CREATE_FAILED", stateError.message);
    return json({ ok: false, code: "STATE_CREATE_FAILED" }, 500);
  }

  // URL exacta del flujo Unified Login que Meta muestra en el panel de configuración.
  const authorize = new URL("https://www.facebook.com/dialog/oauth");
  authorize.searchParams.set("client_id", appId);
  authorize.searchParams.set("config_id", configId);
  authorize.searchParams.set("redirect_uri", redirectUri);
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("override_default_response_type", "true");
  const diagnostics = {
    authorization_endpoint: `${authorize.origin}${authorize.pathname}`,
    app_id: appId.trim(),
    config_id: configId,
    redirect_uri: redirectUri,
    response_type: authorize.searchParams.get("response_type"),
    override_default_response_type: authorize.searchParams.get("override_default_response_type"),
  };
  console.info("IG_OAUTH_AUTHORIZATION_URL_CREATED", diagnostics);
  return json({
    ok: true,
    authorization_url: authorize.toString(),
    redirect_uri: authorize.searchParams.get("redirect_uri"),
    authorization_diagnostics: diagnostics,
    expires_in: 600,
  });
});
