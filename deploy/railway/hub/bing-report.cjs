const { createHash } = require('node:crypto');
const { fail } = require('./domain.cjs');
const { windows, shift } = require('./search-report.cjs');
const { read, covers, unavailable } = require('./bing-provider.cjs');

const history = {
  daily: 'GetRankAndTrafficStats',
  query: 'GetQueryStats',
  page: 'GetPageStats',
  crawl: 'GetCrawlStats',
};
const groups = [
  ...Object.keys(history),
  'position',
  'issues',
  'sitemaps',
  'links',
  'url',
  'traffic',
  'children',
  'keywords',
  'related',
  'import',
];
const number = (v) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null;
function date(value) {
  // WCF stores Unix milliseconds plus the provider's offset. Preserve the
  // calendar label at that offset, independently of the server's timezone.
  const m = /^\/Date\((-?\d+)(?:([+-])(\d\d)(\d\d))?\)\/$/.exec(value);
  let d;
  if (m) {
    const minutes = m[2]
      ? (m[2] === '-' ? -1 : 1) * (Number(m[3]) * 60 + Number(m[4]))
      : 0;
    const time = new Date(Number(m[1]) + 60000 * minutes);
    if (Number.isFinite(time.getTime())) d = time.toISOString().slice(0, 10);
  } else if (typeof value === 'string') d = value.slice(0, 10);
  return d &&
    /^\d{4}-\d\d-\d\d$/.test(d) &&
    d >= '2000-01-01' &&
    Number.isFinite(Date.parse(d)) &&
    shift(d, 0) === d
    ? d
    : null;
}
function metrics(clicks, impressions) {
  return {
    clicks,
    impressions,
    ctr: impressions && clicks != null ? clicks / impressions : null,
  };
}
const crawlFields = [
  'InIndex',
  'CrawledPages',
  'CrawlErrors',
  'BlockedByRobotsTxt',
  'Code2xx',
  'Code301',
  'Code302',
  'Code4xx',
  'Code5xx',
  'AllOtherCodes',
  'ContainsMalware',
  'InLinks',
];
function normalize(group, raw) {
  if (!Array.isArray(raw)) unavailable();
  const rows = raw.map((r) => {
    const day = date(r?.Date);
    if (!day) unavailable();
    if (group === 'crawl') return { date: day, ...fields(r, crawlFields) };
    const row = {
      date: day,
      ...metrics(number(r.Clicks), number(r.Impressions)),
    };
    if (group === 'daily') return row;
    if (group === 'position') return { ...row, position: number(r.Position) };
    const key = group === 'page' ? r.Url || r.Query : r.Query;
    if (typeof key !== 'string' || !key || key.length > 4096) unavailable();
    return {
      ...row,
      [group]: key,
      position: number(r.AvgImpressionPosition),
      clickPosition: number(r.AvgClickPosition),
    };
  });
  // A single provider response must have at most one measurement per key.
  const byKey = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.date, row[group]]);
    if (
      byKey.has(key) &&
      JSON.stringify(byKey.get(key)) !== JSON.stringify(row)
    )
      unavailable();
    byKey.set(key, row);
  }
  return [...byKey.values()];
}
function merge(previous, latest) {
  // A revised top list replaces that entire date, including dropped rows.
  const dates = new Set(latest.map((x) => x.date));
  const all = [...latest, ...previous.filter((x) => !dates.has(x.date))].sort(
    (a, b) => b.date.localeCompare(a.date)
  );
  const limit = all[0] && shift(all[0].date, -729);
  const recent = all.filter((x) => x.date >= limit);
  // Do not split a weekly top list at the retention boundary.
  const cutoff = recent[60000]?.date;
  if (cutoff && cutoff === recent[0].date) unavailable();
  return {
    rows: cutoff ? recent.filter((r) => r.date > cutoff) : recent,
    truncated: !!cutoff,
  };
}
function scope(site, url) {
  if (!url || !coversPage(site, url))
    fail('Indica una pagina del sito Bing collegato.', 403);
  return url;
}
function coversPage(property, value) {
  try {
    const u = new URL(value);
    return !u.username && !u.password && !u.hash && covers(property, u.href);
  } catch {
    return false;
  }
}
function check(a, site) {
  const g = a.group;
  if (a.url) scope(site, a.url);
  const need = (valid, message) => {
    if (!valid) fail(message);
  };
  const research = ['keywords', 'related'].includes(g);
  if (['url', 'traffic', 'position', 'children'].includes(g))
    need(a.url, 'Indica un URL del sito.');
  if (g === 'position' || research) need(a.query, 'Indica una ricerca.');
  if (a.url)
    need(
      [
        'url',
        'traffic',
        'position',
        'children',
        'query',
        'sitemaps',
        'links',
      ].includes(g),
      'Questo rapporto non accetta un URL.'
    );
  if (a.query)
    need(
      ['page', 'position', 'keywords', 'related'].includes(g),
      'Scegli il rapporto pagine, posizioni o parole chiave.'
    );
  if (research)
    need(
      a.country && a.language,
      'Indica paese e lingua, ad esempio IT e it-IT.'
    );
  else
    need(
      !(a.country || a.language),
      'Paese e lingua sono disponibili solo nella ricerca di parole chiave.'
    );
  if (a.providerPage != null)
    need(['links', 'children'].includes(g), 'Pagina Bing non applicabile.');
  if (g === 'import') need(a.importId, 'Seleziona un file importato.');
  else need(!a.importId, 'Seleziona il rapporto importato.');
  if (a.days || a.startDate || a.endDate) {
    need(
      history[g] || g === 'position' || research,
      'Questo rapporto non accetta un periodo.'
    );
    windows(a, null, new Date().toISOString().slice(0, 10));
  }
  if (a.saved && !cached(a))
    fail('Copia salvata disponibile per i rapporti di base.');
}
const cached = (a) => !!history[a.group] && !a.query && !a.url;
async function timed(token, site, a) {
  const params = { siteUrl: site };
  if (a.url) params.page = a.url;
  if (a.query) params.query = a.query;
  const method =
    a.group === 'position'
      ? 'GetQueryPageDetailStats'
      : a.url
      ? 'GetPageQueryStats'
      : a.query
      ? 'GetQueryPageStats'
      : history[a.group];
  return normalize(a.group, await read(token, method, params));
}
function fields(item, names) {
  return Object.fromEntries(
    names.map((k) => {
      const v = item?.[k];
      return [
        k[0].toLowerCase() + k.slice(1),
        typeof v === 'string'
          ? v.slice(0, 4096)
          : typeof v === 'boolean'
          ? v
          : number(v),
      ];
    })
  );
}
async function details(token, site, a) {
  const { group: g, url, providerPage: page = 0 } = a;
  const get = (method, args) => read(token, method, { siteUrl: site, ...args });
  let rows,
    totalPages = null,
    dates = null;
  const list = (x) => (Array.isArray(x) ? x : unavailable());
  if (g === 'issues')
    rows = list(await get('GetCrawlIssues')).map((r) =>
      fields(r, ['Url', 'HttpCode', 'Issues', 'InLinks'])
    );
  else if (g === 'sitemaps') {
    const feeds = url
      ? await get('GetFeedDetails', { feedUrl: url })
      : await get('GetFeeds');
    rows = list(feeds).map((r) => ({
      ...fields(r, [
        'Url',
        'Status',
        'Type',
        'UrlCount',
        'FileSize',
        'Compressed',
      ]),
      lastCrawled: date(r.LastCrawled),
      submitted: date(r.Submitted),
    }));
  } else if (g === 'links') {
    const links = url
      ? await get('GetUrlLinks', { link: url, page })
      : await get('GetLinkCounts', { page });
    rows = list(url ? links.Details : links.Links).map((r) =>
      fields(r, url ? ['Url', 'AnchorText'] : ['Url', 'Count'])
    );
    totalPages = number(links.TotalPages);
  } else if (g === 'url' || g === 'children') {
    const items =
      g === 'url'
        ? [await get('GetUrlInfo', { url })]
        : list(
            await get('GetChildrenUrlInfo', {
              url,
              page,
              filterProperties: {
                CrawlDateFilter: 0,
                DiscoveredDateFilter: 0,
                DocFlagsFilters: 0,
                HttpCodeFilters: 0,
              },
            })
          );
    rows = items.map((r) => ({
      ...fields(r, [
        'Url',
        'HttpStatus',
        'AnchorCount',
        'IsPage',
        'DocumentSize',
        'TotalChildUrlCount',
      ]),
      discoveryDate: date(r.DiscoveryDate),
      lastCrawled: date(r.LastCrawledDate),
    }));
  } else if (g === 'traffic') {
    rows = [
      fields(await get('GetUrlTrafficInfo', { url }), [
        'Url',
        'Clicks',
        'Impressions',
        'IsPage',
      ]),
    ];
  } else {
    const params = {
      q: a.query,
      language: a.language,
      country: a.country.toLowerCase(),
    };
    const range = g === 'related' || a.startDate || a.days;
    if (range) {
      const today = new Date().toISOString().slice(0, 10);
      dates = { current: windows(a, shift(today, -1), today).current };
      Object.assign(params, dates.current);
    }
    const data = await read(
      token,
      g === 'related'
        ? 'GetRelatedKeywords'
        : range
        ? 'GetKeyword'
        : 'GetKeywordStats',
      params
    );
    rows = (Array.isArray(data) ? data : [data]).map((r) => ({
      query: r.Keyword || r.Query || a.query,
      date: date(r.Date),
      impressions: number(r.Impressions),
      broadImpressions: number(r.BroadImpressions),
      country: r.Country || a.country,
      language: r.Language || a.language,
    }));
  }
  const paged = ['links', 'children'].includes(g);
  return {
    rows,
    dates,
    granularity: 'snapshot',
    verticals: g === 'keywords' || g === 'related' ? 'market' : 'site',
    coverage: {
      partial: paged,
      providerPage: paged ? page : null,
      totalPages,
      nextProviderPage:
        paged && rows.length && (totalPages == null || page + 1 < totalPages)
          ? page + 1
          : null,
    },
  };
}

function sum(rows, k) {
  return rows.length && rows.every((r) => r[k] != null)
    ? rows.reduce((s, r) => s + r[k], 0)
    : null;
}
function aggregate(rows, g) {
  if (!rows.length) return null;
  if (g === 'crawl') {
    const last = rows.at(-1);
    return {
      inIndex: last.inIndex,
      inLinks: last.inLinks,
      crawlErrors: sum(rows, 'crawlErrors'),
      crawledPages: sum(rows, 'crawledPages'),
    };
  }
  const result = metrics(sum(rows, 'clicks'), sum(rows, 'impressions'));
  if (g === 'query' || g === 'page') {
    for (const [name, weight] of [
      ['position', 'impressions'],
      ['clickPosition', 'clicks'],
    ]) {
      result[name] =
        result[weight] && rows.every((r) => !r[weight] || r[name] != null)
          ? rows.reduce((v, r) => v + r[weight] * r[name], 0) / result[weight]
          : null;
    }
  }
  return result;
}
function timeline(a, snapshot, now = new Date()) {
  const g = a.group,
    weekly = ['query', 'page', 'position'].includes(g);
  const today = now.toISOString().slice(0, 10);
  const rows = snapshot.rows
    .filter((r) => r.date < today)
    .sort((a, b) => a.date.localeCompare(b.date));
  const lastDate = rows.at(-1)?.date || null;
  const dates = windows(a, lastDate || shift(today, -1), today);
  if (dates.current.endDate >= today) fail('Scegli giorni già terminati.');
  const coverage = {
    partial:
      !!snapshot.truncated ||
      !!snapshot.error ||
      snapshot.received === 0 ||
      weekly,
    truncated: !!snapshot.truncated,
    topRows: weekly,
    labelsOnly: weekly,
  };
  const breakdown = new Map(),
    totals = {},
    trend = {};
  if (a.compare === false) dates.previous = null;
  for (const [side, range] of Object.entries(dates)) {
    if (!range) continue;
    const period = rows.filter(
      (r) => r.date >= range.startDate && r.date <= range.endDate
    );
    const byDate = new Map(period.map((r) => [r.date, r]));
    const count =
      1 + (Date.parse(range.endDate) - Date.parse(range.startDate)) / 86400000;
    const missing = [];
    if (!weekly) {
      trend[side] = Array.from({ length: count }, (_, i) => {
        const date = shift(range.startDate, i),
          r = byDate.get(date);
        if (!r) missing.push(date);
        return { date, metrics: r || null };
      });
      totals[side] = aggregate(period, g);
    } else {
      const keys = new Map();
      for (const row of period) {
        const key = row[g];
        if (!keys.has(key)) keys.set(key, []);
        keys.get(key).push(row);
      }
      for (const [key, items] of keys) {
        if (!breakdown.has(key))
          breakdown.set(key, {
            keys: { [g]: key },
            current: null,
            previous: null,
          });
        breakdown.get(key)[side] = {
          ...aggregate(items, g),
          labels: items.map((r) => r.date),
        };
      }
      totals[side] = null; // Top web rows cannot reconstruct all-surface totals.
    }
    const labels = weekly ? [...byDate.keys()] : undefined;
    coverage[side] = {
      availableDates: byDate.size,
      missing,
      labels,
      incompleteWeeks:
        weekly &&
        (count % 7 !== 0 ||
          byDate.size !== count / 7 ||
          labels.some((d, i) => i > 0 && shift(labels[i - 1], 7) !== d)),
    };
    if (missing.length) coverage.partial = true;
  }
  const result = weekly
    ? [...breakdown.values()].sort(
        (a, b) =>
          (b.current?.impressions ?? -1) - (a.current?.impressions ?? -1)
      )
    : trend.current.map((item, i) => ({
        keys: { date: item.date, previousDate: trend.previous?.[i].date },
        current: item.metrics,
        previous: trend.previous?.[i].metrics || null,
      }));
  return {
    dates,
    lastDate,
    coverage,
    totals,
    trend,
    rows: result,
    granularity: weekly ? 'weekly' : 'daily',
    verticals: weekly ? 'web' : g === 'crawl' ? 'site' : 'all',
    timeZone: 'Bing · fuso non confermato',
  };
}

function paginate(a, report) {
  const { offset = 0, reportId, ...filters } = a;
  const { rows, fetchedAt, ...rest } = report;
  // PostgreSQL jsonb may return object fields in a different order from the provider.
  const stable = (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]])
        )
      : v;
  const hash = createHash('sha256')
    .update(JSON.stringify([filters, rest, rows], stable))
    .digest('hex');
  if (
    (offset && !reportId) ||
    (reportId && hash !== reportId) ||
    (offset && offset >= rows.length)
  )
    fail('Risultati cambiati. Rileggi dalla prima pagina.', 409);
  return {
    ...rest,
    fetchedAt,
    filters,
    reportId: hash,
    rows: rows.slice(offset, offset + 100),
    rowCount: rows.length,
    offset,
    previousOffset: offset ? offset - 100 : null,
    nextOffset: offset + 100 < rows.length ? offset + 100 : null,
  };
}
module.exports = {
  history,
  groups,
  check,
  cached,
  timed,
  details,
  timeline,
  paginate,
  merge,
  date,
  normalize,
};
