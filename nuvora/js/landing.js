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
