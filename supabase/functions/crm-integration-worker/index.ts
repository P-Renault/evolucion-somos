import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  if (req.method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);

  const authHeader = req.headers.get("Authorization") || "";
  const bearer = authHeader.slice(0, 7).toLowerCase() === "bearer " ? authHeader.slice(7).trim() : "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceRoleKey || !bearer) return json({ ok: false, code: "SERVER_CONFIG_MISSING" }, 503);

  const db = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const expected = Deno.env.get("NUVORA_WORKER_SECRET") || Deno.env.get("INTEGRATION_WORKER_SECRET") || "";
  let authorized = Boolean(expected && safeEqual(expected, bearer));
  if (!authorized) {
    const { data: vaultAuthorized, error: authError } = await db.rpc("crm_integration_worker_authorize", { p_candidate: bearer });
    if (authError) {
      console.error("CRM_INTEGRATION_WORKER_AUTH_CHECK_FAILED", { code: authError.code || null });
      return json({ ok: false, code: "WORKER_AUTH_CHECK_FAILED" }, 503);
    }
    authorized = vaultAuthorized === true;
  }
  if (!authorized) return json({ ok: false, code: "UNAUTHORIZED_WORKER" }, 401);

  const workerId = "nuvora-integration-worker-v1";
  const { data: jobs, error: claimError } = await db.rpc("crm_integration_claim_jobs", { p_limit: 10, p_worker_id: workerId });
  if (claimError) {
    console.error("CRM_INTEGRATION_CLAIM_FAILED", { code: claimError.code || null, message: claimError.message });
    return json({ ok: false, code: "QUEUE_CLAIM_FAILED" }, 500);
  }

  const results: any[] = [];
  for (const job of jobs || []) {
    try {
      if (job.job_type !== "webhook.process") {
        const finish = await db.rpc("crm_integration_finish_job", {
          p_job_id: job.id, p_worker_id: workerId, p_outcome: "failed",
          p_result: { stage: "dispatch", reason: "unsupported_job_type" },
          p_error_code: "UNSUPPORTED_JOB_TYPE", p_error_message: "El tipo de trabajo no tiene un manejador registrado.",
        });
        if (finish.error) throw new Error(finish.error.message);
        results.push({ job_id: job.id, status: finish.data?.status || "failed" });
        continue;
      }
      if (!job.event_id) throw new Error("JOB_EVENT_ID_MISSING");
      const { data: event, error: eventError } = await db.from("crm_integration_events")
        .select("id,workspace_id,connection_id,account_id,provider,event_type,direction,status,payload")
        .eq("id", job.event_id).eq("workspace_id", job.workspace_id).maybeSingle();
      if (eventError) throw new Error("EVENT_LOOKUP_FAILED: " + eventError.message);
      if (!event) throw new Error("EVENT_NOT_FOUND_IN_WORKSPACE");
      if (event.direction !== "inbound") throw new Error("EVENT_DIRECTION_NOT_SUPPORTED");

      const { data: account, error: accountError } = await db.from("crm_integration_accounts")
        .select("id,workspace_id,connection_id,provider,external_account_id,status")
        .eq("id", event.account_id).eq("workspace_id", job.workspace_id)
        .eq("provider", event.provider).eq("status", "active").maybeSingle();
      if (accountError) throw new Error("ACCOUNT_VALIDATION_FAILED: " + accountError.message);
      if (!account) throw new Error("ACCOUNT_NOT_ACTIVE_IN_WORKSPACE");

      const { data: connection, error: connectionError } = await db.from("crm_integration_connections")
        .select("id,workspace_id,provider,status")
        .eq("id", event.connection_id).eq("workspace_id", job.workspace_id)
        .eq("provider", event.provider).eq("status", "connected").maybeSingle();
      if (connectionError) throw new Error("CONNECTION_VALIDATION_FAILED: " + connectionError.message);
      if (!connection) throw new Error("CONNECTION_NOT_ACTIVE_IN_WORKSPACE");
      if (account.connection_id !== connection.id) throw new Error("ACCOUNT_CONNECTION_MISMATCH");

      let dispatchResult: any;
      if (event.provider === "whatsapp_cloud") {
        const { data, error } = await db.rpc("crm_integration_process_whatsapp_event", { p_event_id: event.id });
        if (error) throw new Error("WHATSAPP_DISPATCH_FAILED: " + error.message);
        dispatchResult = data;
      } else if (event.provider === "facebook" || event.provider === "instagram") {
        const payload = event.payload || {};
        const change = payload.change || {};
        const value = change.value || {};
        const objectId = String(value.id || value.comment_id || value.media_id || value.message_id || payload.entry_id || "") || null;
        const rawTimestamp = value.timestamp || payload.received_at || null;
        let occurredAt: string | null = null;
        if (rawTimestamp !== null) {
          const parsed = typeof rawTimestamp === "number"
            ? new Date(rawTimestamp < 1000000000000 ? rawTimestamp * 1000 : rawTimestamp)
            : new Date(String(rawTimestamp));
          if (!Number.isNaN(parsed.getTime())) occurredAt = parsed.toISOString();
        }
        const normalizedPayload = {
          object: payload.object || (event.provider === "facebook" ? "page" : "instagram"),
          entry_id: payload.entry_id || account.external_account_id,
          field: String(change.field || event.event_type || "update"),
          value, change, received_at: payload.received_at || new Date().toISOString(),
          integration_event_id: event.id,
        };
        const { data: metaRecord, error: metaError } = await db.from("crm_integration_meta_events")
          .upsert({
            workspace_id: job.workspace_id, connection_id: connection.id, account_id: account.id,
            integration_event_id: event.id, provider: event.provider,
            event_type: String(event.event_type || "meta.update"),
            external_account_id: account.external_account_id, external_object_id: objectId,
            occurred_at: occurredAt, payload: normalizedPayload,
            processing_status: "processed", processed_at: new Date().toISOString(),
          }, { onConflict: "integration_event_id" })
          .select("id,processing_status").single();
        if (metaError) throw new Error("META_EVENT_PERSIST_FAILED: " + metaError.message);
        dispatchResult = {
          stage: "processed", dispatch_status: "meta_event_normalized", provider: event.provider,
          workspace_id: job.workspace_id, account_id: account.id, meta_event_id: metaRecord.id,
          processing_status: metaRecord.processing_status, idempotent: true,
        };
      } else {
        throw new Error("UNSUPPORTED_PROVIDER_HANDLER: " + event.provider);
      }

      const finish = await db.rpc("crm_integration_finish_job", {
        p_job_id: job.id, p_worker_id: workerId, p_outcome: "succeeded", p_result: dispatchResult,
        p_error_code: null, p_error_message: null,
      });
      if (finish.error) throw new Error("JOB_FINISH_FAILED: " + finish.error.message);
      results.push({ job_id: job.id, status: "succeeded", provider: event.provider,
        dispatch_status: dispatchResult?.dispatch_status || "validated",
        messages_processed: dispatchResult?.messages_processed ?? null });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const terminal = Number(job.attempts || 0) >= Number(job.max_attempts || 8);
      const finish = await db.rpc("crm_integration_finish_job", {
        p_job_id: job.id, p_worker_id: workerId, p_outcome: terminal ? "failed" : "retry",
        p_result: { stage: "validation", retryable: !terminal }, p_error_code: "INTEGRATION_WORKER_ERROR",
        p_error_message: message.slice(0, 1800),
      });
      if (finish.error) {
        console.error("CRM_INTEGRATION_FINISH_FAILED", { job_id: job.id, message: finish.error.message });
        results.push({ job_id: job.id, status: "lease_error" });
      } else results.push({ job_id: job.id, status: finish.data?.status || (terminal ? "failed" : "retry") });
      console.error("CRM_INTEGRATION_JOB_ERROR", { job_id: job.id, workspace_id: job.workspace_id,
        attempt: job.attempts, terminal, message: message.slice(0, 1000) });
    }
  }

  return json({ ok: true, worker: workerId, claimed: jobs?.length || 0, results, processed_at: new Date().toISOString() });
});
