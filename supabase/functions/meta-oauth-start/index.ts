import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Origin": Deno.env.get("NUVORA_APP_ORIGIN") || "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });

const randomHex = (size = 32) =>
  Array.from(crypto.getRandomValues(new Uint8Array(size)))
    .map((b) => b.toString(16).padStart(2, "0")).join("");

const sha256 = async (value: string) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return json({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);

  try {
    const supabaseUrl = Deno.env.get("PROJECT_URL") || Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    const serviceKey = Deno.env.get("PROJECT_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const appId = Deno.env.get("META_APP_ID");
    const redirectUri = Deno.env.get("META_OAUTH_REDIRECT_URI")?.trim();
    if (!supabaseUrl || !anonKey || !serviceKey || !appId || !redirectUri) {
      return json({ ok: false, error: "SERVER_CONFIGURATION_MISSING" }, 500);
    }

    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) return json({ ok: false, error: "AUTH_REQUIRED" }, 401);

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(authHeader.slice(7));
    if (authError || !authData.user) return json({ ok: false, error: "INVALID_SESSION" }, 401);

    const body = await req.json().catch(() => null) as { workspace_id?: string; platform?: string } | null;
    const workspaceId = body?.workspace_id;
    const platform = body?.platform || "instagram";
    if (!workspaceId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId)) {
      return json({ ok: false, error: "WORKSPACE_REQUIRED" }, 400);
    }
    if (!["instagram", "facebook"].includes(platform)) {
      return json({ ok: false, error: "INVALID_PLATFORM" }, 400);
    }

    const provider = platform === "instagram" ? "instagram_unified_login" : "facebook_login";
    const configId = platform === "instagram"
      ? Deno.env.get("META_LOGIN_CONFIG_ID")
      : Deno.env.get("META_FACEBOOK_LOGIN_CONFIG_ID");

    if (!configId) {
      return json({
        ok: false,
        error: platform === "instagram"
          ? "META_LOGIN_CONFIG_ID_MISSING"
          : "META_FACEBOOK_LOGIN_CONFIG_ID_MISSING",
      }, 500);
    }

    const db = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: member, error: memberError } = await db.from("sm_members")
      .select("role")
      .eq("workspace_id", workspaceId)
      .eq("user_id", authData.user.id)
      .maybeSingle();

    if (memberError || !member || !["owner", "admin"].includes(member.role)) {
      return json({ ok: false, error: "WORKSPACE_FORBIDDEN" }, 403);
    }

    const state = randomHex(32);
    const { error: stateError } = await db.from("sm_oauth_states").insert({
      state_hash: await sha256(state),
      workspace_id: workspaceId,
      user_id: authData.user.id,
      provider,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    if (stateError) {
      console.error("META_OAUTH_STATE_CREATE_FAILED", stateError.message);
      return json({ ok: false, error: "STATE_CREATE_FAILED" }, 500);
    }

    const authorize = new URL("https://www.facebook.com/dialog/oauth");
    authorize.searchParams.set("client_id", appId);
    authorize.searchParams.set("config_id", configId);
    authorize.searchParams.set("redirect_uri", redirectUri);
    authorize.searchParams.set("state", state);
    authorize.searchParams.set("response_type", "code");
    authorize.searchParams.set("override_default_response_type", "true");

    console.info("META_OAUTH_START", { platform, provider, workspace_id: workspaceId });
    return json({
      ok: true,
      platform,
      authorization_url: authorize.toString(),
      expires_in: 600,
    });
  } catch (error) {
    console.error("META_OAUTH_START_ERROR", error);
    return json({ ok: false, error: "INTERNAL_ERROR" }, 500);
  }
});
