const { createHash } = require('node:crypto');
const { fail } = require('./domain.cjs');
const timeZone = 'America/Los_Angeles';
const cap = 5000;
const day = 86400000;
const shift = (date, n) =>
  new Date(Date.parse(date) + n * day).toISOString().slice(0, 10);
const { dimensions } = require('./public/web-csv.js');
function inputs(z) {
  const match = z
    .object({
      operator: z.enum([
        'equals',
        'contains',
        'notContains',
        'includingRegex',
        'excludingRegex',
      ]),
      expression: z.string().min(1).max(4096),
    })
    .strict();
  const date = z.string().regex(/^\d{4}-\d\d-\d\d$/);
  return {
    version: z.number().int().positive(),
    reportId: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .optional(),
    group: z.enum(Object.keys(dimensions)).optional(),
    days: z.number().int().min(1).max(180).optional(),
    startDate: date.optional(),
    endDate: date.optional(),
    country: z
      .string()
      .regex(/^[A-Za-z]{3}$/)
      .optional(),
    device: z.enum(['MOBILE', 'DESKTOP', 'TABLET']).optional(),
    query: match.optional(),
    page: match.optional(),
    sort: z
      .enum(['clicks', 'impressions', 'ctr', 'position', 'clickLoss'])
      .optional(),
    csv: z.boolean().optional(),
    cursor: z
      .string()
      .regex(/^[a-f0-9-]{36}\.\d{1,5}$/)
      .optional(),
  };
}

function filtersFor(a) {
  const filters = [];
  if (a.country)
    filters.push({
      dimension: 'country',
      operator: 'equals',
      expression: a.country.toUpperCase(),
    });
  if (a.device)
    filters.push({
      dimension: 'device',
      operator: 'equals',
      expression: a.device,
    });
  for (const dimension of ['query', 'page'])
    if (a[dimension]) filters.push({ dimension, ...a[dimension] });
  if (a.excludeBrandRegex)
    filters.push({
      dimension: 'query',
      operator: 'excludingRegex',
      expression: a.excludeBrandRegex,
    });
  return filters;
}

function windows(a, lastFinalDate, today) {
  if (!!a.startDate !== !!a.endDate || (a.days && a.startDate))
    fail('Indica entrambe le date oppure il numero di giorni.');
  for (const d of [a.startDate, a.endDate])
    if (d && (!Number.isFinite(Date.parse(d)) || shift(d, 0) !== d))
      fail('Data non valida.');
  const endDate = a.endDate || lastFinalDate || shift(today, -3);
  const startDate = a.startDate || shift(endDate, 1 - (a.days || 28));
  const n = (Date.parse(endDate) - Date.parse(startDate)) / day + 1;
  if (n < 1 || n > 180 || endDate > today || startDate < '2000-01-01')
    fail('Scegli da 1 a 180 giorni, senza date future.');
  return {
    current: { startDate, endDate },
    previous: {
      startDate: shift(startDate, -n),
      endDate: shift(startDate, -1),
    },
  };
}
function metrics(row) {
  if (!row) return null;
  const { clicks, impressions, position } = row;
  return {
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : null,
    position: position ?? null,
  };
}
function compare(current, previous) {
  const diff = (key, scale = 1) =>
    current?.[key] == null || previous?.[key] == null
      ? null
      : Number(((current[key] - previous[key]) * scale).toFixed(6));
  return {
    current,
    previous,
    delta: {
      clicks: diff('clicks'),
      impressions: diff('impressions'),
      ctrPoints: diff('ctr', 100),
      position: diff('position'),
    },
  };
}
function mergeRows(group, periods, sort) {
  const byKey = new Map();
  for (const period of ['current', 'previous']) {
    for (const row of periods[period].rows.slice(0, cap)) {
      const key = JSON.stringify(row.keys);
      if (!byKey.has(key))
        byKey.set(key, {
          keys: Object.fromEntries(
            dimensions[group].map((k, i) => [k, row.keys[i]])
          ),
          current: null,
          previous: null,
        });
      byKey.get(key)[period] = metrics(row);
    }
  }
  const score = (r) =>
    sort === 'clickLoss' ? r.delta.clicks : r.current?.[sort];
  const direction = ['position', 'clickLoss'].includes(sort) ? 1 : -1;
  return Array.from(byKey.values(), ({ keys, current, previous }) => ({
    keys,
    ...compare(current, previous),
  })).sort((a, b) => {
    const x = score(a),
      y = score(b);
    return (
      (x == null) - (y == null) ||
      (x - y) * direction ||
      JSON.stringify(a.keys).localeCompare(JSON.stringify(b.keys))
    );
  });
}

// One unfiltered probe per report. A quiet filtered segment must not move the time window.
async function finalDate(query, today) {
  const recent = await query({
    type: 'web',
    dimensions: ['date'],
    dataState: 'all',
    startDate: shift(today, -30),
    endDate: today,
  });
  const firstPartial =
    recent.metadata?.first_incomplete_date ||
    recent.metadata?.firstIncompleteDate;
  return firstPartial
    ? shift(firstPartial, -1)
    : (recent.rows || [])
        .map((r) => r.keys[0])
        .filter((d) => d < today)
        .sort()
        .at(-1) || null;
}

// Grouping, sorting and pagination all refer to the same comparison.
// This ID checks consistency. Access and the site revision are verified separately.
async function report(query, a, now = new Date()) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone }).format(now);
  if (a.reportId && (!a.startDate || !a.endDate))
    fail('Per il dettaglio indica le date del riepilogo.');
  const lastFinalDate = a.reportId ? null : await finalDate(query, today);
  const dates = windows(a, lastFinalDate, today);
  const { group = 'query', sort = 'clicks' } = a;
  const filters = filtersFor(a);
  const reportId = createHash('sha256')
    .update(
      JSON.stringify([
        a.brandId,
        a.siteId,
        a.version,
        dates,
        filters.map(({ dimension, operator, expression }) => [
          dimension,
          operator,
          expression,
        ]),
      ])
    )
    .digest('hex');
  if (a.reportId && a.reportId !== reportId)
    fail(
      'Il dettaglio richiede lo stesso sito, le stesse date e gli stessi filtri del riepilogo.',
      409
    );
  const base = {
    type: 'web',
    dataState: 'final',
    aggregationType: 'auto',
    ...(filters.length
      ? { dimensionFilterGroups: [{ groupType: 'and', filters }] }
      : {}),
  };
  // Totals and trend have no page dimension unless a page filter requires it.
  // Never sum the visible rows or average their CTRs.
  async function summary(range) {
    const total = await query({ ...base, ...range });
    const daily = await query({ ...base, ...range, dimensions: ['date'] });
    const points = new Map(
      (daily.rows || []).map((r) => [r.keys[0], metrics(r)])
    );
    const trend = [];
    for (let d = range.startDate; d <= range.endDate; d = shift(d, 1))
      trend.push({ date: d, metrics: points.get(d) || null });
    return {
      total: metrics(total.rows?.[0]),
      trend,
      totalAggregation: total.responseAggregationType,
    };
  }
  async function period(range) {
    const overview = a.reportId ? {} : await summary(range);
    const detail = await query({
      ...base,
      ...range,
      dimensions: dimensions[group],
      rowLimit: cap + 1,
    });
    return {
      ...overview,
      rows: detail.rows || [],
      rowAggregation: detail.responseAggregationType,
    };
  }
  const [current, previous] = await Promise.all([
    period(dates.current),
    period(dates.previous),
  ]);
  const truncated = {
    current: current.rows.length > cap,
    previous: previous.rows.length > cap,
  };
  const detail = {
    reportId,
    source: 'googleSearchConsole',
    type: 'web',
    dataState: 'final',
    timeZone,
    dates,
    group,
    filters,
    sort,
    direction: ['position', 'clickLoss'].includes(sort) ? 'asc' : 'desc',
    rowAggregation: current.rowAggregation,
    coverage: {
      truncated,
      rowLimitPerPeriod: cap,
      topRowsOnly: true,
      anonymizedQueriesOmitted: true,
    },
    rows: mergeRows(group, { current, previous }, sort),
  };
  if (a.reportId) return detail;
  return {
    ...detail,
    lastFinalDate,
    totals: compare(current.total, previous.total),
    totalAggregation: current.totalAggregation,
    trend: { current: current.trend, previous: previous.trend },
    coverage: {
      ...detail.coverage,
      partial: !lastFinalDate || dates.current.endDate > lastFinalDate,
      missingDays: {
        current: current.trend.filter((p) => !p.metrics).length,
        previous: previous.trend.filter((p) => !p.metrics).length,
      },
    },
  };
}
module.exports = { inputs, report, windows, shift, metrics };
