import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const GRAPH = Deno.env.get("META_GRAPH_VERSION") || "v27.0";
const SIGNED_URL_TTL = 86400;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const bytes = (hex: string) => {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) throw new Error("Formato hexadecimal inválido.");
  return Uint8Array.from(hex.match(/.{2}/g)!.map((v) => parseInt(v, 16)));
};
function equal(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length) return false;
  let n = 0; for (let i = 0; i < x.length; i++) n |= x[i] ^ y[i];
  return n === 0;
}
function encryptionKeyBytes(secret: string): Uint8Array {
  let value = secret.trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1).trim();
  if (!value) throw new Error("META_TOKEN_ENCRYPTION_KEY está vacía.");
  const hexValue = value.replace(/^(?:hex:|0x)/i, "");
  if (/^(?:[0-9a-f]{32}|[0-9a-f]{48}|[0-9a-f]{64})$/i.test(hexValue)) return Uint8Array.from(hexValue.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(value)) { try { const decoded = Uint8Array.from(atob(value), c => c.charCodeAt(0)); if ([16,24,32].includes(decoded.length)) return decoded; } catch { /* UTF-8 fallback */ } }
  return new TextEncoder().encode(value);
}

async function decryptWithKey(value: string, secret: string) {
  const p = value.split(".");
  if (p.length !== 3 || p[0] !== "v1") throw new Error("Formato de token cifrado no compatible.");
  const raw = encryptionKeyBytes(secret);
  if (![16, 24, 32].includes(raw.length)) throw new Error("La clave AES no contiene 16, 24 o 32 bytes.");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes(p[1]) }, key, bytes(p[2]));
  return new TextDecoder().decode(clear);
}
async function encryptWithKey(value: string, secret: string) {
  const raw = encryptionKeyBytes(secret);
  if (![16, 24, 32].includes(raw.length)) throw new Error("La clave AES no contiene 16, 24 o 32 bytes.");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  return `v1.${Array.from(iv).map(x => x.toString(16).padStart(2, "0")).join("")}.${Array.from(new Uint8Array(encrypted)).map(x => x.toString(16).padStart(2, "0")).join("")}`;
}
async function decryptWithRotation(value: string, currentKey: string, previousKey: string) {
  try {
    return { token: await decryptWithKey(value, currentKey), migrated: false };
  } catch (currentError) {
    if (!previousKey || previousKey === currentKey) throw new Error("No se pudo descifrar el token con la clave actual. Es necesario volver a autorizar la cuenta Meta.");
    let previousBytes: Uint8Array;
    try { previousBytes = encryptionKeyBytes(previousKey); } catch { throw new Error("La clave anterior no es válida. Es necesario volver a autorizar la cuenta Meta."); }
    if (![16, 24, 32].includes(previousBytes.length)) throw new Error("La clave anterior no es AES válida. Es necesario volver a autorizar la cuenta Meta.");
    try { return { token: await decryptWithKey(value, previousKey), migrated: true }; }
    catch { throw new Error("No se pudo descifrar el token con ninguna de las claves. Es necesario volver a autorizar la cuenta Meta."); }
  }
}
async function graph(path: string, token: string, fields?: Record<string, string>) {
  const url = new URL(`https://graph.facebook.com/${GRAPH}/${path.replace(/^\/+/, "")}`);
  const init: RequestInit = {};
  if (fields) {
    init.method = "POST";
    init.headers = { "Content-Type": "application/x-www-form-urlencoded" };
    init.body = new URLSearchParams({ access_token: token, ...fields }).toString();
  } else url.searchParams.set("access_token", token);
  const r = await fetch(url, init), data = await r.json().catch(() => ({}));
  if (!r.ok || data.error) {
    const e = new Error(data.error?.message || `Meta Graph API HTTP ${r.status}`);
    (e as any).httpStatus = r.status; throw e;
  }
  return data;
}
async function getMediaUrl(db: any, post: any) {
  const assets = Array.isArray(post.media_assets) ? post.media_assets : [];
  if (assets.length > 1) throw new Error("Esta versión admite un archivo por publicación; carruseles/múltiples archivos aún no están habilitados.");
  const asset = assets[0], path = asset?.path || post.media_url;
  if (!path) return { url: null, mime: null };
  if (/^https?:\/\//i.test(path)) return { url: path, mime: asset?.mime_type || null };
  const { data, error } = await db.storage.from("sm-media-assets").createSignedUrl(path, SIGNED_URL_TTL);
  if (error || !data?.signedUrl) throw new Error(`No se pudo generar URL temporal del archivo: ${error?.message || "URL ausente"}`);
  return { url: data.signedUrl, mime: asset?.mime_type || null };
}
async function publishFacebook(db: any, post: any, connection: any, token: string) {
  const { url, mime } = await getMediaUrl(db, post);
  const page = connection.external_account_id, caption = String(post.caption || "");
  let result: any;
  if (url && mime?.startsWith("video/")) result = await graph(`${page}/videos`, token, { file_url: url, description: caption, published: "true" });
  else if (url) result = await graph(`${page}/photos`, token, { url, caption, published: "true" });
  else {
    if (!caption.trim()) throw new Error("Facebook requiere texto o un archivo multimedia.");
    result = await graph(`${page}/feed`, token, { message: caption, published: "true" });
  }
  const id = String(result.post_id || result.id || "");
  if (!id) throw new Error("Meta no devolvió el ID de la publicación de Facebook.");
  return { id, url: `https://www.facebook.com/${id}` };
}
async function publishInstagram(db: any, post: any, connection: any, token: string) {
  const { url, mime } = await getMediaUrl(db, post);
  if (!url) throw new Error("Instagram requiere una imagen o video; no admite publicaciones solo de texto.");
  const type = String(post.content_type || "Post").toLowerCase();
  if (type === "story") throw new Error("Stories no está habilitado en esta versión del publicador.");
  if (type === "carrusel") throw new Error("Carruseles requieren un flujo de contenedores múltiples y aún no están habilitados.");
  const video = Boolean(mime?.startsWith("video/"));
  if (video && !["reel", "video"].includes(type)) throw new Error("Para publicar video en Instagram selecciona Reel o Video.");
  if (!video && type === "reel") throw new Error("El tipo Reel requiere un archivo de video.");
  const fields: Record<string, string> = { caption: String(post.caption || "") };
  if (video) Object.assign(fields, { video_url: url, media_type: "REELS", share_to_feed: "true" });
  else Object.assign(fields, { image_url: url, media_type: "IMAGE" });
  const created = await graph(`${connection.external_account_id}/media`, token, fields);
  const container = String(created.id || "");
  if (!container) throw new Error("Meta no devolvió el contenedor multimedia de Instagram.");
  if (video) {
    let finished = false;
    for (let i = 0; i < 18; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      const state = await graph(`${container}?fields=status_code,status`, token);
      if (state.status_code === "FINISHED") { finished = true; break; }
      if (["ERROR", "EXPIRED"].includes(state.status_code)) throw new Error(`Meta no pudo procesar el video: ${state.status || state.status_code}`);
    }
    if (!finished) throw new Error("Meta aún procesa el video. El trabajo se reintentará.");
  }
  const result = await graph(`${connection.external_account_id}/media_publish`, token, { creation_id: container });
  const id = String(result.id || "");
  if (!id) throw new Error("Meta no devolvió el ID de la publicación de Instagram.");
  return { id, url: `https://www.instagram.com/p/${id}/` };
}
async function attempt(db: any, job: any, outcome: string, error?: any) {
  await db.from("sm_publication_attempts").insert({
    job_id: job.id, outcome, http_status: error?.httpStatus ?? null,
    response_summary: outcome === "published" ? "Meta confirmó la publicación." : null,
    error_message: error ? String(error.message || error).slice(0, 2000) : null,
    attempt_number: job.attempts,
  });
}
async function process(db: any, job: any, encryptionKey: string, previousEncryptionKey: string) {
  await attempt(db, job, "started");
  const { data: post, error: postErr } = await db.from("social_publication_calendar").select("*").eq("id", job.publication_id).single();
  if (postErr || !post) throw new Error(`No se encontró la publicación: ${postErr?.message || "sin datos"}`);
  if (post.status !== "Planificada" || post.publication_state === "cancelled") {
    await db.from("sm_publication_jobs").update({ status: "cancelled", last_error: "Planificación cancelada o no activa.", locked_at: null }).eq("id", job.id);
    return { skipped: true };
  }
  const { data: conn, error: connErr } = await db.from("sm_connections")
    .select("external_account_id,encrypted_access_token,status")
    .eq("workspace_id", job.workspace_id).eq("platform", job.platform).eq("status", "connected")
    .order("connected_at", { ascending: false }).limit(1).maybeSingle();
  if (connErr || !conn?.encrypted_access_token) throw new Error(`No existe conexión activa de ${job.platform} con token válido.`);
  const recovered = await decryptWithRotation(conn.encrypted_access_token, encryptionKey, previousEncryptionKey);
  const token = recovered.token;
  if (recovered.migrated) {
    const migratedCiphertext = await encryptWithKey(token, encryptionKey);
    const { error: migrationError } = await db.from("sm_connections")
      .update({ encrypted_access_token: migratedCiphertext })
      .eq("workspace_id", job.workspace_id).eq("platform", job.platform)
      .eq("external_account_id", conn.external_account_id);
    if (migrationError) throw new Error(`Token descifrado con clave anterior, pero no se pudo migrar: ${migrationError.message}`);
  }
  const result = job.platform === "facebook"
    ? await publishFacebook(db, post, conn, token)
    : await publishInstagram(db, post, conn, token);
  const { error: saveErr } = await db.from("sm_publication_jobs").update({
    status: "published", external_post_id: result.id, external_url: result.url,
    last_error: null, locked_at: null, updated_at: new Date().toISOString(),
  }).eq("id", job.id);
  if (saveErr) throw new Error(`Meta publicó, pero no se guardó el resultado: ${saveErr.message}`);
  await attempt(db, job, "published");
  const { data: siblings, error: siblingErr } = await db.from("sm_publication_jobs")
    .select("status,platform,external_post_id,external_url").eq("publication_id", job.publication_id);
  if (siblingErr) throw new Error(`No se pudo verificar la cola: ${siblingErr.message}`);
  if (siblings?.length && siblings.every((x: any) => x.status === "published")) {
    await db.from("social_publication_calendar").update({
      status: "Publicada", publication_state: "published",
      external_post_id: siblings.map((x: any) => `${x.platform}:${x.external_post_id}`).join(","),
      permalink_url: siblings.find((x: any) => x.external_url)?.external_url || null,
      updated_at: new Date().toISOString(),
    }).eq("id", job.publication_id);
  } else {
    await db.from("social_publication_calendar").update({ publication_state: "processing" }).eq("id", job.publication_id);
  }
  return { published: true, platform: job.platform, external_post_id: result.id, external_url: result.url };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  if (req.method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);
  const secret = Deno.env.get("SM_PUBLICATION_WORKER_SECRET") || "";
  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!secret || !bearer || !equal(secret, bearer)) return json({ ok: false, code: "UNAUTHORIZED_WORKER" }, 401);
  const url = Deno.env.get("SUPABASE_URL") || "", key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const encryptionKey = Deno.env.get("META_TOKEN_ENCRYPTION_KEY") || "";
  const previousEncryptionKey = Deno.env.get("META_TOKEN_ENCRYPTION_KEY_PREVIOUS") || "";
  if (!url || !key || !encryptionKey) return json({ ok: false, code: "SERVER_CONFIG_MISSING" }, 500);
  const currentBytes = encryptionKeyBytes(encryptionKey);
  if (![16, 24, 32].includes(currentBytes.length)) return json({ ok: false, code: "CURRENT_ENCRYPTION_KEY_INVALID" }, 500);
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: jobs, error } = await db.rpc("sm_claim_due_publication_jobs", { p_limit: 1 });
  if (error) return json({ ok: false, code: "QUEUE_CLAIM_FAILED", message: error.message }, 500);
  const results: any[] = [];
  for (const job of jobs || []) {
    try { results.push({ job_id: job.id, ...(await process(db, job, encryptionKey, previousEncryptionKey)) }); }
    catch (e) {
      const message = e instanceof Error ? e.message : String(e), terminal = job.attempts >= job.max_attempts;
      const wait = Math.min(60, 2 ** Math.max(1, job.attempts));
      await db.from("sm_publication_jobs").update({
        status: "failed", last_error: message.slice(0, 2000), locked_at: null,
        next_attempt_at: new Date(Date.now() + wait * 60000).toISOString(), updated_at: new Date().toISOString(),
      }).eq("id", job.id);
      await attempt(db, job, "failed", e);
      if (terminal) await db.from("social_publication_calendar").update({ publication_state: "failed" }).eq("id", job.publication_id);
      console.error("SM_PUBLICATION_JOB_FAILED", { job_id: job.id, platform: job.platform, attempt: job.attempts, terminal, message });
      results.push({ job_id: job.id, platform: job.platform, ok: false, terminal, error: message });
    }
  }
  return json({ ok: true, claimed: jobs?.length || 0, results, processed_at: new Date().toISOString() });
});
