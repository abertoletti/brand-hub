const test = require('node:test');
const assert = require('node:assert/strict');
const { report } = require('./search-report.cjs');
const { csvPage } = require('./public/web-csv.js');
const { googleProvider, covers } = require('./search-console.cjs');
const { cleanBrand } = require('./domain.cjs');
const { available, authorize } = require('./access.cjs');
const now = new Date('2026-03-11T02:05:00Z');

test('a dedicated Google client uses its own callback and read-only scope', () => {
  class OAuth2 {
    constructor(id, secret, redirect) {
      this.redirect = redirect;
    }
    generateAuthUrl(opts) {
      return { redirect: this.redirect, ...opts };
    }
  }
  const provider = googleProvider(() => ({ google: { auth: { OAuth2 } } }), {
    SEARCH_CONSOLE_CLIENT_ID: 'web',
    SEARCH_CONSOLE_CLIENT_SECRET: 'test',
    YOUTUBE_CLIENT_ID: 'video',
    YOUTUBE_CLIENT_SECRET: 'test',
    FRONTEND_URL: 'https://hub.example.org',
    JWT_SECRET: 'test',
  });
  const result = provider.authorize('s', 'v');
  assert.equal(provider.sharedClient, false);
  assert.equal(result.redirect, 'https://hub.example.org/hub/api/web/callback');
  assert.deepEqual(result.scope, [
    'https://www.googleapis.com/auth/webmasters.readonly',
  ]);
});

test('website, domain and prefix boundaries', () => {
  assert.equal(
    cleanBrand({ name: 'Sample', website: 'www.example.org' }).website,
    'https://www.example.org'
  );
  for (const s of ['javascript:foo.bar', 'https://user:pass@example.org'])
    assert.throws(() => cleanBrand({ name: 'Sample', website: s }));
  assert.ok(covers('sc-domain:example.org', 'https://a.example.org/'));
  assert.ok(covers('sc-domain:example.org', 'http://example.org'));
  assert.ok(!covers('sc-domain:example.org', 'https://badexample.org'));
  assert.ok(
    !covers('sc-domain:example.org', 'https://example.org.attacker.org')
  );
  assert.ok(covers('https://www.example.org/', 'https://www.example.org'));
  assert.ok(!covers('https://www.example.org/', 'http://www.example.org'));
  assert.ok(
    !covers('https://www.example.org/blog/', 'https://www.example.org')
  );
});

test('read-only agent sees its own brand and cannot associate a grant', () => {
  const auth = { agent: 'reader', brandIds: ['one'] };
  assert.ok(available(auth, 'brandWebsiteList'));
  authorize(auth, 'brandSearchAnalytics', { brandId: 'one' });
  assert.throws(
    () => authorize(auth, 'brandSearchAnalytics', { brandId: 'other' }),
    { status: 403 }
  );
  for (const op of ['brandSearchProperties', 'brandSearchConnect']) {
    assert.ok(!available(auth, op));
    assert.ok(!available({ ...auth, write: true }, op));
    assert.ok(available({ ...auth, write: true, brandIds: null }, op));
  }
});

test('query-page comparisons join keys, compute CTR from counts, preserve nulls and send filters before the limit', async () => {
  const calls = [];
  const meta = { metadata: { first_incomplete_date: '2026-03-09' } };
  const query = async (args) => {
    calls.push(args);
    if (args.dataState === 'all') return meta;
    const current = args.startDate === '2026-02-09';
    const item = {
      clicks: current ? 200 : 300,
      impressions: 10000,
      position: current ? 7 : 6.5,
      ctr: 0.99,
    };
    if (!args.dimensions)
      return { rows: [item], responseAggregationType: 'byProperty' };
    if (args.dimensions[0] === 'date')
      return { rows: [{ ...item, keys: [args.startDate] }] };
    const rows = [
      { ...item, keys: ['same', '/a'] },
      { ...item, keys: ['same', current ? '/b' : '/c'] },
      { ...item, keys: ['=1+1', '/"d"'] },
    ];
    return {
      rows: current ? rows : rows.reverse(),
      responseAggregationType: 'byPage',
    };
  };
  const args = {
    group: 'queryPage',
    device: 'MOBILE',
    country: 'ita',
    query: { operator: 'excludingRegex', expression: '(?i)brand' },
    page: { operator: 'contains', expression: '/' },
  };
  const result = await report(query, args, now);
  assert.equal(calls.length, 7);
  assert.equal(calls[0].endDate, '2026-03-10');
  assert.equal(calls[0].dimensionFilterGroups, undefined);
  assert.equal(result.lastFinalDate, '2026-03-08');
  assert.deepEqual(result.dates.previous, {
    startDate: '2026-01-12',
    endDate: '2026-02-08',
  });
  assert.equal(result.trend.current.length, 28);
  assert.equal(result.trend.current[1].metrics, null);
  assert.equal(result.totals.current.ctr, 0.02);
  assert.deepEqual(result.totals.delta, {
    clicks: -100,
    impressions: 0,
    ctrPoints: -1,
    position: 0.5,
  });
  assert.equal(result.rows.length, 4);
  assert.equal(result.rows.find((r) => r.keys.page === '/b').previous, null);
  assert.equal(
    result.rows.find((r) => r.keys.page === '/c').delta.clicks,
    null
  );
  assert.equal(
    result.rows.find((r) => r.keys.page === '/a').delta.clicks,
    -100
  );
  assert.equal(result.totalAggregation, 'byProperty');
  assert.equal(result.rowAggregation, 'byPage');
  assert.deepEqual(
    result.filters.map((f) => f.expression),
    ['ITA', 'MOBILE', '(?i)brand', '/']
  );
  for (const call of calls.slice(1)) {
    assert.equal(call.type, 'web');
    assert.equal(call.dataState, 'final');
    assert.deepEqual(call.dimensionFilterGroups, [
      { groupType: 'and', filters: result.filters },
    ]);
    if (call.rowLimit) assert.deepEqual(call.dimensions, ['query', 'page']);
  }
  const csv = csvPage(result, result.rows);
  assert.match(csv, /"'=1\+1"/);
  assert.match(csv, /""d""/);
});

test('changing breakdown reads only the two filtered slices of the same comparison', async () => {
  const calls = [];
  const query = async (q) => {
    calls.push(q);
    if (q.dataState === 'all')
      return { metadata: { first_incomplete_date: '2026-03-09' } };
    const byPage =
      q.dimensions?.includes('page') ||
      q.dimensionFilterGroups?.[0].filters.some((f) => f.dimension === 'page');
    return {
      responseAggregationType: byPage ? 'byPage' : 'byProperty',
      rows: [
        {
          keys: q.dimensions?.map((k) => (k === 'date' ? q.startDate : k)),
          clicks: q.rowLimit ? 1 : 7,
          impressions: 10,
          position: 2,
        },
      ],
    };
  };
  const args = {
    brandId: 'one',
    siteId: 'site',
    version: 3,
    country: 'ita',
    device: 'MOBILE',
    query: { operator: 'contains', expression: 'topic' },
  };
  for (const page of [
    undefined,
    { expression: '/map', operator: 'contains' },
  ]) {
    const full = await report(query, { ...args, page, days: 7 }, now);
    assert.equal(full.totals.current.clicks, 7);
    assert.equal(full.totalAggregation, page ? 'byPage' : 'byProperty');
    const input = {
      ...args,
      page,
      country: 'ITA',
      ...full.dates.current,
      reportId: full.reportId,
      group: 'queryPage',
      sort: 'position',
    };
    calls.length = 0;
    const rows = await report(query, input, new Date('2026-03-17'));
    assert.equal(calls.length, 2);
    for (const [i, period] of ['current', 'previous'].entries()) {
      assert.equal(calls[i].dataState, 'final');
      assert.deepEqual(calls[i].dimensions, ['query', 'page']);
      assert.deepEqual(calls[i].dimensionFilterGroups[0].filters, full.filters);
      assert.equal(calls[i].startDate, full.dates[period].startDate);
      assert.equal(calls[i].endDate, full.dates[period].endDate);
    }
    assert.equal(rows.reportId, full.reportId);
    assert.equal(rows.rowAggregation, 'byPage');
    assert.equal(rows.direction, 'asc');
    assert.equal(rows.rows[0].current.clicks, 1);
    assert.deepEqual(rows.dates, full.dates);
    for (const key of ['trend', 'totals', 'lastFinalDate', 'totalAggregation'])
      assert.ok(!(key in rows));
    await assert.rejects(
      report(query, { ...input, startDate: undefined }, now),
      { status: 400 }
    );
    for (const changes of [
      { country: 'FRA' },
      { query: undefined },
      { siteId: 'other' },
      { version: 4 },
      { brandId: 'two' },
      { endDate: '2026-03-07' },
    ])
      await assert.rejects(report(query, { ...input, ...changes }, now), {
        status: 409,
      });
    assert.equal(calls.length, 2);
  }
});

test('limits, partial dates and sparse results are explicit', async () => {
  const query = async ({ dimensions, rowLimit, dataState }) =>
    dataState === 'all'
      ? { rows: [{ keys: ['2026-03-06'] }] }
      : rowLimit
      ? {
          rows: Array.from({ length: rowLimit }, (_, i) => ({
            keys: [String(i)],
            clicks: 1,
            impressions: i + 1,
            position: 2,
          })),
        }
      : {};
  const result = await report(
    query,
    { startDate: '2026-03-05', endDate: '2026-03-08', sort: 'impressions' },
    now
  );
  assert.ok(result.coverage.partial);
  assert.ok(result.coverage.truncated.current);
  assert.equal(result.rows.length, 5000);
  assert.equal(result.rows[0].current.impressions, 5000);
  assert.equal(result.totals.current, null);
  assert.equal(result.trend.previous.length, 4);
  for (const args of [
    { startDate: '2026-01-01' },
    { startDate: '2026-02-30', endDate: '2026-03-01' },
    { days: 7, startDate: '2026-03-01', endDate: '2026-03-05' },
  ]) {
    await assert.rejects(report(query, args, now), { status: 400 });
  }
});

test('Google scopes, property matching, encrypted refresh tokens and sanitised provider errors', async () => {
  let status;
  class Google {
    setCredentials(tokens) {
      assert.equal(tokens.refresh_token, 'hidden-refresh');
    }
    getToken() {
      return { tokens: { refresh_token: 'hidden-refresh' } };
    }
    request({ data }) {
      if (data)
        throw Object.assign(Error('sensitive'), { response: { status } });
      return {
        data: {
          siteEntry: [
            { siteUrl: 'sc-domain:example.org', permissionLevel: 'siteOwner' },
            {
              siteUrl: 'https://example.org/',
              permissionLevel: 'siteUnverifiedUser',
            },
          ],
        },
      };
    }
  }
  const provider = googleProvider(
    () => ({ google: { auth: { OAuth2: Google } } }),
    {
      SEARCH_CONSOLE_CLIENT_ID: 'test',
      SEARCH_CONSOLE_CLIENT_SECRET: 'fixture',
      JWT_SECRET: 'fixture',
      FRONTEND_URL: 'https://hub.example.org',
    }
  );
  const { properties, grant } = await provider.exchange(
    'code',
    'verifier',
    'https://example.org',
    'org:one'
  );
  assert.deepEqual(properties, ['sc-domain:example.org']);
  assert.ok(!grant.includes('hidden-refresh'));
  assert.throws(() => provider.query(grant, 'org:other', properties[0]), {
    status: 403,
  });
  for (const code of [401, 403, 429, 400, 500]) {
    status = code;
    await assert.rejects(
      provider.query(grant, 'org:one', properties[0])({}),
      (e) =>
        e.status === ({ 401: 403, 500: 503 }[code] || code) &&
        !e.message.includes('sensitive')
    );
  }
});
