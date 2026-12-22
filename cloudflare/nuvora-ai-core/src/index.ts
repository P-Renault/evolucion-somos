import { authenticateAndAuthorize, isUuid, jsonError } from "./services/supabase-auth";
import { NuvoraCoordinatorAgent } from "./agents/coordinator";
import { getAgent, publicAgentCatalog } from "./agents/registry";
import type { ChatInput, Env, InternalChatInput } from "./types";

export { NuvoraCoordinatorAgent };

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://somossoftware.net",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Vary": "Origin"
};
const ALLOWED_ORIGINS = new Set(["https://somossoftware.net", "http://localhost:8787", "http://127.0.0.1:8787"]);

type AutonomyMode = "read_only" | "prepare_only" | "supervised";

type WorkspaceAgentConfig = {
  agents?: Array<{
    agent_code?: string;
    enabled?: boolean;
    can_use?: boolean;
    autonomy_mode?: AutonomyMode | string;
    allowed_tools?: string[];
  }>;
  workspace_id?: string;
  company_id?: string;
};

async function loadWorkspaceAgentAccess(request: Request, env: Env, workspaceId: string, service = false): Promise<WorkspaceAgentConfig | null> {
  const authorization = request.headers.get("authorization") || "";
  if (!service && !/^Bearer\s+.+$/i.test(authorization)) return null;
  if (service && !env.SUPABASE_SERVICE_ROLE_KEY) return null;
  try {
    const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${service ? "nuvora_ai_worker_get_config" : "nuvora_ai_admin_get_config"}`, {
      method: "POST",
      headers: {
        apikey: service ? env.SUPABASE_SERVICE_ROLE_KEY! : env.PROJECT_PUBLISHABLE_KEY,
        Authorization: service ? `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY!}` : authorization,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ p_workspace_id: workspaceId })
    });
    if (!response.ok) return null;
    const config = await response.json() as WorkspaceAgentConfig;
    if (config.workspace_id !== workspaceId || !Array.isArray(config.agents)) return null;
    return config;
  } catch {
    return null;
  }
}

function usableAgentIds(config: WorkspaceAgentConfig): Set<string> {
  return new Set((config.agents || [])
    .filter(agent => agent.enabled === true && agent.can_use === true && typeof agent.agent_code === "string")
    .map(agent => agent.agent_code as string));
}

function getAgentConfig(config: WorkspaceAgentConfig, agentCode: string) {
  return (config.agents || []).find(agent => agent.agent_code === agentCode);
}

function canPrepareActions(agentConfig: ReturnType<typeof getAgentConfig>): boolean {
  // Fail closed: a missing or unknown autonomy value never grants proposal access.
  if (!agentConfig || agentConfig.enabled !== true || agentConfig.can_use !== true) return false;
  return agentConfig.autonomy_mode === "prepare_only" || agentConfig.autonomy_mode === "supervised";
}

function requiredToolForAction(actionCode: string): string | null {
  if (actionCode.startsWith("crm.")) return "crm.write";
  if (actionCode.startsWith("whatsapp.")) return "whatsapp.send";
  if (actionCode.startsWith("email.")) return "email.send";
  if (actionCode.startsWith("finance.")) return "finance.approve";
  if (actionCode.startsWith("admin.")) return "admin.manage";
  return null;
}

function withCors(response: Response, origin?: string | null): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(corsHeaders)) headers.set(key, value);
  if (origin && ALLOWED_ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("origin");
    if (request.method === "OPTIONS") {
      if (origin && !ALLOWED_ORIGINS.has(origin)) return jsonError("ORIGIN_NOT_ALLOWED", "Origen no autorizado.", 403);
      return withCors(new Response(null, { status: 204 }), origin);
    }
    if (origin && !ALLOWED_ORIGINS.has(origin)) return jsonError("ORIGIN_NOT_ALLOWED", "Origen no autorizado.", 403);

    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health") {
      return withCors(Response.json({ service: "nuvora-ai-core", status: "ok", version: "0.2.0" }), origin);
    }
    // Private server-to-server entrypoint. It never accepts browser origins or user sessions.
    if (request.method === "POST" && url.pathname === "/v1/internal/chat") {
      if (!env.NUVORA_WORKER_SECRET || !env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonError("WORKER_NOT_CONFIGURED", "La autenticación interna no está configurada.", 503);
      }
      const supplied = request.headers.get("x-nuvora-worker-secret") || "";
      const expectedBytes = new TextEncoder().encode(env.NUVORA_WORKER_SECRET);
      const suppliedBytes = new TextEncoder().encode(supplied);
      let mismatch = expectedBytes.length ^ suppliedBytes.length;
      const max = Math.max(expectedBytes.length, suppliedBytes.length);
      for (let i = 0; i < max; i++) mismatch |= (expectedBytes[i] || 0) ^ (suppliedBytes[i] || 0);
      if (mismatch !== 0) return jsonError("WORKER_UNAUTHORIZED", "Credencial interna no válida.", 401);
      let input: ChatInput;
      try { input = await request.json() as ChatInput; }
      catch { return jsonError("INVALID_JSON", "El cuerpo JSON no es válido.", 400); }
      if (!isUuid(input.workspace_id) || typeof input.message !== "string" || !input.message.trim() || input.message.length > 8000) {
        return jsonError("INVALID_INPUT", "workspace_id o message inválido.", 400);
      }
      const agentId = (input.agent_id || "coordinator").toLowerCase();
      if (!getAgent(agentId)) return jsonError("AGENT_NOT_AVAILABLE", "El agente solicitado no está registrado.", 404);
      const config = await loadWorkspaceAgentAccess(request, env, input.workspace_id, true);
      if (!config) return jsonError("AGENT_CONFIG_UNAVAILABLE", "No fue posible validar la configuración de agentes.", 503);
      if (!usableAgentIds(config).has(agentId)) return jsonError("AGENT_NOT_ENABLED", "El agente no está habilitado para esta empresa.", 403);
      const durableId = env.NUVORA_AGENT.idFromName(`${input.workspace_id}:coordinator`);
      const stub = env.NUVORA_AGENT.get(durableId);
      return await stub.fetch("https://nuvora-agent/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspace_id: input.workspace_id, agent_id: agentId, autonomy_mode: "read_only",
          conversation_id: input.conversation_id, message: input.message,
          channel_context: typeof input.channel_context === "string" ? input.channel_context.slice(0, 18000) : undefined,
          user_id: `worker:${input.workspace_id}`, access_token: "", enabled_agent_ids: [...usableAgentIds(config)],
          module_read_permissions: Object.fromEntries((config.agents || []).map(item => [item.agent_code || "", item.allowed_tools || []]))
        } satisfies InternalChatInput)
      });
    }

    if (request.method === "GET" && url.pathname === "/v1/agents") {
      const workspaceId = url.searchParams.get("workspace_id") || "";
      if (!isUuid(workspaceId)) return withCors(jsonError("INVALID_INPUT", "workspace_id debe ser UUID.", 400), origin);
      const authorization = await authenticateAndAuthorize(request, env, workspaceId);
      if ("response" in authorization) return withCors(authorization.response, origin);
      const config = await loadWorkspaceAgentAccess(request, env, workspaceId);
      if (!config) return withCors(jsonError("AGENT_CONFIG_UNAVAILABLE", "No fue posible validar la configuración de agentes de esta empresa.", 503), origin);
      return withCors(Response.json({ agents: publicAgentCatalog(usableAgentIds(config)) }), origin);
    }
    // Action proposals are prepared and reviewed here; this phase never executes CRM writes.
    if (url.pathname === "/v1/action-proposals" || /^\/v1\/action-proposals\/[0-9a-f-]+\/decision$/i.test(url.pathname)) {
      const workspaceId = url.searchParams.get("workspace_id") || "";
      if (!isUuid(workspaceId)) return withCors(jsonError("INVALID_INPUT", "workspace_id debe ser UUID.", 400), origin);
      const authorization = await authenticateAndAuthorize(request, env, workspaceId);
      if ("response" in authorization) return withCors(authorization.response, origin);
      const bearer = request.headers.get("authorization") || "";
      const config = await loadWorkspaceAgentAccess(request, env, workspaceId);
      if (!config) return withCors(jsonError("AGENT_CONFIG_UNAVAILABLE", "No fue posible validar la configuración de autonomía de esta empresa.", 503), origin);
      let rpcName: string;
      let rpcArgs: Record<string, unknown>;
      if (request.method === "GET" && url.pathname === "/v1/action-proposals") {
        rpcName = "nuvora_ai_action_proposal_list";
        rpcArgs = { p_workspace_id: workspaceId, p_status: url.searchParams.get("status") || null };
      } else if (request.method === "POST" && url.pathname === "/v1/action-proposals") {
        let body: Record<string, unknown>;
        try { body = await request.json() as Record<string, unknown>; }
        catch { return withCors(jsonError("INVALID_JSON", "El cuerpo JSON no es válido.", 400), origin); }
        const { agent_code, action_code, title, description, preview } = body;
        const agentConfig = typeof agent_code === "string" ? getAgentConfig(config, agent_code) : undefined;
        if (!canPrepareActions(agentConfig)) {
          return withCors(jsonError("AUTONOMY_MODE_BLOCKED", "Este agente no tiene habilitada la preparación de acciones. Configura «Preparar acciones · requiere aprobación» y habilita el agente.", 403), origin);
        }
        if (typeof agent_code !== "string" || typeof action_code !== "string" || typeof title !== "string" || typeof description !== "string"
          || title.length < 3 || title.length > 180 || description.length < 1 || description.length > 4000
          || !/^[a-z][a-z0-9_.-]{1,79}$/.test(action_code) || JSON.stringify(preview ?? {}).length > 16000) {
          return withCors(jsonError("INVALID_INPUT", "Datos de propuesta inválidos o demasiado extensos.", 400), origin);
        }
        const requiredTool = requiredToolForAction(action_code);
        const allowedTools = Array.isArray(agentConfig?.allowed_tools) ? agentConfig.allowed_tools : [];
        if (!requiredTool || !allowedTools.includes(requiredTool)) {
          return withCors(jsonError("AGENT_TOOL_NOT_ALLOWED", "El agente no tiene autorizada la herramienta necesaria para esta acción.", 403), origin);
        }
        rpcName = "nuvora_ai_action_proposal_create";
        rpcArgs = { p_workspace_id: workspaceId, p_agent_code: agent_code, p_action_code: action_code, p_title: title, p_description: description, p_preview: preview ?? {} };
      } else {
        const match = url.pathname.match(/^\/v1\/action-proposals\/([0-9a-f-]+)\/decision$/i);
        if (request.method !== "POST" || !match || !isUuid(match[1])) return withCors(jsonError("NOT_FOUND", "Ruta no encontrada.", 404), origin);
        let body: Record<string, unknown>;
        try { body = await request.json() as Record<string, unknown>; }
        catch { return withCors(jsonError("INVALID_JSON", "El cuerpo JSON no es válido.", 400), origin); }
        if (body.decision !== "approve" && body.decision !== "reject") return withCors(jsonError("INVALID_INPUT", "decision debe ser approve o reject.", 400), origin);
        rpcName = "nuvora_ai_action_proposal_decide";
        rpcArgs = { p_workspace_id: workspaceId, p_proposal_id: match[1], p_decision: body.decision, p_note: typeof body.note === "string" ? body.note.slice(0,1000) : null };
      }
      try {
        const rpc = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${rpcName}`, {
          method: "POST", headers: { apikey: env.PROJECT_PUBLISHABLE_KEY, Authorization: bearer, "Content-Type": "application/json" }, body: JSON.stringify(rpcArgs)
        });
        const payload = await rpc.json().catch(() => ({}));
        if (!rpc.ok) return withCors(Response.json({ error: { code: "ACTION_PROPOSAL_REJECTED", message: (payload as any)?.message || (payload as any)?.details || "No se pudo procesar la propuesta." } }, { status: rpc.status }), origin);
        return withCors(Response.json(payload), origin);
      } catch {
        return withCors(jsonError("ACTION_PROPOSAL_UNAVAILABLE", "No fue posible contactar el servicio de propuestas.", 503), origin);
      }
    }

    if ((request.method === "GET" && (url.pathname === "/v1/conversations" || /^\/v1\/conversations\/[0-9a-f-]+\/messages$/i.test(url.pathname)))
      || (request.method === "POST" && /^\/v1\/conversations\/[0-9a-f-]+\/hide$/i.test(url.pathname))) {
      const workspaceId = url.searchParams.get("workspace_id") || "";
      if (!isUuid(workspaceId)) return withCors(jsonError("INVALID_INPUT", "workspace_id debe ser UUID.", 400), origin);
      const authorization = await authenticateAndAuthorize(request, env, workspaceId);
      if ("response" in authorization) return withCors(authorization.response, origin);
      const durableId = env.NUVORA_AGENT.idFromName(`${workspaceId}:coordinator`);
      const stub = env.NUVORA_AGENT.get(durableId);
      const internalUrl = new URL(request.url);
      internalUrl.pathname = url.pathname.replace("/v1", "");
      internalUrl.searchParams.set("user_id", authorization.user.id);
      const result = await stub.fetch(internalUrl.toString(), { method: request.method });
      return withCors(result, origin);
    }
    if (request.method !== "POST" || url.pathname !== "/v1/chat") {
      return withCors(jsonError("NOT_FOUND", "Ruta no encontrada.", 404), origin);
    }

    let input: ChatInput;
    try {
      input = await request.json() as ChatInput;
    } catch {
      return withCors(jsonError("INVALID_JSON", "El cuerpo JSON no es válido.", 400), origin);
    }
    if (!isUuid(input.workspace_id) || !input.message || typeof input.message !== "string" || input.message.trim().length === 0 || input.message.length > 8000) {
      return withCors(jsonError("INVALID_INPUT", "workspace_id debe ser UUID y message debe contener entre 1 y 8000 caracteres.", 400), origin);
    }
    if (input.conversation_id && !isUuid(input.conversation_id)) {
      return withCors(jsonError("INVALID_CONVERSATION_ID", "conversation_id debe ser UUID.", 400), origin);
    }

    const authorization = await authenticateAndAuthorize(request, env, input.workspace_id);
    if ("response" in authorization) return withCors(authorization.response, origin);

    const agentId = (input.agent_id || "coordinator").toLowerCase();
    const agent = getAgent(agentId);
    if (!agent) return withCors(jsonError("AGENT_NOT_AVAILABLE", "El agente solicitado no está registrado.", 404), origin);
    const config = await loadWorkspaceAgentAccess(request, env, input.workspace_id);
    if (!config) return withCors(jsonError("AGENT_CONFIG_UNAVAILABLE", "No fue posible validar la configuración de agentes de esta empresa.", 503), origin);
    if (!usableAgentIds(config).has(agentId)) {
      return withCors(jsonError("AGENT_NOT_ENABLED", "El agente no está habilitado o no tienes permiso para utilizarlo en esta empresa.", 403), origin);
    }
    const durableName = `${input.workspace_id}:coordinator`;
    const durableId = env.NUVORA_AGENT.idFromName(durableName);
    const stub = env.NUVORA_AGENT.get(durableId);
    const internal: InternalChatInput = {
      workspace_id: input.workspace_id,
      agent_id: agentId,
      autonomy_mode: getAgentConfig(config, agentId)?.autonomy_mode === "supervised" ? "supervised" : getAgentConfig(config, agentId)?.autonomy_mode === "prepare_only" ? "prepare_only" : "read_only",
      conversation_id: input.conversation_id,
      message: input.message,
      user_id: authorization.user.id,
      access_token: (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, ""),
      enabled_agent_ids: [...usableAgentIds(config)],
      module_read_permissions: Object.fromEntries((config.agents || []).map(item => [item.agent_code || "", item.allowed_tools || []]))
    };
    const agentResponse = await stub.fetch("https://nuvora-agent/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(internal)
    });
    return withCors(agentResponse, origin);
  }
} satisfies ExportedHandler<Env>;
