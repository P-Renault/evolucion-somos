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

type WorkspaceAgentConfig = {
  agents?: Array<{ agent_code?: string; enabled?: boolean; can_use?: boolean }>;
  workspace_id?: string;
  company_id?: string;
};

async function loadWorkspaceAgentAccess(request: Request, env: Env, workspaceId: string): Promise<WorkspaceAgentConfig | null> {
  const authorization = request.headers.get("authorization") || "";
  if (!/^Bearer\s+.+$/i.test(authorization)) return null;
  try {
    const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/nuvora_ai_admin_get_config`, {
      method: "POST",
      headers: {
        apikey: env.PROJECT_PUBLISHABLE_KEY,
        Authorization: authorization,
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
    // Endpoint interno exclusivo para Edge Functions confiables (p. ej. whatsapp-webhook).
    // No se expone a sesiones de navegador: exige el secreto compartido del backend.
    if (request.method === "POST" && url.pathname === "/v1/internal/chat") {
      const suppliedSecret = request.headers.get("x-nuvora-worker-secret") || "";
      if (!env.NUVORA_WORKER_SECRET || suppliedSecret !== env.NUVORA_WORKER_SECRET) {
        return withCors(jsonError("UNAUTHORIZED_INTERNAL", "Servicio interno no autorizado.", 401), origin);
      }
      let body: Record<string, unknown>;
      try { body = await request.json() as Record<string, unknown>; }
      catch { return withCors(jsonError("INVALID_JSON", "El cuerpo JSON no es válido.", 400), origin); }
      const workspaceId = typeof body.workspace_id === "string" ? body.workspace_id : "";
      const userId = typeof body.user_id === "string" ? body.user_id : "";
      const message = typeof body.message === "string" ? body.message.trim() : "";
      const agentId = typeof body.agent_id === "string" ? body.agent_id.toLowerCase() : "coordinator";
      if (!isUuid(workspaceId) || !isUuid(userId) || !message || message.length > 8000) {
        return withCors(jsonError("INVALID_INPUT", "workspace_id y user_id deben ser UUID y message debe contener entre 1 y 8000 caracteres.", 400), origin);
      }
      if (!getAgent(agentId)) return withCors(jsonError("AGENT_NOT_AVAILABLE", "El agente solicitado no está registrado.", 404), origin);
      const durableId = env.NUVORA_AGENT.idFromName(`${workspaceId}:coordinator`);
      const stub = env.NUVORA_AGENT.get(durableId);
      const internal: InternalChatInput = { workspace_id: workspaceId, user_id: userId, access_token: "", agent_id: agentId, message };
      const result = await stub.fetch("https://nuvora-agent/chat", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(internal)
      });
      return withCors(result, origin);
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
        if (typeof agent_code !== "string" || typeof action_code !== "string" || typeof title !== "string" || typeof description !== "string"
          || title.length < 3 || title.length > 180 || description.length < 1 || description.length > 4000
          || !/^[a-z][a-z0-9_.-]{1,79}$/.test(action_code) || JSON.stringify(preview ?? {}).length > 16000) {
          return withCors(jsonError("INVALID_INPUT", "Datos de propuesta inválidos o demasiado extensos.", 400), origin);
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
      conversation_id: input.conversation_id,
      message: input.message,
      user_id: authorization.user.id,
      access_token: (request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "")
    };
    const agentResponse = await stub.fetch("https://nuvora-agent/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(internal)
    });
    return withCors(agentResponse, origin);
  }
} satisfies ExportedHandler<Env>;
