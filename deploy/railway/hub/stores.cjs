const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { fail } = require('./domain.cjs');
const { admin } = require('./access.cjs');
const { download } = require('./store-providers.cjs');
const { describe, buildReport } = require('./store-data.cjs');

const kind = 'store-report';
const running = new Set();
const stale = () =>
  fail('Report aggiornato. Rileggi le app e usa la versione corrente.', 409);
const configFile = () =>
  process.env.BRAND_HUB_STORES_FILE || '/run/brand-hub-stores/stores.json';

// A credential can see more apps than a workspace. Only the operator's explicit
// workspace/brand/native ID bindings are eligible, never an ID from a request.
async function bindings(file, z) {
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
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
          brandId: z.string().uuid(),
          appId: key,
          name: z.string().trim().min(1).max(100),
          market: z
            .string()
            .regex(/^[A-Z]{2}$/)
            .optional(),
          apple: z
            .object({
              id: z.string().regex(/^[1-9]\d{4,18}$/),
              issuerId: z.string().uuid(),
              keyId: z.string().regex(/^[A-Z0-9]{10}$/),
              key,
              requests: z
                .array(z.string().regex(/^[A-Za-z0-9-]{1,128}$/))
                .max(8)
                .optional(),
            })
            .strict()
            .optional(),
          play: z
            .object({
              id: z
                .string()
                .max(200)
                .regex(/^[a-zA-Z]\w*(?:\.[a-zA-Z]\w*)+$/),
              bucket: z.string().regex(/^pubsite_prod_(?:rev_)?\d+$/),
              key,
              timeZone: z.string().max(80).optional(),
            })
            .strict()
            .optional(),
        })
        .strict(),
    )
    .max(100);
  try {
    const apps = schema.parse(JSON.parse(text));
    const used = new Set();
    function unique(id) {
      if (used.has(id)) throw Error();
      used.add(id);
    }
    const sources = [];
    for (const entry of apps) {
      const { workspace, brandId, appId, name, market } = entry;
      unique(JSON.stringify([workspace, brandId, appId]));
      if (!entry.apple && !entry.play) throw Error();
      for (const store of ['apple', 'play']) {
        const config = entry[store];
        if (!config) continue;
        unique(store + '-' + config.id);
        const timeZone =
          store === 'apple' ? 'UTC' : config.timeZone || 'America/Los_Angeles';
        new Intl.DateTimeFormat('it', { timeZone });
        const sourceId = createHash('sha256')
          .update(
            JSON.stringify([
              workspace,
              brandId,
              appId,
              store,
              config.id,
              config.bucket || config.issuerId,
              timeZone,
            ]),
          )
          .digest('hex')
          .slice(0, 32);
        sources.push({
          workspace,
          brandId,
          appId,
          name,
          market,
          store,
          nativeId: config.id,
          timeZone,
          sourceId,
          config,
        });
      }
    }
    return sources;
  } catch {
    fail(
      'Configurazione store non valida. Verifica campi e associazioni duplicate.',
      409,
    );
  }
}

function createStores({
  store,
  db,
  dep,
  fetchReports = download,
  clock = () => new Date(),
}) {
  const readConfig = () => bindings(configFile(), dep('zod').z);
  async function scope(org, brandId) {
    await store.get(org, brandId, 'brand');
    return (await readConfig()).filter(
      (r) => r.workspace === org && r.brandId === brandId,
    );
  }
  async function load(source) {
    const { workspace, config, ...info } = source;
    let row;
    try {
      row = await store.get(workspace, 'stores/' + info.sourceId, kind);
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    const data = row?.data || {};
    if (
      row &&
      (data.brandId !== info.brandId || data.sourceId !== info.sourceId)
    )
      fail('Fonte non disponibile.', 404);
    return {
      source,
      data,
      status: describe({ ...info, version: row?.version || 0 }, data, clock()),
    };
  }
  async function one(org, a) {
    const source = (await scope(org, a.brandId)).find(
      (s) => s.sourceId === a.sourceId,
    );
    if (!source) fail('Fonte non collegata al brand. Rileggi le app.', 404);
    const result = await load(source);
    if (a.version !== undefined && a.version !== result.status.version) stale();
    return result;
  }
  async function apps(org, { brandId }) {
    const sources = await scope(org, brandId);
    const apps = new Map();
    for (const source of sources) {
      const { appId, name, market } = source;
      if (!apps.has(appId))
        apps.set(appId, { appId, name, market, sources: [] });
      apps.get(appId).sources.push((await load(source)).status);
    }
    return {
      brandId,
      state: sources.length ? 'configured' : 'disconnected',
      apps: [...apps.values()],
    };
  }
  async function sync(org, a) {
    const { source, status, data } = await one(org, a);
    const { sourceId, brandId, version } = status;
    if (running.has(sourceId))
      fail('Sincronizzazione in corso. Rileggi lo stato tra poco.', 409);
    running.add(sourceId);
    try {
      const now = clock();
      const lastAttempt = now.toISOString();
      let next;
      try {
        const result = await fetchReports(source, data, {
          file: configFile(),
          dep,
          now,
        });
        next = { ...result, lastSuccess: lastAttempt };
      } catch (e) {
        // No provider exceptions, file names or credentials in persisted state.
        const error = [
          'configuration',
          'denied',
          'limited',
          'pending',
          'unavailable',
          'invalid_export',
          'no_files',
          'needs_request',
        ].includes(e.state)
          ? e.state
          : [401, 403].includes(e.response?.status)
            ? 'denied'
            : e.code === 'ENOENT'
              ? 'configuration'
              : 'error';
        next = { ...data, error };
      }
      Object.assign(next, { brandId, sourceId, lastAttempt });
      if (!(await readConfig()).some((s) => s.sourceId === sourceId)) stale();
      const id = 'stores/' + sourceId;
      await db.$transaction(async (tx) => {
        const [brand] = await tx.$queryRawUnsafe(
          "SELECT id FROM brand_hub.documents WHERE org_id=$1 AND id=$2 AND kind='brand' FOR UPDATE",
          org,
          brandId,
        );
        if (!brand) fail('Brand non disponibile.', 404);
        if (version) await store.save(org, id, kind, next, version, tx);
        else if (!(await store.create(org, id, kind, next, tx))) stale();
      });
      return (await load(source)).status;
    } finally {
      running.delete(sourceId);
    }
  }
  async function refresh() {
    for (const source of await readConfig()) {
      try {
        const { status } = await load(source);
        const interval = status.state === 'ready' ? 24 : 6;
        if (
          !status.lastAttempt ||
          clock() - new Date(status.lastAttempt) >= interval * 3600000
        )
          await sync(source.workspace, {
            brandId: source.brandId,
            sourceId: source.sourceId,
            version: status.version,
          });
      } catch (e) {
        if (![404, 409].includes(e.status))
          console.error('[Brand Hub] Store sync failed');
      }
    }
  }
  return {
    apps,
    sync,
    refresh,
    status: async (org, a) => (await one(org, a)).status,
    report: async (org, a) => {
      const { status, data } = await one(org, a);
      return buildReport(status, data, a);
    },
  };
}

function storeOperations(z, api) {
  const brand = { brandId: z.string().uuid() };
  const source = { ...brand, sourceId: z.string().regex(/^[a-f0-9]{32}$/) };
  const versioned = { ...source, version: z.number().int().nonnegative() };
  return [
    [
      'brandStoreApps',
      'List linked apps, store IDs, markets, versions, last sync and availability for one brand. Local read.',
      brand,
      'read',
      api.apps,
    ],
    [
      'brandStoreStatus',
      'Read one store source and its supported filters and data version.',
      source,
      'read',
      api.status,
    ],
    [
      'brandStoreReport',
      'Read saved daily Apple or Google Play metrics vs the preceding equal period. Use sourceId and version from brandStoreApps. Dates inclusive. Do not mix country and Play traffic breakdowns.',
      {
        ...versioned,
        days: z.number().int().min(1).max(180).optional(),
        endDate: z
          .string()
          .regex(/^\d{4}-\d\d-\d\d$/)
          .optional(),
        market: z
          .string()
          .regex(/^[A-Z]{2,3}$/)
          .optional(),
        group: z
          .enum(['day', 'market', 'source', 'term', 'campaign'])
          .optional(),
        offset: z.number().int().min(0).optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
      'read',
      api.report,
    ],
    [
      'brandStoreSync',
      'Refresh one authorized source from the provider. Requires workspace-wide write and current version. Check state and lastSuccess for failures.',
      versioned,
      'update',
      api.sync,
    ],
  ];
}
function mountStores(runtime) {
  const { router, wrap, dep } = runtime;
  const { z } = dep('zod');
  const api = createStores(runtime);
  for (const [name, , fields, mode, run] of storeOperations(z, api)) {
    router.post(
      '/api/stores/' + name,
      wrap(async (req, res) => {
        if (mode !== 'read' && !admin(req))
          fail('Accesso riservato agli amministratori.', 403);
        const input = z.object(fields).strict().safeParse(req.body);
        if (!input.success) fail('Verifica i parametri del report store.');
        res.json(await run(req.org.id, input.data));
      }),
    );
  }
  const tick = () =>
    api
      .refresh()
      .catch(() => console.error('[Brand Hub] Check store configuration'));
  setTimeout(tick, 15000).unref();
  setInterval(tick, 3600000).unref();
}
module.exports = { bindings, createStores, storeOperations, mountStores };
