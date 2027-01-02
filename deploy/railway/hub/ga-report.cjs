const { fail } = require('./domain.cjs');
const { shift, windows } = require('./search-report.cjs');
const { googleFailure } = require('./search-console.cjs');
const groups = {
  events: ['streamId', 'platform', 'eventName'],
  landing: ['landingPage', 'deviceCategory'],
  sources: ['sessionSourceMedium', 'sessionDefaultChannelGroup'],
  daily: ['date'],
};
function parameters(z) {
  return {
    group: z
      .enum([
        ...Object.keys(groups),
        ...require('./ga-product.cjs').productGroups,
      ])
      .optional(),
    platform: z.enum(['all', 'web', 'ios', 'android']).optional(),
    streamId: z.string().regex(/^\d+$/).optional(),
    appVersion: z.string().trim().min(1).max(100).optional(),
    eventKind: z.enum(['all', 'actions']).optional(),
    rankBy: z.enum(['totalUsers', 'eventCount']).optional(),
    eventName: z.string().trim().min(1).max(100).optional(),
    minutes: z.union([z.literal(5), z.literal(30)]).optional(),
    compare: z.boolean().optional(),
    countryId: z
      .string()
      .regex(/^[A-Za-z]{2}$/)
      .optional(),
    device: z.enum(['mobile', 'desktop', 'tablet']).optional(),
    traffic: z.enum(['all', 'googleOrganic', 'bingOrganic']).optional(),
    keyEvent: z.string().trim().min(1).max(100).optional(),
    days: z.number().int().min(1).max(180).optional(),
    startDate: z
      .string()
      .regex(/^\d{4}-\d\d-\d\d$/)
      .optional(),
    endDate: z
      .string()
      .regex(/^\d{4}-\d\d-\d\d$/)
      .optional(),
    offset: z.number().int().min(0).max(9900).multipleOf(100).optional(),
  };
}
const cap = 5000;
function metadata(replies) {
  const info = replies.map((r) => r.metadata || {});
  return {
    thresholding: info.some((m) => m.subjectToThresholding),
    sampled: info.some((m) => m.samplingMetadatas?.length),
    otherRow: info.some((m) => m.dataLossFromOtherRow),
    restrictions: info.some(
      (m) => m.schemaRestrictionResponse?.activeMetricRestrictions?.length,
    ),
    emptyReasons: info.map((m) => m.emptyReason).filter(Boolean),
  };
}
async function gaReport(auth, site, input, now = new Date()) {
  if (
    input.eventKind ||
    input.rankBy ||
    (input.platform && input.platform !== 'web') ||
    (input.streamId && input.streamId !== site.streamId) ||
    input.minutes ||
    input.eventName ||
    input.appVersion ||
    input.compare !== undefined
  )
    fail('Rapporto del sito. Per le app scegli usage, acquisition o features.');
  const {
    group = 'events',
    traffic = 'all',
    countryId,
    device,
    keyEvent,
    offset = 0,
  } = input;
  if (keyEvent && (group === 'events' || !site.keyEvents.includes(keyEvent)))
    fail('Scegli un evento chiave configurato e un rapporto per sessione.');
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: site.timeZone,
  }).format(now);
  const dates = windows(input, shift(today, -1), today);
  if (dates.current.endDate >= today)
    fail('Scegli giorni già terminati nel fuso della proprietà GA4.');
  const filters = {
    streamId: site.streamId,
    hostName: site.host,
    platform: 'web',
  };
  if (countryId) filters.countryId = countryId.toUpperCase();
  if (device) filters.deviceCategory = device;
  if (traffic === 'googleOrganic' || traffic === 'bingOrganic')
    Object.assign(filters, {
      sessionSource: traffic === 'bingOrganic' ? 'bing' : 'google',
      sessionMedium: 'organic',
    });
  const fields = groups[group];
  const metrics =
    group === 'events'
      ? ['eventCount', 'totalUsers', 'keyEvents']
      : [
          'sessions',
          'engagedSessions',
          'totalUsers',
          'keyEvents',
          ...(keyEvent ? ['sessionKeyEventRate:' + keyEvent] : []),
        ];
  const metricNames = metrics.map((m) =>
    m.startsWith('sessionKeyEventRate:') ? 'sessionKeyEventRate' : m,
  );
  function values(row) {
    if (!row) return null;
    const m = Object.fromEntries(
      metricNames.map((name, i) => {
        const value = row.metricValues?.[i]?.value;
        return [
          name,
          value != null && value !== '' && Number.isFinite(Number(value))
            ? Number(value)
            : null,
        ];
      }),
    );
    if (keyEvent)
      m.estimatedSessionsWithKeyEvent =
        m.sessions != null && m.sessionKeyEventRate != null
          ? Math.round(m.sessions * m.sessionKeyEventRate)
          : null;
    return m;
  }
  async function request(range, dimensions) {
    const data = {
      dateRanges: [range],
      metrics: metrics.map((name) => ({ name })),
      dimensionFilter: {
        andGroup: {
          expressions: Object.entries(filters).map(([fieldName, value]) => ({
            filter: {
              fieldName,
              stringFilter: { matchType: 'EXACT', value, caseSensitive: false },
            },
          })),
        },
      },
      ...(dimensions
        ? {
            dimensions: fields.map((name) => ({ name })),
            limit: String(cap),
            orderBys: [
              { metric: { metricName: metrics[0] }, desc: true },
              ...fields.map((dimensionName) => ({
                dimension: { dimensionName },
              })),
            ],
          }
        : {}),
    };
    try {
      const reply = await auth.request({
        url:
          'https://analyticsdata.googleapis.com/v1beta/properties/' +
          site.propertyId +
          ':runReport',
        method: 'POST',
        data,
        timeout: 25000,
        retry: false,
      });
      return reply.data;
    } catch (e) {
      googleFailure(e, 'GA4 Data API');
    }
  }
  async function period(range) {
    const [whole, rows] = await Promise.all([
      request(range, false),
      request(range, true),
    ]);
    if (
      [whole, rows].some(
        (r) => r.metadata?.timeZone && r.metadata.timeZone !== site.timeZone,
      )
    )
      fail('Fuso GA4 modificato. Ricarica la configurazione.', 409);
    return {
      total: values(whole.rows?.[0]),
      rows: rows.rows || [],
      coverage: {
        ...metadata([whole, rows]),
        rowCount: rows.rowCount ?? 0,
        truncated: rows.rowCount > cap,
      },
    };
  }
  const [current, previous] = await Promise.all([
    period(dates.current),
    period(dates.previous),
  ]);
  const paired = new Map();
  for (const [key, p] of Object.entries({ current, previous })) {
    for (const row of p.rows) {
      const parts = fields.map(
        (field, i) => row.dimensionValues?.[i]?.value ?? null,
      );
      // Calendar dates differ across the two periods. Align daily positions by day offset.
      const id =
        group === 'daily'
          ? String(
              Date.parse(parts[0]?.replace(/^(....)(..)(..)$/, '$1-$2-$3')) -
                Date.parse(dates[key].startDate),
            )
          : JSON.stringify(parts);
      if (!paired.has(id))
        paired.set(id, {
          keys:
            group === 'daily'
              ? {}
              : Object.fromEntries(fields.map((f, i) => [f, parts[i]])),
          current: null,
          previous: null,
        });
      const entry = paired.get(id);
      if (group === 'daily') entry.keys[key + 'Date'] = parts[0];
      entry[key] = values(row);
    }
  }
  const ordered =
    group === 'daily'
      ? [...paired].sort((a, b) => Number(a[0]) - Number(b[0])).map((e) => e[1])
      : [...paired.values()];
  if (offset > 0 && offset >= ordered.length)
    fail('Risultati cambiati. Riparti dalla prima pagina.', 409);
  return {
    source: 'googleAnalytics4',
    ...site,
    group,
    traffic,
    filters,
    dimensions: fields,
    metrics,
    keyEvent: keyEvent || null,
    dates,
    totals: { current: current.total, previous: previous.total },
    coverage: {
      current: current.coverage,
      previous: previous.coverage,
      rowLimitPerPeriod: cap,
      recentDataMayChange: dates.current.endDate >= shift(today, -2),
    },
    fetchedAt: now.toISOString(),
    rows: ordered.slice(offset, offset + 100),
    rowCount: ordered.length,
    offset,
    nextOffset: offset + 100 < ordered.length ? offset + 100 : null,
    previousOffset: offset ? offset - 100 : null,
  };
}
module.exports = { gaReport, parameters, metadata };
