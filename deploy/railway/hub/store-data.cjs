// File formats differ even when Google and Apple use the same label.
// Keep only aggregates. Never persist signed URLs, raw files or credentials.
const { fail } = require('./domain.cjs');
const playLag = 7;
const appleLag = (type) => (type === 'discovery' ? 3 : 2);
const iso = (s) =>
  /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
const shift = (date, n) =>
  new Date(Date.parse(date) + 86400000 * n).toISOString().slice(0, 10);
const today = (now, timeZone) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
function invalid() {
  throw Object.assign(new Error('Invalid store export'), {
    state: 'invalid_export',
  });
}

// Both tab-delimited Apple files and quoted Google CSVs may contain embedded newlines.
function* records(buffer, separator, required) {
  const encoding =
    buffer[0] === 255 && buffer[1] === 254
      ? 'utf-16le'
      : buffer[0] === 254 && buffer[1] === 255
        ? 'utf-16be'
        : buffer[1] === 0
          ? 'utf-16le'
          : 'utf-8';
  const text = new TextDecoder(encoding, { fatal: true }).decode(buffer);
  let header,
    row = [],
    field = '',
    quoted = false,
    closed = false;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? '\n';
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (ch === separator || ch === '\r' || ch === '\n') {
      row.push(field.trim());
      field = '';
      closed = false;
      if (ch === separator) continue;
      if (ch === '\r' && text[i + 1] === '\n') i++;
      if (row.length > 1 || row[0]) {
        if (!header) {
          header = row.map((v) =>
            v
              .toLowerCase()
              .replace(/\s+/g, ' ')
              .replace(/^country\s*\/\s*region$/, 'country'),
          );
          if (
            new Set(header).size !== header.length ||
            required.some((k) => !header.includes(k))
          )
            invalid();
        } else {
          if (row.length !== header.length) invalid();
          yield Object.fromEntries(header.map((k, j) => [k, row[j]]));
        }
      }
      row = [];
    } else if (closed) invalid();
    else if (ch === '"') {
      if (field) invalid();
      quoted = true;
    } else field += ch;
    if (field.length > 65536 || row.length > 160) invalid();
  }
  if (quoted || !header) invalid();
}
function count(s) {
  if (/^(?:<\s*\d+|\*+|suppressed)$/i.test(s)) return 'suppressed';
  if (s === '' || s === '-') return null;
  if (!/^\d+$/.test(s) || !Number.isSafeInteger(Number(s))) invalid();
  return Number(s);
}
function market(s) {
  const code = s.toUpperCase();
  if (!code || ['OTHER', 'UNKNOWN', 'UNKNOWN REGION', 'ZZ', '-'].includes(code))
    return 'ZZ';
  if (!/^[A-Z]{2,3}$/.test(code)) invalid();
  return code === 'UK' ? 'GB' : code;
}
function add(rows, date, dimensions, values) {
  if (!iso(date) || Object.values(dimensions).some((s) => s.length > 300))
    invalid();
  const day = (rows[date] ??= new Map());
  const key = JSON.stringify(dimensions);
  const target = day.get(key) ?? { ...dimensions };
  for (const [k, v] of Object.entries(values)) {
    if (v === 'suppressed' || target[k] === 'suppressed')
      target[k] = 'suppressed';
    else if (v === null || target[k] === null) target[k] = null;
    else {
      target[k] = (target[k] ?? 0) + v;
      if (!Number.isSafeInteger(target[k])) invalid();
    }
  }
  day.set(key, target);
}
function appleRows(rows, buffer, id, type) {
  const discovery = type === 'discovery';
  const fields = [
    'date',
    'app apple identifier',
    'territory',
    'counts',
    'source type',
    ...(discovery ? ['event', 'page type'] : ['download type']),
  ];
  for (const r of records(buffer, '\t', fields)) {
    if (r['app apple identifier'] !== id) invalid();
    const d = {
      market: market(r.territory),
      source: r['source type'] || 'Unavailable',
    };
    const metric = discovery
      ? r.event === 'Impression'
        ? 'impressions'
        : r.event === 'Page view' && r['page type'] === 'Product page'
          ? 'views'
          : null
      : /^first[-\s]time\s+download$/i.test(r['download type'])
        ? 'firstDownloads'
        : /^redownload$/i.test(r['download type'])
          ? 'redownloads'
          : null;
    // Keep the day even if a corrected export contains only unrelated events.
    add(rows, r.date, d, metric ? { [metric]: count(r.counts) } : {});
  }
}
function playRows(rows, buffer, id, type, month) {
  const byCountry = type === 'country';
  const fields = [
    'date',
    'package name',
    'store listing visitors',
    'store listing acquisitions',
    byCountry ? 'country' : 'traffic source',
  ];
  for (const r of records(buffer, ',', fields)) {
    if (
      r['package name'] !== id ||
      r.date.replaceAll('-', '').slice(0, 6) !== month
    )
      invalid();
    const d = byCountry
      ? { market: market(r.country) }
      : {
          source: r['traffic source'] || 'Other',
          term: r['search term'] || '',
          utm: r['utm source'] || '',
          campaign: r['utm campaign'] || '',
        };
    add(rows, r.date, d, {
      visitors: count(r['store listing visitors']),
      acquisitions: count(r['store listing acquisitions']),
    });
  }
}
const definitions = {
  impressions: [
    'Impressioni in elenco',
    'Apparizioni dell’icona in elenco, escluse le pagine prodotto.',
  ],
  views: ['Visite alla scheda', 'Visualizzazioni della pagina prodotto.'],
  firstDownloads: [
    'Primi download',
    'Primo download per account Apple, esclusi aggiornamenti e nuovi download.',
  ],
  redownloads: ['Download ripetuti', 'Nuovi download di un’app già ottenuta.'],
  visitors: [
    'Visitatori idonei',
    'Visite di utenti senza l’app installata, conteggiate per giorno e dimensione.',
  ],
  acquisitions: [
    'Acquisizioni',
    'Utenti che hanno visitato la scheda e installato l’app senza averla su altri dispositivi.',
  ],
  conversion: [
    'Tasso di acquisizione',
    'Acquisizioni divise per visitatori idonei nello stesso dettaglio.',
  ],
};
const metrics = {
  apple: {
    discovery: ['impressions', 'views'],
    downloads: ['firstDownloads', 'redownloads'],
  },
  play: { country: ['visitors', 'acquisitions', 'conversion'] },
};
const groups = {
  apple: ['day', 'market', 'source'],
  play: ['day', 'market', 'source', 'term', 'campaign'],
};
const windows = (end, days) => ({
  current: { startDate: shift(end, 1 - days), endDate: end },
  previous: { startDate: shift(end, 1 - 2 * days), endDate: shift(end, -days) },
});

function describe(source, data, now) {
  const date = today(now, source.timeZone);
  const {
    days = {},
    lastSuccess = null,
    lastAttempt = null,
    error = null,
  } = data;
  // A stale export can't become final at midnight without another successful import.
  const asOf = lastSuccess
    ? today(new Date(lastSuccess), source.timeZone)
    : date;
  const markets = new Set();
  const available = {};
  for (const type of Object.keys(metrics[source.store])) {
    const dates = Object.keys(days[type] || {}).sort();
    const lag = source.store === 'play' ? playLag : appleLag(type);
    const processingDate = data.processing?.[type];
    const cutoff = shift(
      processingDate && processingDate < asOf ? processingDate : asOf,
      -lag,
    );
    for (const day of dates)
      for (const r of days[type][day].rows) markets.add(r.market);
    available[type] = {
      first: dates[0] || null,
      latest: dates.at(-1) || null,
      completeThrough:
        dates.filter((d) => d <= cutoff && !days[type][d].provisional).at(-1) ||
        null,
      cutoff,
      expectedThrough: shift(date, -lag),
    };
  }
  const ends = Object.values(available)
    .map((t) => t.completeThrough)
    .filter(Boolean)
    .sort();
  const completeThrough =
    ends.length === Object.keys(available).length ? ends[0] : null;
  const delayed =
    !!lastSuccess &&
    (now - new Date(lastSuccess) > 36 * 3600000 ||
      Object.values(available).some(
        (t) =>
          t.latest &&
          (t.cutoff < shift(t.expectedThrough, -1) ||
            t.latest < shift(t.expectedThrough, -1) ||
            (t.completeThrough &&
              t.completeThrough < shift(t.expectedThrough, -1))),
      ));
  const state =
    error ||
    (!lastSuccess
      ? 'pending'
      : delayed
        ? 'delayed'
        : completeThrough
          ? 'ready'
          : Object.values(available).some((t) => t.latest)
            ? 'partial'
            : 'empty');
  return {
    ...source,
    state,
    lastSuccess,
    lastAttempt,
    available,
    completeThrough,
    delayed,
    filters: {
      markets: [...markets].sort(),
      groups: groups[source.store].filter(
        (g) =>
          source.store !== 'play' ||
          ['market', 'day'].includes(g) ||
          Object.keys(days.traffic || {}).length > 0,
      ),
    },
  };
}
function summarize(list, keys) {
  const totals = {};
  for (const k of keys) {
    if (k === 'conversion') continue;
    const values = list.filter((r) => Object.hasOwn(r, k)).map((r) => r[k]);
    totals[k] =
      values.length === 0 || !values.every(Number.isSafeInteger)
        ? null
        : values.reduce((a, b) => a + b, 0);
  }
  if (keys.includes('conversion'))
    totals.conversion =
      totals.visitors > 0 && totals.acquisitions !== null
        ? totals.acquisitions / totals.visitors
        : null;
  return totals;
}
function buildReport(status, data, input) {
  const { days = 28, group = 'day', offset = 0, limit = 30 } = input;
  const country = input.market ? market(input.market) : null;
  const { store, filters } = status;
  const traffic = store === 'play' && !['day', 'market'].includes(group);
  if (!filters.groups.includes(group))
    fail('Dettaglio non disponibile per questa fonte.');
  if (country && (traffic || group === 'market'))
    fail('Seleziona tutti i mercati per questo dettaglio.');
  const end =
    input.endDate ||
    status.completeThrough ||
    Object.values(status.available)
      .map((a) => a.cutoff)
      .sort()[0];
  if (!iso(end) || end < '2000-01-01' || end > '2100-12-31')
    fail('Data non valida.');
  const dates = windows(end, days);
  const keys = Object.values(metrics[store]).flat();
  const groupsFound = new Set();
  const coverage = {};
  const periods = {};
  for (const [period, range] of Object.entries(dates)) {
    const list = [],
      byGroup = new Map();
    coverage[period] = {};
    for (const [kind, fields] of Object.entries(metrics[store])) {
      const type = traffic ? 'traffic' : kind;
      const map = data.days?.[type] || {};
      const cutoff = status.available[kind].cutoff;
      const seen = Object.fromEntries(fields.map((k) => [k, 0]));
      const suppressed = new Set();
      let covered = 0,
        provisional = false;
      for (let i = 0; i < days; i++) {
        const date = shift(range.startDate, i);
        const batch = map[date];
        if (!batch) continue;
        covered++;
        if (batch.provisional) provisional = true;
        const rows = batch.rows.filter((r) => !country || r.market === country);
        const summary = summarize(rows, fields);
        for (const k of fields) {
          if (
            k === 'conversion'
              ? summary.visitors !== null && summary.acquisitions !== null
              : summary[k] !== null
          )
            seen[k]++;
          if (rows.some((r) => r[k] === 'suppressed')) suppressed.add(k);
        }
        for (const row of rows) {
          if (!fields.some((k) => k in row)) continue;
          const key =
            group === 'day'
              ? date
              : group === 'campaign'
                ? JSON.stringify([row.utm, row.campaign])
                : row[group] || '—';
          list.push(row);
          groupsFound.add(key);
          if (!byGroup.has(key)) byGroup.set(key, []);
          byGroup.get(key).push(row);
        }
      }
      coverage[period][type] = {
        days,
        covered,
        measured: seen,
        suppressed: [...suppressed],
        final: range.endDate <= cutoff && covered === days && !provisional,
      };
    }
    periods[period] = { totals: summarize(list, keys), byGroup };
  }
  const current = periods.current.totals,
    previous = periods.previous.totals;
  const stats = keys.map((k) => {
    const kind = Object.keys(metrics[store]).find((t) =>
      metrics[store][t].includes(k),
    );
    const cov = Object.values(coverage).map(
      (c) => c[traffic ? 'traffic' : kind],
    );
    const measured = cov.map((c) => c.measured[k]);
    const valid =
      cov.every((c) => c.final) &&
      measured.every((n) => n === days) &&
      current[k] !== null &&
      previous[k] !== null;
    const hidden = cov.some(
      (c) =>
        c.suppressed.includes(k) || (k === 'conversion' && c.suppressed.length),
    );
    const state = valid
      ? 'ready'
      : hidden
        ? 'suppressed'
        : k === 'conversion' && current.visitors === 0
          ? 'zero_denominator'
          : k === 'conversion' && previous.visitors === 0
            ? 'previous_zero_denominator'
            : current[k] === null
              ? 'empty'
              : measured.every((n) => n === days) && cov.some((c) => !c.final)
                ? 'provisional'
                : 'partial';
    return {
      key: k,
      label: definitions[k][0],
      definition: definitions[k][1],
      state,
      measured,
      ...(k === 'conversion'
        ? { numerator: 'acquisitions', denominator: 'visitors', unit: 'ratio' }
        : { unit: 'count' }),
      current: current[k],
      previous: previous[k],
      delta: valid ? current[k] - previous[k] : null,
    };
  });
  const detail =
    group === 'day'
      ? null
      : [...groupsFound].sort().map((key) => ({
          key,
          current: summarize(periods.current.byGroup.get(key) || [], keys),
          previous: summarize(periods.previous.byGroup.get(key) || [], keys),
        }));
  // Align days by position in their windows rather than comparing identical calendar dates.
  const rows =
    group === 'day'
      ? Array.from({ length: days }, (_, i) => {
          const key = shift(dates.current.startDate, i),
            prior = shift(dates.previous.startDate, i);
          return {
            key,
            prior,
            current: summarize(periods.current.byGroup.get(key) || [], keys),
            previous: summarize(
              periods.previous.byGroup.get(prior) || [],
              keys,
            ),
          };
        })
      : detail;
  const note =
    store === 'apple'
      ? 'Le impressioni in elenco escludono le visite alla scheda. Il tasso Apple richiede impressioni uniche per dispositivo e preordini.'
      : 'Il totale aggrega conteggi giornalieri. Una persona può ricomparire in più giorni o fonti. Paesi e fonti sono file separati.';
  return {
    ...status,
    dates,
    applied: { days, endDate: end, market: country || null, group },
    coverage,
    metrics: stats,
    attribution:
      store === 'apple'
        ? 'Fonte assegnata da Apple. La ricerca può includere annunci.'
        : 'Acquisizioni attribuite da Play alla visita della scheda.',
    note,
    unsupported:
      store === 'apple'
        ? ['conversion', 'activation', 'retention']
        : ['impressions', 'clicks', 'ctr', 'activation', 'retention'],
    totalRows: rows.length,
    offset,
    nextOffset: offset + limit < rows.length ? offset + limit : null,
    rows: rows.slice(offset, offset + limit),
  };
}
module.exports = {
  appleLag,
  normalizeMarket: market,
  playLag,
  iso,
  shift,
  today,
  appleRows,
  playRows,
  describe,
  buildReport,
};
