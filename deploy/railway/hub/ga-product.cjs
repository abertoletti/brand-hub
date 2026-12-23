// The authorization boundary is the captured stream identity, never the whole property.
const { fail } = require('./domain.cjs');
const { windows, shift } = require('./search-report.cjs');
const { googleFailure } = require('./search-console.cjs');
const { metadata } = require('./ga-report.cjs');
const groups = {
  usage: ['platform'],
  features: ['eventName'],
  acquisition: ['sessionDefaultChannelGroup', 'sessionSourceMedium'],
  audience: ['newVsReturning'],
  starts: ['platform', 'eventName'],
  versions: ['platform', 'streamId', 'appVersion'],
  realtime: ['platform'],
};
const productGroups = Object.keys(groups);
const automaticEvents = new Set([
  'first_visit',
  'first_open',
  'session_start',
  'user_engagement',
  'page_view',
  'screen_view',
  'app_update',
  'app_remove',
  'os_update',
  'app_exception',
  'app_clear_data',
  'app_install',
  'scroll',
  'file_download',
  'click',
  'view_search_results',
  '(not set)',
]);
const cap = 5000;
function exact(fieldName, value) {
  return {
    filter: {
      fieldName,
      stringFilter: {
        matchType: 'EXACT',
        value,
        caseSensitive: ![
          'platform',
          'hostName',
          'countryId',
          'deviceCategory',
        ].includes(fieldName),
      },
    },
  };
}
const either = (expressions) => ({ orGroup: { expressions } });
const every = (expressions) => ({ andGroup: { expressions } });
function selection(site, a) {
  const live = a.group === 'realtime';
  const streams = [
    { platform: 'web', streamId: site.streamId, host: site.host },
    ...(site.appStreams || []),
  ];
  const filters = { platform: a.platform || 'all' };
  if (a.countryId) filters.countryId = a.countryId.toUpperCase();
  if (a.device) filters.deviceCategory = a.device;
  if (a.appVersion) filters.appVersion = a.appVersion;
  if (a.streamId) filters.streamId = a.streamId;
  if (a.eventName) filters.eventName = a.eventName;
  const eligible = streams.filter(
    (s) =>
      (filters.platform === 'all' || s.platform === filters.platform) &&
      (!a.streamId || s.streamId === a.streamId) &&
      (!a.appVersion || s.platform !== 'web'),
  );
  if (!eligible.length)
    fail(
      'Piattaforma o versione non disponibile. Ricarica gli stream del brand.',
      409,
    );
  const selected = eligible.filter(
    (s) => !live || s.platform !== 'web' || site.realtimeWeb,
  );
  if (!selected.length)
    fail(
      'Autorizza il flusso web completo per il tempo reale nella scheda del brand.',
      409,
    );
  const restriction = every([
    either(
      selected.map((s) =>
        every([
          exact('streamId', s.streamId),
          exact('platform', s.platform),
          ...(!live && s.platform === 'web'
            ? [exact('hostName', site.host)]
            : []),
        ]),
      ),
    ),
    ...Object.entries(filters)
      .filter(([k]) => !['platform', 'streamId'].includes(k))
      .map(([k, v]) => exact(k, v)),
    ...(a.group === 'starts'
      ? [
          either(
            ['first_open', 'first_visit'].map((k) => exact('eventName', k)),
          ),
        ]
      : []),
  ]);
  return {
    restriction,
    filters,
    selected,
    webExcluded: eligible.length !== selected.length,
  };
}
function decode(reply, dims, metrics) {
  return (reply.rows || []).map((row) => {
    const keys = {};
    dims.forEach((k, i) => {
      const v = row.dimensionValues?.[i]?.value;
      keys[k] =
        k === 'platform'
          ? v?.toLowerCase()
          : k === 'date'
            ? v?.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3')
            : v;
    });
    const values = {};
    metrics.forEach((k, i) => {
      const v = row.metricValues?.[i]?.value;
      values[k] =
        v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null;
    });
    return { keys, values };
  });
}
function mergeRows(current, previous) {
  const paired = new Map();
  for (const [side, rows] of Object.entries({ current, previous })) {
    for (const { keys, values } of rows || []) {
      const key = JSON.stringify(keys);
      if (!paired.has(key))
        paired.set(key, { keys, current: null, previous: null });
      paired.get(key)[side] = values;
    }
  }
  return [...paired.values()];
}
async function productReport(auth, site, a, now = new Date()) {
  const { group, offset = 0 } = a;
  const live = group === 'realtime';
  if (
    (group !== 'features' && (a.eventKind || a.rankBy)) ||
    a.keyEvent ||
    a.traffic ||
    (!live && a.minutes) ||
    (live &&
      (a.days ||
        a.startDate ||
        a.endDate ||
        a.compare !== undefined ||
        offset)) ||
    (a.eventName && !['usage', 'versions'].includes(group))
  )
    fail('Filtri incompatibili con il rapporto selezionato.');
  const { selected, restriction, filters, webExcluded } = selection(site, a);
  const minutes = a.minutes || 30;
  const metrics = live
    ? ['activeUsers', 'eventCount']
    : ['features', 'starts', 'versions'].includes(group) || a.eventName
      ? ['activeUsers', 'totalUsers', 'eventCount']
      : [
          'activeUsers',
          'totalUsers',
          'sessions',
          'engagedSessions',
          'newUsers',
          'eventCount',
        ];
  const base = {
    ...site,
    source: 'googleAnalytics4',
    group,
    metrics,
    filters,
    selectedStreams: selected,
    fetchedAt: now.toISOString(),
    adoptionEvent: null,
  };
  const read = async (range, dims, requested = metrics) => {
    const data = {
      ...(live
        ? { minuteRanges: [{ startMinutesAgo: minutes - 1, endMinutesAgo: 0 }] }
        : { dateRanges: [range] }),
      dimensionFilter: restriction,
      metrics: requested.map((name) => ({ name })),
      ...(dims.length
        ? {
            dimensions: dims.map((name) => ({ name })),
            limit: String(cap),
            orderBys: [
              { metric: { metricName: requested[0] }, desc: true },
              ...dims.map((dimensionName) => ({
                dimension: { dimensionName },
              })),
            ],
          }
        : {}),
    };
    let result;
    try {
      result = (
        await auth.request({
          url:
            'https://analyticsdata.googleapis.com/v1beta/properties/' +
            site.propertyId +
            (live ? ':runRealtimeReport' : ':runReport'),
          method: 'POST',
          data,
          timeout: 25000,
          retry: false,
        })
      ).data;
    } catch (e) {
      googleFailure(e, 'GA4 Data API');
    }
    if (result.metadata?.timeZone && result.metadata.timeZone !== site.timeZone)
      fail('Fuso GA4 modificato. Ricarica il report.', 409);
    return {
      rows: decode(result, dims, requested),
      metadata: result.metadata,
      truncated: (result.rowCount || 0) > cap,
    };
  };
  function coverage(parts) {
    return {
      ...metadata(parts),
      truncated: parts.some((r) => r.truncated),
      unavailableStreamIds: site.unavailableStreamIds || [],
      webExcluded,
    };
  }
  if (live) {
    // In the realtime API eventName is incompatible with activeUsers.
    const dims = [[], ['platform'], ['minutesAgo'], ['eventName'], ['country']];
    const replies = await Promise.allSettled(
      dims.map((d) =>
        read(null, d, d[0] === 'eventName' ? ['eventCount'] : metrics),
      ),
    );
    if (replies[0].status === 'rejected') throw replies[0].reason;
    const failed = [];
    const parts = replies.map((reply, i) => {
      if (reply.status === 'fulfilled') return reply.value;
      failed.push(dims[i][0]);
      return { rows: [] };
    });
    const [total, platforms, trend, events, countries] = parts.map(
      (p) => p.rows,
    );
    return {
      ...base,
      minutes,
      totals: total[0]?.values ?? null,
      platforms,
      trend,
      events,
      countries,
      coverage: { ...coverage(parts), failed },
    };
  }
  const today = new Intl.DateTimeFormat('sv-SE', {
    timeZone: site.timeZone,
  }).format(now);
  const dates = windows(a, shift(today, -1), today);
  if (dates.current.endDate >= today)
    fail('Scegli giorni già terminati nel fuso della proprietà GA4.');
  if (a.compare === false) dates.previous = null;
  async function period(range, detail) {
    if (!range) return null;
    const tasks = [read(range, []), read(range, groups[group])];
    if (group === 'usage') {
      tasks.push(read(range, ['date']));
      if (detail) {
        tasks.push(read(range, ['date', 'platform']));
        if (!a.eventName)
          tasks.push(
            read(
              { startDate: range.endDate, endDate: range.endDate },
              [],
              ['active1DayUsers', 'active7DayUsers', 'active28DayUsers'],
            ).catch(() => ({ rows: [], unavailable: true })),
          );
      }
    }
    if (group === 'features' && detail)
      tasks.push(read(range, ['eventName', 'platform']));
    if (group === 'audience')
      tasks.push(read(range, ['date', 'newVsReturning']));
    const parts = await Promise.all(tasks);
    return {
      total: parts[0].rows[0]?.values ?? null,
      rows: parts[1].rows,
      trend: parts[2]?.rows,
      breakdown: parts[3]?.rows,
      windows: parts[4]?.rows[0]?.values,
      coverage: {
        ...coverage(parts),
        windowsUnavailable: !!parts[4]?.unavailable,
        ...(group === 'usage'
          ? {
              reportedDays: parts[2].rows.length,
              requestedDays:
                (Date.parse(range.endDate) - Date.parse(range.startDate)) /
                  86400000 +
                1,
              latestObserved:
                parts[2].rows
                  .map((r) => r.keys.date)
                  .sort()
                  .at(-1) ?? null,
            }
          : {}),
      },
    };
  }
  // Keep a single aggregate query per interval. Unique users cannot be added
  // across dates, platforms, streams, versions or events.
  const [current, previous] = await Promise.all([
    period(dates.current, true),
    period(dates.previous, false),
  ]);
  let rows = mergeRows(current.rows, previous?.rows);
  if (group === 'features') {
    filters.eventKind = a.eventKind || 'all';
    filters.rankBy = a.rankBy || 'totalUsers';
    for (const row of rows)
      row.automatic = automaticEvents.has(row.keys.eventName);
    if (filters.eventKind === 'actions')
      rows = rows.filter((row) => !row.automatic);
    const score = (row) => row.current?.[filters.rankBy] ?? -1;
    rows.sort(
      (a, b) =>
        score(b) - score(a) ||
        String(a.keys.eventName).localeCompare(String(b.keys.eventName)),
    );
  }
  if (offset && offset >= rows.length)
    fail('Risultati cambiati. Riparti dalla prima pagina.', 409);
  const slice = rows.slice(offset, offset + 100);
  let breakdown = current.breakdown;
  if (group === 'features') {
    const names = new Set(slice.map((r) => r.keys.eventName));
    breakdown = current.trend.filter((r) => names.has(r.keys.eventName));
    for (const row of slice)
      for (const side of ['current', 'previous']) {
        const denominator = (side === 'current' ? current : previous)?.total
          ?.activeUsers;
        const value = row[side];
        if (value)
          value.activeShare =
            denominator > 0 && value.activeUsers != null
              ? value.activeUsers / denominator
              : null;
      }
  }
  return {
    ...base,
    dates,
    activeWindows: current.windows
      ? { ...current.windows, endDate: dates.current.endDate }
      : undefined,
    totals: { current: current.total, previous: previous?.total ?? null },
    rows: slice,
    rowCount: rows.length,
    offset,
    nextOffset: offset + 100 < rows.length ? offset + 100 : null,
    previousOffset: offset ? offset - 100 : null,
    trend:
      current.trend && group !== 'features'
        ? { current: current.trend, previous: previous?.trend || [] }
        : undefined,
    breakdown,
    coverage: {
      current: current.coverage,
      previous: previous?.coverage ?? null,
      recentDataMayChange: dates.current.endDate >= shift(today, -2),
      rowLimitPerPeriod: cap,
    },
  };
}
module.exports = { productGroups, productReport, selection };
