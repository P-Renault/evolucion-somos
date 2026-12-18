import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function corsHeaders(req: Request) {
  const origin = req.headers.get("origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type, x-supabase-api-version",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: corsHeaders(req) });
const hex = (b: Uint8Array) => Array.from(b).map(x => x.toString(16).padStart(2, "0")).join("");
const randomState = () => hex(crypto.getRandomValues(new Uint8Array(32)));
async function sha256(s: string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
  if (req.method !== "POST") return json(req, { ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  try {
    const supabaseUrl = Deno.env.get("PROJECT_URL") || Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const serviceKey = Deno.env.get("PROJECT_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const appId = Deno.env.get("META_APP_ID");
    const configId = Deno.env.get("META_LOGIN_CONFIG_ID");
    const redirectUri = (Deno.env.get("META_OAUTH_REDIRECT_URI") ||
      (supabaseUrl ? `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/meta-oauth-callback` : "")).trim();
    if (!supabaseUrl || !anonKey || !serviceKey || !appId || !configId || !redirectUri)
      return json(req, { ok: false, error: "OAUTH_CONFIGURATION_INCOMPLETE" }, 500);

    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) return json(req, { ok: false, error: "AUTH_REQUIRED" }, 401);
    const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(authHeader.slice(7));
    if (authError || !authData.user) return json(req, { ok: false, error: "INVALID_SESSION" }, 401);

    const body = await req.json().catch(() => ({})) as { workspace_id?: string };
    const workspaceId = String(body.workspace_id || "").trim();
    if (!workspaceId) return json(req, { ok: false, error: "WORKSPACE_REQUIRED" }, 400);

    const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: member, error: memberError } = await db.from("sm_members")
      .select("workspace_id,user_id").eq("workspace_id", workspaceId)
      .eq("user_id", authData.user.id).maybeSingle();
    if (memberError) {
      console.error("IG_OAUTH_START_MEMBER_LOOKUP_ERROR", memberError.message);
      return json(req, { ok: false, error: "MEMBERSHIP_LOOKUP_FAILED" }, 500);
    }
    if (!member) return json(req, { ok: false, error: "WORKSPACE_FORBIDDEN" }, 403);

    const state = randomState();
    const { error: stateError } = await db.from("sm_oauth_states").insert({
      state_hash: await sha256(state), workspace_id: workspaceId, user_id: authData.user.id,
      provider: "instagram_unified_login", expires_at: new Date(Date.now() + 600000).toISOString(),
    });
    if (stateError) {
      console.error("IG_OAUTH_STATE_CREATE_FAILED", stateError.message);
      return json(req, { ok: false, error: "STATE_CREATE_FAILED" }, 500);
    }

    const authUrl = new URL("https://www.facebook.com/dialog/oauth");
    authUrl.searchParams.set("client_id", appId);
    authUrl.searchParams.set("config_id", configId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("override_default_response_type", "true");
    console.info("IG_OAUTH_AUTHORIZATION_URL_CREATED", {
      host: authUrl.hostname, path: authUrl.pathname,
      redirect_uri: redirectUri, provider: "instagram_unified_login",
    });
    return json(req, { ok: true, authorization_url: authUrl.toString(), url: authUrl.toString(), expires_in: 600 });
  } catch (e) {
    console.error("IG_OAUTH_START_ERROR", e instanceof Error ? e.message : "unknown");
    return json(req, { ok: false, error: "INTERNAL_ERROR" }, 500);
  }
});
