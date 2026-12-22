const test = require('node:test');
const assert = require('node:assert/strict');
const { gzipSync } = require('node:zlib');
const { apple, play } = require('./store-providers.cjs');
const {
  describe,
  buildReport,
  today,
  shift,
  appleRows,
  playRows,
} = require('./store-data.cjs');

const common = {
  name: 'Sample',
  appId: 'sample',
  brandId: 'brand',
  sourceId: 'one',
  version: 4,
};
const ios = {
  ...common,
  store: 'apple',
  nativeId: '123456789',
  timeZone: 'UTC',
};
const android = {
  ...common,
  store: 'play',
  nativeId: 'org.example.app',
  timeZone: 'America/Los_Angeles',
};
const instant = new Date('2026-03-16T21:00:00Z');
const discovery =
  'Date\tApp Apple Identifier\tTerritory\tSource Type\tCounts\tEvent\tPage Type\n';
const downloads =
  'Date\tApp Apple Identifier\tTerritory\tSource Type\tCounts\tDownload Type\n';
const header =
  'Date,Package name,Country/region,Store listing visitors,Store listing acquisitions,Store listing conversion rate\n';
function appleFixture() {
  const files = {
    d1:
      discovery +
      '2026-03-10\t123456789\tIT\tSearch\t10\tImpression\tNo page\n2026-03-11\t123456789\tIT\tSearch\t23\tImpression\tNo page',
    d2:
      discovery +
      '2026-03-10\t123456789\tIT\tSearch\t18\tImpression\tNo page\n2026-03-10\t123456789\tIT\tSearch\t4\tPage view\tProduct page',
    d3:
      discovery +
      '2026-03-10\t123456789\tIT\tSearch\t2\tPage view\tProduct page\n2026-03-10\t123456789\tIT\tSearch\t9\tPage view\tIn-app event',
    a:
      downloads +
      '2026-03-10\t123456789\tIT\tSearch\t0\tFirst-time Download\n2026-03-10\t123456789\tIT\tSearch\t12\tRedownload\n2026-03-10\t123456789\tIT\tSearch\t35\tManual update',
  };
  const ctx = {
    config: { id: ios.nativeId },
    sign: () => 'signed',
    days: {},
    imported: {},
    processing: {},
    cutoff: '2025-01-01',
    gets: 0,
  };
  ctx.fetchFn = async (path, init) => {
    const u = new URL(path);
    assert.equal(init.redirect, 'error');
    if (u.hostname === 'reports.s3.us-east-1.amazonaws.com') {
      assert.equal(init.headers.authorization, undefined);
      ctx.gets++;
      return new Response(gzipSync(files[u.pathname.slice(1)]));
    }
    assert.equal(init.headers.authorization, 'Bearer signed');
    const page = (data, next) => Response.json({ data, links: { next } });
    const entry = (id, attributes) => ({ id, attributes });
    const id = u.pathname.split('/')[3];
    if (u.pathname.endsWith('/analyticsReportRequests'))
      return page([entry('ongoing', { accessType: 'ONGOING' })]);
    if (u.pathname.endsWith('/reports')) {
      if (u.search)
        return page([
          entry('D', { name: 'App Store Discovery and Engagement Standard' }),
        ]);
      return page(
        [
          entry('A', { name: 'App Store Downloads Standard' }),
          entry('x', { name: 'App Store Downloads Detailed' }),
        ],
        u.href + '?cursor=more',
      );
    }
    if (u.pathname.endsWith('/instances')) {
      assert.equal(u.searchParams.get('filter[granularity]'), 'DAILY');
      return page(
        (id === 'D' ? ['old', 'new'] : ['a']).map((s, i) =>
          entry(s, {
            processingDate: i ? '2026-03-13' : '2026-03-12',
            granularity: 'DAILY',
          }),
        ),
      );
    }
    assert.match(u.pathname, /\/segments$/);
    return page(
      (id === 'old' ? ['d1'] : id === 'new' ? ['d2', 'd3'] : ['a']).map((s) =>
        entry(s, { url: 'https://reports.s3.us-east-1.amazonaws.com/' + s }),
      ),
    );
  };
  return ctx;
}
test('Apple reads all pages and segments, replaces corrected dates, excludes events and updates, preserves a measured zero', async () => {
  const ctx = appleFixture();
  assert.equal(await apple(ctx), null);
  assert.equal(ctx.gets, 4);
  await apple(ctx);
  assert.equal(ctx.gets, 4);
  const data = {
    days: ctx.days,
    processing: ctx.processing,
    lastSuccess: instant.toISOString(),
  };
  const status = describe(ios, data, instant);
  assert.equal(status.completeThrough, '2026-03-10');
  assert.equal(status.state, 'delayed');
  const current = buildReport(status, data, { days: 1, market: 'IT' }).rows[0]
    .current;
  assert.deepEqual(current, {
    impressions: 18,
    views: 6,
    firstDownloads: 0,
    redownloads: 12,
  });
  assert.equal(ctx.days.discovery['2026-03-11'].rows[0].impressions, 23);
  assert.throws(() =>
    appleRows(
      {},
      Buffer.from(downloads + '2026-03-10\t123\tIT\tSearch\t26\tRedownload'),
      ios.nativeId,
      'downloads',
    ),
  );
});
test('refuse foreign Apple pagination destinations and never expose an error body', async () => {
  const ctx = appleFixture();
  ctx.fetchFn = async (url) => {
    assert.equal(url.host, 'api.appstoreconnect.apple.com');
    return Response.json({
      data: [],
      links: { next: 'https://example.invalid/anything' },
    });
  };
  await assert.rejects(apple(ctx), { state: 'invalid_export' });
  ctx.fetchFn = async () => new Response('private', { status: 403 });
  await assert.rejects(apple(ctx), {
    state: 'denied',
    message: 'Store report unavailable',
  });
  ctx.fetchFn = async () => Response.json({ data: [] });
  await assert.rejects(apple(ctx), { state: 'needs_request' });
});
test('Google CSV supports escaped text, UTF16, distinct country and source cuts, zeros and invalid app/months', async () => {
  const byCountry =
    header +
    '2026-03-09,org.example.app,IT,0,0,0\n2026-03-08,org.example.app,IT,20,3,0.15';
  const byTraffic =
    'Date,Package name,Traffic source,Search term,UTM source,UTM campaign,Store listing visitors,Store listing acquisitions,Store listing conversion rate\r\n2026-03-09,org.example.app,Google Play search,"a, ""quoted""\nterm",,,3,2,0.6667\r\n';
  const ctx = {
    date: '2026-03-16',
    cutoff: '2026-03-01',
    token: 'fake',
    config: { bucket: 'pubsite_prod_rev_1234', id: android.nativeId },
    days: {},
    fetchFn: async (url, options) => {
      assert.match(url, /storage\.googleapis\.com.*stats%2Fstore_performance/);
      assert.equal(options.headers.authorization, 'Bearer fake');
      return new Response(
        Buffer.from(
          '\ufeff' + (url.includes('country') ? byCountry : byTraffic),
          'utf16le',
        ),
      );
    },
  };
  await play(ctx);
  const data = { days: ctx.days, lastSuccess: instant.toISOString() };
  const status = describe(android, data, instant);
  assert.equal(status.state, 'ready');
  const report = buildReport(status, data, { market: 'IT', days: 1 });
  assert.equal(report.metrics[0].current, 0);
  assert.equal(report.metrics[0].delta, -20);
  assert.equal(report.metrics[2].current, null);
  assert.equal(report.metrics[2].state, 'zero_denominator');
  assert.throws(
    () => buildReport(status, data, { group: 'source', market: 'IT' }),
    /mercati/,
  );
  const traffic = buildReport(status, data, { group: 'term', days: 1 });
  assert.equal(traffic.rows[0].key, 'a, "quoted"\nterm');
  assert.equal(traffic.metrics[2].current, 2 / 3);
  assert.throws(() =>
    playRows({}, Buffer.from(byCountry), 'org.foreign', 'country', '202603'),
  );
  assert.throws(() =>
    playRows({}, Buffer.from(byCountry), android.nativeId, 'country', '202604'),
  );
  assert.throws(() =>
    playRows(
      {},
      Buffer.from(byCountry.replace(',20,', ',xx,')),
      android.nativeId,
      'country',
      '202603',
    ),
  );
  assert.throws(() =>
    playRows(
      {},
      Buffer.from(byCountry + '"'),
      android.nativeId,
      'country',
      '202603',
    ),
  );
});
test('a missing monthly object never promotes cached, provisional Play data to final', async () => {
  const ctx = {
    date: '2026-03-01',
    cutoff: '2026-02-01',
    config: { bucket: 'pubsite_prod_1234', id: android.nativeId },
    days: {},
    fetchFn: async (url) =>
      new Response(
        header +
          (url.includes('_202602_') ? '2026-02-28' : '2026-03-01') +
          ',org.example.app,IT,10,1,0.1',
      ),
  };
  await play({
    ...ctx,
    fetchFn: (url) =>
      url.includes('_country.')
        ? ctx.fetchFn(url)
        : new Response('', { status: 404 }),
  });
  await play({
    ...ctx,
    date: '2026-03-16',
    fetchFn: (url) =>
      url.includes('_202603_country.')
        ? ctx.fetchFn(url)
        : new Response('', { status: 404 }),
  });
  const data = { days: ctx.days, lastSuccess: instant.toISOString() };
  const status = describe(android, data, instant);
  const report = buildReport(status, data, { days: 1, endDate: '2026-03-01' });
  assert.equal(report.coverage.current.country.final, true);
  assert.equal(report.coverage.previous.country.final, false);
  assert.equal(report.metrics[0].delta, null);
});

test('midnight and DST use native dates, absent and incomplete periods have no delta', () => {
  const t = new Date('2026-03-09T06:59:59Z');
  assert.equal(today(t, android.timeZone), '2026-03-08');
  assert.equal(today(new Date(+t + 1000), android.timeZone), '2026-03-09');
  assert.equal(today(t, ios.timeZone), '2026-03-09');
  const days = {
    country: {
      '2026-03-09': { rows: [{ market: 'IT', visitors: 5, acquisitions: 3 }] },
      '2026-03-10': { rows: [{ market: 'IT', visitors: 3, acquisitions: 1 }] },
    },
  };
  const data = { days, lastSuccess: instant.toISOString() };
  const status = describe(android, data, instant);
  assert.equal(status.completeThrough, '2026-03-09');
  const report = buildReport(status, data, { days: 1, endDate: '2026-03-10' });
  assert.equal(report.metrics[0].state, 'provisional');
  assert.equal(report.metrics[0].delta, null);
  const later = describe(
    android,
    { ...data, error: 'unavailable' },
    new Date(+instant + 86400000),
  );
  assert.equal(later.completeThrough, '2026-03-09');
  assert.equal(later.state, 'unavailable');
  assert.equal(
    buildReport(later, data, { days: 1, endDate: '2026-03-10' }).metrics[0]
      .delta,
    null,
  );
  assert.equal(
    buildReport(status, data, { days: 1, market: 'DE' }).metrics[1].current,
    null,
  );
  assert.equal(shift('2024-03-01', -1), '2024-02-29');
  assert.throws(() => buildReport(status, data, { endDate: '2026-02-29' }));
});

test('privacy masks, daily zero denominators and missing pages are distinct', () => {
  const source = { ...android };
  const make = (v, a) => ({
    rows: [{ market: 'IT', visitors: v, acquisitions: a }],
  });
  const days = {
    country: {
      '2026-03-09': make(0, 0),
      '2026-03-08': make(12, 3),
      '2026-03-07': make(20, 1),
      '2026-03-06': make(10, 2),
    },
  };
  const data = { days, lastSuccess: instant.toISOString() };
  const status = describe(source, data, instant);
  const run = () => buildReport(status, data, { days: 2 });
  assert.equal(run().metrics[2].current, 0.25);
  assert.equal(run().metrics[2].delta, 0.25 - 0.1);
  const rows = {};
  playRows(
    rows,
    Buffer.from(header + '2026-03-08,org.example.app,IT,12,<5,0'),
    'org.example.app',
    'country',
    '202603',
  );
  days.country['2026-03-08'].rows = [...rows['2026-03-08'].values()];
  assert.equal(run().metrics[2].state, 'suppressed');
  assert.equal(run().metrics[1].current, null);
  assert.equal(run().metrics[1].delta, null);
  delete days.country['2026-03-08'];
  assert.equal(run().coverage.current.country.final, false);
  assert.equal(run().metrics[0].state, 'partial');
});
test('scheduled refresh skips fresh sources, retries after a failure, and never ingests unbound apps', async (t) => {
  const fs = require('node:fs/promises');
  const { join } = require('node:path');
  const { tmpdir } = require('node:os');
  const { createStores } = require('./stores.cjs');
  const dep = require('node:fs').existsSync('/app/package.json')
    ? require('node:module').createRequire('/app/package.json')
    : require;
  const tmp = await fs.mkdtemp(join(tmpdir(), 'store-schedule-'));
  const old = process.env.BRAND_HUB_STORES_FILE;
  const file = join(tmp, 'config.json');
  process.env.BRAND_HUB_STORES_FILE = file;
  t.after(async () => {
    if (old === undefined) delete process.env.BRAND_HUB_STORES_FILE;
    else process.env.BRAND_HUB_STORES_FILE = old;
    await fs.rm(tmp, { recursive: true, force: true });
  });
  const brandId = '11111111-2222-4333-a444-555555555555';
  const binding = {
    workspace: 'one',
    play: {
      bucket: 'pubsite_prod_rev_123456',
      key: 'test.json',
    },
  };
  await fs.writeFile(file, JSON.stringify([binding]));
  const items = new Map();
  let calls = 0,
    now = instant;
  const store = {
    async list(org, kind) {
      assert.equal(kind, 'store-project');
      return org === 'one'
        ? [
            {
              id: 'sample',
              version: 1,
              data: {
                brandId,
                project: { name: 'Sample', playId: android.nativeId },
              },
            },
          ]
        : [];
    },
    async get(org, id) {
      if (id === brandId) return { id };
      if (items.has(id)) return items.get(id);
      throw Object.assign(Error(), { status: 404 });
    },
    async create(org, id, kind, data) {
      items.set(id, { data, version: 1 });
      return true;
    },
    async save(org, id, kind, data, version) {
      assert.equal(items.get(id).version, version);
      items.set(id, { data, version: version + 1 });
    },
  };
  const db = {
    $transaction: (cb) =>
      cb({ $queryRawUnsafe: async () => [{ id: brandId }] }),
  };
  const api = createStores({
    store,
    db,
    dep,
    clock: () => now,
    fetchReports: async () => {
      if (++calls === 1) throw Error('private');
      return {
        days: {
          country: {
            '2026-03-09': {
              rows: [{ market: 'IT', visitors: 1, acquisitions: 0 }],
            },
          },
        },
      };
    },
  });
  await api.refresh();
  await api.refresh();
  assert.equal(calls, 1);
  assert.equal(
    (await api.apps('one', { brandId })).apps[0].sources[0].state,
    'error',
  );
  now = new Date(+instant + 6 * 3600000);
  await api.refresh();
  assert.equal(calls, 2);
  assert.equal(
    (await api.apps('one', { brandId })).apps[0].sources[0].state,
    'ready',
  );
  now = new Date(+now + 3600000);
  await api.refresh();
  assert.equal(calls, 2);
  assert.equal((await api.apps('other', { brandId })).state, 'disconnected');
  await fs.writeFile(
    file,
    JSON.stringify([binding, { ...binding, workspace: 'two' }]),
  );
  await assert.rejects(api.apps('one', { brandId }), /Configurazione/);
  await fs.writeFile(file, '[]');
  await api.refresh();
  assert.equal(calls, 2);
  assert.equal((await api.apps('one', { brandId })).state, 'disconnected');
});

test('late Apple reports use the last processing date and retry only an empty instance', async () => {
  const ctx = appleFixture();
  const original = ctx.fetchFn;
  let ready = false;
  ctx.fetchFn = async (path, init) => {
    const u = new URL(path);
    if (u.pathname.endsWith('/late/segments')) {
      return Response.json({
        data: ready
          ? [
              {
                attributes: {
                  url: 'https://reports.s3.us-east-1.amazonaws.com/d2',
                },
              },
            ]
          : [],
      });
    }
    const res = await original(path, init);
    if (!u.pathname.endsWith('/D/instances')) return res;
    const page = await res.json();
    page.data.push({
      id: 'late',
      attributes: { processingDate: '2026-03-14', granularity: 'DAILY' },
    });
    return Response.json(page);
  };
  const report = () => {
    const data = {
      days: ctx.days,
      processing: ctx.processing,
      lastSuccess: instant.toISOString(),
    };
    return buildReport(describe(ios, data, instant), data, {
      days: 1,
      endDate: '2026-03-11',
      market: 'IT',
    });
  };
  assert.equal(await apple(ctx), 'partial');
  assert.equal(ctx.gets, 4);
  assert(!('late' in ctx.imported));
  assert.equal(report().available.discovery.completeThrough, '2026-03-10');
  assert.equal(report().coverage.current.discovery.final, false);
  assert.equal(report().metrics[0].delta, null);
  ready = true;
  assert.equal(await apple(ctx), null);
  assert.equal(ctx.gets, 5);
  assert.equal(report().coverage.current.discovery.final, true);
  assert.equal(report().metrics[0].delta, 5);
});

test('UK and GB filters match the Play export and zero visitors in the previous period are explicit', () => {
  const rows = {};
  playRows(
    rows,
    Buffer.from(
      header.replace('Country/region', 'Country / region') +
        '2026-03-09,org.example.app,UK,12,3,0.25\n2026-03-08,org.example.app,UK,0,0,0',
    ),
    android.nativeId,
    'country',
    '202603',
  );
  const data = {
    days: {
      country: Object.fromEntries(
        Object.entries(rows).map(([d, m]) => [d, { rows: [...m.values()] }]),
      ),
    },
    lastSuccess: instant.toISOString(),
  };
  const report = (market) =>
    buildReport(describe(android, data, instant), data, { market, days: 1 });
  assert.deepEqual(report('UK'), report('GB'));
  assert.equal(report('UK').applied.market, 'GB');
  assert.equal(report('UK').metrics[2].state, 'previous_zero_denominator');
  assert.equal(report('UK').metrics[2].current, 0.25);
  assert.equal(report('UK').metrics[2].delta, null);
});

test('Apple API authorization and quota failures while listing segments stop the import', async () => {
  for (const [status, state] of [
    [401, 'denied'],
    [403, 'denied'],
    [429, 'limited'],
  ]) {
    const ctx = appleFixture();
    const original = ctx.fetchFn;
    ctx.fetchFn = async (path, init) =>
      new URL(path).pathname.endsWith('/new/segments')
        ? new Response(null, { status })
        : original(path, init);
    await assert.rejects(apple(ctx), { state });
  }
});
test('one broken Apple segment leaves other instances available and cannot hold back unrelated recent dates', async () => {
  const ctx = appleFixture();
  const original = ctx.fetchFn;
  let segmentStatus,
    retries = 0;
  ctx.fetchFn = async (path, init) => {
    const u = new URL(path);
    if (u.pathname.endsWith('/D/instances')) {
      const page = await (await original(path, init)).json();
      page.data.push({
        id: 'recent',
        attributes: { processingDate: '2026-03-19', granularity: 'DAILY' },
      });
      return Response.json(page);
    }
    if (u.pathname.endsWith('/recent/segments'))
      return Response.json({
        data: [
          {
            attributes: {
              url: 'https://reports.s3.us-east-1.amazonaws.com/recent',
            },
          },
        ],
      });
    if (u.pathname === '/recent')
      return new Response(
        gzipSync(
          discovery +
            '2026-03-16\t123456789\tIT\tSearch\t45\tImpression\tNo page',
        ),
      );
    if (u.pathname === '/d3') {
      retries++;
      if (segmentStatus) return new Response(null, { status: segmentStatus });
    }
    return original(path, init);
  };
  for (segmentStatus of [403, 401, 429, 503]) {
    assert.equal(await apple(ctx), 'partial');
    assert.deepEqual(Object.keys(ctx.imported).sort(), ['a', 'old', 'recent']);
    assert.equal(ctx.days.discovery['2026-03-10'].rows[0].impressions, 10);
    assert(ctx.days.discovery['2026-03-11'].provisional);
  }
  const data = {
    days: ctx.days,
    processing: ctx.processing,
    lastSuccess: '2026-03-19T13:00:00Z',
  };
  const status = describe(ios, data, new Date(data.lastSuccess));
  assert.equal(status.available.discovery.completeThrough, '2026-03-16');
  assert.equal(
    buildReport(status, data, { days: 1, endDate: '2026-03-10' }).coverage
      .current.discovery.final,
    false,
  );
  segmentStatus = null;
  assert.equal(await apple(ctx), null);
  assert.equal(retries, 5);
  assert.equal(ctx.days.discovery['2026-03-10'].rows[0].impressions, 18);
  assert(!ctx.days.discovery['2026-03-11'].provisional);
});
test('a normal one-day Apple delivery lag does not relax the cutoff or raise a warning', () => {
  const day = { rows: [{ market: 'IT', source: 'Search', impressions: 2 }] };
  const data = {
    days: {
      discovery: { '2026-03-12': day, '2026-03-13': day },
      downloads: {
        '2026-03-13': {
          rows: [{ market: 'IT', source: 'Search', firstDownloads: 1 }],
        },
      },
    },
    processing: { discovery: '2026-03-15', downloads: '2026-03-15' },
    lastSuccess: instant.toISOString(),
  };
  const ready = describe(ios, data, instant);
  assert.equal(ready.state, 'ready');
  assert.equal(ready.completeThrough, '2026-03-12');
  const metric = buildReport(ready, data, { endDate: '2026-03-13', days: 1 })
    .metrics[0];
  assert.equal(metric.state, 'provisional');
  assert.equal(metric.delta, null);
  data.processing.discovery = '2026-03-12';
  assert.equal(describe(ios, data, instant).state, 'delayed');
});
