import type { Env, InternalChatInput } from "../types";

type MemoryRow = {
  id: string;
  memory_type: string;
  scope: string;
  content: string;
  source_conversation_id: string | null;
  confidence: number;
  status: string;
  created_at: string;
};

async function rpc<T>(env: Env, jwt: string, name: string, body: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: env.PROJECT_PUBLISHABLE_KEY,
      Authorization: `Bearer ${jwt}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`MEMORY_RPC_${name.toUpperCase()}_${response.status}: ${detail.slice(0, 300)}`);
  }
  return await response.json() as T;
}

export async function retrieveMemory(
  env: Env,
  jwt: string,
  input: InternalChatInput,
  query: string
): Promise<MemoryRow[]> {
  const [profile, memories] = await Promise.all([
    rpc<Array<{ content: string; updated_at: string }>>(env, jwt, "nuvora_ai_company_context_get", {
      p_workspace_id: input.workspace_id
    }),
    rpc<MemoryRow[]>(env, jwt, "nuvora_ai_memory_search", {
      p_workspace_id: input.workspace_id,
      p_query: query.slice(0, 2000),
      p_limit: 8
    })
  ]);
  const companyProfile: MemoryRow[] = profile?.[0]?.content ? [{
    id: "company-profile",
    memory_type: "company_profile",
    scope: "company",
    content: profile[0].content,
    source_conversation_id: null,
    confidence: 1,
    status: "active",
    created_at: profile[0].updated_at
  }] : [];
  return [...companyProfile, ...memories];
}

export async function storeConversationMemory(
  env: Env,
  jwt: string,
  input: InternalChatInput,
  content: string,
  memoryType: string,
  scope: "company" | "user",
  confidence = 0.85
): Promise<void> {
  await rpc(env, jwt, "nuvora_ai_memory_upsert", {
    p_workspace_id: input.workspace_id,
    p_agent_code: input.agent_id || "coordinator",
    p_memory_type: memoryType,
    p_scope: scope,
    p_content: content.slice(0, 4000),
    p_source_conversation_id: input.conversation_id || null,
    p_confidence: confidence
  });
}

export async function extractAndStoreMemories(
  env: Env,
  jwt: string,
  input: InternalChatInput,
  userMessage: string,
  assistantMessage: string
): Promise<void> {
  // Only persist explicit, durable facts or decisions. Ordinary questions and
  // transient conversation are intentionally not copied into long-term memory.
  const patterns: Array<{ re: RegExp; type: string; scope: "company" | "user" }> = [
    { re: /(?:mi empresa se llama|la empresa se llama|nuestra empresa es)\s+(.{2,180})/i, type: "company_fact", scope: "company" },
    { re: /(?:recuerda|guarda|ten presente)\s+(?:que\s+)?(.{8,500})/i, type: "explicit_memory", scope: "company" },
    { re: /(?:hemos decidido|decidimos|la decisión es|queda definido que)\s+(.{8,500})/i, type: "decision", scope: "company" },
    { re: /(?:mi preferencia es|prefiero que|a partir de ahora)\s+(.{8,400})/i, type: "user_preference", scope: "user" }
  ];
  for (const { re, type, scope } of patterns) {
    const match = userMessage.match(re);
    if (match?.[1]) {
      await storeConversationMemory(env, jwt, input, match[1].trim(), type, scope, 0.95);
    }
  }
  // Explicit company/project facts in a confirmed assistant response can be
  // added later through a reviewed memory-management workflow, not inferred here.
  void assistantMessage;
}
