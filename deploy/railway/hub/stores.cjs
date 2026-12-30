const {
  configFile,
  projectAccess,
  projectFields,
} = require('./store-projects.cjs');
const { fail } = require('./domain.cjs');
const { admin } = require('./access.cjs');
const { download } = require('./store-providers.cjs');
const { describe, buildReport } = require('./store-data.cjs');

const kind = 'store-report';
const running = new Set();
const stale = () =>
  fail('Report aggiornato. Rileggi le app e usa la versione corrente.', 409);

function createStores({
  store,
  db,
  dep,
  canReadStore = () => true,
  fetchReports = download,
  clock = () => new Date(),
}) {
  const { projects, assign, scope, linked } = projectAccess({ store, db, dep });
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
      (s) => canReadStore(s.store) && s.sourceId === a.sourceId,
    );
    if (!source) fail('Fonte non collegata al brand. Rileggi le app.', 404);
    const result = await load(source);
    if (a.version !== undefined && a.version !== result.status.version) stale();
    return result;
  }
  async function apps(org, { brandId }) {
    const sources = (await scope(org, brandId)).filter((s) => canReadStore(s.store));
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
      if (
        !(await scope(org, brandId)).some(
          (s) =>
            s.sourceId === sourceId &&
            s.projectVersion === source.projectVersion,
        )
      )
        stale();
      const id = 'stores/' + sourceId;
      await db.$transaction(async (tx) => {
        const [brand] = await tx.$queryRawUnsafe(
          "SELECT id FROM brand_hub.documents WHERE org_id=$1 AND id=$2 AND kind='brand' FOR UPDATE",
          org,
          brandId,
        );
        if (!brand) fail('Brand non disponibile.', 404);
        const [project] = await tx.$queryRawUnsafe(
          "SELECT id FROM brand_hub.documents WHERE org_id=$1 AND id=$2 AND kind='store-project' AND version=$3 AND data->>'brandId'=$4 FOR UPDATE",
          org,
          source.appId,
          source.projectVersion,
          brandId,
        );
        if (!project) stale();
        if (version) await store.save(org, id, kind, next, version, tx);
        else if (!(await store.create(org, id, kind, next, tx))) stale();
      });
      return (await load(source)).status;
    } finally {
      running.delete(sourceId);
    }
  }
  async function refresh() {
    for (const source of await linked()) {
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
          console.error('[Brand Folio] Store sync failed');
      }
    }
  }
  return {
    projects,
    assign,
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
      'brandStoreProjects',
      'List workspace store projects, assignments, versions and configured providers. Requires storeProjects on all brands.',
      brand,
      'read',
      api.projects,
    ],
    [
      'brandStoreAssign',
      'Create or edit a project with native IDs, unlink from this brand, or link a detached project. Requires storeProjects on all brands. Use version 0 for creation, otherwise appId and version from brandStoreProjects.',
      {
        ...brand,
        action: z.enum(['create', 'edit', 'link', 'unlink']),
        appId: z.string().uuid().optional(),
        version: z.number().int().nonnegative(),
        project: projectFields(z).optional(),
        confirm: z.literal(true),
      },
      'update',
      api.assign,
    ],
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
      'Refresh one authorized source from the provider. Requires storeSync on all brands, read access to this store and current version. Check state and lastSuccess for failures.',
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
        if ((mode !== 'read' || name === 'brandStoreProjects') && !admin(req))
          fail('Accesso riservato agli amministratori.', 403);
        const input = z.object(fields).strict().safeParse(req.body);
        if (!input.success) fail('Verifica i parametri del report store.');
        res.json(await run(req.org.id, input.data));
      }),
    );
  }
  if (process.env.BRAND_HUB_TEST_DB === 'disposable') return;
  const tick = () =>
    api
      .refresh()
      .catch(() => console.error('[Brand Folio] Check store configuration'));
  setTimeout(tick, 15000).unref();
  setInterval(tick, 3600000).unref();
}
module.exports = { createStores, storeOperations, mountStores };
