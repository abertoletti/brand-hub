const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const reports = require('./bing-report.cjs');
const files = require('./bing-files.cjs');
const { covers, provider, read } = require('./bing-provider.cjs');
const { createBing } = require('./bing.cjs');
const siteUrl = 'https://example.org/';
const now = new Date('2025-01-21T00:01:00Z');

test('Bing keeps WCF labels, distinguishes a gap from zero and recomputes CTR from totals', () => {
  const time = Date.parse('2025-01-02T03:00:00Z');
  assert.equal(reports.date(`/Date(${time}-0700)/`), '2025-01-01');
  assert.equal(reports.date(`/Date(${time}+0100)/`), '2025-01-02');
  assert.equal(reports.date('/Date(-62135596800000)/'), null);
  assert.equal(reports.date('2025-02-29'), null);
  const raw = [
    { Date: '2025-01-17', Clicks: 5, Impressions: 10 },
    { Date: '2025-01-17', Clicks: 5, Impressions: 10 },
    { Date: '2025-01-19', Clicks: 0, Impressions: 0 },
    { Date: '2025-01-20', Clicks: 1, Impressions: 40 },
    { Date: '2025-01-21', Clicks: 100, Impressions: 100 },
  ];
  const rows = reports.normalize('daily', raw);
  const d = reports.timeline({ group: 'daily', days: 4 }, { rows }, now);
  assert.equal(d.lastDate, '2025-01-20');
  assert.equal(d.totals.current.ctr, 6 / 50);
  assert.equal(d.totals.previous, null);
  assert.equal(d.rows[2].current.clicks, 0);
  assert.equal(d.rows[2].current.ctr, null);
  assert.equal(d.rows[1].current, null);
  assert.deepEqual(d.coverage.current.missing, ['2025-01-18']);
  assert.equal(d.coverage.partial, true);
  assert.equal(
    reports.timeline({ group: 'daily', days: 1, compare: false }, { rows }, now)
      .dates.previous,
    null
  );
  assert.throws(() => reports.normalize('daily', [{ Date: 'bad' }]), {
    status: 503,
  });
  assert.throws(
    () => reports.normalize('daily', [raw[0], { ...raw[0], Clicks: 7 }]),
    { status: 503 }
  );
});

test('Weekly top rows retain actual labels, use separate position weights and never substitute for daily totals', () => {
  const raw = [
    {
      Date: '2025-01-03',
      Query: siteUrl,
      Clicks: 1,
      Impressions: 20,
      AvgClickPosition: 3,
      AvgImpressionPosition: 12,
    },
    {
      Date: '2025-01-10',
      Query: siteUrl,
      Clicks: 3,
      Impressions: 10,
      AvgClickPosition: 1,
      AvgImpressionPosition: 3,
    },
    {
      Date: '2025-01-10',
      Query: siteUrl + 'a',
      Clicks: 0,
      Impressions: 1,
      AvgClickPosition: -1,
      AvgImpressionPosition: 2,
    },
  ];
  const rows = reports.normalize('page', raw);
  assert.equal(rows[2].clickPosition, null);
  const d = reports.timeline({ group: 'page', days: 14 }, { rows }, now);
  assert.equal(d.totals.current, null);
  assert.equal(d.rows[0].keys.page, siteUrl);
  assert.equal(d.rows[0].current.position, 9);
  assert.equal(d.rows[0].current.clickPosition, 1.5);
  assert.equal(d.rows[1].current.clickPosition, null);
  assert.deepEqual(d.coverage.current.labels, ['2025-01-03', '2025-01-10']);
  assert.equal(d.coverage.current.incompleteWeeks, false);
  assert.equal(d.coverage.previous.incompleteWeeks, true);
  assert.equal(
    reports.timeline({ group: 'page', days: 8 }, { rows }, now).coverage.current
      .incompleteWeeks,
    true
  );
  const update = reports.merge(rows, [{ ...rows[1], clicks: 4 }]);
  assert.equal(update.rows.length, 2);
  assert.equal(update.rows[0].clicks, 4);
  assert.equal(
    reports.timeline(
      { group: 'page', days: 7 },
      { ...update, received: 0 },
      now
    ).coverage.partial,
    true
  );
});

test('Index and link counts are point measurements. Crawled pages and failures are flows', () => {
  const rows = reports.normalize('crawl', [
    {
      Date: '2025-01-18',
      InIndex: 54,
      CrawledPages: 5,
      CrawlErrors: 0,
      InLinks: 21,
    },
    {
      Date: '2025-01-19',
      InIndex: 57,
      CrawledPages: 2,
      CrawlErrors: 1,
      InLinks: 20,
    },
  ]);
  const d = reports.timeline({ group: 'crawl', days: 2 }, { rows }, now);
  assert.deepEqual(d.totals.current, {
    inIndex: 57,
    inLinks: 20,
    crawledPages: 7,
    crawlErrors: 1,
  });
  assert.equal(d.rows[0].current.code5xx, null);
});

test('Bing restricts origin, path, ranges and filters before any provider read', () => {
  assert.ok(covers(siteUrl, siteUrl + 'a'));
  assert.ok(!covers(siteUrl, siteUrl.replace('.org', '.org.example.net')));
  for (const url of [
    'https://any.example.net/',
    'https://user@example.org/',
    'https://example.org/other',
    'https://example.org/site/../other',
    'https://example.org/site2/',
  ]) {
    assert.throws(
      () => reports.check({ group: 'url', url }, siteUrl + 'site'),
      { status: 403 }
    );
  }
  for (const a of [
    { group: 'daily', country: 'IT' },
    { group: 'query', startDate: '2025-02-30', endDate: '2025-03-02' },
    { group: 'query', query: 'test' },
    { group: 'links', saved: true },
    { group: 'keywords', query: 'test' },
    { group: 'import' },
    { group: 'position', url: siteUrl },
  ]) {
    assert.throws(() => reports.check(a, siteUrl), { status: 400 });
  }
  assert.throws(() => provider({}).authorize('state'), { status: 503 });
});

test('Bing accepts only read-only scope names when a token response includes scope', async (t) => {
  const client = provider({
    BING_WEBMASTER_CLIENT_ID: 'fixture',
    BING_WEBMASTER_CLIENT_SECRET: 'fixture',
    FRONTEND_URL: siteUrl,
    JWT_SECRET: 'fixture',
  });
  let scope;
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      access_token: 'access-fixture',
      refresh_token: 'refresh-fixture',
      scope,
    })
  );
  const redeem = () => client.redeem('code-fixture', 'context');
  for (scope of [undefined, 'webmaster.read', 'Webmaster.Read', 'Read']) {
    assert.equal((await redeem()).access, 'access-fixture');
  }
  for (scope of [
    'Manage',
    'webmaster.manage',
    'webmaster.read webmaster.manage',
    'Read Manage',
    'other.read',
    ['Read'],
    '',
  ]) {
    await assert.rejects(redeem(), { status: 403 });
  }
});

test('Bing accepts only read methods and normalizes every on-demand group', async (t) => {
  const requests = [];
  const page = {
    Date: '2025-01-18',
    Clicks: 1,
    Impressions: 2,
    Position: 4,
    Query: siteUrl,
  };
  const fixtures = {
    GetQueryPageDetailStats: [page],
    GetPageQueryStats: [page],
    GetQueryPageStats: [page],
    GetFeeds: [{ Url: siteUrl + 'map.xml', UrlCount: 3 }],
    GetFeedDetails: [{ Url: siteUrl + 'map.xml', UrlCount: 3 }],
    GetCrawlIssues: [{ Url: siteUrl, HttpCode: 404, Issues: 32 }],
    GetLinkCounts: { Links: [{ Url: siteUrl, Count: 0 }], TotalPages: 2 },
    GetUrlLinks: {
      Details: [{ AnchorText: 'word', Url: siteUrl }],
      TotalPages: 1,
    },
    GetChildrenUrlInfo: [{ Url: siteUrl + 'a', IsPage: true }],
    GetUrlInfo: { Url: siteUrl, IsPage: false },
    GetUrlTrafficInfo: { Url: siteUrl, Clicks: 0 },
    GetKeywordStats: [{ Query: 'example', Date: '2025-01-09', Impressions: 4 }],
    GetKeyword: { Query: 'example', Impressions: 2 },
    GetRelatedKeywords: [
      { Query: 'related', Impressions: 3, BroadImpressions: 7 },
    ],
  };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const u = new URL(url),
      op = u.pathname.split('/').at(-1);
    const p =
      options.method === 'POST'
        ? JSON.parse(options.body)
        : Object.fromEntries(u.searchParams);
    requests.push({ op, p });
    return Response.json({ d: fixtures[op] });
  });
  await assert.rejects(read('token', 'SubmitUrl'), { status: 403 });
  assert.equal(requests.length, 0);
  const run = (group, extra = {}) =>
    reports.details('token', siteUrl, { group, ...extra });
  const timed = (group, extra) =>
    reports.timed('token', siteUrl, { group, ...extra });
  const url = siteUrl,
    query = 'example';
  assert.equal((await timed('page', { query }))[0].page, siteUrl);
  assert.equal((await timed('query', { url }))[0].query, siteUrl);
  assert.equal((await timed('position', { url, query }))[0].position, 4);
  assert.deepEqual(requests.at(-1).p, { siteUrl, query, page: url });
  assert.equal((await run('sitemaps')).rows[0].urlCount, 3);
  assert.equal((await run('sitemaps', { url })).rows[0].urlCount, 3);
  assert.equal((await run('issues')).rows[0].httpCode, 404);
  assert.equal((await run('links')).coverage.nextProviderPage, 1);
  assert.equal((await run('links', { url })).rows[0].anchorText, 'word');
  assert.equal((await run('children', { url })).rows[0].isPage, true);
  assert.equal(requests.at(-1).p.page, 0);
  assert.equal((await run('url', { url })).rows[0].isPage, false);
  assert.equal((await run('traffic', { url })).rows[0].clicks, 0);
  const params = { query, country: 'IT', language: 'it-IT' };
  assert.equal((await run('keywords', params)).rows[0].impressions, 4);
  assert.equal(
    (await run('keywords', { ...params, days: 7 })).rows[0].impressions,
    2
  );
  assert.equal((await run('related', params)).rows[0].broadImpressions, 7);
  assert.deepEqual(
    requests.map((r) => r.op).sort(),
    Object.keys(fixtures).sort()
  );
});

test('A provider outage preserves the last dated measurements and rate limits retries', async (t) => {
  const brandId = 'example',
    kind = 'bing-site';
  const active = { website: siteUrl, siteUrl, id: 'site', grant: 'saved' };
  let saved = {
    brandId,
    siteId: 'site',
    group: 'daily',
    fetchedAt: '2025-01-19T13:00:00Z',
    rows: [{ date: '2025-01-18', clicks: 4, impressions: 8, ctr: 0.5 }],
  };
  const store = {
    get: async (org, id, type) =>
      type === 'brand'
        ? { version: 8, data: { website: siteUrl } }
        : { data: saved },
    list: async () => [{ version: 3, data: { active } }],
    put: async (org, id, type, data) => {
      saved = data;
    },
  };
  const b = createBing({
    db: {
      $queryRawUnsafe: async () => [{ id: brandId, org_id: 'org', version: 3 }],
    },
    store,
    provider: { configured: true, token: async () => 'token' },
    commit: async (org, site, run, k) => {
      assert.equal(k, kind);
      return run({});
    },
  });
  const external = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: 'private' }, { status: 429 })
  );
  const a = { brandId, version: 3, group: 'daily', days: 1 };
  await b.collect();
  const d = await b.report('org', a);
  assert.equal(d.error.status, 429);
  assert.ok(!d.error.message.includes('private'));
  assert.ok(d.coverage.partial);
  assert.equal(d.fetchedAt, '2025-01-19T13:00:00Z');
  assert.equal(d.totals.current.clicks, 4);
  assert.equal(external.mock.calls.length, 1);
});

test('CSV import preserves source columns, row order and literal text while rejecting unsafe or unrelated content', async () => {
  const csv = Buffer.from(
    '\ufeffPage;Citations;Topic\r\nhttps://example.org/a;0;"a;b"\r\n'
  );
  const data = await files.parse(csv);
  assert.deepEqual(data.rows, [[siteUrl + 'a', '0', 'a;b']]);
  files.validate('ai', data, { siteUrl });
  assert.throws(
    () => files.validate('ai', data, { siteUrl: 'https://example.net/' }),
    { status: 403 }
  );
  assert.throws(
    () =>
      files.validate(
        'ai',
        { ...data, columns: ['Token', 'Citations'] },
        { siteUrl }
      ),
    { status: 400 }
  );
  assert.throws(() => files.validate('search', data, { siteUrl }), {
    status: 400,
  });
  await assert.rejects(files.parse(csv, 2), { status: 400 });
  await assert.rejects(files.parse(Buffer.from('A,A\n1,2')), { status: 400 });
});

test('AI summaries never combine different exports or ambiguous rows', () => {
  const period = { startDate: '2025-01-01', endDate: '2025-01-02' };
  const daily = {
    ...period,
    columns: ['Date', 'Total citations', 'Cited pages'],
    rows: [
      ['2025-01-01', '3', '1'],
      ['2025-01-02', '5', '2'],
    ],
  };
  assert.deepEqual(files.aiSummary(daily), {
    kind: 'daily',
    days: 2,
    citations: 8,
    averageCitedPages: 1.5,
  });
  assert.equal(
    files.aiSummary({ ...daily, rows: [...daily.rows, daily.rows[0]] }),
    null
  );
  assert.equal(
    files.aiSummary({ ...daily, rows: [['2025-01-03', '2', '1']] }),
    null
  );
  assert.equal(
    files.aiSummary({ ...daily, columns: ['Date', 'Citations', 'Query'] }),
    null
  );
  const top = files.aiSummary({
    ...period,
    columns: ['Grounding queries', 'Citations'],
    rows: [
      ['one', '0'],
      ['two', '4'],
    ],
  });
  assert.deepEqual(top, {
    kind: 'query',
    top: [
      { label: 'two', citations: 4 },
      { label: 'one', citations: 0 },
    ],
  });
  assert.equal(
    files.aiSummary({
      ...period,
      columns: ['Pagina', 'Citazioni'],
      rows: [['/a', '1,000']],
    }),
    null
  );
});

test('XLSX uses workbook ordering, shared text, dates and empty cells. Formula and DTD sheets are rejected', async () => {
  function book(mode) {
    return execFileSync('python3', [
      '-I',
      '-c',
      `import io,sys,zipfile
f=io.BytesIO()
with zipfile.ZipFile(f,'w') as z:
 z.writestr('xl/workbook.xml','<workbook xmlns:r="urn:id"><sheets><sheet r:id="A"/></sheets></workbook>')
 z.writestr('xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="A" Target="worksheets/sheet5.xml"/></Relationships>')
 z.writestr('xl/sharedStrings.xml','<sst><si><t>Date</t></si></sst>')
 z.writestr('xl/styles.xml','<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>')
 z.writestr('xl/worksheets/sheet5.xml',('${
   mode === 'dtd' ? '<!DOCTYPE worksheet>' : ''
 }<worksheet><sheetData>'
 '<row><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>Page</t></is></c><c r="C1" t="inlineStr"><is><t>Citations</t></is></c></row>'
 '<row><c r="A2" s="1"><v>45658</v></c><c r="C2">${
   mode === 'formula' ? '<f>1+2</f>' : ''
 }<v>3</v></c></row></sheetData></worksheet>'))
sys.stdout.buffer.write(f.getvalue())`,
    ]);
  }
  const data = await files.parse(book('ok'));
  assert.deepEqual(data.columns, ['Date', 'Page', 'Citations']);
  assert.deepEqual(data.rows, [['2025-01-01', '', '3']]);
  await assert.rejects(files.parse(book('formula')), { status: 400 });
  await assert.rejects(files.parse(book('dtd')), { status: 400 });
});
