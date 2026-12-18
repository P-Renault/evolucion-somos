import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("NUVORA_APP_ORIGIN") || "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const randomHex = (length: number) => {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);

  const supabaseUrl = Deno.env.get("PROJECT_URL") || Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("PROJECT_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const appId = Deno.env.get("META_APP_ID");
  const defaultRedirectUri = `${(supabaseUrl || "").replace(/\/+$/, "")}/functions/v1/meta-facebook-oauth-callback`;
  const redirectUri = (Deno.env.get("META_FACEBOOK_OAUTH_REDIRECT_URI") || defaultRedirectUri).trim().replace(/\/+$/, "");
  if (!supabaseUrl || !anon || !service || !appId || !redirectUri) {
    return json({ ok: false, code: "SERVER_CONFIG_MISSING", message: "Falta configuración interna de Supabase o META_APP_ID." }, 500);
  }

  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return json({ ok: false, code: "AUTH_REQUIRED" }, 401);
  const auth = createClient(supabaseUrl, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await auth.auth.getUser(authHeader.slice(7));
  if (authError || !authData.user) return json({ ok: false, code: "INVALID_SESSION" }, 401);

  const body = await req.json().catch(() => ({}));
  const workspaceId = body?.workspace_id;
  if (typeof workspaceId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId)) {
    return json({ ok: false, code: "WORKSPACE_REQUIRED" }, 400);
  }

  const db = createClient(supabaseUrl, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: member } = await db.from("sm_members").select("role")
    .eq("workspace_id", workspaceId).eq("user_id", authData.user.id).maybeSingle();
  if (!member) return json({ ok: false, code: "WORKSPACE_FORBIDDEN" }, 403);
  if (!["owner", "admin"].includes(member.role)) return json({ ok: false, code: "ADMIN_ROLE_REQUIRED" }, 403);

  const state = randomHex(32);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
  const stateHash = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const { error: stateError } = await db.from("sm_oauth_states").insert({
    state_hash: stateHash, workspace_id: workspaceId, user_id: authData.user.id,
    provider: "facebook_login", expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  });
  if (stateError) return json({ ok: false, code: "STATE_CREATE_FAILED", message: "No se pudo crear el estado OAuth." }, 500);

  const authorize = new URL("https://www.facebook.com/dialog/oauth");
  authorize.searchParams.set("client_id", appId);
  authorize.searchParams.set("redirect_uri", redirectUri);
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", [
    "public_profile", "pages_show_list", "pages_read_engagement", "pages_manage_posts",
  ].join(","));
  authorize.searchParams.set("auth_type", "rerequest");
  console.info("FB_OAUTH_START_READY", {
    redirect_uri: redirectUri,
    redirect_source: Deno.env.get("META_FACEBOOK_OAUTH_REDIRECT_URI") ? "secret" : "supabase_default",
    app_id_suffix: appId.slice(-4),
  });
  return json({ ok: true, authorization_url: authorize.toString(), redirect_uri: redirectUri, expires_in: 600 });
});
