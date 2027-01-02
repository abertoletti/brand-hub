const { randomUUID } = require('node:crypto');
const { fail } = require('./domain.cjs');
const {
  googleProvider,
  mountConsent,
  admin,
  covers,
} = require('./search-console.cjs');
const { seoOperations } = require('./seo.cjs');
const { createAnalytics, analyticsOperations } = require('./ga.cjs');
const bing = require('./bing.cjs');
const { csvPage } = require('./public/web-csv.js');
const { inputs, report } = require('./search-report.cjs');
const ttl = 15 * 60 * 1000;
const pageSize = 100;
const stale = () =>
  fail('Configurazione Web modificata. Ricarica il sito e riprova.', 409);
const expired = () =>
  fail('Risultati scaduti. Ripeti la ricerca senza cursore.', 409);

function createWeb({ store, db, dep, provider = googleProvider(dep) }) {
  async function load(org, brandId) {
    const brand = await store.get(org, brandId, 'brand');
    const [row] = await store.list(org, 'web-site', brandId);
    const { website } = brand.data;
    const { active, pending } = row?.data || {};
    const live = active && covers(active.property, website);
    const waiting =
      pending && pending.expiresAt > Date.now() && pending.website === website;
    const status = {
      brandId,
      brandVersion: brand.version,
      website,
      version: row?.version || 0,
      configured: provider.configured,
      state: !website
        ? 'missing_website'
        : live
        ? 'connected'
        : waiting
        ? 'select_property'
        : active
        ? 'website_changed'
        : 'disconnected',
      property: active?.property || null,
      siteId: active?.id || null,
      scope: active
        ? active.property.startsWith('sc-domain:')
          ? 'domain'
          : 'urlPrefix'
        : null,
    };
    return { status, active, pending: waiting ? pending : null };
  }
  // Recheck both revisions after the network round trip. Serialize local writes
  // with brand edits and disconnects without holding locks during Google calls.
  function commit(
    org,
    { brandId, brandVersion, version },
    fn,
    kind = 'web-site'
  ) {
    return db.$transaction(async (tx) => {
      const [brand] = await tx.$queryRawUnsafe(
        "SELECT version FROM brand_hub.documents WHERE org_id=$1 AND id=$2 AND kind='brand' FOR UPDATE",
        org,
        brandId
      );
      const [web] = await store.list(org, kind, brandId, tx);
      if (brand?.version !== brandVersion || (web?.version || 0) !== version)
        stale();
      return fn(tx);
    });
  }
  async function save(org, site, data) {
    const { brandId, version } = site.status;
    const id = 'web:' + brandId;
    const next = { brandId, ...data };
    await commit(org, site.status, async (tx) => {
      if (version) await store.save(org, id, 'web-site', next, version, tx);
      else if (!(await store.create(org, id, 'web-site', next, tx))) stale();
      if (!data.pending)
        await tx.$executeRawUnsafe(
          "DELETE FROM brand_hub.documents WHERE org_id=$1 AND kind IN ('web-report','web-history') AND data->>'brandId'=$2",
          org,
          brandId
        );
    });
  }
  async function status(org, { brandId }) {
    return (await load(org, brandId)).status;
  }
  async function consent(
    org,
    { brandId, version, brandVersion, verifier },
    code
  ) {
    const site = await load(org, brandId);
    if (
      version !== site.status.version ||
      brandVersion !== site.status.brandVersion
    )
      stale();
    const website = site.status.website;
    const grant = await provider.exchange(
      code,
      verifier,
      website,
      org + ':web:' + brandId
    );
    if (!grant.properties.length) return 'unavailable';
    await save(org, site, {
      active: site.active,
      pending: { ...grant, website, expiresAt: Date.now() + ttl },
    });
    return 'select';
  }
  async function properties(org, { brandId }) {
    const { status, pending } = await load(org, brandId);
    return {
      ...status,
      properties: pending?.properties || [],
      expiresAt: pending ? new Date(pending.expiresAt).toISOString() : null,
    };
  }
  async function configure(org, { brandId, brandVersion, version, property }) {
    const site = await load(org, brandId);
    if (
      site.status.version !== version ||
      site.status.brandVersion !== brandVersion
    )
      stale();
    if (property !== null) {
      if (!site.pending)
        fail(
          'Autorizzazione scaduta. Ricollega Google dalla scheda del brand.',
          409
        );
      if (
        !site.pending.properties.includes(property) ||
        !covers(property, site.status.website)
      )
        fail('Proprietà non autorizzata per questo sito.', 403);
      await save(org, site, {
        active: { id: randomUUID(), property, grant: site.pending.grant },
      });
    } else {
      await save(org, site, {});
    }
    return status(org, { brandId });
  }

  async function analytics(org, a) {
    const { brandId, version, cursor } = a;
    const { status: site, active } = await load(org, brandId);
    if (version !== site.version) stale();
    if (site.state !== 'connected')
      fail(
        'Verifica il sito e collega Search Console nella scheda del brand.',
        409
      );
    const meta = {
      brandId,
      siteId: site.siteId,
      property: site.property,
      website: site.website,
      scope: site.scope,
      version,
    };
    const historyId = 'web-history:' + site.siteId;
    let snapshot,
      offset = 0;
    if (cursor || a.saved) {
      if (
        Object.keys(a).some(
          (k) =>
            ![
              'brandId',
              'version',
              'csv',
              cursor ? 'cursor' : 'saved',
            ].includes(k)
        )
      )
        fail(
          'Per riprendere i dati usa solo brandId, version e cursor oppure saved.'
        );
      const [id, index] = cursor ? cursor.split('.') : [historyId, 0];
      offset = Number(index);
      try {
        snapshot = await store.get(
          org,
          id,
          cursor ? 'web-report' : 'web-history'
        );
      } catch (e) {
        if (e.status !== 404) throw e;
        if (cursor) expired();
        fail(
          'Nessuno storico salvato. Apri un report di 28 giorni senza filtri.',
          404
        );
      }
      const d = snapshot.data;
      if (
        d.brandId !== brandId ||
        d.siteId !== site.siteId ||
        (cursor &&
          (d.version !== version ||
            d.expiresAt < Date.now() ||
            offset % pageSize ||
            offset >= d.rows.length))
      )
        expired();
    } else {
      const query = provider.query(
        active.grant,
        org + ':web:' + brandId,
        site.property
      );
      const result = await report(query, { ...a, siteId: site.siteId });
      const fetchedAt = new Date().toISOString();
      await commit(org, site, async (tx) => {
        const data = {
          ...result,
          ...meta,
          fetchedAt,
          expiresAt: Date.now() + ttl,
        };
        await tx.$executeRawUnsafe(
          "DELETE FROM brand_hub.documents WHERE org_id=$1 AND kind='web-report' AND updated_at < now()-interval '15 minutes'",
          org
        );
        snapshot =
          data.rows.length > pageSize
            ? await store.save(org, null, 'web-report', data, undefined, tx)
            : { data };
        // Keep only the last successful unfiltered 28-day overview, without individual searches.
        if (
          !data.filters.length &&
          !a.startDate &&
          (a.days || 28) === 28 &&
          data.lastFinalDate
        ) {
          await store.put(
            org,
            historyId,
            'web-history',
            {
              ...data,
              rows: [],
              group: 'summary',
              sort: null,
              direction: null,
              expiresAt: null,
            },
            tx
          );
        }
      });
    }
    const { rows, expiresAt, ...data } = snapshot.data;
    const page = rows.slice(offset, offset + pageSize);
    if (a.csv && a.saved) fail('Lo storico contiene solo il riepilogo.');
    return {
      ...data,
      ...meta,
      saved: !!a.saved,
      ...(a.csv ? { csv: csvPage(data, page) } : { rows: page }),
      offset,
      rowCount: rows.length,
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      previousCursor: offset ? snapshot.id + '.' + (offset - pageSize) : null,
      nextCursor:
        offset + page.length < rows.length
          ? snapshot.id + '.' + (offset + page.length)
          : null,
    };
  }
  return {
    status,
    consent,
    properties,
    configure,
    analytics,
    provider,
    load,
    store,
    commit,
    stale,
    ga: createAnalytics({ store, dep, commit, stale }),
    bing: bing.createBing({ db, store, commit, stale }),
  };
}

function operations(z, web) {
  const scope = { brandId: z.string().uuid() };
  return [
    ...seoOperations(z, web),
    ...analyticsOperations(z, web.ga),
    ...bing.operations(z, web.bing),
    [
      'brandWebsiteList',
      'Read the primary brand website, Google property, siteId, connection state and versions. Set website with brandUpdate. Google sign-in is an owner action.',
      scope,
      'read',
      web.status,
    ],
    [
      'brandSearchProperties',
      'List matching verified Search Console properties after owner consent. Requires the google connection grant on all brands.',
      scope,
      'read',
      web.properties,
    ],
    [
      'brandSearchConnect',
      'Select an authorized property or pass null to disconnect locally. Requires the google connection grant on all brands and both current versions.',
      {
        ...scope,
        brandVersion: z.number().int().positive(),
        version: z.number().int().nonnegative(),
        property: z.string().min(1).max(2048).nullable(),
      },
      'update',
      web.configure,
    ],
    [
      'brandSearchAnalytics',
      'Google Web Search. Use version from brandWebsiteList. Last 28 final days vs prior by default. Group by query, page, queryPage, country or device. For rows only, pass reportId with the same version, dates.current startDate/endDate and filters. Change group or sort freely. Continue with brandId, version and cursor alone. saved returns last 28-day overview. CTR is a ratio, delta.ctrPoints in percentage points. Missing is unknown.',
      { ...scope, ...inputs(z), saved: z.boolean().optional() },
      'read',
      web.analytics,
    ],
  ];
}
function mountWeb(runtime) {
  const { router, wrap, dep } = runtime;
  const web = createWeb(runtime);
  const { z } = dep('zod');
  mountConsent(runtime, web);
  mountConsent(runtime, web.ga, true);
  bing.mount(runtime, web.bing);
  for (const [name, , fields, , run] of operations(z, web)) {
    router.post(
      '/api/web/' + name,
      wrap(async (req, res) => {
        if (
          [
            'brandSearchConnect',
            'brandSearchProperties',
            'brandAnalyticsProperties',
            'brandAnalyticsStreams',
            'brandAnalyticsConnect',
            'brandBingSites',
            'brandBingConnect',
            'brandBingImportRemove',
          ].includes(name) &&
          !admin(req)
        )
          fail('Accesso riservato agli amministratori.', 403);
        const input = z.object(fields).strict().safeParse(req.body);
        if (!input.success)
          fail('Controlla sito, intervallo e filtri della ricerca.');
        res.json(await run(req.org.id, input.data));
      })
    );
  }
}
module.exports = { operations, mountWeb, createWeb };
