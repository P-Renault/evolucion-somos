/**
 * SOMOS SOFTWARE / NUVORA SOCIAL
 * Meta Instagram Webhook
 *
 * GET  : Meta webhook verification (hub.mode, hub.verify_token, hub.challenge)
 * POST : Meta webhook notifications, authenticated with X-Hub-Signature-256.
 *
 * Required Supabase secrets:
 *   META_WEBHOOK_VERIFY_TOKEN  (a private random string created by you)
 *   META_APP_SECRET            (Meta App Secret; used only for POST signatures)
 *
 * IMPORTANT:
 *   META_WEBHOOK_VERIFY_TOKEN is NOT the Meta access token (EAA...).
 */

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "content-type, x-hub-signature-256, x-hub-signature",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function textResponse(body: string, status = 200) {
  return new Response(body, {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function isValidMetaSignature(
  rawBody: string,
  signatureHeader: string | null,
  appSecret: string,
): Promise<boolean> {
  if (!signatureHeader?.startsWith("sha256=")) return false;

  const received = signatureHeader.slice("sha256=".length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(received)) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const digest = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(rawBody),
  );

  const expected = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) {
    mismatch |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  }
  return mismatch === 0;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  const url = new URL(req.url);

  // Meta's verification handshake is a GET request. Do not require
  // META_APP_SECRET or a Supabase user JWT for this handshake.
  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const receivedToken = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    const expectedToken = Deno.env.get("META_WEBHOOK_VERIFY_TOKEN")?.trim() ?? "";

    if (!expectedToken) {
      console.error("META_WEBHOOK_VERIFY_TOKEN is missing in Supabase Secrets.");
      return textResponse("Webhook verification is not configured.", 500);
    }

    if (mode !== "subscribe") {
      console.warn("Webhook verification rejected: invalid or missing hub.mode.");
      return textResponse("Invalid hub.mode.", 400);
    }

    if (receivedToken === null || receivedToken !== expectedToken) {
      console.warn("Webhook verification rejected: verify token mismatch.");
      return textResponse("Invalid verify token.", 403);
    }

    if (challenge === null || challenge.length === 0) {
      console.warn("Webhook verification rejected: missing hub.challenge.");
      return textResponse("Missing hub.challenge.", 400);
    }

    console.log("Meta Instagram webhook verification successful.");
    return textResponse(challenge, 200);
  }

  // Meta sends webhook notifications as POST requests.
  if (req.method === "POST") {
    const appSecret = Deno.env.get("META_APP_SECRET")?.trim() ?? "";
    if (!appSecret) {
      console.error("META_APP_SECRET is missing in Supabase Secrets.");
      return jsonResponse({ ok: false, error: "Webhook signature validation is not configured." }, 500);
    }

    const rawBody = await req.text();
    const signature = req.headers.get("x-hub-signature-256");

    let valid = false;
    try {
      valid = await isValidMetaSignature(rawBody, signature, appSecret);
    } catch (error) {
      console.error("Unable to validate Meta webhook signature:", error);
      return jsonResponse({ ok: false, error: "Signature validation failed." }, 500);
    }

    if (!valid) {
      console.warn("Meta webhook POST rejected: invalid signature.");
      return jsonResponse({ ok: false, error: "Invalid signature." }, 401);
    }

    let payload: unknown;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON payload." }, 400);
    }

    // Acknowledge only after signature verification. Event persistence and
    // processing will be added in the next integration stage.
    console.log("Verified Meta Instagram webhook notification received.");
    console.log("Webhook object:", (payload as Record<string, unknown>)?.object ?? "unknown");

    return textResponse("EVENT_RECEIVED", 200);
  }

  return textResponse("Method not allowed.", 405);
});
