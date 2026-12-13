import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("NUVORA_APP_ORIGIN") || "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });
const randomHex = (bytes = 32) => Array.from(crypto.getRandomValues(new Uint8Array(bytes))).map((b) => b.toString(16).padStart(2, "0")).join("");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const appId = Deno.env.get("META_APP_ID");
  const redirectUri = Deno.env.get("META_OAUTH_REDIRECT_URI");
  const configId = Deno.env.get("META_LOGIN_CONFIG_ID");
  const version = Deno.env.get("META_GRAPH_VERSION") || "v27.0";
  if (!url || !anon || !service || !appId || !redirectUri || !configId) return json({ ok: false, code: "SERVER_CONFIG_MISSING", missing: [!url && "SUPABASE_URL", !anon && "SUPABASE_ANON_KEY", !service && "SUPABASE_SERVICE_ROLE_KEY", !appId && "META_APP_ID", !redirectUri && "META_OAUTH_REDIRECT_URI", !configId && "META_LOGIN_CONFIG_ID"].filter(Boolean) }, 500);

  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return json({ ok: false, code: "AUTH_REQUIRED" }, 401);
  const auth = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: userResult, error: userError } = await auth.auth.getUser(authHeader.slice(7));
  if (userError || !userResult.user) return json({ ok: false, code: "INVALID_SESSION" }, 401);

  let body: { workspace_id?: string };
  try { body = await req.json(); } catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }
  const workspaceId = body.workspace_id;
  if (!workspaceId || !/^[0-9a-f-]{36}$/i.test(workspaceId)) return json({ ok: false, code: "WORKSPACE_REQUIRED" }, 400);

  const db = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: member, error: memberError } = await db.from("sm_members").select("role").eq("workspace_id", workspaceId).eq("user_id", userResult.user.id).maybeSingle();
  if (memberError || !member) return json({ ok: false, code: "WORKSPACE_FORBIDDEN" }, 403);
  if (!["owner", "admin"].includes(member.role)) return json({ ok: false, code: "ADMIN_ROLE_REQUIRED" }, 403);

  const state = randomHex(32);
  const stateHash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(state));
  const stateHashHex = Array.from(new Uint8Array(stateHash)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const { error: insertError } = await db.from("sm_oauth_states").insert({
    state_hash: stateHashHex,
    workspace_id: workspaceId,
    user_id: userResult.user.id,
    provider: "facebook_login",
    expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  });
  if (insertError) return json({ ok: false, code: "STATE_CREATE_FAILED", message: insertError.message }, 500);

  // Meta Unified Login / Facebook Login for Business:
  // use the saved configuration ID instead of requesting scopes directly.
  const authorize = new URL(`https://www.facebook.com/${version}/dialog/oauth`);
  authorize.searchParams.set("client_id", appId);
  authorize.searchParams.set("redirect_uri", redirectUri);
  authorize.searchParams.set("state", state);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("config_id", configId);
  authorize.searchParams.set("override_default_response_type", "true");
  return json({ ok: true, authorization_url: authorize.toString(), expires_in: 600 });
});
