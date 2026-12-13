
/**
 * NUVORA SOCIAL MEDIA
 * META INSTAGRAM WEBHOOK
 *
 * GET  : Verificación del callback de Meta.
 * POST : Recepción y validación de eventos de Meta.
 *
 * Supabase Edge Function:
 * meta-instagram-webhook
 */

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-hub-signature-256",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function textResponse(
  message: string,
  status = 200,
): Response {
  return new Response(message, {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

function jsonResponse(
  data: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

/**
 * Compara dos cadenas sin revelar sus contenidos.
 */
function safeCompare(
  received: string,
  configured: string,
): boolean {
  if (received.length !== configured.length) {
    return false;
  }

  let difference = 0;

  for (let i = 0; i < received.length; i++) {
    difference |=
      received.charCodeAt(i) ^ configured.charCodeAt(i);
  }

  return difference === 0;
}

/**
 * GET: verificación del webhook de Meta.
 */
function handleVerification(req: Request): Response {
  const configuredToken = Deno.env.get(
    "META_WEBHOOK_VERIFY_TOKEN",
  );

  if (!configuredToken || !configuredToken.trim()) {
    console.error(
      "META_WEBHOOK_VERIFY_TOKEN_NOT_CONFIGURED",
    );

    return textResponse(
      "VERIFY_TOKEN_NOT_CONFIGURED",
      500,
    );
  }

  const url = new URL(req.url);

  const mode = url.searchParams.get("hub.mode");
  const receivedToken = (
    url.searchParams.get("hub.verify_token") ?? ""
  ).trim();
  const challenge = url.searchParams.get("hub.challenge");

  const expectedToken = configuredToken.trim();

  if (mode !== "subscribe") {
    console.error("META_WEBHOOK_INVALID_MODE");

    return textResponse("INVALID_MODE", 403);
  }

  if (!receivedToken || !safeCompare(
    receivedToken,
    expectedToken,
  )) {
    console.error("META_WEBHOOK_TOKEN_MISMATCH", {
      receivedLength: receivedToken.length,
      configuredLength: expectedToken.length,
      secretConfigured: true,
    });

    return textResponse(
      `TOKEN_MISMATCH | received=${receivedToken.length} | configured=${expectedToken.length}`,
      403,
    );
  }

  if (!challenge) {
    console.error("META_WEBHOOK_CHALLENGE_MISSING");

    return textResponse("MISSING_CHALLENGE", 400);
  }

  console.log("META_WEBHOOK_VERIFICATION_SUCCESS");

  return textResponse(challenge, 200);
}

/**
 * Convierte bytes a hexadecimal.
 */
function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Valida la firma HMAC SHA-256 de Meta.
 */
async function verifyMetaSignature(
  body: string,
  signature: string | null,
  appSecret: string,
): Promise<boolean> {
  if (!signature || !signature.startsWith("sha256=")) {
    return false;
  }

  const receivedSignature = signature.slice(7).toLowerCase();

  if (!/^[a-f0-9]{64}$/.test(receivedSignature)) {
    return false;
  }

  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(appSecret),
    {
      name: "HMAC",
      hash: "SHA-256",
    },
    false,
    ["sign"],
  );

  const signatureBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(body),
  );

  const expectedSignature = bytesToHex(
    new Uint8Array(signatureBuffer),
  );

  return safeCompare(
    receivedSignature,
    expectedSignature,
  );
}

/**
 * POST: recepción de notificaciones de Meta.
 */
async function handleWebhookEvent(
  req: Request,
): Promise<Response> {
  const appSecret = Deno.env.get("META_APP_SECRET");

  if (!appSecret || !appSecret.trim()) {
    console.error("META_APP_SECRET_NOT_CONFIGURED");

    return textResponse(
      "APP_SECRET_NOT_CONFIGURED",
      500,
    );
  }

  const body = await req.text();

  if (!body) {
    return textResponse("EMPTY_PAYLOAD", 400);
  }

  const signature = req.headers.get(
    "x-hub-signature-256",
  );

  const signatureValid = await verifyMetaSignature(
    body,
    signature,
    appSecret,
  );

  if (!signatureValid) {
    console.error("META_WEBHOOK_INVALID_SIGNATURE");

    return textResponse("INVALID_SIGNATURE", 401);
  }

  let payload: Record<string, unknown>;

  try {
    const parsed = JSON.parse(body);

    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      return textResponse("INVALID_PAYLOAD", 400);
    }

    payload = parsed as Record<string, unknown>;
  } catch {
    console.error("META_WEBHOOK_INVALID_JSON");

    return textResponse("INVALID_JSON", 400);
  }

  const entries = Array.isArray(payload.entry)
    ? payload.entry
    : [];

  console.log(
    JSON.stringify({
      event: "META_WEBHOOK_RECEIVED",
      object: payload.object ?? null,
      entryCount: entries.length,
      receivedAt: new Date().toISOString(),
    }),
  );

  /**
   * IMPORTANTE:
   * Esta versión valida y recibe los eventos.
   * Todavía no guarda los eventos en tablas
   * ni ejecuta publicaciones automáticas.
   */

  return textResponse("EVENT_RECEIVED", 200);
}

/**
 * CONTROLADOR PRINCIPAL
 */
Deno.serve(async (req: Request): Promise<Response> => {
  try {
    if (req.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: CORS_HEADERS,
      });
    }

    if (req.method === "GET") {
      return handleVerification(req);
    }

    if (req.method === "POST") {
      return await handleWebhookEvent(req);
    }

    return jsonResponse(
      {
        success: false,
        error: "METHOD_NOT_ALLOWED",
      },
      405,
    );
  } catch (error) {
    console.error(
      "META_WEBHOOK_INTERNAL_ERROR",
      error instanceof Error
        ? error.message
        : "Unknown error",
    );

    return jsonResponse(
      {
        success: false,
        error: "INTERNAL_SERVER_ERROR",
      },
      500,
    );
  }
});
