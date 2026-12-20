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
    if (request.method === "GET" && url.pathname === "/v1/agents") {
      const workspaceId = url.searchParams.get("workspace_id") || "";
      if (!isUuid(workspaceId)) return withCors(jsonError("INVALID_INPUT", "workspace_id debe ser UUID.", 400), origin);
      const authorization = await authenticateAndAuthorize(request, env, workspaceId);
      if ("response" in authorization) return withCors(authorization.response, origin);
      const config = await loadWorkspaceAgentAccess(request, env, workspaceId);
      if (!config) return withCors(jsonError("AGENT_CONFIG_UNAVAILABLE", "No fue posible validar la configuración de agentes de esta empresa.", 503), origin);
      return withCors(Response.json({ agents: publicAgentCatalog(usableAgentIds(config)) }), origin);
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
