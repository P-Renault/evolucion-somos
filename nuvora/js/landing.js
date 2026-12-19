const menu=document.querySelector('.menu');const nav=document.querySelector('.nav');if(menu&&nav){menu.addEventListener('click',()=>{const open=nav.classList.toggle('open');menu.setAttribute('aria-expanded',String(open));menu.textContent=open?'×':'☰'});nav.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>{nav.classList.remove('open');menu.setAttribute('aria-expanded','false');menu.textContent='☰'}));}const y=document.getElementById('year');if(y)y.textContent=new Date().getFullYear();

// Canales renderizados desde una configuración de datos; los logotipos son SVG inline, no imágenes externas.
const channelNodes=document.getElementById('channelNodes');
if(channelNodes){
  const channels=[
    {id:'whatsapp',name:'WhatsApp Business',className:'whatsapp',label:'WhatsApp',svg:'<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 3.5A12 12 0 0 0 5.7 21.7L4 28l6.5-1.7A12 12 0 1 0 16 3.5Z"/><path d="M12.1 10.2c-.4-.9-.8-.9-1.2-.9h-1c-.4 0-1 .2-1.5.8s-1.9 1.8-1.9 4.4 1.9 5.1 2.2 5.4 3.7 5.9 9.1 7.9c4.5 1.8 5.4 1.4 6.4 1.3s3.2-1.3 3.7-2.6.5-2.4.4-2.6-.5-.4-1-.7l-3.4-1.7c-.5-.2-.8-.4-1.2.4s-1.4 1.7-1.7 2.1-.6.4-1.1.1a13.7 13.7 0 0 1-4-2.5 15 15 0 0 1-2.8-3.5c-.3-.5 0-.8.2-1.1l.8-.9.5-.9c.2-.4.1-.7 0-1Z" transform="translate(2 0) scale(.85)"/></svg>'},
    {id:'facebook',name:'Facebook',className:'facebook',label:'Facebook',svg:'<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M19.2 29V17.4h3.9l.6-4.5h-4.5V10c0-1.3.4-2.2 2.3-2.2h2.4v-4A31 31 0 0 0 20.4 3c-3.5 0-5.9 2.1-5.9 6.1v3.8h-4v4.5h4V29Z"/></svg>'},
    {id:'instagram',name:'Instagram',className:'instagram',label:'Instagram',svg:'<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="4" y="4" width="24" height="24" rx="7"/><circle cx="16" cy="16" r="5.5"/><circle class="dot" cx="23.5" cy="8.8" r="1.6"/></svg>'},
    {id:'email',name:'Correo electrónico',className:'email',label:'Correo',svg:'<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3.5" y="6.5" width="25" height="19" rx="3"/><path d="m5 9 11 9 11-9"/></svg>'},
    {id:'meta',name:'Meta',className:'meta',label:'Meta',svg:'<svg viewBox="0 0 40 28" aria-hidden="true"><path d="M4 20C8 5 14 3 20 15s10 12 16-7M4 20c5 7 10 3 15-6S29 1 36 8"/></svg>'}
  ];
  channelNodes.innerHTML=channels.map((channel,index)=>`<div class="channel-node node-${channel.id}" style="--node-index:${index}" role="img" aria-label="${channel.name}" title="${channel.name}"><span class="brand-logo ${channel.className}">${channel.svg}</span></div>`).join('');
}
