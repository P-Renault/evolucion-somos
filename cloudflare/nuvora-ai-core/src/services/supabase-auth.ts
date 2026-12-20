import type { Env, VerifiedUser } from "../types";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export async function authenticateAndAuthorize(
  request: Request,
  env: Env,
  workspaceId: string
): Promise<{ user: VerifiedUser } | { response: Response }> {
  const authorization = request.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    return {
      response: jsonError(
        "AUTH_REQUIRED",
        "Se requiere una sesión válida.",
        401
      )
    };
  }

  // The publishable key is supplied as a Worker secret using the
  // PROJECT_PUBLISHABLE_KEY name. Never use a service-role key here.
  if (!env.PROJECT_PUBLISHABLE_KEY) {
    return {
      response: jsonError(
        "SERVER_NOT_CONFIGURED",
        "Falta configurar PROJECT_PUBLISHABLE_KEY.",
        503
      )
    };
  }

  const headers = {
    apikey: env.PROJECT_PUBLISHABLE_KEY,
    Authorization: `Bearer ${match[1]}`,
    "Content-Type": "application/json"
  };

  let userResponse: Response;
  try {
    userResponse = await fetch(`${env.SUPABASE_URL}/auth/v1/user`, {
      method: "GET",
      headers
    });
  } catch {
    return {
      response: jsonError(
        "AUTH_PROVIDER_UNAVAILABLE",
        "No fue posible validar la sesión.",
        502
      )
    };
  }

  if (!userResponse.ok) {
    return {
      response: jsonError(
        "INVALID_SESSION",
        "La sesión no es válida o ha expirado.",
        401
      )
    };
  }

  let user: VerifiedUser;
  try {
    user = await userResponse.json() as VerifiedUser;
  } catch {
    return {
      response: jsonError(
        "INVALID_SESSION",
        "Supabase devolvió una respuesta de identidad no válida.",
        401
      )
    };
  }

  if (!user?.id || !isUuid(user.id)) {
    return {
      response: jsonError(
        "INVALID_SESSION",
        "Supabase no devolvió una identidad válida.",
        401
      )
    };
  }

  // Workspace membership is resolved using the authenticated user's JWT
  // and the existing SECURITY DEFINER RPC. No service-role key is used.
  let workspaceResponse: Response;
  try {
    workspaceResponse = await fetch(
      `${env.SUPABASE_URL}/rest/v1/rpc/crm_list_my_workspaces`,
      {
        method: "POST",
        headers,
        body: "{}"
      }
    );
  } catch {
    return {
      response: jsonError(
        "WORKSPACE_CHECK_UNAVAILABLE",
        "No fue posible validar la empresa activa.",
        502
      )
    };
  }

  if (!workspaceResponse.ok) {
    return {
      response: jsonError(
        "WORKSPACE_CHECK_FAILED",
        "No fue posible verificar los permisos de empresa.",
        403
      )
    };
  }

  let workspaces: Array<{ workspace_id?: string }>;
  try {
    workspaces = await workspaceResponse.json() as Array<{ workspace_id?: string }>;
  } catch {
    return {
      response: jsonError(
        "WORKSPACE_CHECK_FAILED",
        "Supabase devolvió una respuesta de permisos no válida.",
        403
      )
    };
  }

  if (
    !Array.isArray(workspaces) ||
    !workspaces.some(row => row?.workspace_id === workspaceId)
  ) {
    return {
      response: jsonError(
        "WORKSPACE_FORBIDDEN",
        "El usuario no pertenece a esta empresa.",
        403
      )
    };
  }

  return { user };
}

export function jsonError(
  code: string,
  message: string,
  status: number
): Response {
  return Response.json(
    { error: { code, message } },
    { status }
  );
}
