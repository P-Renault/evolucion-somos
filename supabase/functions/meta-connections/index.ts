import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("NUVORA_APP_ORIGIN") || "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "GET") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anon || !service) return json({ ok: false, code: "SERVER_CONFIG_MISSING" }, 500);
  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return json({ ok: false, code: "AUTH_REQUIRED" }, 401);
  const auth = createClient(supabaseUrl, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await auth.auth.getUser(authHeader.slice(7));
  if (authError || !authData.user) return json({ ok: false, code: "INVALID_SESSION" }, 401);
  const workspaceId = new URL(req.url).searchParams.get("workspace_id");
  if (!workspaceId) return json({ ok: false, code: "WORKSPACE_REQUIRED" }, 400);
  const db = createClient(supabaseUrl, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: member } = await db.from("sm_members").select("id")
    .eq("workspace_id", workspaceId).eq("user_id", authData.user.id).maybeSingle();
  if (!member) return json({ ok: false, code: "WORKSPACE_FORBIDDEN" }, 403);
  const { data, error } = await db.from("sm_connections")
    .select("id,workspace_id,platform,external_account_id,account_name,scopes,status,connected_at,last_verified_at,token_expires_at,metadata,last_error")
    .eq("workspace_id", workspaceId).eq("platform", "instagram")
    .order("account_name");
  if (error) {
    console.error("IG_CONNECTIONS_QUERY_FAILED", error.message);
    return json({ ok: false, code: "CONNECTIONS_QUERY_FAILED" }, 500);
  }
  return json({ ok: true, connections: data || [] });
});
