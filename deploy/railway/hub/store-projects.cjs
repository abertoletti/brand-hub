const fs = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const { fail } = require('./domain.cjs');
const { normalizeMarket } = require('./store-data.cjs');

const configFile = () =>
  process.env.BRAND_HUB_STORES_FILE || '/run/brand-hub-stores/stores.json';
const kind = 'store-project';
const fingerprint = (...values) =>
  createHash('sha256')
    .update(JSON.stringify(values))
    .digest('hex')
    .slice(0, 32);

// A team credential is host-managed and belongs to exactly one workspace.
// Administrators can select native apps but never supply a key, bucket or URL.
async function accounts(z) {
  let text;
  try {
    text = await fs.readFile(configFile(), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT' && !process.env.BRAND_HUB_STORES_FILE) return [];
    fail('Configurazione store non leggibile.', 409);
  }
  const key = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
  const schema = z
    .array(
      z
        .object({
          workspace: z.string().min(1).max(128),
          apple: z
            .object({
              issuerId: z.string().uuid(),
              keyId: z.string().regex(/^[A-Z0-9]{10}$/),
              key,
            })
            .strict()
            .optional(),
          play: z
            .object({
              bucket: z.string().regex(/^pubsite_prod_(?:rev_)?\d+$/),
              key,
              timeZone: z.string().min(1).max(80).optional(),
            })
            .strict()
            .optional(),
        })
        .strict(),
    )
    .max(100);
  try {
    const rows = schema.parse(JSON.parse(text));
    const ids = new Set();
    function unique(type, value) {
      const k = type + '/' + value.toLowerCase();
      if (ids.has(k)) throw Error();
      ids.add(k);
    }
    for (const { workspace, apple, play } of rows) {
      if (!apple && !play) throw Error();
      unique('workspace', workspace);
      if (apple) {
        unique('issuer', apple.issuerId);
        unique('key', apple.key);
      }
      if (play) {
        unique('bucket', play.bucket);
        unique('key', play.key);
        if (play.timeZone)
          new Intl.DateTimeFormat('it', { timeZone: play.timeZone });
      }
    }
    return rows;
  } catch {
    fail(
      'Configurazione store non valida. Verifica campi e account duplicati.',
      409,
    );
  }
}
function projectFields(z) {
  return z
    .object({
      name: z.string().trim().min(1).max(100),
      market: z
        .string()
        .regex(/^[A-Z]{2}$/)
        .optional(),
      appleId: z
        .string()
        .regex(/^[1-9]\d{4,18}$/)
        .optional(),
      appleRequests: z
        .array(z.string().regex(/^[A-Za-z0-9-]{1,128}$/))
        .max(8)
        .optional(),
      playId: z
        .string()
        .max(200)
        .regex(/^[a-zA-Z]\w*(?:\.[a-zA-Z]\w*)+$/)
        .optional(),
    })
    .strict();
}
function sources(account, rows) {
  if (!account) return [];
  const { workspace } = account;
  const result = [];
  for (const { id: appId, version: projectVersion, data } of rows) {
    const { brandId, project, assignment } = data;
    if (!brandId) continue;
    for (const store of ['apple', 'play']) {
      const nativeId = project[store + 'Id'],
        shared = account[store];
      if (!nativeId || !shared) continue;
      const timeZone =
        store === 'apple' ? 'UTC' : shared.timeZone || 'America/Los_Angeles';
      const sourceId = fingerprint(
        workspace,
        brandId,
        appId,
        assignment,
        store,
        nativeId,
        shared.bucket || shared.issuerId,
        timeZone,
      );
      const config = { ...shared, id: nativeId };
      if (store === 'apple') config.requests = project.appleRequests;
      result.push({
        workspace,
        brandId,
        appId,
        projectVersion,
        sourceId,
        store,
        nativeId,
        timeZone,
        config,
        name: project.name,
        market: project.market,
      });
    }
  }
  return result;
}
const publicRow = ({ id, version, data }) => ({
  appId: id,
  version,
  brandId: data.brandId,
  project: data.project,
});

function projectAccess({ store, db, dep }) {
  const readAccounts = () => accounts(dep('zod').z);
  const accountFor = async (org) =>
    (await readAccounts()).find((a) => a.workspace === org);
  async function projects(org, { brandId }) {
    await store.get(org, brandId, 'brand');
    const account = await accountFor(org);
    return {
      brandId,
      configured: { apple: !!account?.apple, play: !!account?.play },
      projects: (await store.list(org, kind)).map(publicRow),
    };
  }
  async function assign(org, { brandId, action, appId, version, project }) {
    const creating = action === 'create';
    if (
      (creating
        ? appId !== undefined || version !== 0
        : !appId || version < 1) ||
      (creating || action === 'edit') !== !!project
    )
      fail(
        'Per creare un progetto usa la versione 0 e i dati dell’app. Per modificare usa ID e versione correnti.',
      );
    if (project) {
      if (!project.appleId && !project.playId)
        fail('Inserisci l’ID Apple o il pacchetto Android.');
      if (project.appleRequests?.length && !project.appleId)
        fail('Specifica l’ID Apple per le richieste.');
      if (project.market)
        project = { ...project, market: normalizeMarket(project.market) };
    }
    return db.$transaction(async (tx) => {
      // Serialize check-and-insert across different brands of the same workspace.
      await tx.$queryRawUnsafe(
        'SELECT 1 FROM pg_advisory_xact_lock(hashtext($1))',
        'store-projects/' + org,
      );
      const [brand] = await tx.$queryRawUnsafe(
        "SELECT id FROM brand_hub.documents WHERE org_id=$1 AND id=$2 AND kind='brand' FOR UPDATE",
        org,
        brandId,
      );
      if (!brand) fail('Brand non disponibile.', 404);
      const all = await store.list(org, kind, undefined, tx);
      const row = all.find((p) => p.id === appId);
      if (!creating) {
        if (!row) fail('Progetto non disponibile.', 404);
        if (
          row.version !== version ||
          row.data.brandId !== (action === 'link' ? null : brandId)
        )
          fail('Associazione cambiata. Rileggi i progetti del workspace.', 409);
      }
      const next = project || row.data.project;
      if (
        all.some(
          (p) =>
            p.id !== appId &&
            ((next.appleId && p.data.project.appleId === next.appleId) ||
              (next.playId && p.data.project.playId === next.playId)),
        )
      )
        fail(
          'App già registrata. Usa il progetto esistente e scollegalo dal brand attuale prima di riassegnarlo.',
          409,
        );
      const data = {
        brandId: action === 'unlink' ? null : brandId,
        project: next,
        assignment: action === 'edit' ? row.data.assignment : randomUUID(),
      };
      return publicRow(await store.save(org, appId, kind, data, version, tx));
    });
  }
  return {
    projects,
    assign,
    async scope(org, brandId) {
      await store.get(org, brandId, 'brand');
      const account = await accountFor(org);
      return account
        ? sources(account, await store.list(org, kind, brandId))
        : [];
    },
    async linked() {
      const all = [];
      for (const account of await readAccounts())
        all.push(
          ...sources(account, await store.list(account.workspace, kind)),
        );
      return all;
    },
  };
}

module.exports = { configFile, projectAccess, projectFields };
