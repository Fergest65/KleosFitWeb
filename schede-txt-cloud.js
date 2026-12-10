(() => {
 const controls=document.querySelector('[data-txt-cloud]');
 const select=controls.querySelector('select'),status=controls.querySelector('[role="status"]');
 const refresh=controls.querySelector('[data-cloud-refresh]'),save=controls.querySelector('[data-cloud-save]');
 const duplicate=controls.querySelector('[data-cloud-duplicate]');
 const login=document.createElement('a');
 login.href='./index.html';login.textContent='Accedi a Kleos';login.className='txtCloudLogin';login.hidden=true;
 controls.append(login);
 const editorMode=Boolean(save),limit=10*1024*1024,ownerKey='kleos-txt-offline-owner';
 const publicCache='public-monitor', guestCache='public-editor';
 let authenticated=false;
 const cachedOwner=()=>editorMode?(localStorage.getItem(ownerKey)||guestCache):publicCache;
 let busy=false,selected='',available=new Map(),offline=new Map(),database,authBound=false;
 function report(text){status.textContent=text;}
 function cache(mode,operation){
  database??=new Promise((resolve,reject)=>{
   const request=indexedDB.open('kleos-txt-offline',1);
   request.onupgradeneeded=()=>request.result.createObjectStore('sheets');
   request.onsuccess=()=>resolve(request.result);
   request.onerror=()=>reject(request.error);
  });
  return database.then(db=>new Promise((resolve,reject)=>{
   const tx=db.transaction('sheets',mode),request=operation(tx.objectStore('sheets'));
   tx.oncomplete=()=>resolve(request.result);
   tx.onabort=()=>reject(tx.error||request.error);
   tx.onerror=()=>reject(tx.error||request.error);
  }));
 }
 async function storage(write=false){
  if(editorMode&&window.supabase)db??=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
  const connection=editorMode?db:client;
  if(location.protocol==='file:')throw Error('Apri il monitor dal sito Kleos per usare Supabase.');
  if(!navigator.onLine)throw Error('Connessione assente.');
  if(!connection)throw Error('Connessione a Supabase non caricata. Ricarica la pagina del sito.');
  if(!editorMode)return {bucket:connection.storage.from('schede-txt'),owner:publicCache};
  if(!authBound){
   authBound=true;
   connection.auth.onAuthStateChange(event=>{
    if(event==='SIGNED_OUT'){
     localStorage.removeItem(ownerKey);offline.clear();available.clear();draw();
     authenticated=false;login.hidden=false;report('Accedi a Kleos per modificare le schede.');
     setTimeout(()=>action(sync),0);
    }
   });
  }
  const {data,error}=await connection.auth.getSession();
  if(error||!data?.session){
   authenticated=false;
   localStorage.removeItem(ownerKey);
   login.hidden=false;
   if(write)throw Error('Accedi a Kleos per salvare o eliminare le schede.');
   return {bucket:connection.storage.from('schede-txt'),owner:guestCache};
  }
  authenticated=true;
  login.hidden=true;
  const owner=data.session.user.id;
  localStorage.setItem(ownerKey,owner);
  return {bucket:connection.storage.from('schede-txt'),owner};
 }
 async function readCache(owner){
  if(!owner)return new Map();
  const entries=await cache('readonly',store=>store.get(owner));
  return new Map(entries||[]);
 }
 function draw(){
  select.replaceChildren(new Option('Scegli scheda TXT',''));
  const names=[...available.keys()].sort((a,b)=>a.localeCompare(b,'it'));
  for(const name of names)select.add(new Option(name+(offline.has(name)?' · offline':''),name));
  select.value=available.has(selected)?selected:'';
 }
 async function download(bucket,name){
  const {data,error}=await bucket.download(name);
  if(error)throw error;
  return data;
 }
 async function sync(){
  try{offline=await readCache(cachedOwner());}catch{offline=new Map();}
  available=new Map(offline);draw();
  if(!navigator.onLine){
   report(offline.size?'Offline · '+offline.size+' schede disponibili.':'Offline · nessuna scheda sincronizzata su questo dispositivo.');
   return;
  }
  let connection;
  try{
   connection=await storage();
   try{offline=await readCache(connection.owner);}catch{offline=new Map();}
   const {bucket,owner}=connection,online=new Map();
   for(let offset=0;;offset+=100){
    const {data,error}=await bucket.list('',{limit:100,offset,sortBy:{column:'name',order:'asc'}});
    if(error)throw error;
    for(const f of data)if(f.id&&/\.txt$/i.test(f.name))online.set(f.name,f);
    if(data.length<100)break;
   }
   if(cachedOwner()!==owner)return;
   if(!online.size&&offline.size){
    available=new Map(offline);draw();
    report("Supabase: 0 schede online. Conservate "+offline.size+" copie offline.");return;
   }
   available=online;draw();
   const next=new Map(),pending=[...online];
   let failed=0;
   const worker=async()=>{
    while(pending.length){
     const [name,file]=pending.shift(),version=file.updated_at||file.metadata?.eTag||null,previous=offline.get(name);
     if(version&&previous?.version===version){next.set(name,previous);continue;}
     try{next.set(name,{version,blob:await download(bucket,name)});}
     catch{failed++;if(previous)next.set(name,previous);}
    }
   };
   await Promise.all(Array.from({length:3},worker));
   if(cachedOwner()!==owner)return;
   await cache('readwrite',store=>store.put([...next],owner));
   offline=next;draw();
   report('Supabase: '+online.size+' schede online · '+next.size+' copie offline.'+(failed?' Download non riusciti: '+failed+'.':'')+(editorMode&&!authenticated?' Accedi per modificare.':''));
  }catch(error){
   available=new Map(offline);draw();
   report((error.message||String(error))+(offline.size?' · '+offline.size+' schede offline disponibili.':''));
  }
 }
 async function action(work){
  if(busy)return;
  busy=true;refresh.disabled=true;if(save)save.disabled=true;if(duplicate)duplicate.disabled=true;
  try{await work();}catch(error){report(error.message||String(error));}
  finally{busy=false;refresh.disabled=false;if(save)save.disabled=!navigator.onLine||!authenticated;if(duplicate)duplicate.disabled=false;}
 }
 refresh.onclick=()=>action(sync);
 let openRequest=0;
 let copyRequest=null;
 function cloudSheetName(value){
  return safeTxtFilename(value).normalize('NFKD').replace(/\p{M}/gu,'').replace(/[^a-zA-Z0-9_. -]/g,'-');
 }
 select.onchange=async()=>{
  const name=select.value,request=++openRequest;
  if(!name){selected='';return;}
  if(editorMode&&!replaceAllowed()){select.value=selected;return;}
  const stamp=editorMode?readRequest:monitorTxtRequest,initial=editorMode?editor.value:null;
  try{
   report('Apertura scheda…');
   let blob=offline.get(name)?.blob;
   if(!blob){
    const {bucket}=await storage();
    blob=await download(bucket,name);
   }
   if(request!==openRequest||(editorMode?(stamp!==readRequest||initial!==editor.value):stamp!==monitorTxtRequest))return;
   const file=new File([blob],name,{type:'text/plain'});
   if(editorMode)await openTxt({files:[file],value:''},true);
   else await loadMonitorTxt({files:[file],value:''});
   if(request===openRequest){selected=name;select.value=name;report(offline.has(name)?'Disponibile offline.':'Scheda aperta.');}
  }catch(error){if(request===openRequest){select.value=selected;report(error.message||String(error));}}
 };
 if(duplicate)duplicate.onclick=()=>{
  if(!editor.value.trim()){message('Apri una scheda da duplicare.',true);return;}
  const source=cloudSheetName(filename.value).slice(0,-4);
  const used=new Set([...available.keys(),...offline.keys()].map(name=>name.toLowerCase()));
  let name,index=1;
  do{
   const suffix=index===1?'-copia':'-copia-'+index;
   name=source.slice(0,120-suffix.length)+suffix+'.txt';
   index++;
  }while(used.has(name.toLowerCase()));
  ++openRequest;
  copyRequest=++readRequest;
  selected='';select.value='';
  filename.value=name;
  dirty=true;
  report('');
  message('Copia pronta con le immagini. Scegli il nome e salva su Supabase.');
  filename.focus();
  filename.setSelectionRange(0,name.length-4);
 };
 if(save)save.onclick=()=>action(async()=>{
  if(!editor.value.trim())throw Error('Inserisci il contenuto della scheda prima di salvare.');
  const stamp=readRequest,inputName=filename.value,isCopy=copyRequest===stamp;
  const name=cloudSheetName(inputName);
  const content=sheetTxtContent(),blob=new Blob(['\uFEFF'+content],{type:'text/plain'});
  if(blob.size>limit)throw Error('La scheda supera 10 MB.');
  const {bucket,owner}=await storage(true);
  let result=await bucket.upload(name,blob,{upsert:false,contentType:'text/plain'});
  if(result.error&&(/duplicate|already exists/i.test(result.error.message)||String(result.error.statusCode)==='409')){
   if(isCopy)throw Error('Nome già utilizzato. Scegli un altro nome per la copia.');
   if(!confirm('Sostituire la scheda online «'+name+'»?')){report('Salvataggio annullato.');return;}
   result=await bucket.upload(name,blob,{upsert:true,contentType:'text/plain'});
  }
  if(result.error)throw result.error;
  if(readRequest===stamp&&filename.value===inputName){
   if(isCopy)copyRequest=null;
   if(sheetTxtContent()===content){dirty=false;filename.value=name;}
   selected=name;
  }
  try{
   const cached=await readCache(owner);
   cached.set(name,{version:null,blob});
   await cache('readwrite',store=>store.put([...cached],owner));
  }catch{}
  await sync();
  report('Salvata su Supabase: '+name+(offline.has(name)?' · disponibile offline.':'.'));
 });
 window.addEventListener('online',()=>action(sync));
 window.addEventListener('offline',()=>{if(save)save.disabled=true;report('Offline · '+offline.size+' schede disponibili.');});
 if(save)save.disabled=!navigator.onLine;
 if('serviceWorker' in navigator&&location.protocol!=='file:')navigator.serviceWorker.register('./sw.js').catch(()=>{});
 if(save){
  const deleteButton=document.createElement('button');
  deleteButton.type='button';
  deleteButton.textContent='Elimina scheda';
  save.after(deleteButton);
  deleteButton.onclick=()=>action(async()=>{
   const name=select.value;
   if(!name){report('Seleziona una scheda da eliminare.');return;}
   if(!navigator.onLine){report('Connettiti a Internet per eliminare la scheda.');return;}
   if(!confirm('Eliminare definitivamente la scheda «'+name+'»?'))return;
   const {bucket,owner}=await storage(true);
   const {data,error}=await bucket.remove([name]);
   if(error)throw error;
   if(!data?.some(file=>file.name===name)){
    report('Scheda non eliminata. Aggiorna l’elenco e verifica i permessi.');
    return;
   }
   if(select.value===name)++openRequest;
   if(selected===name)selected='';
   available.delete(name);
   offline.delete(name);
   draw();
   try{
    await cache('readwrite',store=>{
     const editorCopy=store.get(owner),monitorCopy=store.get(publicCache);
     for(const [key,request] of [[owner,editorCopy],[publicCache,monitorCopy]]){
      request.onsuccess=()=>{
       const entries=new Map(request.result||[]);
       if(entries.delete(name))store.put([...entries],key);
      };
     }
     return editorCopy;
    });
    report('Eliminata da Supabase: '+name+'.');
   }catch{
    report('Eliminata da Supabase: '+name+'. Premi Aggiorna per sincronizzare la copia offline.');
   }
  });
 }
 action(sync);
})();
