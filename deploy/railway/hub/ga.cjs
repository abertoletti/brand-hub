const { randomUUID } = require('node:crypto');
const { fail } = require('./domain.cjs');
const { googleProvider, googleFailure } = require('./search-console.cjs');
const { platformPlan } = require('./ga-platforms.cjs');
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
const adminBase = 'https://analyticsadmin.googleapis.com/v1beta/';
async function readAdmin(auth, path, params) {
  try {
    return (
      await auth.request({
        url: adminBase + path,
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
async function pages(auth, path, key) {
  const rows = [];
  let pageToken;
  do {
    const data = await readAdmin(auth, path, {
      pageSize: 200,
      ...(pageToken ? { pageToken } : {}),
    });
    rows.push(...(data[key] || []));
    pageToken = data.nextPageToken;
  } while (pageToken);
  return rows;
}
function webStreams(streams, propertyId, website) {
  const prefix = 'properties/' + propertyId + '/dataStreams/';
  return streams.flatMap((s) => {
    const streamId = s.name?.startsWith(prefix)
      ? s.name.slice(prefix.length)
      : '';
    if (!/^\d+$/.test(streamId) || !matchingStream(website, s)) return [];
    return [
      {
        streamId,
        streamName: s.displayName,
        host: new URL(s.webStreamData.defaultUri).hostname,
      },
    ];
  });
}
async function discoverProperties(auth, website) {
  const accounts = await pages(auth, 'accountSummaries', 'accountSummaries');
  const candidates = new Map();
  for (const account of accounts) {
    for (const item of account.propertySummaries || []) {
      const id = /^properties\/([1-9]\d{0,19})$/.exec(item.property)?.[1];
      if (id)
        candidates.set(id, {
          propertyId: id,
          propertyName: item.displayName,
          accountName: account.displayName,
        });
    }
  }
  // Keep other domains private. Limit concurrent requests on large accounts.
  const properties = [];
  const all = [...candidates.values()];
  for (let i = 0; i < all.length; i += 4) {
    const group = await Promise.all(
      all.slice(i, i + 4).map(async (item) => {
        const path = 'properties/' + item.propertyId + '/dataStreams';
        const streams = webStreams(
          await pages(auth, path, 'dataStreams'),
          item.propertyId,
          website,
        );
        return streams.length ? { ...item, streams } : null;
      }),
    );
    properties.push(...group.filter(Boolean));
  }
  return properties;
}
async function metadata(auth, propertyId, website) {
  const base = 'properties/' + propertyId;
  const [info, streams, events] = await Promise.all([
    readAdmin(auth, base),
    pages(auth, base + '/dataStreams', 'dataStreams'),
    pages(auth, base + '/keyEvents', 'keyEvents'),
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
    streams: webStreams(streams, propertyId, website),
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
      ? waiting.propertyId
        ? 'select_stream'
        : 'select_property'
      : active
      ? 'website_changed'
      : 'disconnected';
    const status = {
      brandId,
      brandVersion: brand.version,
      website,
      version: row?.version || 0,
      configured: provider.configured,
      verified: false,
      state,
      propertyId: active?.propertyId ?? null,
      streamId: active?.streamId ?? null,
      environment: active?.environment ?? null,
      connectionId: active?.id ?? null,
      appStreams: connected ? active.appStreams || [] : [],
      realtimeWeb: connected && !!active.realtimeWeb,
      automaticApps: !!(connected && active.automaticApps),
      platformsConfigured: !!(
        connected &&
        active.appStreams &&
        active.realtimeWeb !== undefined
      ),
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
    // Older clients may already have selected a property before consent.
    const info = a.propertyId
      ? await metadata(auth, a.propertyId, site.website)
      : null;
    if (info && !info.streams.length) return 'unavailable';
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
  function prior(active, source) {
    return active &&
      active.website === source.website &&
      active.environment === source.environment &&
      active.propertyId === source.propertyId
      ? active
      : null;
  }
  async function linkedPackages(org, brandId) {
    return (await store.list(org, 'store-project', brandId))
      .map((row) => row.data.project.playId)
      .filter(Boolean);
  }
  async function choices(org, brandId, info, environment, previous) {
    const packages = await linkedPackages(org, brandId);
    const defaults = platformPlan(info, environment, previous, packages);
    if (defaults.automaticApps) return { defaults };
    const automatic = platformPlan(info, environment, null, packages);
    return { defaults, automaticAppStreamIds: automatic.appStreamIds };
  }
  function observed(
    site,
    active,
    info,
    plan = platformPlan(info, active.environment, active),
  ) {
    const stream = info.streams.find((s) => s.streamId === site.streamId);
    if (!stream) fail('Stream non più valido per il sito. Ricollega GA4.', 409);
    const ids = active.appStreams ? plan.appStreamIds : [];
    return {
      ...site,
      ...stream,
      verified: true,
      propertyName: info.propertyName,
      timeZone: info.timeZone,
      keyEvents: info.keyEvents,
      appStreams: info.appStreams.filter((s) => ids.includes(s.streamId)),
      unavailableStreamIds: site.appStreams
        .filter((s) => !ids.includes(s.streamId))
        .map((s) => s.streamId),
    };
  }
  function propertySource({ status, pending, active }) {
    if (pending) return { source: 'pending', connection: pending };
    if (status.state === 'connected')
      return { source: 'active', connection: active };
    fail('Autorizza Google per scegliere una proprietà GA4.', 409);
  }
  async function properties(org, { brandId }) {
    const site = await load(org, brandId);
    const { source, connection } = propertySource(site);
    const auth = provider.authorized(connection.grant, context(org, brandId));
    const properties = await discoverProperties(auth, site.status.website);
    await guard(org, site.status, async () => {});
    return {
      ...site.status,
      source,
      selectionEnvironment: connection.environment,
      expiresAt: site.pending?.expiresAt ?? null,
      properties,
    };
  }
  function selected(site, a) {
    const { source, connection } = propertySource(site);
    if (
      a.selection.source !== source ||
      a.version !== site.status.version ||
      a.brandVersion !== site.status.brandVersion
    )
      stale();
    return {
      propertyId: a.selection.propertyId,
      environment: connection.environment,
      website: site.status.website,
      grant: connection.grant,
    };
  }
  async function streams(org, a) {
    const { brandId } = a;
    const site = await load(org, brandId);
    const { status, pending, active } = site;
    if (a.selection) {
      const choice = selected(site, a);
      const auth = provider.authorized(choice.grant, context(org, brandId));
      const info = await metadata(auth, choice.propertyId, status.website);
      if (!info.streams.length)
        fail(
          'Nessun flusso web della proprietà corrisponde al dominio del brand.',
          403,
        );
      const options = await choices(
        org,
        brandId,
        info,
        choice.environment,
        prior(active, choice),
      );
      await guard(org, status, async () => {});
      return {
        ...status,
        selection: a.selection,
        pending: {
          ...info,
          environment: choice.environment,
          expiresAt: pending?.expiresAt ?? null,
        },
        ...options,
      };
    }
    if (pending && !pending.propertyId)
      return {
        ...status,
        selectProperty: true,
        selectionEnvironment: pending.environment,
        expiresAt: pending.expiresAt,
      };
    if (!pending) {
      if (status.state !== 'connected') return { ...status, pending: null };
      const auth = provider.authorized(active.grant, context(org, brandId));
      const info = await metadata(auth, status.propertyId, status.website);
      const options = await choices(
        org,
        brandId,
        info,
        active.environment,
        active,
      );
      const current = observed(status, active, info, options.defaults);
      await guard(org, status, async () => {});
      return {
        ...current,
        pending: null,
        availableApps: info.appStreams,
        ...options,
      };
    }
    const { grant, ...info } = pending;
    const options = await choices(
      org,
      brandId,
      info,
      pending.environment,
      prior(active, pending),
    );
    await guard(org, status, async () => {});
    return { ...status, pending: info, ...options };
  }
  async function configure(org, a) {
    const loaded = await load(org, a.brandId);
    const { status: site, pending, active } = loaded;
    if (site.version !== a.version || site.brandVersion !== a.brandVersion)
      stale();
    if (a.streamId === null) {
      if (
        a.selection ||
        a.appStreamIds ||
        a.automaticApps !== undefined ||
        a.realtimeWeb !== undefined
      )
        fail('Scollega senza filtri.');
      await save(org, site, {});
    } else {
      const editing =
        !a.selection &&
        !pending &&
        site.state === 'connected' &&
        a.streamId === site.streamId &&
        (!!a.appStreamIds ||
          a.automaticApps === true ||
          a.realtimeWeb !== undefined);
      const source = a.selection
        ? selected(loaded, a)
        : editing
        ? active
        : pending;
      if (source && !source.propertyId) fail('Scegli una proprietà GA4.', 409);
      if (!source) fail('Consenso scaduto. Ricollega GA4.', 409);
      const { propertyId, website, grant, environment } = source;
      const auth = provider.authorized(grant, context(org, a.brandId));
      // A replacement grant must still see the saved property, even if a
      // client skips the picker and submits another matching property.
      if (
        pending &&
        site.state === 'connected' &&
        site.propertyId !== propertyId
      ) {
        const saved = await metadata(auth, site.propertyId, website);
        if (!saved.streams.length)
          fail(
            'Il nuovo account non vede la proprietà salvata per questo dominio. Verifica gli accessi.',
            403,
          );
      }
      const checked = await metadata(auth, propertyId, website);
      if (
        !checked.streams.some((s) => s.streamId === a.streamId) ||
        (!editing &&
          !a.selection &&
          !source.streams.some((s) => s.streamId === a.streamId))
      )
        fail('Stream non autorizzato per il sito.', 403);
      const previous = prior(active, source);
      const packages = await linkedPackages(org, a.brandId);
      const reset =
        a.automaticApps === true &&
        previous?.appStreams &&
        !previous.automaticApps;
      const plan = platformPlan(
        checked,
        environment,
        reset
          ? { streamId: previous.streamId, realtimeWeb: previous.realtimeWeb }
          : previous,
        packages,
      );
      const automaticApps =
        a.automaticApps ?? (a.appStreamIds ? false : plan.automaticApps);
      if (
        automaticApps &&
        a.appStreamIds &&
        (a.appStreamIds.length !== plan.appStreamIds.length ||
          a.appStreamIds.some((id) => !plan.appStreamIds.includes(id)))
      )
        fail(
          'Le piattaforme sono cambiate. Ricarica e verifica la selezione.',
          409,
        );
      const ids = a.appStreamIds ?? plan.appStreamIds;
      if (ids.length > 20) fail('Seleziona al massimo 20 app.');
      if (new Set(ids).size !== ids.length) fail('Stream duplicato.');
      // A Web-only edit must not erase a temporarily unavailable native stream.
      const keepApps =
        editing &&
        !a.appStreamIds &&
        a.automaticApps === undefined &&
        active.appStreams;
      const appStreams =
        keepApps ||
        ids.map((id) => {
          const found = checked.appStreams?.find((s) => s.streamId === id);
          if (
            !found ||
            (!editing &&
              !a.selection &&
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
          automaticApps,
          ...(automaticApps
            ? {
                automaticAppIds: previous?.automaticAppIds ?? [
                  ...new Set([...packages, ...appStreams.map((s) => s.appId)]),
                ],
              }
            : {}),
          realtimeWeb:
            a.realtimeWeb ??
            (plan.webStreamId === a.streamId && plan.realtimeWeb),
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
    const info = await metadata(auth, site.propertyId, site.website);
    const scope = observed(site, active, info);
    const result = !report
      ? scope
      : productGroups.includes(a.group)
        ? await productReport(auth, scope, a)
        : await gaReport(auth, scope, a);
    await guard(org, site, async () => {});
    return result;
  }
  return { provider, status, consent, properties, streams, configure, observe };
}
function analyticsOperations(z, ga) {
  const scope = { brandId: z.string().uuid() };
  const selection = z
    .object({
      source: z.enum(['pending', 'active']),
      propertyId: z.string().regex(/^[1-9]\d{0,19}$/),
    })
    .strict()
    .optional();
  return [
    [
      'brandAnalyticsStatus',
      'Read GA4 environment, version, verified website, automaticApps, selected appStreams, unavailableStreamIds, realtimeWeb, timezone and configured events. Use localOnly for saved configuration without contacting Google or verifying access.',
      { ...scope, localOnly: z.boolean().optional() },
      'read',
      (org, a) => (a.localOnly ? ga.status(org, a) : ga.observe(org, a)),
    ],
    [
      'brandAnalyticsProperties',
      'Google managers. List accessible GA4 properties with matching web streams for this brand. Returns source, selectionEnvironment, expiresAt, properties and both versions. Owner consent required for expired access.',
      scope,
      'read',
      ga.properties,
    ],
    [
      'brandAnalyticsStreams',
      'Google managers. Preview property and platform defaults. For a property choice pass selection {source, propertyId}, version and brandVersion from brandAnalyticsProperties. Without selection returns pending or active settings.',
      {
        ...scope,
        selection,
        version: z.number().int().nonnegative().optional(),
        brandVersion: z.number().int().positive().optional(),
      },
      'read',
      ga.streams,
    ],
    [
      'brandAnalyticsConnect',
      'Admin. For a preview repeat its selection {source,propertyId}. Select web streamId with verified production defaults or prior choices. appStreamIds replaces apps and fixes the list. automaticApps true restores defaults. realtimeWeb covers the entire chosen stream. Null disconnects. Requires both revisions.',
      {
        ...scope,
        selection,
        version: z.number().int().nonnegative(),
        brandVersion: z.number().int().positive(),
        streamId: z.string().regex(/^\d+$/).nullable(),
        appStreamIds: z.array(z.string().regex(/^\d+$/)).max(20).optional(),
        automaticApps: z.boolean().optional(),
        realtimeWeb: z.boolean().optional(),
      },
      'update',
      ga.configure,
    ],
    [
      'brandAnalyticsReport',
      'GA4 version from status. Groups usage, features, audience, acquisition, starts, versions, realtime (5 or 30 minutes) default to all verified streams. platform web/ios/android, streamId, countryId ISO-2. Historical comparison defaults to 28 completed days vs previous. Offset in hundreds. Legacy events, landing, sources, daily are website only with traffic all, bingOrganic or googleOrganic.',
      { ...scope, version: z.number().int().positive(), ...parameters(z) },
      'read',
      (org, a) => ga.observe(org, a, true),
    ],
  ];
}
module.exports = {
  createAnalytics,
  analyticsOperations,
  discoverProperties,
  matchingStream,
  nativeStreams,
  metadata,
};
