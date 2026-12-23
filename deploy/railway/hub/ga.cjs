const { randomUUID } = require('node:crypto');
const { fail } = require('./domain.cjs');
const { googleProvider, googleFailure } = require('./search-console.cjs');
const { gaReport, parameters } = require('./ga-report.cjs');
const { productReport, productGroups } = require('./ga-product.cjs');

function nativeStreams(streams, propertyId) {
  const prefix = 'properties/' + propertyId + '/dataStreams/';
  return streams.flatMap((s) => {
    const streamId = s.name?.startsWith(prefix)
      ? s.name.slice(prefix.length)
      : '';
    const ios = s.type === 'IOS_APP_DATA_STREAM';
    const appId = ios
      ? s.iosAppStreamData?.bundleId
      : s.type === 'ANDROID_APP_DATA_STREAM'
        ? s.androidAppStreamData?.packageName
        : null;
    if (!/^\d+$/.test(streamId) || !appId) return [];
    return [
      {
        streamId,
        platform: ios ? 'ios' : 'android',
        appId,
        streamName: s.displayName || appId,
      },
    ];
  });
}

function matchingStream(website, stream) {
  try {
    const site = new URL(website);
    const source = new URL(stream.webStreamData.defaultUri);
    return (
      stream.type === 'WEB_DATA_STREAM' &&
      ['http:', 'https:'].includes(source.protocol) &&
      source.hostname === site.hostname &&
      site.pathname === '/' &&
      source.pathname === '/' &&
      !source.username &&
      !source.password
    );
  } catch {
    return false;
  }
}
async function metadata(auth, propertyId, website) {
  const base =
    'https://analyticsadmin.googleapis.com/v1beta/properties/' + propertyId;
  async function read(suffix, params) {
    try {
      return (
        await auth.request({
          url: base + suffix,
          method: 'GET',
          params,
          timeout: 15000,
          retry: false,
        })
      ).data;
    } catch (e) {
      googleFailure(e, 'GA4 Admin API');
    }
  }
  async function all(key) {
    const rows = [];
    let pageToken;
    do {
      const r = await read('/' + key, {
        pageSize: 50,
        ...(pageToken ? { pageToken } : {}),
      });
      rows.push(...(r[key] || []));
      pageToken = r.nextPageToken;
    } while (pageToken);
    return rows;
  }
  const [info, streams, events] = await Promise.all([
    read(''),
    all('dataStreams'),
    all('keyEvents'),
  ]);
  if (
    info.name !== 'properties/' + propertyId ||
    !info.timeZone ||
    info.deleteTime
  )
    fail('Proprietà GA4 non disponibile.', 403);
  return {
    propertyId,
    propertyName: info.displayName,
    appStreams: nativeStreams(streams, propertyId),
    timeZone: info.timeZone,
    keyEvents: events
      .map((e) => e.eventName)
      .filter(Boolean)
      .sort(),
    streams: streams
      .filter(
        (s) =>
          matchingStream(website, s) &&
          s.name?.startsWith('properties/' + propertyId + '/dataStreams/') &&
          /^\d+$/.test(s.name.split('/')[3]),
      )
      .map((s) => ({
        streamId: s.name.split('/')[3],
        streamName: s.displayName,
        host: new URL(s.webStreamData.defaultUri).hostname,
      })),
  };
}

function createAnalytics({ store, dep, commit, stale }) {
  const provider = googleProvider(dep, process.env, true);
  const context = (org, id) => org + ':ga4:' + id;
  async function load(org, brandId) {
    const brand = await store.get(org, brandId, 'brand');
    const website = brand.data.website;
    const [row] = await store.list(org, 'ga-site', brandId);
    const { active, pending } = row?.data || {};
    const waiting =
      pending && pending.website === website && pending.expiresAt > Date.now()
        ? pending
        : null;
    const connected = active && active.website === website;
    const state = !website
      ? 'missing_website'
      : connected
        ? 'connected'
        : waiting
          ? 'select_stream'
          : active
            ? 'website_changed'
            : 'disconnected';
    const status = {
      brandId,
      brandVersion: brand.version,
      website,
      version: row?.version || 0,
      configured: provider.configured,
      state,
      propertyId: active?.propertyId ?? null,
      streamId: active?.streamId ?? null,
      environment: active?.environment ?? null,
      connectionId: active?.id ?? null,
      appStreams: connected ? active.appStreams || [] : [],
      realtimeWeb: connected && !!active.realtimeWeb,
    };
    return { status, pending: waiting, active };
  }
  const guard = (org, site, fn) => commit(org, site, fn, 'ga-site');
  async function save(org, site, data) {
    const { brandId, version } = site;
    await guard(org, site, async (tx) => {
      const id = 'ga4:' + brandId;
      const next = { brandId, ...data };
      if (version) await store.save(org, id, 'ga-site', next, version, tx);
      else if (!(await store.create(org, id, 'ga-site', next, tx))) stale();
    });
  }
  async function status(org, { brandId }) {
    return (await load(org, brandId)).status;
  }
  async function consent(org, a, code) {
    const { status: site, active } = await load(org, a.brandId);
    if (site.version !== a.version || site.brandVersion !== a.brandVersion)
      stale();
    const { grant, auth } = await provider.exchange(
      code,
      a.verifier,
      site.website,
      context(org, a.brandId),
    );
    const info = await metadata(auth, a.propertyId, site.website);
    if (!info.streams.length) return 'unavailable';
    await save(org, site, {
      active,
      pending: {
        ...info,
        grant,
        environment: a.environment,
        website: site.website,
        expiresAt: Date.now() + 900000,
      },
    });
    return 'select';
  }
  async function streams(org, { brandId }) {
    const { status, pending, active } = await load(org, brandId);
    if (!pending) {
      if (status.state !== 'connected') return { ...status, pending: null };
      const auth = provider.authorized(active.grant, context(org, brandId));
      const info = await metadata(auth, status.propertyId, status.website);
      if (!info.streams.some((s) => s.streamId === status.streamId))
        fail('Stream web cambiato. Ricollega GA4.', 409);
      await guard(org, status, async () => {});
      return { ...status, pending: null, availableApps: info.appStreams };
    }
    const { grant, ...info } = pending;
    return { ...status, pending: info };
  }
  async function configure(org, a) {
    const { status: site, pending, active } = await load(org, a.brandId);
    if (site.version !== a.version || site.brandVersion !== a.brandVersion)
      stale();
    if (a.streamId === null) {
      if (a.appStreamIds || a.realtimeWeb !== undefined)
        fail('Scollega senza filtri.');
      await save(org, site, {});
    } else {
      const editing =
        !pending &&
        site.state === 'connected' &&
        a.streamId === site.streamId &&
        !!a.appStreamIds;
      const source = editing ? active : pending;
      if (!source) fail('Consenso scaduto. Ricollega GA4.', 409);
      const { propertyId, website, grant, environment } = source;
      const checked =
        editing || a.appStreamIds?.length
          ? await metadata(
              provider.authorized(grant, context(org, a.brandId)),
              propertyId,
              website,
            )
          : source;
      if (!checked.streams.some((s) => s.streamId === a.streamId))
        fail('Stream non autorizzato per il sito.', 403);
      const ids = a.appStreamIds || [];
      if (new Set(ids).size !== ids.length) fail('Stream duplicato.');
      const appStreams = ids.map((id) => {
        const found = checked.appStreams?.find((s) => s.streamId === id);
        if (
          !found ||
          (!editing &&
            !source.appStreams?.some(
              (s) =>
                s.streamId === id &&
                s.appId === found.appId &&
                s.platform === found.platform,
            ))
        )
          fail('Verifica gli stream app autorizzati nella proprietà.', 403);
        return found;
      });
      await save(org, site, {
        active: {
          id: randomUUID(),
          propertyId,
          streamId: a.streamId,
          appStreams,
          realtimeWeb: a.realtimeWeb ?? (editing && site.realtimeWeb),
          website,
          grant,
          environment,
        },
      });
    }
    return status(org, a);
  }
  async function observe(org, a, report = false) {
    const { status: site, active } = await load(org, a.brandId);
    if (report && a.version !== site.version) stale();
    if (site.state !== 'connected') {
      if (report) fail('Collega GA4 al sito del brand.', 409);
      return site;
    }
    const auth = provider.authorized(active.grant, context(org, a.brandId));
    const { streams, appStreams, ...info } = await metadata(
      auth,
      site.propertyId,
      site.website,
    );
    const stream = streams.find((s) => s.streamId === site.streamId);
    if (!stream) fail('Stream non più valido per il sito. Ricollega GA4.', 409);
    const available = site.appStreams.filter((s) =>
      appStreams.some(
        (x) =>
          x.streamId === s.streamId &&
          x.platform === s.platform &&
          x.appId === s.appId,
      ),
    );
    const scope = {
      ...site,
      ...info,
      ...stream,
      appStreams: available,
      unavailableStreamIds: site.appStreams
        .filter((s) => !available.includes(s))
        .map((s) => s.streamId),
    };
    const result = !report
      ? scope
      : productGroups.includes(a.group)
        ? await productReport(auth, scope, a)
        : await gaReport(auth, scope, a);
    await guard(org, site, async () => {});
    return result;
  }
  return { provider, status, consent, streams, configure, observe };
}
function analyticsOperations(z, ga) {
  const scope = { brandId: z.string().uuid() };
  return [
    [
      'brandAnalyticsStatus',
      'Read GA4 environment, version, verified website and selected appStreams, unavailableStreamIds, timezone and configured events. Use localOnly for saved configuration without contacting Google or verifying access.',
      { ...scope, localOnly: z.boolean().optional() },
      'read',
      (org, a) => (a.localOnly ? ga.status(org, a) : ga.observe(org, a)),
    ],
    [
      'brandAnalyticsStreams',
      'Admin. List matching web and native candidates in pending, or availableApps on the current property. Verify appId and environment before selecting.',
      scope,
      'read',
      ga.streams,
    ],
    [
      'brandAnalyticsConnect',
      'Admin. Select streamId and verified appStreamIds, or replace apps on the existing web stream with no pending consent. realtimeWeb authorizes whole-stream real time. Null disconnects. Requires both revisions.',
      {
        ...scope,
        version: z.number().int().nonnegative(),
        brandVersion: z.number().int().positive(),
        streamId: z.string().regex(/^\d+$/).nullable(),
        appStreamIds: z.array(z.string().regex(/^\d+$/)).max(20).optional(),
        realtimeWeb: z.boolean().optional(),
      },
      'update',
      ga.configure,
    ],
    [
      'brandAnalyticsReport',
      'GA4 version from status. Groups usage, features, audience, acquisition, starts, versions, realtime (5 or 30 minutes) default to all verified streams. platform web/ios/android, streamId, countryId ISO-2. Historical comparison defaults to 28 completed days vs previous. Offset in hundreds. Legacy events, landing, sources, daily are website only.',
      { ...scope, version: z.number().int().positive(), ...parameters(z) },
      'read',
      (org, a) => ga.observe(org, a, true),
    ],
  ];
}
module.exports = {
  createAnalytics,
  analyticsOperations,
  matchingStream,
  nativeStreams,
  metadata,
};
