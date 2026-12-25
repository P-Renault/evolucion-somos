// Usa la biblioteca UMD cargada por crm.html. Evita una segunda descarga ESM
// que podía fallar en móvil y dejar el formulario sin eventos.
// Somos Software CRM B10.3 — Centro Ejecutivo + Inteligencia Comercial + Social Intelligence + Attribution
// Basado en B9.4.9. Nunca usar service_role/secret key en frontend.
const localKey = 'somos_leads_pending';
const cfg = window.SOMOS_SUPABASE || {enabled:false};
let sb = null;
let authUser = null;
let authReady = false;
let socialWorkspaceId = null;
let socialWorkspacePromise = null;
let crmWorkspaces = [];
let crmWorkspaceId = null;
const crmWorkspaceStorageKey = 'nuvora_crm_active_workspace';
function withTimeout(promise,ms,label='La solicitud'){let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`${label}: tiempo de espera agotado (${Math.round(ms/1000)} s).`)),ms)})]).finally(()=>clearTimeout(timer))}
async function loadCrmWorkspaces(){
 if(!sb||!authUser){crmWorkspaces=[];crmWorkspaceId=null;return[];}
 const {data,error}=await sb.rpc('crm_list_my_workspaces');
 if(error){console.error('CRM workspaces:',error);crmWorkspaces=[];crmWorkspaceId=null;return[];}
 crmWorkspaces=Array.isArray(data)?data:[];
 let saved=null;try{saved=localStorage.getItem(crmWorkspaceStorageKey)}catch(e){}
 crmWorkspaceId=crmWorkspaces.some(w=>w.workspace_id===saved)?saved:(crmWorkspaces[0]?.workspace_id||null);
 try{if(crmWorkspaceId)localStorage.setItem(crmWorkspaceStorageKey,crmWorkspaceId);else localStorage.removeItem(crmWorkspaceStorageKey)}catch(e){}
 return crmWorkspaces;
}
function currentCrmWorkspaceId(){return crmWorkspaceId;}
async function ensureSocialWorkspace(){
 if(!sb||!authUser)return null;
 if(socialWorkspaceId)return socialWorkspaceId;
 if(socialWorkspacePromise)return socialWorkspacePromise;
 socialWorkspacePromise=(async()=>{
  const {data,error}=await sb.rpc('sm_ensure_workspace');
  if(error){console.error('Social workspace initialization:',error);return null;}
  socialWorkspaceId=typeof data==='string'?data:(data?.workspace_id||data?.id||null);
  return socialWorkspaceId;
 })();
 try{return await socialWorkspacePromise;}finally{socialWorkspacePromise=null;}
}
const listeners = new Set();
function notify(){const state={authenticated:!!authUser,email:authUser?.email||'',mode:sb?'supabase':'local',workspaceId:crmWorkspaceId,workspaces:crmWorkspaces};listeners.forEach(fn=>{try{fn(state)}catch(e){console.error('CRMStore listener:',e)}})}
function makePersistentStorage(){return{getItem(k){try{return localStorage.getItem(k)}catch(e){return null}},setItem(k,v){try{localStorage.setItem(k,v)}catch(e){}},removeItem(k){try{localStorage.removeItem(k)}catch(e){}}}}
async function initSupabase(){
 if(!cfg.enabled||!cfg.url||!cfg.anonKey||cfg.anonKey.includes('YOUR_'))return false;
 try{
  const createClient=window.supabase?.createClient;
  if(typeof createClient!=='function')throw new Error('No se pudo cargar la biblioteca de Supabase. Comprueba la conexión y vuelve a cargar el CRM.');
  sb=createClient(cfg.url,cfg.anonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true,storage:makePersistentStorage()}});
  window.__SOMOS_SUPABASE_CLIENT__=sb;
  const {data,error}=await sb.auth.getSession();if(error)throw error;authUser=data?.session?.user||null;
  sb.auth.onAuthStateChange(async(_event,session)=>{authUser=session?.user||null;socialWorkspaceId=null;socialWorkspacePromise=null;crmWorkspaces=[];crmWorkspaceId=null;if(authUser)await loadCrmWorkspaces();notify()});authReady=true;if(authUser)await loadCrmWorkspaces();notify();return true;
 }catch(e){console.error('Supabase init error:',e);sb=null;authReady=false;notify();return false}
}
export const CRMStore={
 async init(){await initSupabase();if(sb&&authUser){await ensureSocialWorkspace();await loadCrmWorkspaces();}notify();return!!sb},
 async getSocialWorkspace(){return await ensureSocialWorkspace();},
 getWorkspaces(){return crmWorkspaces.slice()},
 getWorkspaceId(){return crmWorkspaceId},
 async listIntegrationCenter(){
  if(!sb||!authUser)return{ok:false,error:'Debes iniciar sesión para consultar las integraciones.',connections:[],accounts:[],events:[],metaEvents:[],jobs:[]};
  if(!crmWorkspaceId)return{ok:false,error:'No hay una empresa activa seleccionada.',connections:[],accounts:[],events:[],metaEvents:[],jobs:[]};
  const specs=[
   ['connections',()=>sb.from('crm_integration_connections').select('id,workspace_id,provider,connection_name,status,last_connected_at,last_sync_at,last_error_code,last_error_message,updated_at').eq('workspace_id',crmWorkspaceId).order('updated_at',{ascending:false}).limit(50)],
   ['accounts',()=>sb.from('crm_integration_accounts').select('id,workspace_id,connection_id,provider,display_name,account_type,status,last_verified_at,updated_at').eq('workspace_id',crmWorkspaceId).order('updated_at',{ascending:false}).limit(100)],
   ['events',()=>sb.from('crm_integration_events').select('id,provider,direction,event_type,status,error_code,error_message,attempts,received_at,processed_at').eq('workspace_id',crmWorkspaceId).order('received_at',{ascending:false}).limit(12)],
   ['jobs',()=>sb.from('crm_integration_jobs').select('id,job_type,status,attempts,last_error_code,last_error_message,created_at,finished_at').eq('workspace_id',crmWorkspaceId).order('created_at',{ascending:false}).limit(12)]
  ];
  const out={ok:true,error:null,connections:[],accounts:[],events:[],metaEvents:[],jobs:[],sourceErrors:{}};
  await Promise.all(specs.map(async([key,run])=>{try{const{data,error}=await withTimeout(run(),12000,`Consulta ${key} de integraciones`);if(error){out.sourceErrors[key]=error.message||String(error);out.ok=false}else out[key]=data||[]}catch(e){out.sourceErrors[key]=e?.message||String(e);out.ok=false}}));
  if(!out.connections.length&&Object.keys(out.sourceErrors).length)out.error='No fue posible leer el centro de integraciones. Revisa los permisos de lectura RLS para el usuario y la empresa activa.';
  return out;
 },
 async selectWorkspace(id){if(!crmWorkspaces.some(w=>w.workspace_id===id))return false;crmWorkspaceId=id;try{localStorage.setItem(crmWorkspaceStorageKey,id)}catch(e){}notify();return true},
 async startInstagramOAuth(){
  if(!sb||!authUser)return{ok:false,error:'Debes iniciar sesión en el CRM.'};
  const workspaceId=await ensureSocialWorkspace();
  if(!workspaceId)return{ok:false,error:'No fue posible obtener el workspace de Social Media.'};
  try{
   const{data,error}=await sb.functions.invoke('meta-oauth-start',{body:{workspace_id:workspaceId}});
   if(error)return{ok:false,error:error.message||'No fue posible iniciar la autorización de Instagram.'};
   const url=data?.authorization_url||data?.url;
   if(!data?.ok||!url)return{ok:false,error:data?.error||'La función no devolvió una URL de autorización válida.'};
   return{ok:true,url};
  }catch(e){return{ok:false,error:e?.message||String(e)}}
 },
 async startFacebookOAuth(){
  if(!sb||!authUser)return{ok:false,error:'Debes iniciar sesión en el CRM.'};
  const workspaceId=await ensureSocialWorkspace();
  if(!workspaceId)return{ok:false,error:'No fue posible obtener el workspace de Social Media.'};
  try{
   const{data,error}=await sb.functions.invoke('meta-facebook-oauth-start',{body:{workspace_id:workspaceId}});
   if(error)return{ok:false,error:error.message||'No fue posible iniciar la autorización de Facebook.'};
   const url=data?.authorization_url||data?.url;
   if(!data?.ok||!url)return{ok:false,error:data?.message||data?.error||'La función no devolvió una URL de autorización válida.'};
   return{ok:true,url};
  }catch(e){return{ok:false,error:e?.message||String(e)}}
 },
 async listMetaConnections(){
  if(!sb||!authUser)return{ok:false,error:'Debes iniciar sesión en el CRM.',connections:[]};
  try{
   const workspaceId=await ensureSocialWorkspace();
   if(!workspaceId)return{ok:false,error:'No fue posible obtener el workspace de Social Media.',connections:[]};
   const{data,error}=await withTimeout(sb.functions.invoke('meta-connections',{body:{workspace_id:workspaceId}}),12000,'Consulta de conexiones Meta');
   if(error)return{ok:false,error:error.message||'No fue posible consultar las conexiones.',connections:[]};
   const connections=Array.isArray(data?.connections)?data.connections:(Array.isArray(data?.data?.connections)?data.data.connections:[]);
   return{ok:data?.ok!==false,connections,error:data?.error||data?.message||null};
  }catch(e){return{ok:false,error:e?.message||String(e),connections:[]}}
 },
 async login(email,password){if(!sb)return{ok:false,error:'Supabase no está disponible. Recarga la página e inténtalo nuevamente.'};const{data,error}=await sb.auth.signInWithPassword({email,password});if(error)return{ok:false,error:error.message,code:error.code||'',status:error.status||0};authUser=data?.user||null;await loadCrmWorkspaces();if(!crmWorkspaces.length){await ensureSocialWorkspace();await loadCrmWorkspaces();}notify();return{ok:true}},
 async signUp(email,password){if(!sb)return{ok:false,error:'Supabase no está disponible. Recarga la página e inténtalo nuevamente.'};const redirectTo=window.location.href.split('#')[0];const{data,error}=await sb.auth.signUp({email,password,options:{emailRedirectTo:redirectTo}});if(error)return{ok:false,error:error.message,code:error.code||'',status:error.status||0};authUser=data?.session?.user||null;if(authUser){await loadCrmWorkspaces();if(!crmWorkspaces.length){await ensureSocialWorkspace();await loadCrmWorkspaces();}}notify();return{ok:true,confirmed:!!data?.session,user:data?.user||null,emailConfirmationRequired:!data?.session&&!!data?.user,confirmationSentAt:data?.user?.confirmation_sent_at||null}},
 async logout(){if(sb){const{error}=await sb.auth.signOut({scope:'local'});if(error)console.warn('Supabase signOut:',error)}authUser=null;crmWorkspaces=[];crmWorkspaceId=null;notify()},
 async list(){if(!sb||!authUser||!crmWorkspaceId)return[];const{data,error}=await sb.from('leads').select('*').eq('workspace_id',crmWorkspaceId).order('created_at',{ascending:false});if(error){console.error('Supabase leads:',error);return[]}return data||[]},
 async upsert(lead){if(!sb||!authUser||!crmWorkspaceId)return null;const payload={...lead,workspace_id:crmWorkspaceId,external_id:lead.external_id||lead.id,state:lead.state||lead.status||'Nuevo',next_date:lead.next_date||lead.next_action_date||null};delete payload.id;delete payload.status;delete payload.next_action_date;const{data,error}=await sb.from('leads').upsert(payload,{onConflict:'workspace_id,external_id'}).select().single();if(error){console.error(error);alert('No fue posible guardar en Supabase: '+error.message);return null}return data},
 async updateLead(id,patch){if(!sb||!authUser||!crmWorkspaceId||!id)return null;const {data,error}=await sb.from('leads').update({...patch,workspace_id:crmWorkspaceId}).eq('workspace_id',crmWorkspaceId).eq('id',id).select().single();if(error){console.warn('leads update:',error);return null}return data},
 async startLeadWorkflow(leadId){if(!sb||!authUser||!crmWorkspaceId||!leadId)return{ok:false,error:'Contexto de empresa o lead incompleto.'};const{data,error}=await sb.rpc('crm_workflow_start_lead',{p_lead_id:leadId});if(error){console.warn('workflow start:',error);return{ok:false,error:error.message||'No fue posible iniciar el workflow.'}}return{ok:true,execution_id:data}},
 async importMany(items){if(!sb||!authUser||!crmWorkspaceId)return false;const payload=items.map(x=>{const y={...x,workspace_id:crmWorkspaceId,external_id:x.external_id||x.id,state:x.state||x.status||'Nuevo',next_date:x.next_date||x.next_action_date||null};delete y.id;delete y.status;delete y.next_action_date;return y});const{error}=await sb.from('leads').upsert(payload,{onConflict:'workspace_id,external_id'});if(error){console.error(error);return false}return true},
 async saveLeadIntelligence(rows){if(!sb||!authUser||!rows?.length)return false;const payload=rows.map(x=>({...x,calculated_at:new Date().toISOString()}));const{error}=await sb.from('lead_intelligence').upsert(payload,{onConflict:'lead_id'});if(error){console.warn('lead_intelligence:',error);return false}return true},
 async listLeadIntelligence(){if(!sb||!authUser)return[];const{data,error}=await sb.from('lead_intelligence').select('*');if(error){console.warn('lead_intelligence:',error);return[]}return data||[]},
 async listSocialAccounts(){if(!sb||!authUser)return[];const{data,error}=await sb.from('social_accounts').select('*').order('platform');if(error){console.warn('social_accounts:',error);return[]}return data||[]},
 async listSocialMetrics(days=90){if(!sb||!authUser)return[];const from=new Date(Date.now()-days*86400000).toISOString().slice(0,10);const{data,error}=await sb.from('social_metrics').select('*').gte('metric_date',from).order('metric_date',{ascending:true});if(error){console.warn('social_metrics:',error);return[]}return data||[]},
 async listSocialAccountInsights(days=30){if(!sb||!authUser)return[];const workspaceId=await ensureSocialWorkspace();if(!workspaceId)return[];const from=new Date(Date.now()-days*86400000).toISOString().slice(0,10);const{data,error}=await sb.from('sm_account_insights_daily').select('*').eq('workspace_id',workspaceId).gte('metric_date',from).order('metric_date',{ascending:true});if(error){console.warn('sm_account_insights_daily:',error);return[]}return data||[]},
 async listSocialPostInsights(limit=50){if(!sb||!authUser)return[];const workspaceId=await ensureSocialWorkspace();if(!workspaceId)return[];const{data,error}=await sb.from('sm_post_insights').select('*').eq('workspace_id',workspaceId).order('published_at',{ascending:false}).limit(limit);if(error){console.warn('sm_post_insights:',error);return[]}return data||[]},
 async syncSocialInsights(){if(!sb||!authUser)return{ok:false,error:'Debes iniciar sesión en el CRM.'};const workspaceId=await ensureSocialWorkspace();if(!workspaceId)return{ok:false,error:'No se pudo determinar el workspace de Social Media.'};try{const{data,error}=await withTimeout(sb.functions.invoke('meta-insights',{body:{workspace_id:workspaceId}}),45000,'Sincronización de Insights');if(error)return{ok:false,error:error.message||'No fue posible consultar Insights de Meta.'};return data||{ok:false,error:'Meta no devolvió datos.'}}catch(e){return{ok:false,error:e?.message||String(e)}}},
 async saveSocialMetric(metric){if(!sb||!authUser)return false;const{error}=await sb.from('social_metrics').upsert(metric,{onConflict:'platform,account_id,metric_date'});if(error){console.warn('social_metrics:',error);return false}return true},
 async listEvents(days=90){if(!sb||!authUser||!crmWorkspaceId)return[];const from=new Date(Date.now()-days*86400000).toISOString();const{data,error}=await sb.from('commercial_events').select('*').eq('workspace_id',crmWorkspaceId).gte('created_at',from).order('created_at',{ascending:false});if(error){console.warn('commercial_events:',error);return[]}return data||[]},
 async listSocialSyncLogs(limit=20){if(!sb||!authUser)return[];const{data,error}=await sb.from('social_sync_logs').select('*').order('started_at',{ascending:false}).limit(limit);if(error){console.warn('social_sync_logs:',error);return[]}return data||[]},

 async listSocialPosts(limit=50){if(!sb||!authUser)return[];const{data,error}=await sb.from('social_posts').select('*').order('published_at',{ascending:false}).limit(limit);if(error){console.warn('social_posts:',error);return[]}return data||[]},
 async listContacts(query=''){if(!sb||!authUser||!crmWorkspaceId)return[];let q=sb.from('contacts').select('*').eq('workspace_id',crmWorkspaceId).order('updated_at',{ascending:false});if(query){const x=query.replace(/[,()]/g,' ');q=q.or(`name.ilike.%${x}%,phone.ilike.%${x}%,email.ilike.%${x}%,business.ilike.%${x}%`)}const{data,error}=await q.limit(200);if(error){console.warn('contacts:',error);return[]}return data||[]},
 async saveContact(contact){if(!sb||!authUser||!crmWorkspaceId)return null;const payload={...contact,workspace_id:crmWorkspaceId};delete payload.id;const{data,error}=await sb.from('contacts').upsert(payload,{onConflict:'workspace_id,phone'}).select().single();if(error){console.warn('contacts save:',error);return null}return data},
 async updateContact(id,patch){if(!sb||!authUser||!crmWorkspaceId||!id)return null;const{data,error}=await sb.from('contacts').update({...patch,workspace_id:crmWorkspaceId}).eq('workspace_id',crmWorkspaceId).eq('id',id).select().single();if(error){console.warn('contacts update:',error);return null}return data},
 async deleteContact(id){if(!sb||!authUser||!crmWorkspaceId||!id)return false;const{error}=await sb.from('contacts').delete().eq('workspace_id',crmWorkspaceId).eq('id',id);if(error){console.warn('contacts delete:',error);return false}return true},
 async listContactActivities(contactId){if(!sb||!authUser||!contactId)return[];const{data,error}=await sb.from('contact_activities').select('*').eq('contact_id',contactId).order('activity_at',{ascending:false}).limit(100);if(error){console.warn('contact_activities:',error);return[]}return data||[]},
 async saveContactActivity(activity){if(!sb||!authUser)return null;const payload={...activity};delete payload.id;const{data,error}=await sb.from('contact_activities').insert(payload).select().single();if(error){console.warn('contact_activities save:',error);return null}return data},
 async listPublicationCalendar(month){if(!sb||!authUser)return[];const org=await ensureSocialWorkspace();if(!org)return[];const start=`${month}-01`;const d=new Date(`${month}-01T00:00:00`);d.setMonth(d.getMonth()+1);const end=d.toISOString().slice(0,10);const{data,error}=await sb.from('social_publication_calendar').select('*').eq('organization_id',org).gte('scheduled_at',start).lt('scheduled_at',end).order('scheduled_at',{ascending:true});if(error){console.warn('social_publication_calendar:',error);return[]}return data||[]},
 async savePublication(item){if(!sb||!authUser)return null;const org=await ensureSocialWorkspace();if(!org)return null;const payload={...item,organization_id:org};delete payload.id;const{data,error}=await sb.from('social_publication_calendar').insert(payload).select().single();if(error){console.warn('publication calendar:',error);return null}return data},
 async uploadPublicationMedia(files){
  if(!sb||!authUser)return null;
  const org=await ensureSocialWorkspace();if(!org)return null;
  const selected=Array.from(files||[]);
  if(!selected.length)return[];
  if(selected.length>10)throw new Error('Máximo 10 archivos por publicación.');
  const allowed=['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime'];
  const uploaded=[];
  try{
   for(const file of selected){
    if(!allowed.includes(String(file.type||'').toLowerCase()))throw new Error(`Formato no permitido: ${file.name||'archivo'}`);
    if(!file.size||file.size>100*1024*1024)throw new Error(`Archivo vacío o superior a 100 MB: ${file.name||'archivo'}`);
    const safeName=String(file.name||'archivo').normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g,'-').slice(-90)||'archivo';
    const path=`${org}/${crypto.randomUUID()}-${safeName}`;
    const{error}=await sb.storage.from('sm-media-assets').upload(path,file,{contentType:file.type,upsert:false,cacheControl:'3600'});
    if(error)throw error;
    uploaded.push({path,name:file.name||safeName,mime_type:file.type,size_bytes:file.size});
   }
   return uploaded;
  }catch(error){
   if(uploaded.length){const{error:cleanupError}=await sb.storage.from('sm-media-assets').remove(uploaded.map(x=>x.path));if(cleanupError)console.warn('social media upload cleanup:',cleanupError);}
   console.error('social media upload:',error);
   throw new Error(error?.message||'No fue posible subir los archivos multimedia.');
  }
 },
 async getPublicationMediaUrl(path,expiresIn=3600){
  if(!sb||!authUser||!path)return null;
  const org=await ensureSocialWorkspace();if(!org)return null;
  const normalized=String(path).replace(/^\/+/, '');
  if(!normalized.startsWith(`${org}/`)){console.warn('Social media path outside current workspace.');return null;}
  const{data,error}=await sb.storage.from('sm-media-assets').createSignedUrl(normalized,expiresIn);
  if(error){console.warn('social media signed URL:',error);return null;}
  return data?.signedUrl||null;
 },
 async removePublicationMedia(paths){
  if(!sb||!authUser||!Array.isArray(paths)||!paths.length)return false;
  const org=await ensureSocialWorkspace();if(!org)return false;
  const safePaths=paths.map(String).filter(path=>path.startsWith(`${org}/`));
  if(!safePaths.length)return true;
  const{error}=await sb.storage.from('sm-media-assets').remove(safePaths);
  if(error){console.warn('social media cleanup:',error);return false;}
  return true;
 },
 async updatePublication(id,patch){if(!sb||!authUser||!id)return null;const org=await ensureSocialWorkspace();if(!org)return null;const safePatch={...patch};delete safePatch.organization_id;const{data,error}=await sb.from('social_publication_calendar').update(safePatch).eq('id',id).eq('organization_id',org).select().single();if(error){console.warn('publication calendar update:',error);return null}return data},
 async deletePublication(id){if(!sb||!authUser||!id)return false;const org=await ensureSocialWorkspace();if(!org)return false;const{error}=await sb.from('social_publication_calendar').delete().eq('id',id).eq('organization_id',org);if(error){console.warn('publication calendar delete:',error);return false}return true},
 async listContactsRange(days=3650){
  if(!sb||!authUser||!crmWorkspaceId)return[];
  const from=new Date(Date.now()-days*86400000).toISOString();
  const {data,error}=await sb.from('contacts').select('*').eq('workspace_id',crmWorkspaceId).gte('created_at',from).order('created_at',{ascending:true}).limit(1000);
  if(error){console.warn('contacts range:',error);return[]} return data||[];
 },
 async listContactActivitiesRange(days=365){
  if(!sb||!authUser)return[];
  const from=new Date(Date.now()-days*86400000).toISOString();
  const {data,error}=await sb.from('contact_activities').select('*').gte('activity_at',from).order('activity_at',{ascending:true}).limit(2000);
  if(error){console.warn('contact_activities range:',error);return[]} return data||[];
 },
 async listLeadActivitiesRange(days=365){
  if(!sb||!authUser||!crmWorkspaceId)return[];
  const from=new Date(Date.now()-days*86400000).toISOString();
  const {data,error}=await sb.from('lead_activities').select('*').eq('workspace_id',crmWorkspaceId).gte('created_at',from).order('created_at',{ascending:true}).limit(2000);
  if(error){console.warn('lead_activities range:',error);return[]} return data||[];
 },
 async listWhatsAppMessagesRange(days=365){
  if(!sb||!authUser)return[];
  const from=new Date(Date.now()-days*86400000).toISOString();
  const {data,error}=await sb.from('whatsapp_messages').select('id,direction,message_type,message_timestamp,created_at').gte('message_timestamp',from).order('message_timestamp',{ascending:true}).limit(5000);
  if(error){console.warn('whatsapp_messages range:',error);return[]} return data||[];
 },
 async listPublicationCalendarRange(days=365){
  if(!sb||!authUser)return[];
  const org=await ensureSocialWorkspace();if(!org)return[];
  const from=new Date(Date.now()-days*86400000).toISOString();
  const to=new Date(Date.now()+86400000).toISOString();
  const {data,error}=await sb.from('social_publication_calendar').select('*').eq('organization_id',org).gte('scheduled_at',from).lt('scheduled_at',to).order('scheduled_at',{ascending:true}).limit(2000);
  if(error){console.warn('social_publication_calendar range:',error);return[]} return data||[];
 },
 async listSocialPostsRange(days=365){
  if(!sb||!authUser)return[];
  const from=new Date(Date.now()-days*86400000).toISOString();
  const {data,error}=await sb.from('social_posts').select('*').gte('published_at',from).order('published_at',{ascending:true}).limit(2000);
  if(error){console.warn('social_posts range:',error);return[]} return data||[];
 },
 async syncSocialPosts(){
  if(!sb||!authUser)return{ok:false,error:'Debes iniciar sesión en el CRM.'};
  try{
   const {data,error}=await sb.functions.invoke('meta-posts',{body:{}});
   if(error)return{ok:false,error:error.message||'No fue posible sincronizar publicaciones.'};
   return data||{ok:false,error:'La función de publicaciones no devolvió datos.'};
  }catch(e){return{ok:false,error:e?.message||String(e)}}
 },
 async syncMeta(){
  if(!sb||!authUser)return{ok:false,error:'Debes iniciar sesión en el CRM.'};
  try{
   const {data,error}=await withTimeout(sb.functions.invoke('meta-sync',{body:{}}),25000,'Sincronización Meta');
   if(error)return{ok:false,error:error.message||'No fue posible ejecutar la sincronización Meta.'};
   return data||{ok:false,error:'La función Meta no devolvió datos.'};
  }catch(e){return{ok:false,error:e?.message||String(e)}}
 },
 async resolveCommercialContact(customer){
  if(!sb||!authUser||!customer?.customer_name)return null;
  const phone=String(customer.customer_phone||'').replace(/\D/g,'');
  const email=String(customer.customer_email||'').trim().toLowerCase();
  if(!crmWorkspaceId)return null;
  let q=sb.from('contacts').select('*').eq('workspace_id',crmWorkspaceId).limit(1000);
  if(phone)q=q.not('phone','is',null);
  else if(email)q=q.not('email','is',null);
  else return null;
  const{data,error}=await q;
  if(error){console.warn('commercial contact lookup:',error);return null;}
  const rows=data||[];
  let match=phone?rows.find(x=>String(x.phone||'').replace(/\D/g,'')===phone):rows.find(x=>String(x.email||'').trim().toLowerCase()===email);
  const patch={workspace_id:crmWorkspaceId,name:String(customer.customer_name).trim(),business:customer.customer_business||null,email:customer.customer_email||null,phone:customer.customer_phone||null,contact_type:'Cliente',lead_id:customer.lead_id||null,source:'CRM comercial'};
  if(match){
   const update={};
   for(const k of ['name','business','email','phone','lead_id'])if((!match[k]||k==='lead_id')&&patch[k])update[k]=patch[k];
   if(Object.keys(update).length){const{data:updated,error:updateError}=await sb.from('contacts').update(update).eq('workspace_id',crmWorkspaceId).eq('id',match.id).select().single();if(updateError)console.warn('commercial contact update:',updateError);else match=updated||match;}
   return match.id;
  }
  let result;
  if(phone){const{data:created,error:createError}=await sb.from('contacts').upsert(patch,{onConflict:'workspace_id,phone'}).select().single();if(createError){console.warn('commercial contact create:',createError);return null;}result=created;}
  else {const{data:created,error:createError}=await sb.from('contacts').insert(patch).select().single();if(createError){console.warn('commercial contact create:',createError);return null;}result=created;}
  return result?.id||null;
 },
 async listCatalog(){if(!sb||!authUser)return[];const{data,error}=await sb.from('crm_catalog').select('*').order('name',{ascending:true});if(error){console.warn('crm_catalog:',error);return[]}return data||[]},
 async saveCatalog(item){if(!sb||!authUser)return null;const payload={...item,created_by:authUser.id};delete payload.id;const{data,error}=await sb.from('crm_catalog').insert(payload).select().single();if(error){console.warn('crm_catalog save:',error);return null}return data},
 async updateCatalog(id,patch){if(!sb||!authUser||!id)return null;const payload={...patch,updated_at:new Date().toISOString()};delete payload.id;const{data,error}=await sb.from('crm_catalog').update(payload).eq('id',id).select().single();if(error){console.warn('crm_catalog update:',error);return null}return data},
 async listQuotes(){if(!sb||!authUser||!crmWorkspaceId)return[];const{data,error}=await sb.from('crm_quotes').select('*').eq('workspace_id',crmWorkspaceId).order('created_at',{ascending:false});if(error){console.warn('crm_quotes:',error);return[]};return data||[]},
 async getQuote(id){if(!sb||!authUser||!crmWorkspaceId||!id)return null;const{data,error}=await sb.from('crm_quotes').select('*').eq('workspace_id',crmWorkspaceId).eq('id',id).single();if(error){console.warn('crm_quote get:',error);return null};return data},
 async saveQuote(quote){if(!sb||!authUser||!crmWorkspaceId)return null;const contact_id=quote.contact_id||await this.resolveCommercialContact(quote);const payload={...quote,workspace_id:crmWorkspaceId,contact_id,created_by:authUser.id};delete payload.id;const{data,error}=await sb.from('crm_quotes').insert(payload).select().single();if(error){console.warn('crm_quote save:',error);return null};return data},
 async updateQuote(id,patch){if(!sb||!authUser||!crmWorkspaceId||!id)return null;const payload={...patch,workspace_id:crmWorkspaceId,updated_at:new Date().toISOString()};delete payload.id;const{data,error}=await sb.from('crm_quotes').update(payload).eq('workspace_id',crmWorkspaceId).eq('id',id).select().single();if(error){console.warn('crm_quote update:',error);return null};return data},
 async deleteQuote(id){if(!sb||!authUser||!crmWorkspaceId||!id)return false;const{error}=await sb.from('crm_quotes').delete().eq('workspace_id',crmWorkspaceId).eq('id',id);if(error){console.warn('crm_quote delete:',error);return false}return true},
 async listWorkspaceMembers(){if(!sb||!authUser||!crmWorkspaceId)return[];const{data,error}=await sb.from('sm_members').select('user_id,role').eq('workspace_id',crmWorkspaceId);if(error){console.error('No se pudieron cargar miembros de sm_members:',error);throw new Error(error.message||'Error consultando los miembros del workspace.')}return data||[]},
 getCurrentUserId(){return authUser?.id||null},
 async acceptQuoteWithWorkOrders(quoteId,saleNumber,assignments){if(!sb||!authUser||!crmWorkspaceId)return{ok:false,error:'No hay sesión o empresa activa.'};const{data,error}=await sb.rpc('crm_accept_quote_with_work_orders',{p_quote_id:quoteId,p_sale_number:saleNumber,p_assignments:assignments});if(error){console.error('crm_accept_quote_with_work_orders:',error);return{ok:false,error:error.message||'No fue posible aceptar la cotización.'}}return data||{ok:false,error:'Supabase no devolvió confirmación.'}},

 async listWorkOrders(){
  if(!sb||!authUser||!crmWorkspaceId)return[];
  const{data,error}=await sb.from('crm_work_orders').select('*').eq('workspace_id',crmWorkspaceId).order('due_date',{ascending:true});
  if(error){console.error('crm_work_orders:',error);throw new Error(error.message||'No se pudieron cargar las órdenes de trabajo.')}
  return data||[];
 },
 async listWorkOrderLogs(workOrderId){
  if(!sb||!authUser||!crmWorkspaceId||!workOrderId)return[];
  const{data,error}=await sb.from('crm_work_order_logs').select('*').eq('workspace_id',crmWorkspaceId).eq('work_order_id',workOrderId).order('created_at',{ascending:false});
  if(error){console.warn('crm_work_order_logs:',error);return[]}return data||[];
 },
 async updateWorkOrder(id,patch,eventType='status_changed'){
  if(!sb||!authUser||!crmWorkspaceId||!id)throw new Error('No hay sesión o empresa activa.');
  const{data:oldRow,error:readError}=await sb.from('crm_work_orders').select('*').eq('workspace_id',crmWorkspaceId).eq('id',id).single();
  if(readError)throw readError;
  const payload={...patch,updated_at:new Date().toISOString()};delete payload.id;delete payload.workspace_id;
  const{data,error}=await sb.from('crm_work_orders').update(payload).eq('workspace_id',crmWorkspaceId).eq('id',id).select().single();
  if(error)throw error;
  const keys=Object.keys(payload).filter(k=>oldRow[k]!==data[k]);
  if(keys.length){
   const old_values={},new_values={};keys.forEach(k=>{old_values[k]=oldRow[k];new_values[k]=data[k]});
   const logType=keys.includes('assigned_to')?'reassigned':(keys.some(k=>['start_date','due_date'].includes(k))?'date_changed':(keys.includes('progress')?'progress_changed':(keys.includes('status')&&data.status==='delivered'?'delivered':eventType)));
   const{error:logError}=await sb.from('crm_work_order_logs').insert({workspace_id:crmWorkspaceId,work_order_id:id,event_type:logType,old_values,new_values,actor_id:authUser.id,note:payload.notes||null});
   if(logError)console.warn('No se pudo registrar el log de la orden:',logError);
  }
  return data;
 },
 async listSales(days=3650){
  if(!sb||!authUser||!crmWorkspaceId)return[];
  const from=new Date(Date.now()-days*86400000).toISOString();
  const{data,error}=await sb.from('crm_sales').select('*').eq('workspace_id',crmWorkspaceId).gte('sale_date',from.slice(0,10)).order('sale_date',{ascending:false});
  if(error){console.warn('crm_sales:',error);return[]}
  return data||[];
 },
 async getSale(id){
  if(!sb||!authUser||!crmWorkspaceId||!id)return null;
  const{data,error}=await sb.from('crm_sales').select('*').eq('workspace_id',crmWorkspaceId).eq('id',id).single();
  if(error){console.warn('crm_sale get:',error);return null}
  return data;
 },
 async saveSale(sale){
  if(!sb||!authUser||!crmWorkspaceId)return null;
  const contact_id=sale.contact_id||await this.resolveCommercialContact(sale);
  const payload={...sale,workspace_id:crmWorkspaceId,contact_id,created_by:authUser.id};
  delete payload.id;
  const{data,error}=await sb.from('crm_sales').insert(payload).select().single();
  if(error){console.warn('crm_sale save:',error);return null}
  return data;
 },
 async updateSale(id,patch){
  if(!sb||!authUser||!crmWorkspaceId||!id)return null;
  const payload={...patch,workspace_id:crmWorkspaceId,updated_at:new Date().toISOString()};
  delete payload.id;
  const{data,error}=await sb.from('crm_sales').update(payload).eq('workspace_id',crmWorkspaceId).eq('id',id).select().single();
  if(error){console.warn('crm_sale update:',error);return null}
  return data;
 },
 async listDocuments(){
  if(!sb||!authUser||!crmWorkspaceId)return[];
  const{data,error}=await sb.from('crm_documents').select('*').eq('workspace_id',crmWorkspaceId).order('issue_date',{ascending:false});
  if(error){console.warn('crm_documents list:',error);return[]}return data||[];
 },
 async saveDocument(document){
  if(!sb||!authUser||!crmWorkspaceId)throw new Error('No hay una sesión autenticada de Supabase. Cierra sesión e ingresa nuevamente.');
  // Compatibilidad con el esquema documental previo de NUVORA.
  const payload={...document,workspace_id:crmWorkspaceId,created_by:authUser.id};
  payload.title=String(document.title||`${document.document_type||'Documento'}${document.folio?` N° ${document.folio}`:''}`).slice(0,240);
  payload.document_date=document.issue_date||document.document_date||new Date().toISOString().slice(0,10);
  delete payload.id;
  const{data,error}=await sb.from('crm_documents').insert(payload).select().single();
  if(error){
   console.error('NV-05.3 crm_documents INSERT failed',error);
   const diagnostic=[error.code&&`Código: ${error.code}`,error.message&&`Mensaje: ${error.message}`,error.details&&`Detalle: ${error.details}`,error.hint&&`Sugerencia: ${error.hint}`].filter(Boolean).join('\n');
   const ex=new Error(diagnostic||'Supabase rechazó el registro sin entregar detalles.');ex.code=error.code;ex.details=error.details;ex.hint=error.hint;throw ex;
  }
  return data;
 },
 async updateDocument(id,patch){
  if(!sb||!authUser||!crmWorkspaceId||!id)return null;
  const payload={...patch,workspace_id:crmWorkspaceId,updated_at:new Date().toISOString()};
  if(patch.document_type||patch.folio)payload.title=String(patch.title||`${patch.document_type||'Documento'}${patch.folio?` N° ${patch.folio}`:''}`).slice(0,240);
  if(patch.issue_date)payload.document_date=patch.issue_date;
  delete payload.id;
  const{data,error}=await sb.from('crm_documents').update(payload).eq('workspace_id',crmWorkspaceId).eq('id',id).select().single();
  if(error){
   console.error('NV-05.3 crm_documents UPDATE failed',error);
   const diagnostic=[error.code&&`Código: ${error.code}`,error.message&&`Mensaje: ${error.message}`,error.details&&`Detalle: ${error.details}`,error.hint&&`Sugerencia: ${error.hint}`].filter(Boolean).join('\n');
   const ex=new Error(diagnostic||'Supabase rechazó la actualización sin entregar detalles.');ex.code=error.code;ex.details=error.details;ex.hint=error.hint;throw ex;
  }
  return data;
 },
 async deleteDocument(id){
  if(!sb||!authUser||!crmWorkspaceId||!id)return false;
  const{error}=await sb.from('crm_documents').delete().eq('workspace_id',crmWorkspaceId).eq('id',id);
  if(error){console.warn('crm_documents delete:',error);return false}return true;
 },
 async uploadDocumentFile(file,documentId){
  if(!sb||!authUser||!file||!documentId)throw new Error('Sesión o documento no disponible.');
  const allowed=['application/pdf','application/xml','text/xml','image/jpeg','image/png'];
  const isXml=file.name.toLowerCase().endsWith('.xml');
  if((!allowed.includes(file.type)&&!isXml)||file.size>10*1024*1024)throw new Error('Formato no permitido o archivo superior a 10 MB.');
  const ext=isXml?'xml':file.type==='application/pdf'?'pdf':file.type==='image/png'?'png':'jpg';
  const path=`${authUser.id}/${documentId}/${Date.now()}.${ext}`;
  const{error:upErr}=await sb.storage.from('crm-document-files').upload(path,file,{upsert:false,contentType:file.type||'application/xml'});
  if(upErr)throw upErr;
  const{error}=await sb.from('crm_documents').update({file_path:path}).eq('workspace_id',crmWorkspaceId).eq('id',documentId);
  if(error)throw error;return path;
 },
 async getDocumentFileUrl(documentId){
  if(!sb||!authUser||!documentId)return null;
  const{data:row,error:rowErr}=await sb.from('crm_documents').select('file_path').eq('workspace_id',crmWorkspaceId).eq('id',documentId).single();
  if(rowErr||!row?.file_path)return null;
  const{data,error}=await sb.storage.from('crm-document-files').createSignedUrl(row.file_path,300);
  if(error){console.warn('crm document file:',error);return null}return data?.signedUrl||null;
 },
 async listExpenses(){
  if(!sb||!authUser)return[];
  // crm_expenses no tiene workspace_id: el aislamiento lo aplica RLS por created_by.
  // Generar primero las ocurrencias vencidas para que el listado y todos los KPI
  // consuman la misma fuente de movimientos reales.
  try{await this.generateDueRecurringExpenses()}catch(err){console.error('crm recurring generation:',err)}
  const{data,error}=await sb.from('crm_expenses').select('*').order('expense_date',{ascending:false});
  if(error){console.error('crm_expenses list:',error);throw new Error(error.message||'No fue posible consultar los gastos.')}return data||[];
 },
 async saveExpense(expense){
  if(!sb||!authUser)return null;
  const payload={...expense,created_by:authUser.id};delete payload.id;delete payload.workspace_id;
  const{data,error}=await sb.from('crm_expenses').insert(payload).select().single();
  if(error){console.error('crm_expenses save:',error);return{__error:true,message:error.message,code:error.code,details:error.details,hint:error.hint}}return data;
 },
 async updateExpense(id,patch){
  if(!sb||!authUser||!id)return null;
  const payload={...patch,updated_at:new Date().toISOString()};delete payload.id;delete payload.workspace_id;
  const{data,error}=await sb.from('crm_expenses').update(payload).eq('id',id).select().maybeSingle();
  if(error){console.error('crm_expenses update:',error);return null}return data||null;
 },
 async deleteExpense(id){
  if(!sb||!authUser||!id)return false;
  const{data,error}=await sb.from('crm_expenses').delete().eq('id',id).select('id');
  if(error){console.error('crm_expenses delete:',error);return false}return Array.isArray(data)&&data.length>0;
 },
 async listExpenseCategories(){
  if(!sb||!authUser)return[];
  const{data,error}=await sb.from('crm_expense_categories').select('*').eq('is_active',true).order('name');
  if(error){console.warn('crm expense categories:',error);return[]}return data||[];
 },
 async seedExpenseCategories(){
  if(!sb||!authUser)return null;
  const{data,error}=await sb.rpc('crm_seed_expense_categories');
  if(error){console.warn('crm seed expense categories:',error);return null}return data;
 },
 async saveExpenseCategory(category){
  if(!sb||!authUser)return null;
  const payload={...category,created_by:authUser.id};delete payload.id;
  const{data,error}=await sb.from('crm_expense_categories').insert(payload).select().single();
  if(error){console.warn('crm save expense category:',error);return null}return data;
 },
 async listRecurringExpenses(){
  if(!sb||!authUser)return[];
  const{data,error}=await sb.from('crm_recurring_expenses').select('*').order('created_at',{ascending:true});
  if(error){console.error('crm recurring expenses:',error);throw new Error(error.message||'No fue posible consultar las reglas recurrentes.')}
  // Consolida duplicados idénticos existentes en la vista, conservando el registro más antiguo.
  const unique=new Map();
  for(const row of (data||[])){
   const key=[row.created_by||'',String(row.description||'').trim().toLocaleLowerCase(),String(row.category||'').trim().toLocaleLowerCase(),Number(row.amount||0),row.frequency||'',Number(row.interval_count||1),row.start_date||'',row.end_date||''].join('|');
   if(!unique.has(key))unique.set(key,row);
  }
  return [...unique.values()].sort((a,b)=>String(a.next_run_date||'').localeCompare(String(b.next_run_date||'')));
 },
 async saveRecurringExpense(rule){
  if(!sb||!authUser)return null;
  // Idempotencia de aplicación: una regla idéntica activa no se inserta otra vez.
  const existing=await this.listRecurringExpenses();
  const signature=x=>[authUser.id,String(x.description||'').trim().toLocaleLowerCase(),String(x.category||'').trim().toLocaleLowerCase(),Number(x.amount||0),x.frequency||'',Number(x.interval_count||1),x.start_date||'',x.end_date||''].join('|');
  const wanted=signature(rule),match=existing.find(x=>signature(x)===wanted&&x.status==='Activo');
  if(match)return match;
  const payload={...rule,created_by:authUser.id};delete payload.id;delete payload.workspace_id;
  const{data,error}=await sb.from('crm_recurring_expenses').insert(payload).select().single();
  if(error){console.error('crm save recurring expense:',error);return{__error:true,message:error.message,code:error.code,details:error.details,hint:error.hint}}return data;
 },
 async generateDueRecurringExpenses(today=null){
  if(!sb||!authUser)return{created:0};
  if(!today){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const dateParts=Object.fromEntries(parts.map(x=>[x.type,x.value]));today=`${dateParts.year}-${dateParts.month}-${dateParts.day}`;}
  const rules=await this.listRecurringExpenses();let created=0;
  const addPeriod=(date,frequency,interval)=>{
   const [y,m,d]=String(date).split('-').map(Number),n=Math.max(1,Number(interval)||1);let dt;
   if(frequency==='Semanal')dt=new Date(Date.UTC(y,m-1,d+7*n));
   else if(frequency==='Quincenal')dt=new Date(Date.UTC(y,m-1,d+14*n));
   else if(frequency==='Mensual'||frequency==='Trimestral'||frequency==='Semestral'||frequency==='Anual'){
    const months=(frequency==='Mensual'?1:frequency==='Trimestral'?3:frequency==='Semestral'?6:12)*n;
    const first=new Date(Date.UTC(y,m-1+months,1));const lastDay=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();dt=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),Math.min(d,lastDay)));
   }else return null;
   return dt.toISOString().slice(0,10);
  };
  for(const rule of rules){
   if(rule.status!=='Activo'||!rule.next_run_date)continue;
   let due=String(rule.next_run_date).slice(0,10),loops=0;
   while(due<=today&&loops<24&&(!rule.end_date||due<=String(rule.end_date).slice(0,10))){
    const payload={expense_date:due,due_date:due,description:rule.description,category:rule.category,expense_type:rule.expense_type||'Fijo',vendor_name:rule.vendor_name||null,amount:Number(rule.amount||0),currency:rule.currency||'CLP',payment_method:rule.payment_method||null,status:'Pendiente',notes:rule.notes||null,recurrence_frequency:rule.frequency||'Unico',recurrence_interval:Number(rule.interval_count||1),recurring_expense_id:rule.id,recurrence_period_date:due,created_by:authUser.id};
    const{data,error}=await sb.from('crm_expenses').insert(payload).select('id').maybeSingle();
    if(error&&error.code!=='23505'){console.error('crm recurring occurrence:',error);throw new Error(error.message||'No fue posible generar el gasto recurrente.')}
    if(data?.id)created++;
    const next=addPeriod(due,rule.frequency,rule.interval_count);
    if(!next)break;
    due=next;loops++;
   }
   if(loops>0){
    const patch={next_run_date:due,updated_at:new Date().toISOString()};
    if(rule.end_date&&due>String(rule.end_date).slice(0,10))patch.status='Finalizado';
    const{error}=await sb.from('crm_recurring_expenses').update(patch).eq('id',rule.id);
    if(error){console.error('crm recurring schedule:',error);throw new Error(error.message||'No fue posible actualizar la próxima fecha recurrente.')}
   }
  }
  return{created};
 },
 async updateRecurringExpense(id,patch){
  if(!sb||!authUser||!id)return null;
  const payload={...patch,updated_at:new Date().toISOString()};delete payload.id;
  const{data,error}=await sb.from('crm_recurring_expenses').update(payload).eq('id',id).select().single();
  if(error){console.warn('crm update recurring expense:',error);return null}return data;
 },
 async deleteRecurringExpense(id){
  if(!sb||!authUser||!id)return false;
  const{error}=await sb.from('crm_recurring_expenses').delete().eq('id',id);
  if(error){console.warn('crm delete recurring expense:',error);return false}return !error;
 },
 async listSalePaymentsRange(fromDate,toDate){
  if(!sb||!authUser||!crmWorkspaceId)return[];
  let query=sb.from('crm_sale_payments').select('*').eq('workspace_id',crmWorkspaceId).order('payment_date',{ascending:true});
  if(fromDate)query=query.gte('payment_date',`${fromDate}T00:00:00`);
  if(toDate)query=query.lte('payment_date',`${toDate}T23:59:59.999`);
  const{data,error}=await query;
  if(error){console.warn('crm_sale_payments range:',error);return[]}return data||[];
 },
 async getCashflowOpeningBalance(){
  if(!sb||!authUser)return null;
  const{data,error}=await sb.from('crm_cashflow_settings').select('*').eq('created_by',authUser.id).maybeSingle();
  if(error){console.warn('crm cashflow settings:',error);return null}return data||null;
 },
 async saveCashflowOpeningBalance(amount){
  if(!sb||!authUser)return false;
  const{error}=await sb.from('crm_cashflow_settings').upsert({created_by:authUser.id,opening_balance:amount,updated_at:new Date().toISOString()},{onConflict:'created_by'}); 
  if(error){console.warn('crm cashflow settings save:',error);return false}return true;
 },
 async listExpenseBudgets(){
  if(!sb||!authUser)return[];
  const{data,error}=await sb.from('crm_expense_budgets').select('*').eq('status','Activo').order('period_start',{ascending:false});
  if(error){console.warn('crm expense budgets:',error);return[]}return data||[];
 },
 async saveExpenseBudget(budget){
  if(!sb||!authUser)return null;
  const payload={...budget,created_by:authUser.id};delete payload.id;
  const{data,error}=await sb.from('crm_expense_budgets').upsert(payload,{onConflict:'created_by,category_name,period_start,period_end'}).select().single();
  if(error){console.warn('crm expense budget save:',error);return null}return data;
 },
 async archiveExpenseBudget(id){
  if(!sb||!authUser||!id)return false;
  const{error}=await sb.from('crm_expense_budgets').update({status:'Archivado',updated_at:new Date().toISOString()}).eq('id',id);
  if(error){console.warn('crm expense budget archive:',error);return false}return true;
 },
 async listSalePayments(saleId){
  if(!sb||!authUser||!crmWorkspaceId||!saleId)return[];
  const{data,error}=await sb.from('crm_sale_payments').select('*').eq('workspace_id',crmWorkspaceId).eq('sale_id',saleId).order('payment_date',{ascending:false});
  if(error){console.warn('crm_sale_payments list:',error);return[]}return data||[];
 },
 async registerSalePayment(saleId,payment){
  if(!sb||!authUser||!crmWorkspaceId||!saleId)return null;
  const idempotencyKey=payment.idempotency_key||((globalThis.crypto?.randomUUID)?globalThis.crypto.randomUUID():`${Date.now()}-${Math.random().toString(16).slice(2)}-${authUser.id}`);
  const{data,error}=await sb.rpc('crm_register_sale_payment',{p_sale_id:saleId,p_amount:payment.amount,p_payment_method:payment.payment_method,p_payment_date:payment.payment_date,p_idempotency_key:idempotencyKey,p_reference:payment.reference,p_receipt_number:payment.receipt_number,p_notes:payment.notes});
  if(error){console.warn('crm_register_sale_payment:',error);return null}return data;
 },
 async uploadSalePaymentReceipt(file,saleId,paymentId){
  if(!sb||!authUser||!crmWorkspaceId||!file||!saleId||!paymentId)return null;
  const allowed=['application/pdf','image/jpeg','image/png'];
  if(!allowed.includes(file.type)||file.size>10*1024*1024)throw new Error('Formato no permitido o archivo superior a 10 MB.');
  const ext=file.type==='application/pdf'?'pdf':file.type==='image/png'?'png':'jpg';
  const path=`${authUser.id}/${saleId}/${paymentId}-${Date.now()}.${ext}`;
  const{error:uploadError}=await sb.storage.from('crm-payment-receipts').upload(path,file,{upsert:false,contentType:file.type});
  if(uploadError)throw uploadError;
  const{error:updateError}=await sb.rpc('crm_set_sale_payment_receipt',{p_payment_id:paymentId,p_receipt_path:path});
  if(updateError){console.warn('No se pudo asociar el comprobante:',updateError);throw updateError;}
  return path;
 },
 async getSalePaymentReceiptUrl(paymentId){
  if(!sb||!authUser||!crmWorkspaceId||!paymentId)return null;
  const{data:row,error:rowError}=await sb.from('crm_sale_payments').select('receipt_path').eq('workspace_id',crmWorkspaceId).eq('id',paymentId).single();
  if(rowError||!row?.receipt_path)return null;
  const{data,error}=await sb.storage.from('crm-payment-receipts').createSignedUrl(row.receipt_path,300);
  if(error){console.warn('Comprobante:',error);return null;}return data?.signedUrl||null;
 },
 async listWorkflowDefinitions(){if(!sb||!authUser||!crmWorkspaceId)return[];const{data,error}=await sb.from('crm_workflow_definitions').select('*,crm_workflow_stages(*)').eq('workspace_id',crmWorkspaceId).order('created_at',{ascending:true});if(error){console.warn('workflows:',error);return[]}return data||[]},
 async listWorkflowExecutions(entityType='lead',limit=100){if(!sb||!authUser||!crmWorkspaceId)return[];const{data,error}=await sb.from('crm_workflow_executions').select('*,crm_workflow_definitions(name,code),crm_workflow_stages(name,code)').eq('workspace_id',crmWorkspaceId).eq('entity_type',entityType).order('last_transition_at',{ascending:false}).limit(limit);if(error){console.warn('workflow executions:',error);return[]}return data||[]},
 async listWorkflowLogs(executionId){if(!sb||!authUser||!crmWorkspaceId||!executionId)return[];const{data,error}=await sb.from('crm_workflow_logs').select('*').eq('workspace_id',crmWorkspaceId).eq('execution_id',executionId).order('created_at',{ascending:false}).limit(100);if(error){console.warn('workflow logs:',error);return[]}return data||[]},
 async transitionLeadWorkflow(leadId,toStageCode,note=''){if(!sb||!authUser||!crmWorkspaceId||!leadId||!toStageCode)return{ok:false,error:'Contexto de empresa o datos incompletos.'};const key=(globalThis.crypto?.randomUUID?.()||`${Date.now()}-${Math.random().toString(16).slice(2)}`);const{data,error}=await sb.rpc('crm_workflow_transition_lead',{p_lead_id:leadId,p_to_stage_code:toStageCode,p_idempotency_key:key,p_note:note||null});if(error){console.warn('workflow transition:',error);return{ok:false,error:error.message||'No fue posible cambiar de etapa.'}}return data||{ok:false,error:'El motor no devolvió confirmación.'}},
 async startLeadWorkflow(leadId){if(!sb||!authUser||!crmWorkspaceId||!leadId)return null;const{data,error}=await sb.rpc('crm_workflow_start_lead',{p_lead_id:leadId});if(error){console.warn('workflow start:',error);return null}return data},
 async subscribeRealtime(callback){
  if(!sb||!authUser||typeof callback!=='function')return null;
  const channel=sb.channel('somos-crm-b108')
    .on('postgres_changes',{event:'*',schema:'public',table:'leads'},payload=>callback({table:'leads',payload}))
    .on('postgres_changes',{event:'*',schema:'public',table:'contacts'},payload=>callback({table:'contacts',payload}))
    // Mensajes entrantes/salientes: necesario para refrescar bandeja e historial.
    .on('postgres_changes',{event:'*',schema:'public',table:'whatsapp_messages'},payload=>callback({table:'whatsapp_messages',payload}))
    .on('postgres_changes',{event:'*',schema:'public',table:'contact_activities'},payload=>callback({table:'contact_activities',payload}))
    .on('postgres_changes',{event:'*',schema:'public',table:'social_publication_calendar'},payload=>callback({table:'social_publication_calendar',payload}))
    .on('postgres_changes',{event:'*',schema:'public',table:'social_posts'},payload=>callback({table:'social_posts',payload}))
    .on('postgres_changes',{event:'*',schema:'public',table:'social_metrics'},payload=>callback({table:'social_metrics',payload}))
    .on('postgres_changes',{event:'*',schema:'public',table:'crm_catalog'},payload=>callback({table:'crm_catalog',payload}))
    .on('postgres_changes',{event:'*',schema:'public',table:'crm_quotes'},payload=>callback({table:'crm_quotes',payload}))
    .on('postgres_changes',{event:'*',schema:'public',table:'crm_sales'},payload=>callback({table:'crm_sales',payload}))
    // NV-04: refresca indicadores, tablas y distribución ante cambios en gastos.
    .on('postgres_changes',{event:'*',schema:'public',table:'crm_expenses'},payload=>callback({table:'crm_expenses',payload}))
    .on('postgres_changes',{event:'*',schema:'public',table:'crm_recurring_expenses'},payload=>callback({table:'crm_recurring_expenses',payload}))
    .subscribe((status,error)=>{if(status==='CHANNEL_ERROR'||status==='TIMED_OUT')console.warn('CRM Realtime:',status,error)});
  return channel;
 },
 async listMailAccounts(){
  if(!sb||!authUser||!crmWorkspaceId)return[];
  const{data,error}=await sb.from('crm_mail_accounts').select('id,email_address,display_name,connection_status,last_sync_at,created_at').eq('workspace_id',crmWorkspaceId).order('created_at',{ascending:false});
  if(error)throw error;return data||[];
 },
 async listMailThreads(limit=150){
  if(!sb||!authUser||!crmWorkspaceId)return[];
  const{data,error}=await sb.from('crm_mail_threads').select('id,account_id,subject,status,category,participants,last_message_at,created_at,contact_id,lead_id').eq('workspace_id',crmWorkspaceId).order('last_message_at',{ascending:false}).limit(Math.min(Math.max(Number(limit)||150,1),250));
  if(error)throw error;return data||[];
 },
 async listMailMessages(threadId){
  if(!sb||!authUser||!crmWorkspaceId||!threadId)return[];
  const{data,error}=await sb.from('crm_mail_messages').select('id,thread_id,direction,delivery_status,from_email,from_name,to_recipients,cc_recipients,subject,body_text,body_html,received_at,sent_at,created_at').eq('workspace_id',crmWorkspaceId).eq('thread_id',threadId).order('received_at',{ascending:true}).limit(250);
  if(error)throw error;return data||[];
 },
 get authenticated(){return!!authUser},get requiresLogin(){return!!sb},mode:'local',get ready(){return authReady},onStateChange:null
};
listeners.add(state=>{if(typeof CRMStore.onStateChange==='function')CRMStore.onStateChange(state)});
