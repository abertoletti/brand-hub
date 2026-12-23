const { randomUUID } = require('node:crypto');
const { fail } = require('./domain.cjs');
const { googleProvider, googleFailure } = require('./search-console.cjs');
const { gaReport, parameters } = require('./ga-report.cjs');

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
          /^\d+$/.test(s.name.split('/')[3])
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
      context(org, a.brandId)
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
    const { status, pending } = await load(org, brandId);
    if (!pending) return { ...status, pending: null };
    const { grant, ...info } = pending;
    return { ...status, pending: info };
  }
  async function configure(org, a) {
    const { status: site, pending } = await load(org, a.brandId);
    if (site.version !== a.version || site.brandVersion !== a.brandVersion)
      stale();
    if (a.streamId === null) await save(org, site, {});
    else {
      if (!pending) fail('Consenso scaduto. Ricollega GA4.', 409);
      if (!pending.streams.some((s) => s.streamId === a.streamId))
        fail('Stream non autorizzato per il sito.', 403);
      const { propertyId, website, grant, environment } = pending;
      await save(org, site, {
        active: {
          id: randomUUID(),
          propertyId,
          streamId: a.streamId,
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
    const { streams, ...info } = await metadata(
      auth,
      site.propertyId,
      site.website
    );
    const stream = streams.find((s) => s.streamId === site.streamId);
    if (!stream) fail('Stream non più valido per il sito. Ricollega GA4.', 409);
    const scope = { ...site, ...info, ...stream };
    const result = report ? await gaReport(auth, scope, a) : scope;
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
      'Read GA4 state, environment, verified website stream, property time zone and configured key events. Use localOnly for saved configuration without contacting Google or verifying access.',
      { ...scope, localOnly: z.boolean().optional() },
      'read',
      (org, a) => (a.localOnly ? ga.status(org, a) : ga.observe(org, a)),
    ],
    [
      'brandAnalyticsStreams',
      'List authorized matching GA4 Web streams after owner consent. Requires the google connection grant on all brands.',
      scope,
      'read',
      ga.streams,
    ],
    [
      'brandAnalyticsConnect',
      'Choose a pending streamId or disconnect with null. Requires the google connection grant on all brands and both GA4 and brand versions.',
      {
        ...scope,
        version: z.number().int().nonnegative(),
        brandVersion: z.number().int().positive(),
        streamId: z.string().regex(/^\d+$/).nullable(),
      },
      'update',
      ga.configure,
    ],
    [
      'brandAnalyticsReport',
      'GA4 Web. Use GA4 version. Group events, landing, sources or daily. Compare 28 completed days in property time. Use traffic googleOrganic and a configured keyEvent for landing sessions. ISO alpha-2 countryId. Offset in steps of 100.',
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
  metadata,
};
