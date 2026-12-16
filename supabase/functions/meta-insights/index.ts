import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": Deno.env.get("NUVORA_APP_ORIGIN") || "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const VERSION = Deno.env.get("META_GRAPH_VERSION") || "v27.0";

function hexToBytes(value: string) {
  if (!/^[0-9a-f]{24,}$/i.test(value) || value.length % 2) throw new Error("Token cifrado inválido.");
  return Uint8Array.from(value.match(/.{2}/g)!.map(x => parseInt(x, 16)));
}
async function decryptToken(value: string, secret: string): Promise<string> {
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") throw new Error("Formato de token cifrado no compatible.");
  const raw = secret.length === 64 && /^[0-9a-f]{64}$/i.test(secret)
    ? Uint8Array.from(secret.match(/.{2}/g)!.map(x => parseInt(x, 16)))
    : new TextEncoder().encode(secret);
  if (![16, 24, 32].includes(raw.length)) throw new Error("META_TOKEN_ENCRYPTION_KEY debe contener 16, 24 o 32 bytes.");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const clear = await crypto.subtle.decrypt({ name: "AES-GCM", iv: hexToBytes(parts[1]) }, key, hexToBytes(parts[2]));
  return new TextDecoder().decode(clear);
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
function metricValue(payload: any): number | null {
  const item = payload?.data?.[0];
  const raw = item?.total_value?.value ?? item?.values?.[0]?.value ?? item?.value;
  if (typeof raw === "number") return Math.round(raw);
  if (raw && typeof raw === "object") {
    const sum = Object.values(raw).reduce((a:any,b:any)=>a+(Number(b)||0),0);
    return Number.isFinite(sum) ? Math.round(sum) : null;
  }
  return null;
}
async function metric(token: string, node: string, name: string, period = "day", since?: string, until?: string) {
  const params: Record<string,string> = { metric: name, period };
  if (since) params.since = since;
  if (until) params.until = until;
  try { return metricValue(await graph(`${node}/insights`, token, params)); }
  catch (e) { return null; }
}
async function instagramMetric(token: string, node: string, name: string, period = "day", since?: string, until?: string) {
  const params: Record<string,string> = { metric: name, period };
  if (since) params.since = since;
  if (until) params.until = until;
  try {
    const payload = await graph(`${node}/insights`, token, params);
    return { value: metricValue(payload), error: null, response: payload };
  } catch (e) {
    return { value: null, error: e instanceof Error ? e.message : String(e), response: null };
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
    if (!supabaseUrl || !anon || !service || !encryptionKey) {
      return json({ok:false,code:"SERVER_CONFIG_MISSING",message:"Falta configuración interna de Supabase o META_TOKEN_ENCRYPTION_KEY."},500);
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

    for(const conn of connections) {
      try {
        if(!conn.encrypted_access_token) throw new Error("La conexión no contiene token cifrado.");
        const token = await decryptToken(conn.encrypted_access_token,encryptionKey);
        const id = String(conn.external_account_id);
        let profile:any={};
        if(conn.platform==="instagram") {
          // Diagnóstico de permisos efectivo del token; nunca se devuelve el token.
          let permissionCheck:any = { ok:false, permissions:[], error:null };
          try {
            const permissionPayload = await graph("me/permissions",token);
            permissionCheck = {
              ok:true,
              permissions:(permissionPayload.data||[]).map((p:any)=>({permission:p.permission,status:p.status}))
            };
          } catch(e) {
            permissionCheck.error = e instanceof Error ? e.message : String(e);
          }

          profile = await graph(id,token,{fields:"id,username,name,followers_count,media_count"});
          const metricNames = ["reach","profile_views","website_clicks","accounts_engaged","total_interactions","views"];
          const metricResults:any = {};
          await Promise.all(metricNames.map(async name => {
            metricResults[name] = await instagramMetric(token,id,name,"day",since,until);
          }));
          const values:any = {};
          const metricErrors:any[] = [];
          for (const name of metricNames) {
            values[name] = metricResults[name].value;
            if (metricResults[name].error) metricErrors.push({metric:name,message:metricResults[name].error});
          }

          const rawFollowers = profile.followers_count;
          const followerCount = typeof rawFollowers === "number" && Number.isFinite(rawFollowers) ? rawFollowers : null;
          const row = {
            workspace_id:workspaceId,platform:"instagram",external_account_id:id,metric_date:until,
            followers:followerCount,
            reach:values.reach,profile_views:values.profile_views,website_clicks:values.website_clicks,
            accounts_engaged:values.accounts_engaged,total_interactions:values.total_interactions,views:values.views,
            raw:{profile,permissions:permissionCheck,insights:values,metric_errors:metricErrors},
            fetched_at:new Date().toISOString()
          };
          const {error}=await db.from("sm_account_insights_daily").upsert(row,{onConflict:"workspace_id,platform,external_account_id,metric_date"});
          if(error) throw new Error("No se guardaron métricas de Instagram: "+error.message);
          accountResults.push({
            platform:"instagram",account:id,metrics:row,
            diagnostics:{permissions:permissionCheck,metric_errors:metricErrors}
          });

          const media=await graph(`${id}/media`,token,{fields:"id,permalink,timestamp,media_type,like_count,comments_count",limit:"5"});
          await Promise.all((media.data||[]).map(async (item:any) => {
            const namesPost=["reach","views","total_interactions"];
            const postMetricResults:any = {};
            await Promise.all(namesPost.map(async name => {
              postMetricResults[name] = await instagramMetric(token,String(item.id),name,"lifetime");
            }));
            const vals:any = {};
            const postMetricErrors:any[] = [];
            for (const name of namesPost) {
              vals[name] = postMetricResults[name].value;
              if (postMetricResults[name].error) postMetricErrors.push({metric:name,message:postMetricResults[name].error});
            }
            const post={
              workspace_id:workspaceId,platform:"instagram",external_account_id:id,external_post_id:String(item.id),
              permalink_url:item.permalink||null,published_at:item.timestamp||null,media_type:item.media_type||null,
              reach:vals.reach,views:vals.views,likes:item.like_count??null,comments:item.comments_count??null,
              shares:vals.shares,saves:vals.saved,total_interactions:vals.total_interactions,
              raw:{media:item,insights:vals,metric_errors:postMetricErrors},fetched_at:new Date().toISOString()
            };
            const {error:postError}=await db.from("sm_post_insights").upsert(post,{onConflict:"workspace_id,platform,external_post_id"});
            if(postError) throw new Error("No se guardaron Insights de una publicación Instagram: "+postError.message);
            postResults.push({platform:"instagram",post_id:String(item.id),metric_errors:postMetricErrors});
          }));
        } else {
          profile = await graph(id,token,{fields:"id,name,followers_count"});
          const names = ["page_impressions","page_post_engagements","page_views_total","page_total_media_view","page_daily_follows","page_daily_unfollows"];
          const values:any={};
          for(const name of names) values[name]=await metric(token,id,name,"day",since,until);
          const row = {
            workspace_id:workspaceId,platform:"facebook",external_account_id:id,metric_date:until,
            followers:Number(profile.followers_count ?? 0),reach:null,
            impressions:values.page_impressions,profile_views:values.page_views_total,
            accounts_engaged:values.page_post_engagements,total_interactions:values.page_post_engagements,
            views:values.page_total_media_view,followers_gained:values.page_daily_follows,followers_lost:values.page_daily_unfollows,
            raw:{profile,insights:values},fetched_at:new Date().toISOString()
          };
          const {error}=await db.from("sm_account_insights_daily").upsert(row,{onConflict:"workspace_id,platform,external_account_id,metric_date"});
          if(error) throw new Error("No se guardaron métricas de Facebook: "+error.message);
          accountResults.push({platform:"facebook",account:id,metrics:row});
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
        }
      } catch(e) {
        errors.push({platform:conn.platform,account:conn.external_account_id,message:e instanceof Error?e.message:String(e)});
      }
    }
    return json({ok:errors.length===0,partial:errors.length>0,workspace_id:workspaceId,period:{since,until},
      accounts_synced:accountResults.length,posts_synced:postResults.length,accounts:accountResults,errors,
      fetched_at:new Date().toISOString()});
  } catch(e) {
    console.error("META_INSIGHTS_ERROR",e);
    return json({ok:false,code:"INTERNAL_ERROR",message:e instanceof Error?e.message:String(e)},500);
  }
});
