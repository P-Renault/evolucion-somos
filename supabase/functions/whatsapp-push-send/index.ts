import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";
const URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY") || "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:soporte@somossoftware.cl";
const db = createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json" };
function reply(body: unknown, status=200) { return new Response(JSON.stringify(body), { status, headers: cors }); }
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ ok:false, error:"Method not allowed" },405);
  if (!URL || !SERVICE || !VAPID_PUBLIC || !VAPID_PRIVATE) return reply({ok:false,error:"Faltan secretos Supabase/VAPID."},503);
  const auth = req.headers.get("Authorization") || "";
  if (auth !== `Bearer ${SERVICE}`) return reply({ok:false,error:"Unauthorized"},401);
  try {
    const body = await req.json();
    const phoneNumberId = String(body.phone_number_id || "");
    const phone = String(body.phone || "Cliente");
    const message = String(body.message || "Tienes un mensaje nuevo.").slice(0,180);
    if (!phoneNumberId) return reply({ok:false,error:"phone_number_id requerido"},400);
    const { data: channel, error: channelError } = await db.from("wa_push_channels").select("workspace_id,enabled").eq("phone_number_id",phoneNumberId).maybeSingle();
    if (channelError) throw channelError;
    if (!channel?.enabled) return reply({ok:true,sent:0,reason:"Canal sin configurar o desactivado"});
    const { data: subs, error } = await db.from("wa_push_subscriptions").select("id,endpoint,p256dh,auth").eq("workspace_id",channel.workspace_id).eq("enabled",true);
    if (error) throw error;
    webpush.setVapidDetails(VAPID_SUBJECT,VAPID_PUBLIC,VAPID_PRIVATE);
    const payload = JSON.stringify({ title:"NUVORA · Nuevo WhatsApp", body:`Mensaje nuevo de ${phone}: ${message}`, url:"/crm.html#whatsapp", tag:`wa-${phoneNumberId}-${Date.now()}` });
    let sent=0, removed=0;
    for (const s of subs || []) {
      try { await webpush.sendNotification({ endpoint:s.endpoint, keys:{p256dh:s.p256dh,auth:s.auth} },payload,{TTL:120}); sent++; }
      catch (e) { if (e?.statusCode===404 || e?.statusCode===410) { await db.from("wa_push_subscriptions").delete().eq("id",s.id); removed++; } else console.error("WebPush send failed",e?.statusCode,e?.message); }
    }
    return reply({ok:true,sent,removed});
  } catch (e) { console.error("whatsapp-push-send",e); return reply({ok:false,error:e?.message || "Push error"},500); }
});
