import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  try {
    const authorization = req.headers.get("Authorization") || "";
    if (!authorization.startsWith("Bearer ")) return reply({ ok: false, error: "AUTH_REQUIRED" }, 401);
    const url = Deno.env.get("PROJECT_URL") || Deno.env.get("SUPABASE_URL") || "";
    const anon = Deno.env.get("PROJECT_PUBLISHABLE_KEY") || Deno.env.get("SUPABASE_ANON_KEY") || "";
    const service = Deno.env.get("PROJECT_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!url || !anon || !service) {
      console.error("META_AGENT_SETTINGS_CONFIG_MISSING", { project_url: !!url, publishable_key: !!anon, service_role_key: !!service });
      return reply({ ok: false, error: "SERVER_CONFIGURATION_ERROR", detail: "Faltan PROJECT_URL, PROJECT_PUBLISHABLE_KEY o PROJECT_SERVICE_ROLE_KEY en los secretos de la función." }, 500);
    }

    const userDb = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: auth, error: authError } = await userDb.auth.getUser();
    if (authError || !auth?.user) return reply({ ok: false, error: "INVALID_SESSION" }, 401);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "").toLowerCase();
    const workspaceId = String(body.workspace_id || "").trim();
    const provider = String(body.provider || "").toLowerCase();
    const accountId = String(body.account_id || "").trim();
    const agentCode = String(body.agent_code || "commercial").trim();
    if (!workspaceId || !accountId || !["facebook", "instagram"].includes(provider) || !["load", "save"].includes(action)) {
      return reply({ ok: false, error: "INVALID_REQUEST" }, 400);
    }

    // The caller must be able to see this active account under normal workspace RLS.
    const { data: account, error: accountError } = await userDb.from("crm_integration_accounts")
      .select("id,workspace_id,provider,status")
      .eq("id", accountId).eq("workspace_id", workspaceId).eq("provider", provider).eq("status", "active").maybeSingle();
    if (accountError || !account) {
      console.error("META_AGENT_SETTINGS_ACCOUNT_DENIED", { code: accountError?.code, message: accountError?.message, account_id: accountId, provider });
      return reply({ ok: false, error: "WORKSPACE_ACCOUNT_ACCESS_DENIED", detail: accountError?.message || "La sesión no puede acceder a la cuenta activa de este canal." }, 403);
    }

    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    if (action === "load") {
      const { data, error } = await admin.from("meta_agent_reply_settings")
        .select("personality,tone,response_length,emoji_style,instructions,knowledge,auto_enabled,require_approval")
        .eq("workspace_id", workspaceId).eq("provider", provider).eq("agent_code", agentCode).maybeSingle();
      if (error) { console.error("META_AGENT_SETTINGS_LOAD_DB_ERROR", error); return reply({ ok: false, error: "SETTINGS_LOAD_FAILED", detail: error.message }, 500); }
      return reply({ ok: true, settings: data || { auto_enabled: false, require_approval: true } });
    }

    const autoEnabled = body.auto_enabled === true;
    const payload = {
      workspace_id: workspaceId, provider, agent_code: agentCode,
      personality: String(body.personality || "professional").slice(0, 80),
      tone: String(body.tone || "warm").slice(0, 80),
      response_length: String(body.response_length || "balanced").slice(0, 80),
      emoji_style: String(body.emoji_style || "moderate").slice(0, 80),
      instructions: String(body.instructions || "").slice(0, 12000),
      knowledge: String(body.knowledge || "").slice(0, 20000),
      auto_enabled: autoEnabled, require_approval: !autoEnabled,
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await admin.from("meta_agent_reply_settings").upsert(payload, { onConflict: "workspace_id,provider,agent_code" })
      .select("personality,tone,response_length,emoji_style,instructions,knowledge,auto_enabled,require_approval").single();
    if (error) { console.error("META_AGENT_SETTINGS_SAVE_DB_ERROR", error); return reply({ ok: false, error: "SETTINGS_SAVE_FAILED", detail: error.message, code: error.code }, 500); }
    return reply({ ok: true, settings: data });
  } catch (error) {
    console.error("META_AGENT_SETTINGS_FAILED", error);
    return reply({ ok: false, error: "META_AGENT_SETTINGS_FAILED", detail: error instanceof Error ? error.message : "UNKNOWN_ERROR" }, 500);
  }
});
