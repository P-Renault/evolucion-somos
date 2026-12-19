/* NUVORA landing: navegación, año y catálogo de funcionalidades */
const menu=document.querySelector('.menu'),nav=document.querySelector('.nav');
if(menu&&nav){menu.addEventListener('click',()=>{const open=nav.classList.toggle('open');menu.setAttribute('aria-expanded',String(open));menu.textContent=open?'×':'☰';});nav.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>{nav.classList.remove('open');menu.setAttribute('aria-expanded','false');menu.textContent='☰';}));}
const year=document.getElementById('year');if(year)year.textContent=new Date().getFullYear();

const featureItems=[
['Gestión de Clientes','Centraliza tus contactos, historial y oportunidades en una sola vista.','<circle cx="12" cy="8" r="3.2"/><path d="M5 20c.7-3.2 3-5 7-5s6.3 1.8 7 5"/><path d="M18 5.5a3 3 0 0 1 0 5.8M19 15c1.8.7 2.8 2.1 3 4"/>'],
['Pipeline de Ventas','Controla cada oportunidad comercial desde el primer contacto hasta el cierre.','<path d="M3 5h18l-7 8v5l-4 2v-7z"/>'],
['Calendario y Actividades','Organiza tareas, reuniones, recordatorios y seguimientos de tu equipo.','<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18M8 14h3M8 17h6"/>'],
['Marketing Integrado','Planifica contenido y coordina tus canales sociales desde el CRM.','<path d="M3 11v2a2 2 0 0 0 2 2h2l9 5V4l-9 5H5a2 2 0 0 0-2 2z"/><path d="M18 9l3-2M18 15l3 2"/>'],
['Inteligencia Artificial','Asistencia inteligente para redactar, analizar información y priorizar acciones.','<rect x="5" y="7" width="14" height="12" rx="3"/><path d="M9 12h.01M15 12h.01M9 16h6M12 3v4M3 11H5M19 11h2"/>'],
['Reportes y Analítica','Toma decisiones con datos reales y una lectura clara del rendimiento.','<path d="M4 20V11h4v9M10 20V5h4v15M16 20V8h4v12M3 20h18"/>'],
['Automatizaciones','Ahorra tiempo con flujos de trabajo personalizados y procesos conectados.','<path d="M20 7v5h-5"/><path d="M20 12a8 8 0 1 0 2 5"/><path d="M12 8v4l3 2"/>'],
['Integraciones','Conecta WhatsApp, Meta, correo, formularios y herramientas de tu operación.','<rect x="3" y="7" width="18" height="10" rx="3"/><path d="M8 12h8M12 9v6M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>']
];
const grid=document.getElementById('nuvoraFeatures');
if(grid)grid.innerHTML=featureItems.map((item,i)=>`<article class="feature-card"><span class="feature-icon" aria-hidden="true"><svg viewBox="0 0 24 24">${item[2]}</svg></span><h3>${item[0]}</h3><p>${item[1]}</p></article>`).join('');


// Ecosistema visual de canales: iconografía vectorial dinámica, sin imágenes externas.
const channelNodes=[
  {id:'wa',name:'WhatsApp Business',className:'wa',color:'#25D366',svg:'<path d="M20.5 11.7a8.5 8.5 0 0 1-12.6 7.4L3 20l1-4.7a8.5 8.5 0 1 1 16.5-3.6Z"/><path d="M8.2 8.1c.3-.6.6-.6 1-.6h.5c.2 0 .4.1.5.4l.8 1.9c.1.3.1.5-.1.7l-.6.7c-.2.2-.2.4 0 .7.7 1.1 1.6 1.9 2.8 2.4.3.1.5.1.7-.1l.8-.9c.2-.2.4-.3.7-.2l1.8.9c.3.1.4.3.4.5 0 .5-.3 1.4-.9 1.8-.6.5-1.4.7-2.2.5-1.2-.3-2.7-1-4.2-2.3-1.3-1.2-2.2-2.6-2.5-3.7-.3-.9 0-1.9.5-2.7Z"/>'},
  {id:'facebook',name:'Facebook',className:'fb',color:'#1877F2',svg:'<path fill="currentColor" stroke="none" d="M13.4 21v-8h2.7l.4-3.1h-3.1v-2c0-.9.3-1.5 1.6-1.5h1.7V3.6c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3v2.1H7.2V13H10v8z"/>'},
  {id:'instagram',name:'Instagram',className:'ig',color:'#E4405F',svg:'<rect x="3.2" y="3.2" width="17.6" height="17.6" rx="5.2"/><circle cx="12" cy="12" r="4.1"/><circle cx="17.8" cy="6.4" r="1" fill="currentColor" stroke="none"/>'},
  {id:'email',name:'Correo electrónico',className:'mail',color:'#39C7E8',svg:'<rect x="2.8" y="5" width="18.4" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>'},
  {id:'meta',name:'Meta',className:'meta',color:'#0866FF',svg:'<path d="M3.2 15.8c2.2-6.1 5-10.1 7.4-10.1 3.4 0 7 12.6 10.2 12.6 1.2 0 2.1-1.1 2.1-3.1 0-4.4-3.4-9.5-7.1-9.5-3.5 0-7 9.5-9.5 13.1-1.1 1.5-2 2-3 2-1.7 0-2.6-1.5-2.6-3.5 0-.5.1-1 .2-1.5"/>'}
];
const channelContainer=document.getElementById('nuvoraChannelNodes');
if(channelContainer){
  channelContainer.innerHTML=channelNodes.map(item=>`<div class="channel-node ${item.className}" role="img" aria-label="${item.name}" title="${item.name}" style="--channel-color:${item.color}"><svg viewBox="0 0 24 24" aria-hidden="true">${item.svg}</svg></div>`).join('');
}
