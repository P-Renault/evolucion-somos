import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

/**
 * NUVORA — Instagram Unified Login
 * Edge Function: meta-oauth-start
 *
 * This function ONLY starts OAuth. The callback is handled by
 * /functions/v1/meta-oauth-callback.
 */

const PROVIDER = "instagram_unified_login";
const STATE_TTL_SECONDS = 600;

function corsHeaders(req: Request): HeadersInit {
  const origin = req.headers.get("origin");
  return {
    "Access-Control-Allow-Origin": origin || "*",
    "Access-Control-Allow-Headers":
      "authorization, apikey, x-client-info, content-type, x-supabase-api-version",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  };
}

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders(req),
  });
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function createState(): string {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return bytesToHex(new Uint8Array(digest));
}

function getEnv(...names: string[]): string | undefined {
  for (const name of names) {
    const value = Deno.env.get(name)?.trim();
    if (value) return value;
  }
  return undefined;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }

  if (req.method !== "POST") {
    return json(req, { ok: false, error: "METHOD_NOT_ALLOWED" }, 405);
  }

  try {
    const supabaseUrl = getEnv("PROJECT_URL", "SUPABASE_URL");
    const anonKey = getEnv("SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEY");
    const serviceRoleKey = getEnv(
      "PROJECT_SERVICE_ROLE_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
    );
    const appId = getEnv("META_APP_ID");
    const configId = getEnv("META_LOGIN_CONFIG_ID");
    const redirectUri = getEnv("META_OAUTH_REDIRECT_URI") ??
      (supabaseUrl
        ? `${supabaseUrl.replace(/\/+$/, "")}/functions/v1/meta-oauth-callback`
        : undefined);

    const missing = [
      ["PROJECT_URL / SUPABASE_URL", supabaseUrl],
      ["SUPABASE_ANON_KEY / SUPABASE_PUBLISHABLE_KEY", anonKey],
      ["PROJECT_SERVICE_ROLE_KEY / SUPABASE_SERVICE_ROLE_KEY", serviceRoleKey],
      ["META_APP_ID", appId],
      ["META_LOGIN_CONFIG_ID", configId],
      ["META_OAUTH_REDIRECT_URI", redirectUri],
    ].filter(([, value]) => !value).map(([name]) => name);

    if (missing.length) {
      console.error("IG_OAUTH_START_CONFIG_MISSING", { missing });
      return json(req, {
        ok: false,
        error: "OAUTH_CONFIGURATION_INCOMPLETE",
        missing,
      }, 500);
    }

    // Validate the caller's Supabase session.
    const authHeader = req.headers.get("Authorization") ?? "";
    const bearer = authHeader.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!bearer) {
      return json(req, { ok: false, error: "AUTH_REQUIRED" }, 401);
    }

    const authClient = createClient(supabaseUrl!, anonKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${bearer}` } },
    });

    const { data: authData, error: authError } =
      await authClient.auth.getUser(bearer);

    if (authError || !authData.user) {
      console.warn("IG_OAUTH_START_INVALID_SESSION", {
        message: authError?.message ?? "No authenticated user",
      });
      return json(req, { ok: false, error: "INVALID_SESSION" }, 401);
    }

    const body = await req.json().catch(() => ({})) as {
      workspace_id?: string;
      workspaceId?: string;
    };
    const workspaceId = String(body.workspace_id ?? body.workspaceId ?? "").trim();

    if (!workspaceId) {
      return json(req, { ok: false, error: "WORKSPACE_REQUIRED" }, 400);
    }

    const db = createClient(supabaseUrl!, serviceRoleKey!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Verify that the authenticated user belongs to the requested workspace.
    const { data: membership, error: membershipError } = await db
      .from("sm_members")
      .select("workspace_id,user_id")
      .eq("workspace_id", workspaceId)
      .eq("user_id", authData.user.id)
      .maybeSingle();

    if (membershipError) {
      console.error("IG_OAUTH_START_MEMBERSHIP_ERROR", {
        code: membershipError.code,
        message: membershipError.message,
      });
      return json(req, { ok: false, error: "MEMBERSHIP_LOOKUP_FAILED" }, 500);
    }

    if (!membership) {
      return json(req, { ok: false, error: "WORKSPACE_FORBIDDEN" }, 403);
    }

    const state = createState();
    const stateHash = await sha256Hex(state);
    const expiresAt = new Date(Date.now() + STATE_TTL_SECONDS * 1000).toISOString();

    const { error: stateError } = await db.from("sm_oauth_states").insert({
      state_hash: stateHash,
      workspace_id: workspaceId,
      user_id: authData.user.id,
      provider: PROVIDER,
      expires_at: expiresAt,
    });

    if (stateError) {
      console.error("IG_OAUTH_STATE_CREATE_FAILED", {
        code: stateError.code,
        message: stateError.message,
        details: stateError.details,
      });
      return json(req, { ok: false, error: "STATE_CREATE_FAILED" }, 500);
    }

    // Keep the same Meta Login for Business config-based flow expected by
    // the existing callback: code + state are returned to meta-oauth-callback.
    const authorizationUrl = new URL("https://www.facebook.com/dialog/oauth");
    authorizationUrl.searchParams.set("client_id", appId!);
    authorizationUrl.searchParams.set("config_id", configId!);
    authorizationUrl.searchParams.set("redirect_uri", redirectUri!);
    authorizationUrl.searchParams.set("state", state);
    authorizationUrl.searchParams.set("response_type", "code");
    authorizationUrl.searchParams.set("override_default_response_type", "true");

    console.info("IG_OAUTH_START_CREATED", {
      user_id: authData.user.id,
      workspace_id: workspaceId,
      provider: PROVIDER,
      redirect_uri: redirectUri,
      state_expires_at: expiresAt,
    });

    const url = authorizationUrl.toString();
    return json(req, {
      ok: true,
      authorization_url: url,
      url,
      state_expires_in: STATE_TTL_SECONDS,
    });
  } catch (error) {
    console.error("IG_OAUTH_START_UNHANDLED", {
      message: error instanceof Error ? error.message : "Unknown error",
      name: error instanceof Error ? error.name : "UnknownError",
    });
    return json(req, { ok: false, error: "INTERNAL_ERROR" }, 500);
  }
});
