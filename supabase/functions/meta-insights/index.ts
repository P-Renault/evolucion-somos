import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("NUVORA_APP_ORIGIN") || "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const VERSION = Deno.env.get("META_GRAPH_VERSION") || "v26.0";

function encryptionKeyBytes(secret: string): Uint8Array {
  let value = secret.trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1).trim();
  if (!value) throw new Error("META_TOKEN_ENCRYPTION_KEY está vacía.");
  const hexValue = value.replace(/^(?:hex:|0x)/i, "");
  if (/^(?:[0-9a-f]{32}|[0-9a-f]{48}|[0-9a-f]{64})$/i.test(hexValue)) return Uint8Array.from(hexValue.match(/.{2}/g)!.map((b) => parseInt(b, 16)));
  if (/^[A-Za-z0-9+/]+={0,2}$/.test(value)) { try { const decoded = Uint8Array.from(atob(value), c => c.charCodeAt(0)); if ([16,24,32].includes(decoded.length)) return decoded; } catch { /* UTF-8 fallback */ } }
  return new TextEncoder().encode(value);
}

function hexToBytes(value: string) {
  if (!/^[0-9a-f]{24,}$/i.test(value) || value.length % 2) throw new Error("Token cifrado inválido.");
  return Uint8Array.from(value.match(/.{2}/g)!.map(x => parseInt(x, 16)));
}
async function decryptToken(value: string, secret: string): Promise<string> {
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") throw new Error("Formato de token cifrado no compatible.");
  const raw = encryptionKeyBytes(secret);
  if (![16, 24, 32].includes(raw.length)) throw new Error("META_TOKEN_ENCRYPTION_KEY debe contener 16, 24 o 32 bytes.");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: hexToBytes(parts[1]) }, key, hexToBytes(parts[2]));
  return new TextDecoder().decode(clear);
}
async function encryptToken(value: string, secret: string): Promise<string> {
  const raw = encryptionKeyBytes(secret);
  if (![16, 24, 32].includes(raw.length)) throw new Error("La clave de cifrado debe contener 16, 24 o 32 bytes.");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value));
  const toHex = (bytes: Uint8Array) => Array.from(bytes).map(b => b.toString(16).padStart(2, "0")).join("");
  return `v1.${toHex(iv)}.${toHex(new Uint8Array(encrypted))}`;
}
function inspectEncryptionKey(secret: string) {
  if (!secret) return { valid: false, bytes: 0, format: "missing" as const };
  try {
    const raw = encryptionKeyBytes(secret);
    return {
      valid: [16, 24, 32].includes(raw.length),
      bytes: raw.length,
      format: /^(?:hex:|0x)?(?:[0-9a-f]{32}|[0-9a-f]{48}|[0-9a-f]{64})$/i.test(secret.trim()) ? "hex" as const : "decoded-or-text" as const,
    };
  } catch {
    return { valid: false, bytes: 0, format: "invalid" as const };
  }
}

async function decryptWithKeyRotation(value: string, currentKey: string, previousKey: string) {
  // The current key is mandatory. The previous key is optional: an invalid
  // legacy secret must never prevent new OAuth connections from working.
  try {
    return { token: await decryptToken(value, currentKey), migrated: false, keyUsed: "current" as const };
  } catch (currentError) {
    const previousInfo = inspectEncryptionKey(previousKey);
    if (!previousInfo.valid || !previousKey || previousKey === currentKey) {
      throw new Error("No se pudo descifrar el token con META_TOKEN_ENCRYPTION_KEY. La clave anterior no está disponible o no es AES válida; vuelve a autorizar la cuenta Meta para guardar un token nuevo.");
    }
    try {
      const token = await decryptToken(value, previousKey);
      return { token, migrated: true, keyUsed: "previous" as const };
    } catch {
      throw new Error("No se pudo descifrar el token con la clave actual ni con META_TOKEN_ENCRYPTION_KEY_PREVIOUS. Es necesario volver a autorizar la cuenta Meta.");
    }
  }
}
async function graph(path: string, token: string, params: Record<string,string> = {}) {
  const url = new URL(`https://graph.facebook.com/${VERSION}/${path.replace(/^\//,"")}`);
  for (const [k,v] of Object.entries(params)) url.searchParams.set(k,v);
  url.searchParams.set("access_token", token);
  const response = await fetch(url);
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body?.error) throw new Error(body?.error?.message || `Meta Graph API HTTP ${response.status}`);
  return body;
}
function numericMetricValue(raw: any): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const values = Object.values(raw).map((v:any) => Number(v)).filter(Number.isFinite);
    return values.length ? values.reduce((a,b)=>a+b,0) : null;
  }
  return null;
}
function metricValue(payload: any): number | null {
  const item = payload?.data?.[0];
  const total = numericMetricValue(item?.total_value?.value);
  if (total !== null) return Math.round(total);
  if (Array.isArray(item?.values) && item.values.length) {
    const values = item.values.map((entry:any)=>numericMetricValue(entry?.value)).filter((v:any)=>v!==null);
    return values.length ? Math.round(values.reduce((a:number,b:number)=>a+b,0)) : null;
  }
  const direct = numericMetricValue(item?.value);
  return direct === null ? null : Math.round(direct);
}
async function metric(token: string, node: string, name: string, period = "day", since?: string, until?: string) {
  const params: Record<string,string> = { metric: name, period };
  if (since) params.since = since;
  if (until) params.until = until;
  try { return metricValue(await graph(`${node}/insights`, token, params)); }
  catch (e) { return null; }
}
async function metricWithError(token: string,node: string,name: string,period = "day",since?: string,until?: string) {
  const params: Record<string,string> = { metric:name, period };
  if (since) params.since = since;
  if (until) params.until = until;
  try {
    return { value:metricValue(await graph(`${node}/insights`,token,params)), error:null as string|null };
  } catch(e) {
    return { value:null, error:e instanceof Error?e.message:String(e) };
  }
}
function instagramInsightMap(payload: any): Record<string, number | null> {
  const result: Record<string, number | null> = {};
  for (const item of (Array.isArray(payload?.data) ? payload.data : [])) {
    const total = item?.total_value?.value;
    const series = Array.isArray(item?.values) ? item.values : [];
    const raw = total ?? (series.length ? series.map((entry:any)=>entry?.value) : item?.value);
    let value: number | null = null;
    if (Array.isArray(raw)) {
      const values = raw.map(numericMetricValue).filter((v:any)=>v!==null);
      value = values.length ? Math.round(values.reduce((a:number,b:number)=>a+b,0)) : null;
    } else {
      const parsed = numericMetricValue(raw);
      value = parsed === null ? null : Math.round(parsed);
    }
    if (typeof item?.name === "string") result[item.name] = value;
  }
  return result;
}
async function instagramGraph(path: string, token: string, params: Record<string,string> = {}) {
  const url = new URL(`https://graph.facebook.com/${VERSION}/${path.replace(/^\//,"")}`);
  for (const [key,value] of Object.entries(params)) url.searchParams.set(key,value);
  url.searchParams.set("access_token",token);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(),10000);
  try {
    const response = await fetch(url,{signal:controller.signal});
    const body = await response.json().catch(()=>({}));
    if(!response.ok || body?.error) throw new Error(body?.error?.message || `Meta Graph API HTTP ${response.status}`);
    return body;
  } catch(error) {
    if(error instanceof Error && error.name==="AbortError") throw new Error("Meta tardó más de 10 segundos en responder a Instagram.");
    throw error;
  } finally { clearTimeout(timeout); }
}
async function instagramAccountInsights(token: string,node: string,names: string[],since: string,until: string) {
  // Account-level metrics verified with Graph API Explorer v26.0.
  // views, total_interactions and profile_views require metric_type=total_value.
  const totalValueMetrics = new Set(["views","total_interactions","profile_views"]);
  const entries = await Promise.all(names.map(async name => {
    try {
      const params: Record<string,string> = { metric:name, period:"day" };
      if (totalValueMetrics.has(name)) params.metric_type = "total_value";
      if (since) params.since = since;
      if (until) params.until = until;
      const payload = await instagramGraph(`${node}/insights`,token,params);
      return [name,instagramInsightMap(payload)[name]??null,null] as const;
    } catch(error) {
      return [name,null,error instanceof Error?error.message:String(error)] as const;
    }
  }));
  const values:Record<string,number|null>={};
  for(const [name,value] of entries) values[name]=value;
  return {
    values,
    errors:entries.filter(x=>x[2]).map(x=>({metric:x[0],message:x[2]}))
  };
}
async function instagramMediaInsights(token:string,mediaId:string) {
  const names=["views","reach","likes","comments","shares","saved","total_interactions"];
  try {
    const payload=await instagramGraph(`${mediaId}/insights`,token,{metric:names.join(",")});
    const values=instagramInsightMap(payload);
    for(const name of names) if(!(name in values)) values[name]=null;
    return {values,errors:[] as any[]};
  } catch(batchError) {
    const entries=await Promise.all(names.map(async name=>{
      try {
        const payload=await instagramGraph(`${mediaId}/insights`,token,{metric:name});
        return [name,instagramInsightMap(payload)[name]??null,null] as const;
      } catch(error) {
        return [name,null,error instanceof Error?error.message:String(error)] as const;
      }
    }));
    const values:Record<string,number|null>={};
    for(const [name,value] of entries) values[name]=value;
    const errors=entries.filter(x=>x[2]).map(x=>({metric:x[0],message:x[2]}));
    if(errors.length) errors.unshift({metric:"consulta_agrupada",message:batchError instanceof Error?batchError.message:String(batchError)});
    return {values,errors};
  }
}
const day = (d: Date) => d.toISOString().slice(0,10);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null,{status:204,headers:cors});
  if (req.method !== "POST") return json({ok:false,code:"METHOD_NOT_ALLOWED"},405);
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const anon = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || "";
    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const encryptionKey = Deno.env.get("META_TOKEN_ENCRYPTION_KEY") || "";
    const previousEncryptionKey = Deno.env.get("META_TOKEN_ENCRYPTION_KEY_PREVIOUS") || "";
    if (!supabaseUrl || !anon || !service || !encryptionKey) {
      return json({ok:false,code:"SERVER_CONFIG_MISSING",message:"Falta configuración interna de Supabase o META_TOKEN_ENCRYPTION_KEY."},500);
    }
    const currentKeyInfo = inspectEncryptionKey(encryptionKey);
    const previousKeyInfo = inspectEncryptionKey(previousEncryptionKey);
    if (!currentKeyInfo.valid) {
      console.error("META_CURRENT_ENCRYPTION_KEY_INVALID", currentKeyInfo);
      return json({ok:false,code:"META_CURRENT_ENCRYPTION_KEY_INVALID",message:"META_TOKEN_ENCRYPTION_KEY debe decodificarse a 16, 24 o 32 bytes."},500);
    }
    if (previousEncryptionKey && !previousKeyInfo.valid) {
      // Intentionally non-fatal. Existing tokens may require OAuth again,
      // but invalid legacy configuration must not block the entire endpoint.
      console.warn("META_PREVIOUS_ENCRYPTION_KEY_IGNORED", previousKeyInfo);
    }
    const authHeader = req.headers.get("Authorization") || "";
    if (!authHeader.startsWith("Bearer ")) return json({ok:false,code:"AUTH_REQUIRED"},401);
    const auth = createClient(supabaseUrl,anon,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:userData,error:userError}=await auth.auth.getUser(authHeader.slice(7));
    if(userError || !userData.user) return json({ok:false,code:"INVALID_SESSION"},401);
    const body = await req.json().catch(()=>({}));
    const workspaceId = typeof body.workspace_id === "string" ? body.workspace_id : "";
    if(!workspaceId) return json({ok:false,code:"WORKSPACE_REQUIRED",message:"No se recibió workspace_id."},400);
    const db = createClient(supabaseUrl,service,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:member,error:memberError}=await db.from("sm_members").select("id")
      .eq("workspace_id",workspaceId).eq("user_id",userData.user.id).maybeSingle();
    if(memberError) return json({ok:false,code:"MEMBERSHIP_QUERY_FAILED",message:memberError.message},500);
    if(!member) return json({ok:false,code:"WORKSPACE_FORBIDDEN"},403);

    const {data:connections,error:connError}=await db.from("sm_connections")
      .select("platform,external_account_id,account_name,encrypted_access_token,scopes,status")
      .eq("workspace_id",workspaceId).eq("status","connected")
      .in("platform",["facebook","instagram"]);
    if(connError) return json({ok:false,code:"CONNECTIONS_QUERY_FAILED",message:connError.message},500);
    if(!connections?.length) return json({ok:false,code:"NO_META_CONNECTIONS",message:"No hay cuentas Meta conectadas a este espacio de trabajo."},404);

    const now = new Date();
    const sinceDate = new Date(now.getTime()-6*86400000);
    const since = day(sinceDate), until = day(now);
    const accountResults:any[]=[];
    const postResults:any[]=[];
    const errors:any[]=[];
    const warnings:any[]=[];

    await Promise.all(connections.map(async (conn) => {
      try {
        if(!conn.encrypted_access_token) throw new Error("La conexión no contiene token cifrado.");
        const recovered = await decryptWithKeyRotation(
          conn.encrypted_access_token,
          encryptionKey,
          previousEncryptionKey,
        );
        const token = recovered.token;
        if (recovered.migrated) {
          const migratedCiphertext = await encryptToken(token, encryptionKey);
          const { error: migrationError } = await db.from("sm_connections")
            .update({ encrypted_access_token: migratedCiphertext })
            .eq("workspace_id", workspaceId)
            .eq("platform", conn.platform)
            .eq("external_account_id", conn.external_account_id);
          if (migrationError) {
            throw new Error(`Token ${conn.platform} descifrado con clave anterior, pero no se pudo migrar: ${migrationError.message}`);
          }
          console.info("META_TOKEN_REENCRYPTED", { platform: conn.platform, account_suffix: String(conn.external_account_id).slice(-4) });
        }
        const id = String(conn.external_account_id);
        let profile:any={};
        if(conn.platform==="instagram") {
          let permissionCheck:any={ok:false,permissions:[],error:null};
          try {
            const permissionPayload=await instagramGraph("me/permissions",token);
            permissionCheck={ok:true,permissions:(permissionPayload.data||[]).map((p:any)=>({permission:p.permission,status:p.status}))};
          } catch(e) { permissionCheck.error=e instanceof Error?e.message:String(e); }

          profile=await instagramGraph(id,token,{fields:"id,username,name,followers_count,media_count"});
          const metricNames=["reach","profile_views","total_interactions","views"];
          const accountInsights=await instagramAccountInsights(token,id,metricNames,since,until);
          const values:any=accountInsights.values;
          const metricErrors:any[]=accountInsights.errors;
          for(const name of metricNames) if(!(name in values)) values[name]=null;
          values.website_clicks = null;
          values.accounts_engaged = null;

          const rawFollowers=profile.followers_count;
          const followerCount=typeof rawFollowers==="number"&&Number.isFinite(rawFollowers)?rawFollowers:null;
          const row={
            workspace_id:workspaceId,platform:"instagram",external_account_id:id,metric_date:until,
            followers:followerCount,reach:values.reach,profile_views:values.profile_views,website_clicks:values.website_clicks,
            accounts_engaged:values.accounts_engaged,total_interactions:values.total_interactions,views:values.views,
            raw:{profile,permissions:permissionCheck,insights:values,metric_errors:metricErrors},
            fetched_at:new Date().toISOString()
          };
          const {error}=await db.from("sm_account_insights_daily").upsert(row,{onConflict:"workspace_id,platform,external_account_id,metric_date"});
          if(error) throw new Error("No se guardaron métricas de Instagram: "+error.message);
          accountResults.push({platform:"instagram",account:id,metrics:row,diagnostics:{permissions:permissionCheck,metric_errors:metricErrors}});

          // Post-level sync is optional: a failure here must not discard valid account Insights.
          try {
            const media=await instagramGraph(`${id}/media`,token,{fields:"id,permalink,timestamp,media_type,like_count,comments_count",limit:"10"});
            const mediaItems=Array.isArray(media.data)?media.data.slice(0,10):[];
            const processedPosts=await Promise.all(mediaItems.map(async (item:any)=>{
              const mediaId=String(item.id);
              const postInsights=await instagramMediaInsights(token,mediaId);
              const postValues=postInsights.values;
              const post={
                workspace_id:workspaceId,platform:"instagram",external_account_id:id,external_post_id:mediaId,
                permalink_url:item.permalink||null,published_at:item.timestamp||null,media_type:item.media_type||null,
                reach:postValues.reach??null,views:postValues.views??null,
                likes:postValues.likes??item.like_count??null,comments:postValues.comments??item.comments_count??null,
                shares:postValues.shares??null,saves:postValues.saved??null,total_interactions:postValues.total_interactions??null,
                raw:{media:item,insights:postValues,insights_errors:postInsights.errors},fetched_at:new Date().toISOString()
              };
              const {error:postError}=await db.from("sm_post_insights").upsert(post,{onConflict:"workspace_id,platform,external_post_id"});
              if(postError) throw new Error("No se guardaron Insights de Instagram: "+postError.message);
              return {platform:"instagram",post_id:mediaId,media_type:item.media_type||null,views:post.views,reach:post.reach,insights_errors:postInsights.errors};
            }));
            postResults.push(...processedPosts);
          } catch(postSyncError) {
            warnings.push({platform:"instagram",stage:"publicaciones",message:postSyncError instanceof Error?postSyncError.message:String(postSyncError)});
          }
        } else {
          profile = await graph(id,token,{fields:"id,name,followers_count"});
          const names = ["page_impressions","page_post_engagements","page_views_total","page_total_media_view","page_daily_follows","page_daily_unfollows"];
          const values:any={};
          const facebookMetricErrors:any[]=[];
          for(const name of names) {
            const result=await metricWithError(token,id,name,"day",since,until);
            values[name]=result.value;
            if(result.error) facebookMetricErrors.push({metric:name,message:result.error});
          }
          const row = {
            workspace_id:workspaceId,platform:"facebook",external_account_id:id,metric_date:until,
            followers:Number(profile.followers_count ?? 0),reach:null,
            impressions:values.page_impressions,profile_views:values.page_views_total,
            accounts_engaged:values.page_post_engagements,total_interactions:values.page_post_engagements,
            views:values.page_total_media_view,followers_gained:values.page_daily_follows,followers_lost:values.page_daily_unfollows,
            raw:{profile,insights:values,metric_errors:facebookMetricErrors},fetched_at:new Date().toISOString()
          };
          const {error}=await db.from("sm_account_insights_daily").upsert(row,{onConflict:"workspace_id,platform,external_account_id,metric_date"});
          if(error) throw new Error("No se guardaron métricas de Facebook: "+error.message);
          accountResults.push({platform:"facebook",account:id,metrics:row,diagnostics:{metric_errors:facebookMetricErrors}});
          if(facebookMetricErrors.length) warnings.push({platform:"facebook",stage:"insights",errors:facebookMetricErrors});
          // Post-level sync is optional and must not invalidate successfully saved Page Insights.
          try {
            const posts=await graph(`${id}/posts`,token,{fields:"id,permalink_url,created_time,message",limit:"30"});
            for(const item of (posts.data||[])) {
              const namesPost=["post_media_view","post_clicks","post_reactions_like_total","post_impressions"];
              const vals:any={};
              for(const name of namesPost) vals[name]=await metric(token,String(item.id),name,"lifetime");
              const post={
                workspace_id:workspaceId,platform:"facebook",external_account_id:id,external_post_id:String(item.id),
                permalink_url:item.permalink_url||null,published_at:item.created_time||null,media_type:"POST",
                impressions:vals.post_impressions,views:vals.post_media_view,likes:vals.post_reactions_like_total,
                clicks:vals.post_clicks,total_interactions:null,raw:{post:item,insights:vals},fetched_at:new Date().toISOString()
              };
              const {error:postError}=await db.from("sm_post_insights").upsert(post,{onConflict:"workspace_id,platform,external_post_id"});
              if(postError) throw new Error("No se guardaron Insights de una publicación Facebook: "+postError.message);
              postResults.push({platform:"facebook",post_id:String(item.id)});
            }
          } catch(postSyncError) {
            warnings.push({platform:"facebook",stage:"publicaciones",message:postSyncError instanceof Error?postSyncError.message:String(postSyncError)});
          }
        }
      } catch(e) {
        errors.push({platform:conn.platform,account:conn.external_account_id,message:e instanceof Error?e.message:String(e)});
      }
    }));
    return json({ok:errors.length===0,partial:errors.length>0||warnings.length>0,workspace_id:workspaceId,period:{since,until},
      accounts_synced:accountResults.length,posts_synced:postResults.length,accounts:accountResults,errors,warnings,
      fetched_at:new Date().toISOString()});
  } catch(e) {
    console.error("META_INSIGHTS_ERROR",e);
    return json({ok:false,code:"INTERNAL_ERROR",message:e instanceof Error?e.message:String(e)},500);
  }
});
