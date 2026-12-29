const { randomBytes, randomUUID, createHash } = require('node:crypto');
const { fail } = require('./domain.cjs');
const digest = (key) => createHash('sha256').update(key).digest('hex');
const policy = require('./permissions.cjs');
const { plan } = require('./usage.cjs');
const { available, fromKey } = policy;
const version = '1.13.0';
const authId = (key) => /^bh_[a-f0-9]{64}$/.test(key);
const admin = (req) =>
  ['ADMIN', 'SUPERADMIN'].includes(req.org?.users?.[0]?.role) &&
  !req.org.users[0].disabled;
const allowed = (auth, id) =>
  auth.brandIds === null || auth.brandIds.includes(id);
const workspaceKinds = ['brand', 'channel', 'file'];
function authorize(auth, id, args) {
  if (!available(auth, id)) fail('Permesso insufficiente.', 403);
  if (!auth.agent) return;
  if (id === 'brandMediaSearch' && args.unassigned && auth.brandIds !== null)
    fail(
      'La ricerca di media senza brand richiede accesso a tutto il workspace.',
      403
    );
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
    fail(
      'Brand, canali e file del cestino richiedono accesso a tutto il workspace.',
      403
    );
  const p = fromKey(auth);
  if (id === 'brandConnectionAssign' && args.newName && p.identity !== 'write')
    fail('La creazione di un brand richiede la modifica dell’identità.', 403);
  if (id === 'brandArtworkCreate' && args.channelId && p.profiles !== 'write')
    fail('Per questo canale occorre la modifica dei profili.', 403);
  if (id === 'brandTrashRestore' || id === 'brandTrashPurge') {
    const areas = {
      brand: 'identity',
      series: 'editorial',
      episode: 'editorial',
      edition: 'editorial',
      draft: 'editorial',
      asset: 'assets',
      artwork: 'profiles',
      post: 'calendar',
      media: 'media',
      channel: 'channels',
      file: 'trash',
    };
    if (args.items.some(({ kind }) => p[areas[kind]] !== 'write'))
      fail('Manca il permesso di modifica per un elemento del cestino.', 403);
  }
  // Spending the owner's credits is more than reading.
  if (args.paidChannelIds?.length && p.profiles !== 'write')
    fail(
      'paid_access_denied · Le richieste a pagamento richiedono il permesso di modifica.',
      403
    );
}
async function initialize(db) {
  await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS brand_hub.agent_keys(
    id uuid PRIMARY KEY, org_id text NOT NULL, name text NOT NULL,
    digest text UNIQUE NOT NULL, brands jsonb, writable boolean NOT NULL, publish boolean NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), last_used timestamptz, revoked_at timestamptz)`);
  // Existing keys never receive the right to erase something forever.
  await db.$executeRawUnsafe(
    `ALTER TABLE brand_hub.agent_keys
      ADD COLUMN IF NOT EXISTS purge boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS permissions jsonb,
      ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1`
  );
}
async function checkInput(db, org, input, edit = false) {
  const {
    name,
    brandIds,
    write = false,
    publish = false,
    purge = false,
  } = input;
  const scoped = edit || Object.hasOwn(input, 'permissions');
  const fields = scoped ? ['permissions'] : ['write', 'publish', 'purge'];
  if (edit) fields.push('revision');
  if (
    Object.keys(input).some((k) => !['name', 'brandIds', ...fields].includes(k))
  )
    fail('Controlla i campi della chiave.');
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
  return scoped ? policy.validate(input.permissions, brandIds) : null;
}
// Agents and API are part of the paid plans.
const included = async (db, org) => (await plan(db, org))?.public_api ?? true;
async function issue(db, org, input) {
  if (!(await included(db, org)))
    fail('Agenti e API sono compresi nei piani a pagamento.', 403);
  const permissions = await checkInput(db, org, input);
  const {
    name,
    brandIds,
    write = false,
    publish = false,
    purge = false,
  } = input;
  const key = 'bh_' + randomBytes(32).toString('hex'),
    id = randomUUID();
  await db.$executeRawUnsafe(
    'INSERT INTO brand_hub.agent_keys (id,org_id,name,digest,brands,writable,publish,purge,permissions) VALUES ($1::uuid,$2,$3,$4,$5::jsonb,$6,$7,$8,$9::jsonb)',
    id,
    org,
    name.trim(),
    digest(key),
    brandIds === null ? null : JSON.stringify(brandIds),
    write,
    publish,
    purge,
    permissions ? JSON.stringify(permissions) : null
  );
  return { id, key, revision: 1 };
}
async function update(db, org, id, input, actor) {
  if (!Number.isSafeInteger(input.revision) || input.revision < 1)
    fail('Indica la versione della chiave.');
  const permissions = await checkInput(db, org, input, true);
  if (actor) {
    const target = (await inventory(db, org, actor)).find((k) => k.id === id);
    if (!target || !canManage(actor, permissions))
      fail('Chiave o permessi fuori ambito.', 403);
    if (target.revision !== input.revision)
      fail('Versione superata. Rileggi brandKeyPolicies.', 409);
  }
  // Never reuse a previous blanket write/publish grant on a scoped key.
  const [row] = await db.$queryRawUnsafe(
    `UPDATE brand_hub.agent_keys
     SET name=$4, brands=$5::jsonb, permissions=$6::jsonb,
         writable=false, publish=false, purge=false, revision=revision+1
     WHERE org_id=$1 AND id::text=$2 AND revision=$3 AND revoked_at IS NULL
     RETURNING id, revision`,
    org,
    id,
    input.revision,
    input.name.trim(),
    input.brandIds === null ? null : JSON.stringify(input.brandIds),
    JSON.stringify(permissions)
  );
  if (!row)
    fail(
      'Chiave modificata o revocata. Ricarica le chiavi e verifica i permessi.',
      409
    );
  return row;
}
function describe(row) {
  const permissions = fromKey(row);
  return {
    ...row,
    ...policy.summary(permissions),
    permissions,
    legacy: row.permissions == null,
  };
}
function canManage(actor, permissions) {
  const own = fromKey(actor);
  return (
    available(actor, 'brandKeyPolicyUpdate') &&
    !permissions.keyPolicies &&
    Object.entries(permissions).every(
      ([area, level]) => own[area] === 'write' || own[area] === level
    )
  );
}
async function inventory(db, org, actor) {
  const rows = await db.$queryRawUnsafe(
    `SELECT id,name,brands AS "brandIds",writable AS write,publish,purge,permissions,revision,last_used AS "lastUsed",created_at AS created FROM brand_hub.agent_keys WHERE org_id=$1 AND revoked_at IS NULL ORDER BY created_at DESC`,
    org
  );
  return rows
    .map(describe)
    .filter(
      (row) =>
        !actor || (row.id !== actor.agent && canManage(actor, row.permissions))
    );
}

// Only an explicitly delegated key can use these tools. Issuance, revocation
// and delegation itself remain with the signed-in workspace administrator.
function registerPolicies({ db, getAuth }, tool, z) {
  tool(
    'brandKeyPolicies',
    'List manageable keys, versions and permitted areas without credentials. Only available with explicit delegation across all brands. Other delegates and keys with broader rights are excluded.',
    {},
    'read',
    async (org) => ({
      keys: await inventory(db, org, getAuth()),
      catalog: policy.catalog.filter((f) => f.id !== 'keyPolicies'),
      presets: policy.presets,
    })
  );
  tool(
    'brandKeyPolicyUpdate',
    'Replace a managed key policy after owner approval. Pass its exact keyId, revision, name, brandIds (null for all) and complete permissions. Missing areas are removed. Check brandKeyPolicies again after any conflict.',
    {
      keyId: z.string().uuid(),
      revision: z.number().int().positive(),
      name: z.string().trim().min(1).max(80),
      brandIds: z.array(z.string().uuid()).min(1).nullable(),
      permissions: z.record(z.string(), z.enum(['read', 'write'])),
      confirm: z.literal(true),
    },
    'update',
    (org, { keyId, confirm, ...input }) =>
      update(db, org, keyId, input, getAuth())
  );
}
async function resolve(db, key) {
  if (!authId(key)) return null;
  const [row] = await db.$queryRawUnsafe(
    `UPDATE brand_hub.agent_keys k SET last_used=now()
    FROM "Organization" o WHERE k.digest=$1 AND k.revoked_at IS NULL AND o.id=k.org_id AND o."deletedAt" IS NULL
    RETURNING k.org_id AS id,k.id AS agent,k.brands AS "brandIds",k.writable AS write,k.publish,k.purge,k.permissions,k.revision`,
    digest(key)
  );
  return row && (await included(db, row.id)) ? describe(row) : null;
}
function settings({ router, db, wrap }) {
  router.get(
    '/api/agents',
    wrap(async (req, res) => {
      const manage = admin(req);
      const keys = manage ? await inventory(db, req.org.id) : [];
      res.json({
        manage,
        included: await included(db, req.org.id),
        keys,
        version,
        catalog: policy.catalog,
        presets: policy.presets,
      });
    })
  );
  router.post(
    '/api/agents',
    wrap(async (req, res) => {
      if (!admin(req)) fail('Accesso riservato agli amministratori.', 403);
      res.json(await issue(db, req.org.id, req.body));
    })
  );
  router.put(
    '/api/agents/:id',
    wrap(async (req, res) => {
      if (!admin(req)) fail('Accesso riservato agli amministratori.', 403);
      res.json(await update(db, req.org.id, req.params.id, req.body));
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
  registerPolicies,
  resolve,
  version,
};
