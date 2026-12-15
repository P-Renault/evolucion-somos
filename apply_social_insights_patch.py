from pathlib import Path
import sys

html_path = Path("crm.html")
data_path = Path("crm-data.js")
if not html_path.exists() or not data_path.exists():
    sys.exit("Ejecuta desde la carpeta raíz del repositorio (crm.html y crm-data.js).")

html = html_path.read_text(encoding="utf-8")
data = data_path.read_text(encoding="utf-8")

data_anchor = " async listSocialMetrics(days=90){if(!sb||!authUser)return[];const from=new Date(Date.now()-days*86400000).toISOString().slice(0,10);const{data,error}=await sb.from('social_metrics').select('*').gte('metric_date',from).order('metric_date',{ascending:true});if(error){console.warn('social_metrics:',error);return[]}return data||[]},"
data_add = data_anchor + """
 async listSocialAccountInsights(days=30){if(!sb||!authUser)return[];const workspaceId=await ensureSocialWorkspace();if(!workspaceId)return[];const from=new Date(Date.now()-days*86400000).toISOString().slice(0,10);const{data,error}=await sb.from('sm_account_insights_daily').select('*').eq('workspace_id',workspaceId).gte('metric_date',from).order('metric_date',{ascending:true});if(error){console.warn('sm_account_insights_daily:',error);return[]}return data||[]},
 async listSocialPostInsights(limit=50){if(!sb||!authUser)return[];const workspaceId=await ensureSocialWorkspace();if(!workspaceId)return[];const{data,error}=await sb.from('sm_post_insights').select('*').eq('workspace_id',workspaceId).order('published_at',{ascending:false}).limit(limit);if(error){console.warn('sm_post_insights:',error);return[]}return data||[]},
 async syncSocialInsights(){if(!sb||!authUser)return{ok:false,error:'Debes iniciar sesión en el CRM.'};const workspaceId=await ensureSocialWorkspace();if(!workspaceId)return{ok:false,error:'No se pudo determinar el workspace de Social Media.'};try{const{data,error}=await sb.functions.invoke('meta-insights',{body:{workspace_id:workspaceId}});if(error)return{ok:false,error:error.message||'No fue posible consultar Insights de Meta.'};return data||{ok:false,error:'Meta no devolvió datos.'}}catch(e){return{ok:false,error:e?.message||String(e)}}},"""

if data_anchor in data:
    data = data.replace(data_anchor, data_add, 1)
elif "async listSocialAccountInsights(days=30)" not in data:
    sys.exit("No se encontró el bloque de métricas esperado en crm-data.js; no se guardaron cambios.")

button = '  <button class="btnx" id="socialRefresh">Actualizar datos guardados</button>'
if 'id="socialInsightsSync"' not in html:
    if button not in html:
        sys.exit("No se encontró el botón socialRefresh en crm.html.")
    html = html.replace(button, button + '\\n  <button class="btnx primary" id="socialInsightsSync" type="button">Actualizar Insights reales</button>', 1)

html = html.replace('  <button class="btnx" id="socialSeed">Cargar métrica de prueba</button>\\n', '')

cards = ' <div class="social-grid" id="socialCards"></div>'
panel = """
 <div class="social-grid" id="socialCards"></div>
 <section class="intel-panel" id="socialInsightsPanel" style="margin-top:10px">
  <div class="wa-eyebrow">META GRAPH API · INSIGHTS</div>
  <h3>Analítica real de cuentas y publicaciones</h3>
  <p class="muted-note">Las métricas no disponibles por permisos o tipo de cuenta se muestran como «—».</p>
  <span class="tag" id="socialInsightsUpdated">Sin consulta</span>
  <div class="social-grid" id="socialInsightsCards" style="margin-top:12px"></div>
  <h3>Rendimiento de publicaciones</h3>
  <div style="overflow:auto"><table class="intel-table"><thead><tr><th>Fecha</th><th>Canal</th><th>Formato</th><th>Alcance</th><th>Visualizaciones</th><th>Me gusta</th><th>Comentarios</th><th>Compartidos</th><th>Guardados</th><th>Interacciones</th></tr></thead><tbody id="socialInsightsPostRows"><tr><td colspan="10">Aún no hay Insights sincronizados.</td></tr></tbody></table></div>
 </section>
"""
if 'id="socialInsightsPanel"' not in html:
    if cards not in html:
        sys.exit("No se encontró socialCards en crm.html.")
    html = html.replace(cards, panel, 1)

render_anchor = " $('#socialAccounts').innerHTML=(socialAccounts.length"
render = """
 const accountInsights=await CRMStore.listSocialAccountInsights(30);
 const postInsights=await CRMStore.listSocialPostInsights(50);
 const latestByAccount={};
 for(const row of accountInsights){const key=row.platform+'|'+row.external_account_id;if(!latestByAccount[key]||String(row.metric_date)>String(latestByAccount[key].metric_date))latestByAccount[key]=row;}
 const latestInsights=Object.values(latestByAccount);
 const fmtInsight=v=>v===null||v===undefined?'—':Number(v).toLocaleString('es-CL');
 $('#socialInsightsCards').innerHTML=['facebook','instagram'].map(platform=>{
  const row=latestInsights.find(x=>x.platform===platform);
  const metrics=[['Seguidores',row?.followers],['Alcance',row?.reach],['Impresiones',row?.impressions],['Visitas al perfil',row?.profile_views],['Clics web',row?.website_clicks],['Visualizaciones',row?.views],['Interacciones',row?.total_interactions]];
  return `<article class="social-card"><h3>${platform.toUpperCase()}</h3><div class="muted-note">Último registro: ${row?.metric_date||'sin datos'}</div><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;margin-top:10px">${metrics.map(([label,value])=>`<div><small>${label}</small><b style="font-size:18px;display:block">${fmtInsight(value)}</b></div>`).join('')}</div></article>`;
 }).join('');
 $('#socialInsightsPostRows').innerHTML=postInsights.length?postInsights.map(p=>`<tr><td>${p.published_at?new Date(p.published_at).toLocaleDateString('es-CL'):'—'}</td><td>${esc(p.platform)}</td><td>${esc(p.media_type||'—')}</td><td>${fmtInsight(p.reach)}</td><td>${fmtInsight(p.views??p.impressions)}</td><td>${fmtInsight(p.likes)}</td><td>${fmtInsight(p.comments)}</td><td>${fmtInsight(p.shares)}</td><td>${fmtInsight(p.saves)}</td><td>${fmtInsight(p.total_interactions)}</td></tr>`).join(''):'<tr><td colspan="10">Sin Insights de publicaciones. Ejecuta «Actualizar Insights reales».</td></tr>';
 const latestFetch=latestInsights.map(x=>x.fetched_at).filter(Boolean).sort().at(-1);
 $('#socialInsightsUpdated').textContent=latestFetch?'Actualizado '+new Date(latestFetch).toLocaleString('es-CL'):'Sin consulta de Insights';
"""
if "CRMStore.listSocialAccountInsights(30)" not in html:
    if render_anchor not in html:
        sys.exit("No se encontró el punto de renderizado en crm.html.")
    html = html.replace(render_anchor, render + render_anchor, 1)

handler_anchor = "if($('#socialRefresh')) $('#socialRefresh').onclick=renderSocial;"
handler = handler_anchor + """
if($('#socialInsightsSync')) $('#socialInsightsSync').onclick=async()=>{const b=$('#socialInsightsSync'),s=$('#socialSyncStatus');b.disabled=true;b.textContent='Consultando Meta…';s.textContent='Obteniendo Insights reales…';try{const r=await CRMStore.syncSocialInsights();await renderSocial();if(r?.ok){s.textContent=`Insights actualizados · ${r.accounts_synced||0} cuentas · ${r.posts_synced||0} publicaciones`;alert(`Cuentas: ${r.accounts_synced||0}\\nPublicaciones: ${r.posts_synced||0}\\nPeriodo: ${r.period?.since||'—'} a ${r.period?.until||'—'}`)}else{const detail=r?.message||r?.error||r?.code||'Revisa permisos y configuración de Meta.';s.textContent='Insights parciales o error';alert('No se completó la consulta de Insights.\\n\\n'+detail)}}catch(e){s.textContent='Error de Insights';alert(e?.message||String(e))}finally{b.disabled=false;b.textContent='Actualizar Insights reales'}};"""
if "if($('#socialInsightsSync'))" not in html:
    if handler_anchor not in html:
        sys.exit("No se encontró el manejador socialRefresh en crm.html.")
    html = html.replace(handler_anchor, handler, 1)

data_path.write_text(data, encoding="utf-8")
html_path.write_text(html, encoding="utf-8")
print("Parche aplicado. Revisa `git diff` antes de subir crm.html y crm-data.js.")
