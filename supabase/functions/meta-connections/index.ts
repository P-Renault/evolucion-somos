import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("NUVORA_APP_ORIGIN") || "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "GET" && req.method !== "POST") {
    return json({ ok: false, code: "METHOD_NOT_ALLOWED", message: "Usa GET o POST para consultar las conexiones." }, 405);
  }

  const supabaseUrl = Deno.env.get("PROJECT_URL") || Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const service = Deno.env.get("PROJECT_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anon || !service) {
    console.error("IG_CONNECTIONS_SERVER_CONFIG_MISSING", { has_url: !!supabaseUrl, has_anon: !!anon, has_service: !!service });
    return json({ ok: false, code: "SERVER_CONFIG_MISSING", message: "La función no tiene toda la configuración interna de Supabase." }, 500);
  }

  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return json({ ok: false, code: "AUTH_REQUIRED", message: "La sesión del CRM no llegó a la función." }, 401);
  const auth = createClient(supabaseUrl, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authData, error: authError } = await auth.auth.getUser(authHeader.slice(7));
  if (authError || !authData.user) {
    console.error("IG_CONNECTIONS_INVALID_SESSION", authError?.message || "user_not_found");
    return json({ ok: false, code: "INVALID_SESSION", message: "La sesión expiró. Vuelve a iniciar sesión en NUVORA." }, 401);
  }

  let workspaceId = new URL(req.url).searchParams.get("workspace_id");
  if (req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    if (body && typeof body.workspace_id === "string") workspaceId = body.workspace_id;
  }
  if (!workspaceId) return json({ ok: false, code: "WORKSPACE_REQUIRED", message: "No se recibió el workspace_id del CRM." }, 400);

  const db = createClient(supabaseUrl, service, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: member, error: memberError } = await db.from("sm_members").select("id")
    .eq("workspace_id", workspaceId).eq("user_id", authData.user.id).maybeSingle();
  if (memberError) {
    console.error("IG_CONNECTIONS_MEMBERSHIP_QUERY_FAILED", memberError.message);
    return json({ ok: false, code: "MEMBERSHIP_QUERY_FAILED", message: "No fue posible validar el acceso al workspace." }, 500);
  }
  if (!member) return json({ ok: false, code: "WORKSPACE_FORBIDDEN", message: "Tu usuario no pertenece a este workspace." }, 403);

  const { data, error } = await db.from("sm_connections")
    .select("id,workspace_id,platform,external_account_id,account_name,scopes,status,connected_at,last_verified_at,token_expires_at,metadata,last_error")
    .eq("workspace_id", workspaceId).in("platform", ["facebook", "instagram"])
    .order("platform").order("account_name");
  if (error) {
    console.error("META_CONNECTIONS_QUERY_FAILED", error.message);
    return json({ ok: false, code: "CONNECTIONS_QUERY_FAILED", message: "No fue posible leer las conexiones de Meta." }, 500);
  }
  console.info("META_CONNECTIONS_QUERY_OK", { user_id: authData.user.id, workspace_id: workspaceId, count: data?.length || 0 });
  return json({ ok: true, connections: data || [] });
});
