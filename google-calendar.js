/* One-way copy of the dashboard calendars into Google Calendar.
   Reads the saved dashboard data only; it never writes to the dashboard storage. */
(() => {
 'use strict';
 // OAuth "Web application" client ID from Google Cloud. It is public by design (not a secret).
 const CLIENT_ID='863615336559-vdsvccnv5oio1jc7mc6ljvgu9crsgu0u.apps.googleusercontent.com';
 const KEY='chechu_creative_dashboard_v1';
 const SCOPES='https://www.googleapis.com/auth/calendar.app.created https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.readonly';
 const EVENTS_KEY='chechu_gcal_events_v1'; // per-device cache of Google events, never uploaded
 const API='https://www.googleapis.com/calendar/v3';
 const PREFIX='ch';
 const IG_STATES={empty:'Empty Day',pending:'pendiente de hacer',editing:'terminar en Canva/Inshot',draft:'en borradores IG',scheduled:'Programado en IG'};
 const CALENDARS=[
  {key:'tasks',summary:'CHECHU · Tareas',description:'Tareas con fecha del dashboard CHECHU. Se actualiza desde el dashboard.'},
  {key:'armenia',summary:'CHECHU · IG Armenia',description:'Calendario de contenido de Instagram de Chechu Armenia. Se actualiza desde el dashboard.'},
  {key:'joy',summary:'CHECHU · IG JOY',description:'Calendario de contenido de Instagram de JOY by Chechu. Se actualiza desde el dashboard.'}
 ];
 const ISO=/^\d{4}-\d{2}-\d{2}$/;
 let token=null,tokenExpires=0,tokenClient=null,pendingToken=null,busy=false;
 let lastStatus=(()=>{try{return localStorage.getItem('chechu_gcal_last_sync')||''}catch{return ''}})();

 const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 // Google event IDs allow only 0-9 and a-v, so the stable dashboard key is hex encoded.
 const eventId=key=>PREFIX+Array.from(new TextEncoder().encode(key),b=>b.toString(16).padStart(2,'0')).join('');
 const nextDay=date=>{const d=new Date(date+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+1);return d.toISOString().slice(0,10)};
 const allDay=(date,summary,description)=>({summary,description,start:{date},end:{date:nextDay(date)},transparency:'transparent'});

 function readData(){try{return JSON.parse(window.dashboardStore.getItem(KEY))||{}}catch{return {}}}

 function desiredEvents(data){
  const out={tasks:new Map(),armenia:new Map(),joy:new Map()};
  const sections=Array.isArray(data.sections)?data.sections:[];
  const sectionName=id=>sections.find(s=>s.id===id)?.name||'';
  const subName=(sid,id)=>sections.find(s=>s.id===sid)?.subs?.find(x=>x.id===id)?.name||'';
  for(const t of Array.isArray(data.tasks)?data.tasks:[]){
   if(!t||!t.id||!ISO.test(t.date||'')||!String(t.title||'').trim())continue;
   const area=[sectionName(t.section),subName(t.section,t.sub)].filter(Boolean).join(' · ');
   const description=[area,t.priority?'Prioridad: '+t.priority:'',t.status?'Estado: '+t.status:'',t.description||'','— Desde CHECHU Dashboard'].filter(Boolean).join('\n');
   out.tasks.set(eventId('task:'+t.id),allDay(t.date,(t.status==='Done'?'✓ ':'')+String(t.title).trim(),description));
  }
  for(const scope of ['armenia','joy']){
   const days=data.instagramContent?.[scope];if(!days||typeof days!=='object')continue;
   for(const [date,entry] of Object.entries(days)){
    const title=String(entry?.title||'').trim();if(!ISO.test(date)||!title)continue;
    const state=IG_STATES[entry.status]&&entry.status!=='empty'?IG_STATES[entry.status]:'';
    const id=eventId('ig:'+scope+':'+(entry.id||date));
    if(out[scope].has(id))continue;
    out[scope].set(id,allDay(date,'📷 '+title+(state?' · '+state:''),[state?'Estado: '+state:'','Instagram '+(sectionName(scope)||scope),'— Desde CHECHU Dashboard'].filter(Boolean).join('\n')));
   }
  }
  return out;
 }

 function loadGis(){
  if(window.google?.accounts?.oauth2)return Promise.resolve();
  return new Promise((resolve,reject)=>{
   let s=document.querySelector('script[data-gis]');
   if(!s){s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.async=true;s.dataset.gis='1';document.head.append(s)}
   s.addEventListener('load',()=>resolve(),{once:true});s.addEventListener('error',()=>reject(new Error('No se pudo cargar el inicio de sesión de Google. Revisá la conexión.')),{once:true});
  });
 }
 function ensureClient(){
  if(tokenClient||!window.google?.accounts?.oauth2)return;
  tokenClient=window.google.accounts.oauth2.initTokenClient({client_id:CLIENT_ID,scope:SCOPES,callback:r=>{
   const p=pendingToken;pendingToken=null;if(!p)return;
   if(r.error||!r.access_token){p.reject(new Error('Google no dio permiso. Probá de nuevo y aceptá el acceso al calendario.'));return}
   if(!window.google.accounts.oauth2.hasGrantedAllScopes(r,...SCOPES.split(' '))){p.reject(new Error('Hace falta marcar los permisos del calendario en la ventana de Google.'));return}
   token=r.access_token;tokenExpires=Date.now()+(Number(r.expires_in)||3600)*1000-60000;p.resolve(token);
  },error_callback:e=>{const p=pendingToken;pendingToken=null;p?.reject(new Error(e?.type==='popup_closed'?'Se cerró la ventana de Google antes de terminar.':'La ventana de Google no se pudo abrir. Permití las ventanas emergentes para este sitio.'))}});
 }
 // Must run synchronously inside the click so the browser allows the Google popup.
 function requestToken(){
  if(token&&Date.now()<tokenExpires)return Promise.resolve(token);
  ensureClient();if(!tokenClient)return Promise.reject(new Error('El inicio de sesión de Google todavía está cargando. Probá de nuevo en unos segundos.'));
  return new Promise((resolve,reject)=>{pendingToken={resolve,reject};tokenClient.requestAccessToken({prompt:token?'':'consent'})});
 }

 async function api(method,path,body,ok=[]){
  for(let attempt=0;;attempt++){
   const res=await fetch(API+path,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
   if(res.ok)return res.status===204?null:res.json();
   if(ok.includes(res.status))return {status:res.status};
   if((res.status===429||res.status===403||res.status>=500)&&attempt<4){const text=await res.text();if(res.status!==403||/rate|quota/i.test(text)){await new Promise(r=>setTimeout(r,800*2**attempt));continue}}
   if(res.status===401){token=null;throw new Error('El permiso de Google venció. Tocá Sincronizar otra vez.')}
   throw new Error('Google respondió con un error ('+res.status+').');
  }
 }
 async function findCalendars(){
  const found={},others=[];let page='';
  do{const r=await api('GET','/users/me/calendarList?maxResults=250'+(page?'&pageToken='+encodeURIComponent(page):''));
   for(const c of r.items||[]){const def=CALENDARS.find(d=>d.summary===c.summary);if(def){if(!found[def.key]&&c.accessRole==='owner')found[def.key]=c.id}else if(c.selected||c.primary)others.push({id:c.id,name:c.summaryOverride||c.summary||'',color:c.backgroundColor||'#9aa7b5'})}
   page=r.nextPageToken||''}while(page);
  findCalendars.others=others;
  for(const def of CALENDARS)if(!found[def.key]){const c=await api('POST','/calendars',{summary:def.summary,description:def.description,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'});found[def.key]=c.id}
  return found;
 }
 async function listEvents(calId){
  const all=new Map();let page='';
  do{const r=await api('GET','/calendars/'+encodeURIComponent(calId)+'/events?showDeleted=true&maxResults=2500&fields=nextPageToken,items(id,status,summary,description,start,end,transparency)'+(page?'&pageToken='+encodeURIComponent(page):''));
   for(const e of r.items||[])all.set(e.id,e);page=r.nextPageToken||''}while(page);
  return all;
 }
 const same=(a,b)=>a.status!=='cancelled'&&a.summary===b.summary&&(a.description||'')===b.description&&a.start?.date===b.start.date&&a.end?.date===b.end.date;
 async function syncCalendar(calId,wanted,progress){
  const existing=await listEvents(calId),stats={added:0,updated:0,removed:0};
  const base='/calendars/'+encodeURIComponent(calId)+'/events';
  for(const [id,ev] of wanted){
   const cur=existing.get(id);
   if(cur&&same(cur,ev))continue;
   if(cur){await api('PUT',base+'/'+id,{...ev,status:'confirmed'});stats.updated++}
   else{const r=await api('POST',base,{...ev,id},[409]);if(r?.status===409)await api('PUT',base+'/'+id,{...ev,status:'confirmed'});stats.added++}
   progress();
  }
  // Only events this dashboard created are removed; anything added by hand in Google stays.
  for(const [id,cur] of existing)if(id.startsWith(PREFIX)&&cur.status!=='cancelled'&&!wanted.has(id)){await api('DELETE',base+'/'+id,null,[404,410]);stats.removed++;progress()}
  return stats;
 }

 const localISO=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
 async function readGoogleEvents(calendars){
  const now=new Date(),from=new Date(now.getFullYear(),now.getMonth()-3,1),to=new Date(now.getFullYear()+1,now.getMonth()+1,1),list=[];
  for(const cal of calendars){
   let page='';
   do{const r=await api('GET','/calendars/'+encodeURIComponent(cal.id)+'/events?singleEvents=true&orderBy=startTime&maxResults=2500&timeMin='+encodeURIComponent(from.toISOString())+'&timeMax='+encodeURIComponent(to.toISOString())+'&fields=nextPageToken,items(status,summary,start,end)'+(page?'&pageToken='+encodeURIComponent(page):''),null,[403,404]);
    if(r?.status)break;
    for(const e of r.items||[]){
     if(e.status==='cancelled')continue;
     const title=String(e.summary||'(sin título)').slice(0,200);
     if(e.start?.date){let d=new Date(e.start.date+'T12:00:00');const end=new Date((e.end?.date||e.start.date)+'T12:00:00');let n=0;do{list.push({date:localISO(d),title,cal:cal.name,color:cal.color});d.setDate(d.getDate()+1)}while(d<end&&++n<62)}
     else if(e.start?.dateTime){const d=new Date(e.start.dateTime);list.push({date:localISO(d),time:String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0'),title,cal:cal.name,color:cal.color})}
    }
    page=r.nextPageToken||''}while(page);
  }
  list.sort((a,b)=>(a.date+(a.time||'')).localeCompare(b.date+(b.time||'')));
  try{window.dashboardStore.setItem(EVENTS_KEY,JSON.stringify({savedAt:Date.now(),events:list}))}catch{}
  document.dispatchEvent(new Event('dashboard-gcal-updated'));
  return list.length;
 }
 function googleEventsOn(date){try{return (JSON.parse(window.dashboardStore.getItem(EVENTS_KEY))?.events||[]).filter(e=>e.date===date)}catch{return []}}

 function setStatus(text){lastStatus=text;document.querySelectorAll('[data-gcal-status]').forEach(el=>el.textContent=text)}
 async function run(button){
  if(busy)return;
  if(!CLIENT_ID){setStatus('Falta conectar la credencial de Google. Todavía no se puede sincronizar.');return}
  busy=true;button.disabled=true;
  try{
   setStatus('Esperando permiso de Google…');
   await requestToken();
   setStatus('Buscando tus calendarios en Google…');
   const ids=await findCalendars(),wanted=desiredEvents(readData());
   let done=0;const total={added:0,updated:0,removed:0};
   for(const def of CALENDARS){
    setStatus('Sincronizando '+def.summary+'…');
    const s=await syncCalendar(ids[def.key],wanted[def.key],()=>setStatus('Sincronizando '+def.summary+'… ('+(++done)+' cambios)'));
    total.added+=s.added;total.updated+=s.updated;total.removed+=s.removed;
   }
   setStatus('Trayendo los eventos de tu Google Calendar…');
   const read=await readGoogleEvents(findCalendars.others||[]);
   const now=new Date(),when=[now.getDate(),now.getMonth()+1].map(n=>String(n).padStart(2,'0')).join('/')+'/'+now.getFullYear();
   const msg='Listo. Última sincronización: '+when+' '+now.toLocaleTimeString('es',{hour:'2-digit',minute:'2-digit'})+'. '+(total.added+total.updated+total.removed?total.added+' nuevos, '+total.updated+' actualizados, '+total.removed+' quitados.':'Google ya estaba al día.')+' '+read+' eventos de Google en el calendario.';
   setStatus(msg);try{localStorage.setItem('chechu_gcal_last_sync',msg)}catch{}
  }catch(e){setStatus(e?.message||'No se pudo sincronizar. Tus datos del dashboard no cambiaron.')}
  finally{busy=false;document.querySelectorAll('[data-gcal-sync]').forEach(b=>b.disabled=false)}
 }

 window.dashboardGoogleCalendar={
  panel:()=>`<div class="gcal-sync"><p class="notice">El botón hace dos cosas: copia a tu Google Calendar tres calendarios separados (<b>CHECHU · Tareas</b>, <b>CHECHU · IG Armenia</b> y <b>CHECHU · IG JOY</b>) y trae los eventos de tu Google Calendar para verlos en este calendario. Los eventos de Google se ven acá pero se editan en Google.</p><div class="row"><button type="button" class="btn primary" data-gcal-sync${busy?' disabled':''}>Sincronizar con Google</button></div><p class="muted" data-gcal-status role="status">${esc(lastStatus)}</p></div>`,
  desiredEvents,eventId,googleEventsOn
 };
 document.addEventListener('click',e=>{const b=e.target.closest('[data-gcal-sync]');if(b){e.preventDefault();run(b)}});
 if(CLIENT_ID)document.addEventListener('DOMContentLoaded',()=>loadGis().then(ensureClient).catch(()=>{}));
})();
