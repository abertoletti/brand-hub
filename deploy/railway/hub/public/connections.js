let credentialState,credentialLoading=false;
const providerLabels={google:'Google',meta:'Meta','linkedin-page':'LinkedIn · Pagine aziendali',linkedin:'LinkedIn · Profilo personale'};
const connectionIcon={plus:'<path d="M12 5v14M5 12h14"/>',refresh:'<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1"/>',key:'<circle cx="8" cy="9" r="4"/><path d="m11 12 8 8 3-3-2-2-2 2-2-2 2-2-3-3"/>'};
function cIcon(name){return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+connectionIcon[name]+'</svg>';}
async function startConnection(provider){const result=await api('/connections/'+provider+'/start',{method:'POST',body:'{}'});location.assign(result.url);}
function credentialDate(value){return value?'Aggiornato '+new Date(value).toLocaleString('it-IT',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}):'Canali da aggiornare';}
async function connections(){
 $('#breadcrumb').textContent='Impostazioni / Accessi social';
 if(location.hash==='#connections/add')return addCredential();
 $('#app').innerHTML='<div class="connections-page"><div class="connections-heading"><div><h1>Accessi social</h1><p>Gli accessi ai tuoi account social e i canali che autorizzano.</p></div><a class="btn" href="#connections/add">'+cIcon('plus')+'Aggiungi credenziale</a></div><div id="credential-list" aria-busy="true"><div class="credential-loading">Caricamento delle credenziali…</div></div></div>';
 try{credentialState=await api('/credentials');if(location.hash!=='#connections')return;renderCredentials();
 const params=new URLSearchParams(location.search),status=params.get('connection'),id=params.get('credential');if(status){history.replaceState(null,'','/hub/#connections');if(status==='success'&&id){toast('Credenziale salvata. Aggiorno i suoi canali.');await refreshCredential(id);}else toast(({channel:'Canale collegato.','no-pages':'Nessuna Pagina disponibile. Verifica di essere amministratore o amministratore dei contenuti su LinkedIn.',cancelled:'Collegamento annullato.',expired:'Il consenso è scaduto. Aggiungi nuovamente la credenziale.','linkedin-failed':'Verifica i prodotti e i permessi dell’app LinkedIn, poi riprova.',failed:'Il provider non ha completato il consenso. Riprova da Aggiungi credenziale.'})[status]||'Credenziale salvata.',!['success','channel'].includes(status));}
 }catch(e){if(location.hash==='#connections')$('#credential-list').innerHTML='<div class="credential-message error"><p>'+esc(e.message)+'</p><button class="btn secondary" id="retry-credentials">Riprova</button></div>';bind('retry-credentials',connections);}
}
async function addCredential(){
 $('#breadcrumb').textContent='Impostazioni / Accessi social / Aggiungi credenziale';
 $('#app').innerHTML='<p role="status">Caricamento dei collegamenti…</p>';
 let configured;
 try{({configured}=await api('/connections'));}
 catch(e){
  if(location.hash!=='#connections/add')return;
  $('#app').innerHTML='<p role="alert">'+esc(e.message)+'</p><button class="btn secondary" id="retry-add">Riprova</button>';
  bind('retry-add',addCredential);
  return;
 }
 if(location.hash!=='#connections/add')return;
 const option=(p,label)=>configured[p]
   ? `<button class="btn" id="add-${p}">${label}</button>`
   : '<p class="small">Accesso non configurato. Chiedi all’amministratore del workspace di configurare l’app LinkedIn.</p>';
 $('#app').innerHTML=`<div class="connections-page">
 <a class="text-link" href="#connections">Torna ai collegamenti</a>
 <div class="connections-heading add-heading"><div><h1>Aggiungi credenziale</h1><p>Scegli la piattaforma e accedi con l’identità che gestisce i tuoi canali.</p></div></div>
 <div class="provider-options">
 <section><h2>Google</h2><p>Collega un account Google e seleziona il canale YouTube da autorizzare. Puoi autorizzare altri canali dello stesso account in seguito.</p><button class="btn" id="add-google">Continua con Google</button></section>
 <section><h2>Meta</h2><p>Collega il tuo profilo amministratore e scegli Pagine Facebook e account Instagram professionali accessibili.</p><button class="btn" id="add-meta">Continua con Meta</button></section>
 <section><h2>LinkedIn · Pagina aziendale</h2>
 <p>Accedi come amministratore e scegli la Pagina da associare al brand. I post usciranno a nome della Pagina. Il profilo personale resta separato.</p>
 <div class="actions">${option('linkedin-page','Collega una Pagina LinkedIn')}
 <a class="text-link" target="_blank" rel="noopener noreferrer" href="https://www.linkedin.com/company/setup/new/">Crea una Pagina su LinkedIn ↗</a></div></section>
 <section><h2>LinkedIn · Profilo personale</h2><p>Autorizza il tuo profilo solo se vuoi pubblicare a tuo nome.</p>
 ${option('linkedin','Collega il profilo LinkedIn')}</section>
 <section><h2>Altri social</h2><p>TikTok, X e gli altri account si collegano uno per uno.</p><a class="btn secondary" href="/connect">Collega un account</a></section></div>
 <p class="connection-footnote">Al ritorno troverai la credenziale e i suoi canali. Potrai associarli ai brand già presenti o crearne uno nuovo.</p></div>`;
 for(const p of Object.keys(providerLabels))bind('add-'+p,()=>startConnection(p));
}
function renderCredentials(){
 const box=$('#credential-list');if(!box)return;box.setAttribute('aria-busy','false');
 if(!credentialState.credentials.length){box.innerHTML='<div class="credential-empty"><h2>Collega la prima credenziale</h2><p>Accedi con Google, Meta o LinkedIn per vedere i canali che puoi gestire.</p><a class="btn secondary" href="#connections/add">Aggiungi credenziale</a></div>'+otherChannels();bindOtherChannels();return;}
 box.innerHTML=Object.keys(providerLabels).filter(p=>credentialState.credentials.some(c=>c.provider===p)).map(p=>'<section class="provider-section" aria-label="'+providerLabels[p]+'"><h2>'+providerLabels[p]+'</h2>'+credentialState.credentials.filter(c=>c.provider===p).map(credentialMarkup).join('')+'</section>').join('')+otherChannels()+'<div class="credential-bottom"><a class="btn secondary" href="#connections/add">'+cIcon('plus')+'Aggiungi credenziale</a></div>';
 bindOtherChannels();
 for(const c of credentialState.credentials){bind('refresh-'+c.id,()=>refreshCredential(c.id));bind('remove-'+c.id,()=>removeCredential(c));bind('authorize-'+c.id,()=>startConnection(c.provider));for(const r of c.resources){const id=resourceDomId(c,r);bind('reconnect-'+id,()=>reconnectChannel({providerIdentifier:r.platform,internalId:r.externalId}));const select=document.getElementById('brand-'+id);select.onchange=()=>{const edit=document.getElementById('edit-'+id);edit.hidden=false;document.getElementById('new-'+id).hidden=select.value!=='new';document.getElementById('save-'+id).textContent=select.value==='new'?'Crea brand e associa':'Salva associazione';};bind('cancel-'+id,()=>{select.value=r.assignedBrandId||'';document.getElementById('edit-'+id).hidden=true;});bind('save-'+id,()=>assignResource(c,r,id));}}
}
// Channels with their own login: every network except those listed above.
function ownChannels(){const listed=new Set(credentialState.credentials.flatMap(c=>c.resources.map(r=>r.integrationId)));return state.channels.filter(c=>!listed.has(c.id));}
function otherChannels(){
 const rows=ownChannels();if(!rows.length)return '';
 return '<section class="provider-section" aria-label="Altri canali"><h2>Altri canali</h2><div class="credential own-channels">'+rows.map(c=>'<div class="line-item">'+channelLabel(c)+brandLabel(channelOwner(c.id))+(c.disabled&&!c.refreshNeeded?'':'<button type="button" class="btn'+(c.refreshNeeded?'':' secondary')+'" id="reconnect-'+esc(c.id)+'" aria-label="'+(c.refreshNeeded?'Ricollega ':'Rinnova accesso di ')+esc(c.customName||c.name)+' ('+esc(providerName(c))+')">'+(c.refreshNeeded?'Ricollega':'Rinnova accesso')+'</button>')+'</div>').join('')+'</div></section>';
}
function bindOtherChannels(){for(const c of ownChannels())bind('reconnect-'+c.id,()=>reconnectChannel(c));}
// A new consent alone keeps the old access of a channel that is already connected.
function reconnectable(c,r){return r.integrationId&&(r.refreshNeeded||!r.disabled&&(r.platform.startsWith('linkedin')||r.stale||c.status==='error'));}
function consentLabel(provider){return provider.startsWith('linkedin')?'Rinnova consenso':provider==='google'?'Autorizza un altro canale':'Modifica canali autorizzati';}
function resourceDomId(c,r){return c.id+'-'+r.platform+'-'+r.externalId;}
function credentialMarkup(c){
 return '<article class="credential" id="credential-'+esc(c.id)+'"><div class="credential-heading"><div class="credential-title">'+cIcon('key')+'<div><h3>'+esc(c.name)+'</h3><p>Credenziale '+providerLabels[c.provider]+' · '+c.resources.length+(c.resources.length===1?' canale':' canali')+' <span class="credential-id">· ID '+esc(c.identityId)+'</span></p></div></div><div class="credential-actions"><span>'+credentialDate(c.refreshedAt)+'</span><button class="btn secondary" id="refresh-'+esc(c.id)+'">'+cIcon('refresh')+'Aggiorna canali</button><button class="btn ghost" id="authorize-'+esc(c.id)+'">'+consentLabel(c.provider)+'</button>'+(c.stored?'<button class="btn ghost" id="remove-'+esc(c.id)+'">Rimuovi</button>':'')+'</div></div><div id="refresh-status-'+esc(c.id)+'" role="status"></div>'+(c.status==='error'||c.status==='partial'?'<div class="credential-message '+(c.status==='error'?'error':'')+'">'+c.warnings.map(w=>'<p>'+esc(w)+'</p>').join('')+'<p>I canali già associati sono conservati. '+(c.resources.some(r=>reconnectable(c,r))?'Usa Ricollega accanto al canale, poi Aggiorna canali.':(c.orphaned?'Usa ':'Premi Aggiorna canali. Se l’avviso resta, usa ')+consentLabel(c.provider)+'.')+'</p></div>':'')+(c.resources.length?'<div class="channel-table"><div class="channel-table-header"><span>Canale</span><span>Stato</span><span>Brand</span></div>'+c.resources.map(r=>resourceMarkup(c,r)).join('')+'</div>':'<div class="credential-empty"><h4>'+(!c.refreshedAt?'Recupera i canali di questa credenziale':'Nessun canale accessibile')+'</h4><p>'+(!c.refreshedAt?'Premi Aggiorna canali per recuperare gli account autorizzati.':c.provider==='google'?'Questo consenso non restituisce canali YouTube. Se ne hai aggiunto uno, usa Autorizza un altro canale e selezionalo in Google.':c.provider==='linkedin-page'?'Verifica il tuo ruolo su LinkedIn, poi aggiorna i canali.':c.provider==='linkedin'?'Rinnova il consenso con il profilo corretto.':'Usa Modifica canali autorizzati per selezionare le Pagine e i profili da rendere accessibili.')+'</p></div>')+'</article>';
}
function resourceMarkup(c,r){const id=resourceDomId(c,r),suggestion=!r.assignedBrandId&&state.brands.filter(b=>b.data.name.toLocaleLowerCase()===r.name.toLocaleLowerCase()),blocked=r.existingOnly||!r.integrationId&&(!r.canConnect||r.stale||c.status==='error');
 return '<div class="credential-channel"><div class="credential-channel-name"><strong>'+esc(r.name)+'</strong><span>'+esc(names[r.platform]||r.platform)+(r.handle?' · '+esc(r.handle):'')+(r.platform.startsWith('linkedin')?' · ID '+esc(r.externalId):'')+'</span></div><div class="credential-channel-status">'+(r.existingOnly?'Gestisci in Brand':r.stale?'Da aggiornare':r.refreshNeeded?'<span class="warning">Accesso da rinnovare</span>':r.disabled?'Disattivato':c.status==='error'?'Da verificare':r.integrationId?'Collegato':r.canConnect?'Disponibile':'Consenso richiesto')+(reconnectable(c,r)?'<button type="button" class="btn'+(r.refreshNeeded?'':' secondary')+'" id="reconnect-'+esc(id)+'" aria-label="Ricollega '+esc(r.name)+' ('+esc(names[r.platform]||r.platform)+')">Ricollega</button>':'')+'</div><div class="credential-brand"><label class="sr-only" for="brand-'+esc(id)+'">Brand per '+esc(r.name)+' ('+esc(names[r.platform]||r.platform)+')</label><select id="brand-'+esc(id)+'" '+(blocked?'disabled':'')+'><option value="">Nessun brand</option>'+state.brands.map(b=>'<option value="'+esc(b.id)+'" '+(b.id===r.assignedBrandId?'selected':'')+'>'+esc(b.data.name)+'</option>').join('')+'<option value="new">Crea nuovo brand…</option></select>'+(!r.assignedBrandId&&suggestion?.length===1?'<small>Possibile corrispondenza: '+esc(suggestion[0].data.name)+'</small>':'')+'<div class="assignment-edit" id="edit-'+esc(id)+'" hidden><div id="new-'+esc(id)+'" hidden><label for="name-'+esc(id)+'">Nome del nuovo brand</label><input id="name-'+esc(id)+'" maxlength="100" value="'+esc(r.name)+'"></div><div class="actions"><button class="btn" id="save-'+esc(id)+'">Salva associazione</button><button class="btn ghost" id="cancel-'+esc(id)+'">Annulla</button></div><p class="assignment-error" role="alert" id="error-'+esc(id)+'"></p></div></div></div>';
}
async function refreshCredential(id){
 const status=document.getElementById('refresh-status-'+id);if(status)status.innerHTML='<p class="credential-progress">Aggiornamento dei canali di questa credenziale…</p>';
 try{await api('/credentials/'+encodeURIComponent(id)+'/refresh',{method:'POST',body:'{}'});const fresh=await api('/credentials');credentialState=fresh;if(location.hash==='#connections')renderCredentials();}catch(e){if(status)status.innerHTML='<p class="credential-message error">'+esc(e.message)+'</p>';else toast(e.message,true);}
}
async function assignResource(c,r,id){const select=document.getElementById('brand-'+id),error=document.getElementById('error-'+id);error.textContent='';try{const newName=select.value==='new'?document.getElementById('name-'+id).value.trim():'';if(select.value==='new'&&!newName)throw Error('Inserisci il nome del nuovo brand.');await api('/credentials/'+encodeURIComponent(c.id)+'/assign',{method:'POST',body:JSON.stringify({inventoryVersion:c.inventoryVersion??undefined,resourceKey:r.platform+':'+r.externalId,previousBrandId:r.assignedBrandId||'',brandId:select.value==='new'?'':select.value,newName})});state=await api('/state');credentialState=await api('/credentials');if(location.hash==='#connections')render();toast('Associazione salvata.');}catch(e){error.textContent=e.message;}}
