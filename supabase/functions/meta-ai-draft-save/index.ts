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

    const userDb = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await userDb.auth.getUser();
    if (authError || !authData?.user) return json({ ok: false, error: "INVALID_SESSION" }, 401);

    const body = await req.json().catch(() => ({}));
    const workspaceId = String(body.workspace_id || "").trim();
    const provider = String(body.provider || "").trim().toLowerCase();
    const accountId = String(body.account_id || "").trim();
    const conversationId = String(body.external_conversation_id || "").trim();
    const inboundId = String(body.inbound_message_id || "").trim();
    const messageText = String(body.message_text || "").trim();
    const agentCode = String(body.agent_code || "commercial").trim();
    if (!workspaceId || !accountId || !conversationId || !inboundId || !messageText) return json({ ok: false, error: "MISSING_REQUIRED_FIELDS" }, 400);
    if (!["facebook", "instagram"].includes(provider)) return json({ ok: false, error: "UNSUPPORTED_PROVIDER" }, 400);
    if (messageText.length > 8000) return json({ ok: false, error: "MESSAGE_TOO_LONG" }, 400);

    // La sesión del usuario debe poder ver la cuenta y el mensaje entrante bajo RLS.
    const { data: visibleAccount, error: accountError } = await userDb.from("crm_integration_accounts")
      .select("id,workspace_id,connection_id,provider,status")
      .eq("id", accountId).eq("workspace_id", workspaceId).eq("provider", provider).eq("status", "active").maybeSingle();
    if (accountError || !visibleAccount) return json({ ok: false, error: "WORKSPACE_ACCOUNT_ACCESS_DENIED" }, 403);

    const { data: inbound, error: inboundError } = await userDb.from("meta_ai_messages")
      .select("id,workspace_id,company_id,account_id,connection_id,provider,external_conversation_id,sender_id,recipient_id,direction")
      .eq("id", inboundId).eq("workspace_id", workspaceId).eq("provider", provider)
      .eq("external_conversation_id", conversationId).eq("direction", "inbound").maybeSingle();
    if (inboundError || !inbound || inbound.account_id !== accountId) return json({ ok: false, error: "INBOUND_MESSAGE_ACCESS_DENIED" }, 403);

    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const externalMessageId = `draft:${inbound.id}:${crypto.randomUUID()}`;
    const { data: inserted, error: insertError } = await admin.from("meta_ai_messages").insert({
      workspace_id: workspaceId,
      company_id: inbound.company_id,
      account_id: accountId,
      connection_id: inbound.connection_id || visibleAccount.connection_id,
      provider,
      external_conversation_id: conversationId,
      external_message_id: externalMessageId,
      direction: "outbound",
      sender_id: inbound.recipient_id,
      recipient_id: inbound.sender_id,
      message_text: messageText,
      status: "draft",
      ai_conversation_id: body.ai_conversation_id || null,
      metadata: { source: "manual_ai_draft", inbound_message_id: inbound.id, agent_code: agentCode, created_by: authData.user.id },
    }).select("id,status,created_at").single();
    if (insertError) {
      console.error("META_AI_DRAFT_INSERT_FAILED", insertError.code, insertError.message);
      return json({ ok: false, error: "DRAFT_PERSIST_FAILED", detail: insertError.message }, 500);
    }
    return json({ ok: true, draft: inserted });
  } catch (error) {
    console.error("META_AI_DRAFT_SAVE_FAILED", error);
    return json({ ok: false, error: error instanceof Error ? error.message : "UNKNOWN_ERROR" }, 500);
  }
});
