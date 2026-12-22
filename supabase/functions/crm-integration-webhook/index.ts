import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("PROJECT_URL") || "";
const SERVICE_ROLE_KEY = Deno.env.get("PROJECT_SERVICE_ROLE_KEY") || "";
const APP_SECRET = Deno.env.get("META_APP_SECRET") || "";
const VERIFY_TOKEN = Deno.env.get("META_WEBHOOK_VERIFY_TOKEN") || Deno.env.get("WHATSAPP_WEBHOOK_VERIFY_TOKEN") || "";
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((v) => v.toString(16).padStart(2, "0")).join("");
}

async function verifySignature(raw: string, header: string) {
  if (!APP_SECRET || !header.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(APP_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  const expected = Array.from(new Uint8Array(signature)).map((v) => v.toString(16).padStart(2, "0")).join("");
  return safeEqual(expected, header.slice(7).toLowerCase());
}

function accountFor(object: string, entry: any, change: any) {
  if (object === "whatsapp_business_account") {
    return { provider: "whatsapp_cloud", externalId: String(change?.value?.metadata?.phone_number_id || "") };
  }
  if (object === "page") return { provider: "facebook", externalId: String(entry?.id || "") };
  if (object === "instagram") return { provider: "instagram", externalId: String(entry?.id || "") };
  return { provider: "", externalId: "" };
}

function eventLabel(object: string, change: any) {
  const field = String(change?.field || "update");
  const value = change?.value || {};
  if (Array.isArray(value.messages) && value.messages.length) return object + "." + field + ".messages";
  if (Array.isArray(value.statuses) && value.statuses.length) return object + "." + field + ".statuses";
  return object + "." + field;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });

  if (req.method === "GET") {
    const url = new URL(req.url);
    const mode = url.searchParams.get("hub.mode") || url.searchParams.get("hub_mode");
    const token = url.searchParams.get("hub.verify_token") || url.searchParams.get("hub_verify_token");
    const challenge = url.searchParams.get("hub.challenge") || url.searchParams.get("hub_challenge");
    if (!VERIFY_TOKEN) return json({ ok: false, code: "WEBHOOK_VERIFY_TOKEN_NOT_CONFIGURED" }, 503);
    if (mode === "subscribe" && token && safeEqual(token, VERIFY_TOKEN)) {
      return new Response(challenge || "", { status: 200, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
    }
    return json({ ok: false, code: "WEBHOOK_VERIFICATION_FAILED" }, 403);
  }

  if (req.method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) return json({ ok: false, code: "SERVER_CONFIG_MISSING" }, 503);
  if (!APP_SECRET) return json({ ok: false, code: "META_APP_SECRET_NOT_CONFIGURED" }, 503);

  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json({ ok: false, code: "PAYLOAD_TOO_LARGE" }, 413);
  if (!(await verifySignature(raw, req.headers.get("x-hub-signature-256") || ""))) {
    return json({ ok: false, code: "INVALID_META_SIGNATURE" }, 401);
  }

  let body: any;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }
  const object = String(body?.object || "");
  if (!["whatsapp_business_account", "page", "instagram"].includes(object)) {
    return json({ ok: true, ignored: true, reason: "UNSUPPORTED_OBJECT" });
  }

  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  let accepted = 0, duplicates = 0, unmatched = 0, rejected = 0;
  const results: any[] = [];

  for (const entry of Array.isArray(body.entry) ? body.entry : []) {
    const changes = Array.isArray(entry?.changes) ? [...entry.changes] : [];
    // Facebook Messenger e Instagram Messaging entregan DMs en entry.messaging[].
    // Normalizamos ambos formatos al contrato interno que consume el worker.
    if ((object === "instagram" || object === "page") && Array.isArray(entry?.messaging)) {
      for (const item of entry.messaging) {
        const message = item?.message;
        const senderId = String(item?.sender?.id || "");
        const recipientId = String(item?.recipient?.id || entry?.id || "");
        if (!message || !senderId || !recipientId || message.is_echo === true) continue;
        changes.push({
          field: "messages",
          value: {
            messages: [{
              id: String(message.mid || message.id || ""),
              from: senderId,
              to: recipientId,
              timestamp: item?.timestamp || null,
              type: message.text ? "text" : (message.attachments?.[0]?.type || "unknown"),
              text: message.text ? { body: String(message.text) } : undefined,
              is_echo: message.is_echo === true,
              attachments: Array.isArray(message.attachments) ? message.attachments : [],
            }],
          },
        });
      }
    }
    for (const change of changes) {
      const account = accountFor(object, entry, change);
      if (!account.provider || !account.externalId) { unmatched++; continue; }

      const { data: accountRows, error: accountError } = await db
        .from("crm_integration_accounts")
        .select("id,workspace_id,provider,external_account_id,status,connection_id")
        .eq("provider", account.provider)
        .eq("external_account_id", account.externalId)
        .eq("status", "active");

      if (accountError) {
        console.error("INTEGRATION_WEBHOOK_ACCOUNT_LOOKUP_FAILED", {
          provider: account.provider, code: accountError.code || null,
        });
        return json({ ok: false, code: "ACCOUNT_LOOKUP_FAILED" }, 500);
      }
      if (!accountRows?.length) {
        unmatched++;
        console.warn("INTEGRATION_WEBHOOK_ACCOUNT_UNMATCHED", {
          provider: account.provider, external_account_id: account.externalId,
        });
        continue;
      }

      const normalized = JSON.stringify({
        object, entry_id: String(entry?.id || ""), change,
      });
      const digest = await sha256(normalized);
      for (const accountRow of accountRows) {
        const result = await db.rpc("crm_integration_ingest_event", {
          p_workspace_id: accountRow.workspace_id,
          p_provider: account.provider,
          p_external_account_id: account.externalId,
          p_event_type: eventLabel(object, change),
          p_external_event_id: "meta:" + digest,
          p_idempotency_key: "meta:" + digest,
          p_payload: {
            object,
            entry_id: String(entry?.id || ""),
            change,
            received_at: new Date().toISOString(),
          },
        });

        if (result.error) {
          rejected++;
          console.error("INTEGRATION_WEBHOOK_INGEST_FAILED", {
            provider: account.provider, workspace_id: accountRow.workspace_id,
            code: result.error.code || null, message: result.error.message,
          });
          results.push({ provider: account.provider, ok: false, code: result.error.code || "INGEST_FAILED" });
          continue;
        }

        if (result.data?.duplicate) duplicates++;
        else accepted++;
        results.push({
          provider: account.provider,
          workspace_id: accountRow.workspace_id,
          accepted: !result.data?.duplicate,
          duplicate: !!result.data?.duplicate,
          event_id: result.data?.event_id || null,
        });
      }
    }
  }

  return json({
    ok: rejected === 0,
    accepted,
    duplicates,
    unmatched,
    rejected,
    results: results.slice(0, 50),
  }, rejected ? 207 : 200);
});
