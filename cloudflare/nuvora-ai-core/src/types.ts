export interface Env {
  NUVORA_AGENT: DurableObjectNamespace;
  AI: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  SUPABASE_URL: string;
  PROJECT_PUBLISHABLE_KEY: string;
  AI_MODEL?: string;
  ENVIRONMENT?: string;
  NUVORA_WORKER_SECRET?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export interface VerifiedUser {
  id: string;
  email?: string;
}

export interface ChatInput {
  workspace_id: string;
  agent_id?: string;
  autonomy_mode?: "read_only" | "prepare_only" | "supervised";
  conversation_id?: string;
  message: string;
  channel_context?: string;
}

export interface InternalChatInput extends ChatInput {
  user_id: string;
  access_token: string;
  enabled_agent_ids?: string[];
  module_read_permissions?: Record<string, string[]>;
  module_context?: { module: string; data: unknown; retrieved_at: string } | null;
}
