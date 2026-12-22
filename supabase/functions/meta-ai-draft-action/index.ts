import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  try {
    const authorization = req.headers.get("Authorization") || "";
    if (!authorization.startsWith("Bearer ")) return json({ ok: false, error: "AUTH_REQUIRED" }, 401);

    const url = Deno.env.get("SUPABASE_URL") || Deno.env.get("PROJECT_URL") || "";
    const anon = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("PROJECT_PUBLISHABLE_KEY") || "";
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("PROJECT_SERVICE_ROLE_KEY") || "";
    if (!url || !anon || !service) return json({ ok: false, error: "SERVER_CONFIGURATION_ERROR" }, 500);

    const userDb = createClient(url, anon, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } = await userDb.auth.getUser();
    if (authError || !authData?.user) return json({ ok: false, error: "INVALID_SESSION" }, 401);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "").trim().toLowerCase();
    const workspaceId = String(body.workspace_id || "").trim();
    const provider = String(body.provider || "").trim().toLowerCase();
    const accountId = String(body.account_id || "").trim();
    const conversationId = String(body.external_conversation_id || "").trim();
    const draftId = String(body.draft_message_id || "").trim();
    if (action !== "reject") return json({ ok: false, error: "UNSUPPORTED_ACTION" }, 400);
    if (!workspaceId || !accountId || !conversationId || !draftId) return json({ ok: false, error: "MISSING_REQUIRED_FIELDS" }, 400);
    if (!["facebook", "instagram"].includes(provider)) return json({ ok: false, error: "UNSUPPORTED_PROVIDER" }, 400);

    const { data: account, error: accountError } = await userDb.from("crm_integration_accounts")
      .select("id,workspace_id,provider,status")
      .eq("id", accountId).eq("workspace_id", workspaceId).eq("provider", provider)
      .eq("status", "active").maybeSingle();
    if (accountError || !account) return json({ ok: false, error: "WORKSPACE_ACCOUNT_ACCESS_DENIED" }, 403);

    const { data: draft, error: draftError } = await userDb.from("meta_ai_messages")
      .select("id,status,direction,metadata")
      .eq("id", draftId).eq("workspace_id", workspaceId).eq("provider", provider)
      .eq("account_id", accountId).eq("external_conversation_id", conversationId)
      .eq("direction", "outbound").maybeSingle();
    if (draftError || !draft || !["draft", "approved", "failed"].includes(String(draft.status))) {
      return json({ ok: false, error: "DRAFT_ACCESS_DENIED_OR_NOT_PENDING" }, 403);
    }

    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const metadata = { ...(draft.metadata && typeof draft.metadata === "object" ? draft.metadata : {}), rejected_by: authData.user.id, rejected_at: new Date().toISOString() };
    const { error: updateError } = await admin.from("meta_ai_messages").update({ status: "rejected", metadata })
      .eq("id", draftId).eq("workspace_id", workspaceId).eq("provider", provider)
      .eq("account_id", accountId).eq("external_conversation_id", conversationId).eq("direction", "outbound");
    if (updateError) {
      console.error("META_DRAFT_REJECT_FAILED", updateError.code, updateError.message);
      return json({ ok: false, error: "DRAFT_UPDATE_FAILED" }, 500);
    }
    return json({ ok: true, status: "rejected" });
  } catch (error) {
    console.error("META_DRAFT_ACTION_FAILED", error);
    return json({ ok: false, error: "INTERNAL_ERROR" }, 500);
  }
});
