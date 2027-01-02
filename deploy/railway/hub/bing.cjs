const { randomUUID, randomBytes } = require('node:crypto');
const { fail } = require('./domain.cjs');
const bing = require('./bing-provider.cjs');
const reports = require('./bing-report.cjs');
const files = require('./bing-files.cjs');
const { admin } = require('./search-console.cjs');
const pending = new Map();
async function once(key, fn) {
  if (pending.has(key)) return pending.get(key);
  const promise = Promise.resolve()
    .then(fn)
    .finally(() => pending.delete(key));
  pending.set(key, promise);
  return promise;
}
function createBing({ db, store, commit, stale, provider = bing.provider() }) {
  const guard = (org, site, run = async () => {}) =>
    commit(org, site, run, 'bing-site');
  const context = (org, id) => org + ':bing:' + id;
  async function load(org, brandId) {
    const brand = await store.get(org, brandId, 'brand');
    const website = brand.data.website;
    const [row] = await store.list(org, 'bing-site', brandId);
    const { active, pending } = row?.data || {};
    const choice =
      pending?.expiresAt > Date.now() && pending.website === website
        ? pending
        : null;
    const state = !website
      ? 'missing_website'
      : active?.website === website
      ? 'connected'
      : choice
      ? 'select_site'
      : active
      ? 'website_changed'
      : 'disconnected';
    const site = {
      brandId,
      brandVersion: brand.version,
      website,
      version: row?.version || 0,
      configured: provider.configured,
      state,
      siteId: active?.id || null,
      siteUrl: active?.siteUrl || null,
      verified: false,
      selectSite: !!choice,
    };
    return { site, active, choice };
  }
  async function save(org, site, data, clear = false, source) {
    await guard(org, site, async (tx) => {
      const id = 'bing:' + site.brandId,
        doc = { brandId: site.brandId, ...data };
      // A token may have rotated while Microsoft was answering. Preserve the
      // newest grant under the same lock used for connection changes.
      if (site.version && (data.pending || source)) {
        const { data: current } = await store.get(org, id, 'bing-site', tx);
        if (data.pending) doc.active = current.active;
        if (source) {
          const record = current[source];
          if (
            !record ||
            (source === 'pending' && record.expiresAt <= Date.now())
          )
            stale();
          doc.active.grant = record.grant;
        }
      }
      if (site.version)
        await store.save(org, id, 'bing-site', doc, site.version, tx);
      else if (!(await store.create(org, id, 'bing-site', doc, tx))) stale();
      if (clear)
        await tx.$executeRawUnsafe(
          "DELETE FROM brand_hub.documents WHERE org_id=$1 AND kind IN ('bing-snapshot','bing-import') AND data->>'brandId'=$2",
          org,
          site.brandId
        );
    });
  }
  async function authorize(org, a) {
    const { site } = await load(org, a.brandId);
    if (!site.website) fail('Salva prima il sito web del brand.');
    if (a.version !== site.version || a.brandVersion !== site.brandVersion)
      stale();
    return site;
  }
  async function consent(org, a, code) {
    const site = await authorize(org, a);
    const { access, grant } = await provider.redeem(
      code,
      context(org, site.brandId)
    );
    const sites = await bing.sites(access, site.website);
    if (!sites.length) return 'unavailable';
    await save(org, site, {
      pending: {
        id: randomUUID(),
        grant,
        website: site.website,
        sites,
        expiresAt: Date.now() + 900000,
      },
    });
    return 'select';
  }
  function live(site, a) {
    if (site.version !== a.version) stale();
    if (site.state !== 'connected')
      fail('Verifica il sito e collega Bing Webmaster Tools al brand.', 409);
  }
  async function access(org, site, record, kind = 'active') {
    // Persist a rotated refresh token without changing the user’s selection
    // revision or overwriting a concurrent disconnect or re-authorization.
    return once('token:' + org + ':' + record.id + ':' + site.version, () =>
      provider.token(
        record.grant,
        context(org, site.brandId),
        async (grant) => {
          const changed = await guard(org, site, (tx) =>
            tx.$executeRawUnsafe(
              "UPDATE brand_hub.documents SET data=jsonb_set(data,ARRAY[$1::text,'grant'],to_jsonb($2::text)) WHERE org_id=$3 AND id=$4 AND kind='bing-site' AND version=$5 AND data->$1::text->>'grant'=$6",
              kind,
              grant,
              org,
              'bing:' + site.brandId,
              site.version,
              record.grant
            )
          );
          if (!changed) stale();
        }
      )
    );
  }
  async function verified(org, site, active) {
    const token = await access(org, site, active);
    if (!(await bing.sites(token, site.website)).includes(site.siteUrl))
      bing.accessDenied();
    return token;
  }
  async function status(org, a) {
    const { site, active } = await load(org, a.brandId);
    if (site.state !== 'connected') return site;
    const snapshots = await db.$queryRawUnsafe(
      "SELECT data-'rows' AS meta FROM brand_hub.documents WHERE org_id=$1 AND kind='bing-snapshot' AND data->>'brandId'=$2 AND data->>'siteId'=$3",
      org,
      site.brandId,
      site.siteId
    );
    if (!a.localOnly) {
      await verified(org, site, active);
      site.verified = true;
    }
    await guard(org, site);
    return { ...site, snapshots: snapshots.map((s) => s.meta) };
  }
  async function sites(org, a) {
    const { site, choice, active } = await load(org, a.brandId);
    const source = choice
      ? 'pending'
      : site.state === 'connected'
      ? 'active'
      : null;
    const sites =
      choice?.sites ||
      (source
        ? await bing.sites(await access(org, site, active), site.website)
        : []);
    await guard(org, site);
    return { ...site, source, sites, expiresAt: choice?.expiresAt || null };
  }
  async function connect(org, a) {
    const { site, choice, active } = await load(org, a.brandId);
    if (site.version !== a.version || site.brandVersion !== a.brandVersion)
      stale();
    if (a.siteUrl === null) {
      if (a.confirm !== true)
        fail('Conferma la rimozione del collegamento e dei report Bing.');
      await save(org, site, {}, true);
    } else {
      if (!a.source) fail('Scegli il sito dall’elenco aggiornato di Bing.');
      const record =
        a.source === 'pending'
          ? choice
          : site.state === 'connected'
          ? active
          : null;
      if (
        !record ||
        (a.source === 'pending' && !choice.sites.includes(a.siteUrl))
      )
        stale();
      const same =
        active?.siteUrl === a.siteUrl && active?.website === site.website;
      if (active && !same && !a.confirm)
        fail(
          'Conferma il cambio di sito e la rimozione dei report precedenti.'
        );
      const token = await access(org, site, record, a.source);
      if (!(await bing.sites(token, site.website)).includes(a.siteUrl))
        bing.accessDenied();
      await save(
        org,
        site,
        {
          active: {
            id: same ? active.id : randomUUID(),
            siteUrl: a.siteUrl,
            website: site.website,
          },
        },
        !same,
        a.source
      );
    }
    return status(org, { brandId: a.brandId, localOnly: true });
  }
  async function snapshot(org, site, active, a) {
    const id = 'bing:' + site.siteId + ':' + a.group;
    return once(
      JSON.stringify([org, id, site.version, !!a.saved]),
      async () => {
        const old = await store.get(org, id, 'bing-snapshot').catch((e) => {
          if (e.status !== 404) throw e;
        });
        const previous = old?.data;
        if (a.saved && !previous?.fetchedAt)
          fail('Nessuna rilevazione Bing salvata per questo rapporto.', 404);
        if (
          a.saved ||
          (previous?.connectionVersion === site.version &&
            Date.now() - Date.parse(previous.attemptedAt) <
              (previous.error ? 900000 : 21600000))
        ) {
          if (!previous.fetchedAt)
            fail(previous.error.message, previous.error.status);
          return previous;
        }
        const attemptedAt = new Date().toISOString();
        let next;
        try {
          const token = await verified(org, site, active);
          const rows = await reports.timed(token, site.siteUrl, a);
          const merged = reports.merge(previous?.rows || [], rows);
          const latest = merged.rows[0]?.date || null;
          next = {
            brandId: a.brandId,
            siteId: site.siteId,
            group: a.group,
            attemptedAt,
            fetchedAt: (!rows.length && previous?.fetchedAt) || attemptedAt,
            latest,
            received: rows.length,
            ...merged,
          };
        } catch (e) {
          if (![400, 403, 429, 503].includes(e.status)) throw e;
          next = {
            ...previous,
            brandId: a.brandId,
            siteId: site.siteId,
            group: a.group,
            attemptedAt,
            error: { status: e.status, message: e.message },
          };
        }
        next.connectionVersion = site.version;
        await guard(org, site, (tx) =>
          store.put(org, id, 'bing-snapshot', next, tx)
        );
        if (!next.fetchedAt) fail(next.error.message, next.error.status);
        return next;
      }
    );
  }
  const imports = files.imports({ db, store, load, live, guard });
  async function report(org, args) {
    const a = { ...args, group: args.group || 'daily' };
    const { site, active } = await load(org, a.brandId);
    live(site, a);
    reports.check(a, site.siteUrl);
    const meta = {
      brandId: site.brandId,
      siteId: site.siteId,
      siteUrl: site.siteUrl,
      version: site.version,
      source: 'bingWebmasterTools',
      group: a.group,
    };
    let d;
    if (a.group === 'import') d = await imports.read(org, site, a);
    else if (reports.cached(a)) {
      const s = await snapshot(org, site, active, a);
      d = {
        ...reports.timeline(a, s),
        fetchedAt: s.fetchedAt,
        attemptedAt: s.attemptedAt,
        error: s.error || null,
        saved: !!a.saved,
        emptyResponse: s.received === 0,
      };
    } else {
      const token = await verified(org, site, active);
      d =
        reports.history[a.group] || a.group === 'position'
          ? reports.timeline(a, {
              rows: await reports.timed(token, site.siteUrl, a),
            })
          : await reports.details(token, site.siteUrl, a);
      d.fetchedAt = new Date().toISOString();
    }
    await guard(org, site);
    return reports.paginate(a, { ...meta, ...d });
  }
  async function collect() {
    const links = await db.$queryRawUnsafe(
      "SELECT org_id,data->>'brandId' AS id,version FROM brand_hub.documents WHERE kind='bing-site' AND data ? 'active'"
    );
    for (const link of links) {
      const org = link.org_id;
      for (const group of Object.keys(reports.history)) {
        try {
          const { site, active } = await load(org, link.id);
          if (site.version !== link.version || site.state !== 'connected')
            break;
          const s = await snapshot(org, site, active, {
            brandId: link.id,
            group,
          });
          if (s.error?.status === 403 || s.error?.status === 429) break;
        } catch (e) {
          if (e.status !== 503 && e.status !== 400) break;
        }
      }
    }
  }
  return {
    provider,
    status,
    sites,
    connect,
    report,
    consent,
    authorize,
    imports,
    collect,
  };
}

function operations(z, b) {
  const brandId = z.string().uuid(),
    version = z.number().int().positive(),
    date = z.string().regex(/^\d{4}-\d\d-\d\d$/);
  return [
    [
      'brandBingStatus',
      'Bing state, site ID, website, configuration version, brandVersion and snapshot dates. localOnly skips verification.',
      { brandId, localOnly: z.boolean().optional() },
      'read',
      b.status,
    ],
    [
      'brandBingSites',
      'Connection managers only. Return verified sites matching the brand after owner OAuth, source, expiry and both revisions.',
      { brandId },
      'read',
      b.sites,
    ],
    [
      'brandBingConnect',
      'Use exact siteUrl and source from brandBingSites. Null disconnects locally. Confirm changes of site or disconnect to remove cached and imported reports.',
      {
        brandId,
        version: z.number().int().nonnegative(),
        brandVersion: version,
        siteUrl: z.string().min(1).max(2048).nullable(),
        source: z.enum(['pending', 'active']).optional(),
        confirm: z.boolean().optional(),
      },
      'update',
      b.connect,
    ],
    [
      'brandBingReport',
      'Read daily totals across all surfaces, weekly top web query or page (filter by url or query), position (both), crawl, issues, sitemaps, links, url, traffic, children, keywords, related or import. Use version from status. Preserve coverage, dates, error and granularity. For pagination repeat parameters with reportId and offset. Provider pages start at zero.',
      {
        brandId,
        version,
        group: z.enum(reports.groups).optional(),
        query: z.string().trim().min(1).max(4096).optional(),
        url: z.string().url().max(4096).optional(),
        days: z.number().int().min(1).max(180).optional(),
        startDate: date.optional(),
        endDate: date.optional(),
        country: z
          .string()
          .regex(/^[A-Za-z]{2}$/)
          .optional(),
        language: z
          .string()
          .regex(/^[a-z]{2}(-[A-Z]{2})?$/)
          .optional(),
        compare: z.boolean().optional(),
        saved: z.boolean().optional(),
        importId: z.string().uuid().optional(),
        providerPage: z.number().int().min(0).max(32767).optional(),
        offset: z.number().int().min(0).max(100000).multipleOf(100).optional(),
        reportId: z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .optional(),
      },
      'read',
      b.report,
    ],
    [
      'brandBingImports',
      'List saved exports and IDs for brandBingReport group import. To preview and confirm uploads use the streaming brandhub bing import command with bingImport permission.',
      { brandId, version },
      'read',
      b.imports.list,
    ],
    [
      'brandBingImportRemove',
      'Remove one local import with the reviewed ID, its importVersion and connection version.',
      {
        brandId,
        version,
        importId: z.string().uuid(),
        importVersion: version,
        confirm: z.literal(true),
      },
      'update',
      b.imports.remove,
    ],
  ];
}
async function sweep(db, b) {
  await db.$executeRawUnsafe(
    "DELETE FROM brand_hub.documents WHERE kind='bing-oauth' AND updated_at < now()-interval '10 minutes'"
  );
  await db.$executeRawUnsafe(
    "UPDATE brand_hub.documents SET data=data-'pending' WHERE kind='bing-site' AND (data->'pending'->>'expiresAt')::bigint < $1",
    Date.now()
  );
  await b.collect();
}
function mount(runtime, b) {
  const { router, wrap, db, store } = runtime;
  router.post(
    '/api/web/bing-start',
    wrap(async (req, res) => {
      if (!admin(req))
        fail('Solo gli amministratori possono autorizzare Bing.', 403);
      const org = req.org.id;
      const { brandId, brandVersion, version } = await b.authorize(
        org,
        req.body
      );
      const state = 'hub_bing_' + randomBytes(32).toString('hex');
      const url = b.provider.authorize(state);
      await db.$executeRawUnsafe(
        "DELETE FROM brand_hub.documents WHERE org_id=$1 AND kind='bing-oauth' AND updated_at < now()-interval '10 minutes'",
        org
      );
      await store.create(org, state, 'bing-oauth', {
        brandId,
        brandVersion,
        version,
        userId: req.user.id,
        expiresAt: Date.now() + 600000,
      });
      res.json({ url });
    })
  );
  router.get(
    '/api/web/bing-callback',
    wrap(async (req, res) => {
      res.setHeader('Referrer-Policy', 'no-referrer');
      if (!admin(req)) fail('Accesso riservato agli amministratori.', 403);
      const org = req.org.id,
        { state, code } = req.query;
      if (typeof state !== 'string' || !/^hub_bing_[a-f0-9]{64}$/.test(state))
        fail('Autorizzazione Bing non valida.');
      const [row] = await db.$queryRawUnsafe(
        "DELETE FROM brand_hub.documents WHERE org_id=$1 AND id=$2 AND kind='bing-oauth' AND data->>'userId'=$3 RETURNING data",
        org,
        state,
        req.user.id
      );
      let result = 'expired';
      if (row && row.data.expiresAt > Date.now()) {
        if (req.query.error || typeof code !== 'string') result = 'cancelled';
        else
          try {
            result = await b.consent(org, row.data, code);
          } catch (e) {
            result = e.status === 409 ? 'expired' : 'failed';
          }
      }
      res.redirect(
        '/hub/?bing=' +
          result +
          '#' +
          (row ? row.data.brandId + '/overview' : 'brands')
      );
    })
  );
  files.mountUpload(runtime, b.imports, true);
  if (b.provider.configured && process.env.BRAND_HUB_TEST_DB !== 'disposable') {
    const collect = () =>
      once('bing:collection', () => sweep(db, b)).catch(() =>
        console.warn('Bing · aggiornamento non riuscito.')
      );
    setTimeout(collect, 60000).unref();
    setInterval(collect, 6 * 3600000).unref();
  }
}
module.exports = { createBing, operations, mount, sweep };
