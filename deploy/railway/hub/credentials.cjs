const crypto=require('node:crypto');
const {fail,cleanBrand,text}=require('./domain.cjs');
const {resourceKey,normalize,discoverMeta,discoverGoogle,publicResource}=require('./discovery.cjs');
const {lock,record,room}=require('./usage.cjs');
function groupSources(all){
 const groups=new Map();
 for(const s of all){const identity=s.rootId||s.id,key=s.provider+':'+identity;let g=groups.get(key);if(!g){g={id:s.id,key,provider:s.provider,name:s.name,identityId:String(identity),sources:[]};groups.set(key,g);}g.sources.push(s);}
 return [...groups.values()];
}
const inventoryId=key=>'inventory:'+crypto.createHash('sha256').update(key).digest('hex');
const refreshing=new Set();
// Google answers an expired or revoked login with this code.
const readable=(warnings=[])=>warnings.map(w=>w==='invalid_grant'?'Accesso scaduto o revocato.':w);
function credentialService({db,list,sources,encrypt,decrypt,google,configured,safeError}){
 async function find(org,id){const data=await sources(org),group=groupSources(data.all).find(g=>g.id===id||g.sources.some(s=>s.id===id));if(!group)fail('Credenziale non disponibile.',404);return {...data,group};}
 async function inventory(org,g){const rows=await db.$queryRawUnsafe("SELECT data FROM brand_hub.documents WHERE org_id=$1 AND id=$2 AND kind='inventory'",org,inventoryId(g.key));return rows[0]?.data;}
 function visible(raw,existing,brands){return raw.map(r=>{const c=existing.find(c=>!c.inBetweenSteps&&c.providerIdentifier===r.platform&&c.internalId===r.externalId);return {...publicResource(r),stale:!!r.stale,integrationId:c?.id,assignedBrandId:brands.find(b=>c&&b.data.channelIds.includes(c.id))?.id||'',disabled:!!c?.disabled,refreshNeeded:!!c?.refreshNeeded};});}
 // Channels that still work with this login, also when the login was stored twice.
 const connected=(g,raw,existing)=>existing.filter(c=>(c.token||c.refreshToken)&&(g.provider==='google'?c.providerIdentifier==='youtube':['facebook','instagram'].includes(c.providerIdentifier))&&(g.sources.some(s=>s.id===c.id||s.rootId&&s.rootId===c.rootInternalId)||raw.some(r=>r.platform===c.providerIdentifier&&r.externalId===c.internalId)));
 // The exact stored rows of one login. A new consent or refresh changes it.
 async function removable(org,id,client=db){
  const {all,existing}=await sources(org,client),rows=await client.$queryRawUnsafe("SELECT id,kind,version,data FROM brand_hub.documents WHERE org_id=$1 AND kind IN ('connection','inventory')",org);
  let group=groupSources(all).find(g=>g.id===id||g.sources.some(s=>s.id===id));
  const cacheId=group?inventoryId(group.key):id,cache=rows.find(r=>r.kind==='inventory'&&r.id===cacheId);
  if(!group&&!cache)fail('Credenziale non disponibile.',404);
  const raw=cache?decrypt(cache.data.resources,org):[];
  group||={provider:raw.some(r=>r.platform==='youtube')?'google':'meta',name:cache.data.identity,sources:[]};
  const stored=rows.filter(r=>r.kind==='connection'&&group.sources.some(s=>s.id===r.id));
  return {group,cache,stored,channels:connected(group,raw,existing),revision:crypto.createHash('sha256').update(JSON.stringify([...stored,...(cache?[cache]:[])].map(r=>[r.id,r.version]).sort())).digest('hex')};
 }
 async function remove(org,id,{revision,dryRun=false,confirm}={},actor){
  if(!dryRun&&confirm!==true)fail('Conferma esplicita richiesta.');
  return db.$transaction(async tx=>{
   await lock(tx,org);
   const {group,cache,stored,channels,revision:current}=await removable(org,id,tx);
   const blockers=[];
   if(channels.length)blockers.push({code:'connected_channels',message:'ha canali collegati, disconnetti prima i canali',count:channels.length,ids:channels.map(c=>c.id)});
   if(!stored.length&&!cache)blockers.push({code:'not_stored',message:'è il login di un canale, usa la disconnessione del canale'});
   const result={connectionId:id,provider:group.provider,name:group.name,connections:stored.length,inventory:!!cache,providerAccess:group.provider==='google'?'https://myaccount.google.com/connections':'https://www.facebook.com/settings/?tab=business_tools'};
   if(dryRun)return {...result,dryRun,ready:!blockers.length,blockers,revision:current};
   if(blockers.length)fail('Credenziale non rimossa: '+blockers.map(b=>b.code+', '+b.message).join('; '),409);
   if(revision!==current)fail('La credenziale è cambiata. Ripeti l’anteprima.',409);
   // Import snapshots can hold the same tokens and are only useful for minutes.
   await tx.$executeRawUnsafe("DELETE FROM brand_hub.documents WHERE org_id=$1 AND (id=ANY($2::text[]) OR kind='discovery')",org,[...stored,...(cache?[cache]:[])].map(r=>r.id));
   await record(tx,org,actor,'erase-connection',[{kind:'connection',id,details:{provider:group.provider,connections:stored.length,inventory:!!cache}}]);
   return {...result,removed:true};
  },{timeout:20000});
 }
 async function read(org){
  const {all,existing}=await sources(org),brands=await list(org,'brand');const credentials=[];
  for(const g of groupSources(all)){
   const cache=await inventory(org,g);const raw=cache?decrypt(cache.resources,org):[];
   for(const c of existing.filter(c=>!c.inBetweenSteps&&g.sources.some(s=>s.id===c.id||s.rootId&&s.rootId===c.rootInternalId)&&(g.provider==='google'?c.providerIdentifier==='youtube':['facebook','instagram'].includes(c.providerIdentifier))))if(!raw.some(r=>r.platform===c.providerIdentifier&&r.externalId===c.internalId))raw.push({platform:c.providerIdentifier,externalId:c.internalId,name:c.customName||c.name,handle:c.profile||'',canConnect:!c.disabled&&!c.refreshNeeded,existingOnly:true});
   credentials.push({id:g.id,stored:g.sources.some(s=>!s.existing)||!!cache,connected:connected(g,raw,existing).length,provider:g.provider,name:cache?.identity||g.name,identityId:g.identityId,refreshedAt:cache?.refreshedAt||null,status:cache?.status||'unrefreshed',warnings:readable(cache?.warnings),resources:visible(raw,existing,brands)});
  }
  // A channel list whose login is gone still holds encrypted tokens. Show it until it is erased.
  const known=new Set(groupSources(all).map(g=>inventoryId(g.key)));
  for(const row of await list(org,'inventory'))if(!known.has(row.id)){const raw=decrypt(row.data.resources,org),provider=raw.some(r=>r.platform==='youtube')?'google':'meta';credentials.push({id:row.id,stored:true,orphaned:true,connected:connected({provider,sources:[]},raw,existing).length,provider,name:row.data.identity,identityId:'',refreshedAt:row.data.refreshedAt,status:row.data.status,warnings:readable(row.data.warnings),resources:visible(raw,existing,brands)});}
  return {credentials,configured:{meta:configured('meta'),google:configured('google')}};
 }
 async function refresh(org,id){
  const {group:g}=await find(org,id),key=org+':'+g.key;if(refreshing.has(key))fail('Aggiornamento già in corso.',409);refreshing.add(key);
  try{
   const old=await inventory(org,g),resources=new Map(),warnings=[],failed=[],tokens=new Set();let successes=0,identity=g.name;
   // A failed individual grant must not erase its previously retrieved channels.
   const previous=old?decrypt(old.resources,org):[];
   for(const s of g.sources){const token=s.refreshToken||s.token;if(tokens.has(token))continue;tokens.add(token);
    try{const r=g.provider==='meta'?await discoverMeta(s):await discoverGoogle(s,google);successes++;identity=r.identity||identity;warnings.push(...r.warnings);for(const item of r.resources){const k=resourceKey(item),prior=resources.get(k);if(!prior||item.canConnect)resources.set(k,{...item,sourceId:s.id});}}
    catch(e){failed.push([s,e]);}
   }
   // An expired login is not a problem once a newer one covers all its channels.
   for(const [s,e] of failed){const lost=previous.filter(r=>r.sourceId===s.id&&!resources.has(resourceKey(r)));if(!successes||lost.length||e.message!=='invalid_grant')warnings.push(safeError(g.provider,e));for(const item of lost)resources.set(resourceKey(item),{...item,stale:true});}
   const data={identity,resources:encrypt(successes?[...resources.values()]:previous,org),refreshedAt:successes?new Date().toISOString():old?.refreshedAt||null,status:successes?(warnings.length?'partial':'ok'):'error',warnings:[...new Set(warnings)]};
   // The login can be removed while the provider answers. Never store its tokens again.
   await db.$transaction(async tx=>{
    await lock(tx,org);
    const now=await sources(org,tx);if(!groupSources(now.all).some(n=>n.key===g.key))fail('Credenziale rimossa durante l’aggiornamento.',409);
    await tx.$executeRawUnsafe("INSERT INTO brand_hub.documents(org_id,id,kind,data) VALUES($1,$2,'inventory',$3::jsonb) ON CONFLICT(org_id,id) DO UPDATE SET data=EXCLUDED.data,version=brand_hub.documents.version+1,updated_at=now()",org,inventoryId(g.key),JSON.stringify(data));
   });
   return {ok:successes>0,count:successes?resources.size:previous.length,status:data.status};
  }finally{refreshing.delete(key);}
 }
 async function assign(org,id,body){
  const {group:g}=await find(org,id),cache=await inventory(org,g);
  const raw=cache?decrypt(cache.resources,org):[],resource=raw.find(r=>resourceKey(r)===body.resourceKey);
  if(!resource)fail('Aggiorna i canali di questa credenziale prima di associarli.',409);
  const result=await db.$transaction(async tx=>{
   await lock(tx,org);
   if(!(await tx.$queryRawUnsafe("SELECT id FROM brand_hub.documents WHERE org_id=$1 AND id=$2 AND kind='inventory'",org,inventoryId(g.key))).length)fail('Credenziale rimossa. Rileggi i collegamenti.',409);
   const brands=await tx.$queryRawUnsafe("SELECT id,version,data FROM brand_hub.documents WHERE org_id=$1 AND kind='brand' FOR UPDATE",org);
   let integration=await tx.integration.findFirst({where:{organizationId:org,internalId:resource.externalId}});
   if(integration&&(integration.deletedAt||integration.inBetweenSteps||integration.providerIdentifier!==resource.platform))fail('Ricollega questo canale prima di associarlo.',409);
   const owner=brands.find(b=>integration&&b.data.channelIds.includes(integration.id));
   let destination=body.brandId?brands.find(b=>b.id===body.brandId):null;
   if(body.brandId&&!destination)fail('Brand non disponibile.',404);
   const newName=text(body.newName,100);
   if(newName&&owner&&normalize(owner.data.name)===normalize(newName))return {brandId:owner.id};
   if((body.previousBrandId||'')!==(owner?.id||''))fail('L’associazione è cambiata. Ricarica i collegamenti.',409);
   if(newName){await room(tx,org,{brands:1});const data=cleanBrand({name:newName,description:resource.description||'',website:resource.website||''});destination={id:crypto.randomUUID(),data};await tx.$executeRawUnsafe("INSERT INTO brand_hub.documents(org_id,id,kind,data) VALUES($1,$2,'brand',$3::jsonb)",org,destination.id,JSON.stringify(data));}
   if(destination&&!integration){if(!resource.canConnect||!resource.token||resource.stale)fail('Rinnova il consenso di questa credenziale per abilitare il canale.',422);await room(tx,org,{channels:1});integration=await tx.integration.create({data:{organizationId:org,internalId:resource.externalId,providerIdentifier:resource.platform,type:'social',name:resource.name,profile:resource.handle,token:resource.token,refreshToken:resource.refreshToken||'',rootInternalId:resource.rootId||resource.externalId,tokenExpiration:resource.expiresAt?new Date(Number(resource.expiresAt)):null,inBetweenSteps:false,refreshNeeded:false,additionalSettings:'[]'}});}
   const write=async b=>tx.$executeRawUnsafe("UPDATE brand_hub.documents SET data=$1::jsonb,version=version+1,updated_at=now() WHERE org_id=$2 AND id=$3 AND kind='brand'",JSON.stringify(b.data),org,b.id);
   if(owner&&owner.id!==destination?.id){owner.data.channelIds=owner.data.channelIds.filter(id=>id!==integration.id);await write(owner);}
   if(destination){destination.data.channelIds=[...new Set([...destination.data.channelIds,integration.id])];if(destination.data.channelIds.length>40)fail('Il brand ha raggiunto il limite di 40 canali.');await write(destination);}
   return {brandId:destination?.id||''};
  },{timeout:20000});
  return result;
 }
 return {read,refresh,assign,remove:(org,{connectionId,...a},actor)=>remove(org,connectionId,a,actor)};
}
function mountCredentialRoutes({router,wrap,...dependencies}){
 const service=credentialService(dependencies);
 router.get('/api/credentials',wrap(async(req,res)=>res.json(await service.read(req.org.id))));
 router.post('/api/credentials/:id/refresh',wrap(async(req,res)=>res.json(await service.refresh(req.org.id,req.params.id))));
 router.post('/api/credentials/:id/assign',wrap(async(req,res)=>res.json(await service.assign(req.org.id,req.params.id,req.body))));
}
module.exports={groupSources,inventoryId,mountCredentialRoutes,credentialService};
