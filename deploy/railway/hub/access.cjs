const { randomBytes, randomUUID, createHash } = require('node:crypto');
const { fail } = require('./domain.cjs');
const digest = (key) => createHash('sha256').update(key).digest('hex');
const version = '1.7.0';
const authId = (key) => /^bh_[a-f0-9]{64}$/.test(key);
const admin = (req) =>
  ['ADMIN', 'SUPERADMIN'].includes(req.org?.users?.[0]?.role) &&
  !req.org.users[0].disabled;
const allowed = (auth, id) =>
  auth.brandIds === null || auth.brandIds.includes(id);
const workspaceOperations = [
  'brandStoreProjects', 'brandStoreAssign', 'brandStoreSync',
  'brandCreate', 'brandChannelAssign', 'brandMediaAssign', 'brandConnectionList',
  'brandConnectionRefresh', 'brandConnectionAssign',
  'brandSearchProperties', 'brandSearchConnect', 'brandAnalyticsStreams', 'brandAnalyticsConnect',
  'brandMediaUnassign', 'brandChannelRetire', 'brandChannelReactivate', 'brandArchive',
];
// Kinds of trash that belong to the workspace, not to one brand.
const workspaceKinds = ['brand', 'channel', 'file'];
function available(auth, id) {
  if (!auth.agent) return true;
  if (
    [
      'brandList',
      'brandChannelList',
      'brandStatus',
      'integrationSchema',
      'brandProfileRules',
    ].includes(id)
  )
    return true;
  if (id === 'brandTrashPurge') return auth.write && auth.purge;
  if (id === 'brandConnectionRemove')
    return auth.write && auth.purge && auth.brandIds === null;
  if (workspaceOperations.includes(id))
    return auth.write && auth.brandIds === null;
  if (['brandYouTubeApply', 'brandProfileApply'].includes(id)) return auth.write && auth.publish;
  if (['brandPublish', 'brandPublicationUpdate'].includes(id)) return auth.publish;
  return (
    id.startsWith('brand') &&
    (auth.write ||
      [
        'brandGet',
        'brandAssetList',
        'brandAssetPreview',
        'brandContentList',
        'brandContentGet',
        'brandEditorialList',
        'brandEditorialTasks',
        'brandEpisodeGet',
        'brandPublicationPrepare',
        'brandPublicationGet',
        'brandPostList',
        'brandMediaSearch',
        'brandYouTubePreview',
        'brandCalendar',
        'brandCalendarLinks',
        'brandTrashList',
        'brandTrashPreview',
        'brandTrashHistory',
        'brandAnalytics',
        'brandStoreApps', 'brandStoreStatus', 'brandStoreReport',
        'brandWebsiteList',
        'brandSearchAnalytics',
        'brandSeoGoalsList', 'brandSeoGoalReport', 'brandUrlInspection',
        'brandAnalyticsStatus', 'brandAnalyticsReport',
        'brandMediaList',
        'brandProfileInspect',
        'brandProfilePermissions',
        'brandProfileArtworkHistory',
        'brandProfileCompose',
        'brandProfileImage',
        'brandProfilePlanGet',
        'brandProfileKit',
        'brandProfileDrift',
      ].includes(id))
  );
}
function authorize(auth, id, args) {
  if (!auth.agent) return;
  if (!available(auth, id)) fail('Permesso insufficiente.', 403);
  if (id === 'brandMediaSearch' && args.unassigned && auth.brandIds !== null)
    fail('La ricerca di media senza brand richiede accesso a tutto il workspace.', 403);
  if (
    ![
      'brandList',
      'brandChannelList',
      'brandStatus',
      'brandCreate',
      'brandChannelAssign',
      'brandProfileRules',
    ].includes(id) &&
    !allowed(auth, args.brandId)
  )
    fail('Brand non autorizzato.', 403);
  if (
    auth.brandIds !== null &&
    args.items?.some((i) => workspaceKinds.includes(i.kind))
  )
    fail('Brand, canali e file del cestino richiedono accesso a tutto il workspace.', 403);
  // Spending the owner's credits is more than reading.
  if (args.paidChannelIds?.length && !auth.write)
    fail('paid_access_denied · Le richieste a pagamento richiedono il permesso di modifica.', 403);
}
async function initialize(db) {
  await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS brand_hub.agent_keys(
    id uuid PRIMARY KEY, org_id text NOT NULL, name text NOT NULL,
    digest text UNIQUE NOT NULL, brands jsonb, writable boolean NOT NULL, publish boolean NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), last_used timestamptz, revoked_at timestamptz)`);
  // Existing keys never receive the right to erase something forever.
  await db.$executeRawUnsafe(
    'ALTER TABLE brand_hub.agent_keys ADD COLUMN IF NOT EXISTS purge boolean NOT NULL DEFAULT false'
  );
}
async function issue(
  db,
  org,
  { name, brandIds, write = false, publish = false, purge = false }
) {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 80 ||
    typeof write !== 'boolean' ||
    typeof publish !== 'boolean' ||
    typeof purge !== 'boolean' ||
    (purge && !write)
  )
    fail('Verifica nome e permessi.');
  if (brandIds !== null) {
    if (
      !Array.isArray(brandIds) ||
      !brandIds.length ||
      brandIds.some((id) => typeof id !== 'string')
    )
      fail('Seleziona almeno un brand.');
    const brands = await db.$queryRawUnsafe(
      "SELECT id FROM brand_hub.documents WHERE org_id=$1 AND kind='brand'",
      org
    );
    if (!brandIds.every((id) => brands.some((b) => b.id === id)))
      fail('Brand non disponibile.');
  }
  const key = 'bh_' + randomBytes(32).toString('hex'),
    id = randomUUID();
  await db.$executeRawUnsafe(
    'INSERT INTO brand_hub.agent_keys (id,org_id,name,digest,brands,writable,publish,purge) VALUES ($1::uuid,$2,$3,$4,$5::jsonb,$6,$7,$8)',
    id,
    org,
    name.trim(),
    digest(key),
    brandIds === null ? null : JSON.stringify(brandIds),
    write,
    publish,
    purge
  );
  return { id, key };
}
async function resolve(db, key) {
  if (!authId(key)) return null;
  const [row] = await db.$queryRawUnsafe(
    `UPDATE brand_hub.agent_keys k SET last_used=now()
    FROM "Organization" o WHERE k.digest=$1 AND k.revoked_at IS NULL AND o.id=k.org_id AND o."deletedAt" IS NULL
    RETURNING k.org_id AS id,k.id AS agent,k.brands AS "brandIds",k.writable AS write,k.publish,k.purge`,
    digest(key)
  );
  return row || null;
}
function settings({ router, db, wrap }) {
  router.get(
    '/api/agents',
    wrap(async (req, res) => {
      const manage = admin(req);
      const keys = manage
        ? await db.$queryRawUnsafe(
            `SELECT id,name,brands AS "brandIds",writable AS write,publish,purge,last_used AS "lastUsed",created_at AS created FROM brand_hub.agent_keys WHERE org_id=$1 AND revoked_at IS NULL ORDER BY created_at DESC`,
            req.org.id
          )
        : [];
      res.json({ manage, keys, version });
    })
  );
  router.post(
    '/api/agents',
    wrap(async (req, res) => {
      if (!admin(req)) fail('Accesso riservato agli amministratori.', 403);
      res.json(await issue(db, req.org.id, req.body));
    })
  );
  router.delete(
    '/api/agents/:id',
    wrap(async (req, res) => {
      if (!admin(req)) fail('Accesso riservato agli amministratori.', 403);
      const changed = await db.$executeRawUnsafe(
        'UPDATE brand_hub.agent_keys SET revoked_at=now() WHERE org_id=$1 AND id::text=$2 AND revoked_at IS NULL',
        req.org.id,
        req.params.id
      );
      if (!changed) fail('Chiave non trovata.', 404);
      res.json({ ok: true });
    })
  );
}
module.exports = {
  admin,
  available,
  allowed,
  authorize,
  initialize,
  settings,
  issue,
  resolve,
  version,
};
