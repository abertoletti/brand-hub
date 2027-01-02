const path=require('node:path'),fs=require('node:fs/promises');
const {createRequire}=require('node:module');
const dep=createRequire('/app/package.json');
const express=dep('express'), sharp=dep('sharp'), multer=dep('multer');
const {fail}=require('./domain.cjs');
const base='/app/apps/backend/dist';
const uploadDir='/uploads/.brand-hub';
const {createStore,maxBytes}=require('./store.cjs');
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
async function mountHub(app) {
  const {AuthMiddleware}=require(base+'/apps/backend/src/services/auth/auth.middleware.js');
  const {PrismaService}=require(base+'/libraries/nestjs-libraries/src/database/prisma/prisma.service.js');
  const auth=app.get(AuthMiddleware,{strict:false}),db=app.get(PrismaService,{strict:false});
  // Separate schema: upstream Prisma db push manages public only.
  await db.$executeRawUnsafe('CREATE SCHEMA IF NOT EXISTS brand_hub');
  await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS brand_hub.documents (org_id text NOT NULL,id text NOT NULL,kind text NOT NULL,version integer NOT NULL DEFAULT 1,data jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(org_id,id))`);
  await require('./access.cjs').initialize(db);
  await require('./usage.cjs').initialize(db);
  await require('./trash.cjs').initialize(db);
  await fs.mkdir(uploadDir,{recursive:true});
  const store=createStore(db,sharp,uploadDir);
  await require('./social-history.cjs').startHistory({db,store},require('./social.cjs').socialReader(app,base));
  require('./erasure.cjs').startErasure({db,store});
  const {list,get,save,asset,artwork,channels:readChannels,createBrand,updateBrand,uploadAsset,saveContent}=store;
  const router=express.Router();
  router.use((req,res,next)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('Cache-Control','no-store');next();});
  router.use('/static',express.static(path.join(__dirname,'public'),{index:false}));
  router.use(dep('cookie-parser')());
  router.use(wrap(async(req,res,next)=>{try {await auth.use(req,res,next);}catch {if(req.method==='GET'&&!req.path.startsWith('/api'))res.redirect('/auth/login');else res.status(401).json({error:'Accedi a Brand Folio per continuare.'});}}));
  router.use((req,res,next)=>{if(!['GET','HEAD','OPTIONS'].includes(req.method)){const expected=new URL(process.env.FRONTEND_URL).origin;if(req.headers.origin!==expected)return res.status(403).json({error:'Origine della richiesta non valida.'});const membership=req.org?.users?.[0];if(!membership||membership.disabled)return res.status(403).json({error:'Accesso al workspace non consentito.'});}next();});
  router.use(express.json({limit:'1mb'}));
  require('./access.cjs').settings({router,db,wrap});
  require('./web.cjs').mountWeb({router,db,store,dep,wrap});
  require('./stores.cjs').mountStores({router,db,store,dep,wrap});
  require('./lifecycle.cjs').mountLifecycle({router,db,store,app,dep,wrap,connections:()=>require('./agent-connections.cjs').connectionService({db,store,dep})});
  let storageOrigin='';
  if (process.env.STORAGE_PROVIDER==='cloudflare' && process.env.CLOUDFLARE_BUCKET_URL) {
    const url=new URL(process.env.CLOUDFLARE_BUCKET_URL);
    if(url.protocol==='https:')storageOrigin=' '+url.origin;
  }
  router.get('/',(req,res)=>{res.setHeader('Content-Security-Policy',`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://yt3.ggpht.com https://yt3.googleusercontent.com${storageOrigin}; media-src 'self' blob:${storageOrigin}; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'`);res.sendFile(path.join(__dirname,'public/index.html'));});
  const composer=require('./composer.cjs');
  composer.mount({router,db,store,wrap});
  require('./editorial.cjs').routes({router,db,store,app,base,wrap});
  router.get('/api/state',wrap(async(req,res)=>{
    const org=req.org.id;
    const [brands,assets,channels,plan]=await Promise.all([list(org,'brand'),list(org,'asset'),readChannels(org),store.plan.read(org)]);
    res.json({...plan,workspace:org,canManageTeam:['ADMIN','SUPERADMIN'].includes(req.org.users[0]?.role),user:{id:req.user.id,name:req.user.name,email:req.user.email},brands,assets,channels});
  }));
  router.post('/api/brands',wrap(async(req,res)=>res.json(await createBrand(req.org.id,req.body))));
  router.put('/api/brands/:id',wrap(async(req,res)=>res.json(await updateBrand(req.org.id,req.params.id,req.body.version,req.body.data))));
  const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:maxBytes,files:1}});
  router.post('/api/brands/:id/assets',upload.single('file'),wrap(async(req,res)=>{
    if(!req.file)fail('Scegli un’immagine PNG, JPEG o WebP.');
    if(!['image/png','image/jpeg','image/webp'].includes(req.file.mimetype))fail('Sono supportate immagini PNG, JPEG e WebP.');
    res.json(await uploadAsset(req.org.id,req.params.id,req.file.originalname,req.body.role,req.file.buffer));
  }));
  router.get('/api/assets/:id',wrap(async(req,res)=>{const a=await asset(req.org.id,req.params.id);res.type('png').sendFile(a.file,{dotfiles:'allow'});}));
  router.get('/api/brands/:id/artwork/:kind',wrap(async(req,res)=>{if(!['avatar','banner'].includes(req.params.kind))fail('Formato non disponibile.',404);const {data}=await get(req.org.id,req.params.id,'brand');if(req.query.download)res.attachment(req.params.kind+'.png');res.type('png').send(await artwork(req.org.id,data,req.params.kind));}));
  router.post('/api/contents',wrap(async(req,res)=>res.json(await saveContent(req.org.id,req.body))));
  const branding=require('./youtube.cjs').youtubeBranding({db,store,dep});
  router.get('/api/brands/:id/youtube',wrap(async(req,res)=>res.json(await branding.preview(req.org.id,{brandId:req.params.id,channelId:req.query.channelId}))));
  require('./connections.cjs').mountConnections({router,db,list,save,wrap,dep});
  require('./agent-profiles.cjs').profileRoutes({router,store,dep,wrap,profiles:require('./profiles.cjs').createProfiles({db,store,dep,app,base})});
  router.post('/api/brands/:id/youtube/apply',wrap(async(req,res)=>res.json(await branding.apply(req.org.id,{...req.body,brandId:req.params.id}))));
  router.use((error,req,res,next)=>{if(res.headersSent)return next(error);const googleStatus=error.response?.status;const message=error.status?error.message:error.code==='LIMIT_FILE_SIZE'?'Immagine troppo grande: massimo 10 MB.':googleStatus===403?'YouTube non autorizza questa modifica. Controlla i permessi e ricollega il canale.':googleStatus===401?'Autorizzazione YouTube scaduta. Ricollega il canale.':'Operazione non riuscita. Riprova; i dati già salvati restano disponibili.';console.error('[Brand Folio]',error.status||googleStatus||500,error.code||error.name);res.status(error.status||([401,403].includes(googleStatus)?422:500)).json({error:message});});
  app.use('/hub',router);
  console.log('Brand Folio mounted at /hub/');
}
function mcpTools(app,getAuth,agentTools) {
  const {PrismaService}=require(base+'/libraries/nestjs-libraries/src/database/prisma/prisma.service.js');
  const db=app.get(PrismaService,{strict:false});
  const store=createStore(db,sharp,uploadDir);
  const runtime={app,db,base,dep,agentTools,getAuth,store,wrap};
  const tools=require('./mcp.cjs').buildTools(store,getAuth,dep,runtime);
  require('./transport.cjs').install(runtime,tools);
  // Workspace API keys and OAuth must never inherit delegated key management.
  const {dedicatedTools}=require('./permissions.cjs');
  return Object.fromEntries(Object.entries(tools).filter(([id])=>!dedicatedTools.has(id)));
}
// The media and posts services of the calendar check their changes with this.
const usage=require('./usage.cjs');
const { toolResult } = require('./transport.cjs');
module.exports={mountHub,mcpTools,usage,toolResult};
