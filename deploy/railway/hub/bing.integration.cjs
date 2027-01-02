// Real endpoints, CLI, PostgreSQL and MCP. Only the external Microsoft services are simulated.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');

async function testBing({
  call,
  cliAs,
  browser,
  hub,
  brandId,
  foreignId,
  reader,
  growth,
  manager,
  createKey,
  db,
  dep,
}) {
  assert.equal(process.env.BRAND_HUB_TEST_DB, 'disposable');
  const readKey = await createKey({ permissions: { bing: 'read' } });
  const get = (name, args) => call('brandBing' + name, args, readKey.key);
  const manage = (name, args) => call('brandBing' + name, args, manager.key);
  const cli = (key, ...args) => cliAs(key, 'bing', ...args, '--brand', brandId);
  const local = await get('Status', { brandId, localOnly: true });
  assert.equal(local.state, 'disconnected');
  assert.ok(local.configured);
  await assert.rejects(call('brandBingStatus', { brandId }, reader.key));
  await assert.rejects(get('Status', { brandId: foreignId }));
  await assert.rejects(get('Sites', { brandId }));
  const siteUrl = new URL(local.website).origin + '/';
  const original = globalThis.fetch;
  let deny = false,
    refreshes = 0,
    requests = 0;
  const file = '/tmp/' + randomUUID() + '.csv';
  globalThis.fetch = async (url, options) => {
    const u = new URL(url);
    if (u.href === 'https://www.bing.com/webmasters/oauth/token') {
      const refresh = options.body.get('grant_type') === 'refresh_token';
      if (refresh) refreshes++;
      return Response.json({
        access_token: 'access-fixture',
        refresh_token: 'refresh-fixture',
        expires_in: refresh ? 3600 : 5,
        scope: 'webmaster.read',
      });
    }
    if (u.hostname !== 'ssl.bing.com') return original(url, options);
    assert.equal(options.headers.Authorization, 'Bearer access-fixture');
    assert.equal(options.redirect, 'error');
    assert(!u.href.includes('fixture'));
    requests++;
    if (deny)
      return Response.json(
        { error: 'invalid_grant', description: 'refresh-fixture' },
        { status: 403 }
      );
    const op = u.pathname.split('/').at(-1);
    if (op === 'GetUserSites')
      return Response.json({
        d: [
          { Url: 'https://unrelated.example.net/', IsVerified: true },
          {
            Url: siteUrl,
            IsVerified: true,
            VerificationCode: 'verify-fixture',
          },
          { Url: siteUrl + 'sub/', IsVerified: false },
        ],
      });
    assert.equal(u.searchParams.get('siteUrl'), siteUrl);
    if (op === 'GetRankAndTrafficStats')
      return Response.json({
        d: [
          { Date: '2025-01-02', Clicks: 5, Impressions: 20 },
          { Date: '2025-01-03', Clicks: 0, Impressions: 3 },
        ],
      });
    if (op === 'GetCrawlStats')
      return Response.json({
        d: [
          { Date: '2025-01-03', InIndex: 12, CrawledPages: 2, CrawlErrors: 0 },
        ],
      });
    if (op === 'GetQueryStats')
      return Response.json({
        d: Array.from({ length: 105 }, (_, i) => ({
          Date: '2025-01-03',
          Query: 'example ' + i,
          Clicks: 0,
          Impressions: 110 - i,
          AvgClickPosition: -1,
          AvgImpressionPosition: 3,
        })),
      });
    if (op === 'GetPageStats')
      return Response.json({
        d: [
          {
            Date: '2025-01-03',
            Query: siteUrl,
            Clicks: 1,
            Impressions: 16,
            AvgClickPosition: 2,
            AvgImpressionPosition: 3,
          },
        ],
      });
    if (op === 'GetUrlInfo')
      return Response.json({
        d: { Url: u.searchParams.get('url'), HttpStatus: 200, IsPage: true },
      });
    throw Error('Unexpected provider operation');
  };
  try {
    const begin = { brandId, version: 0, brandVersion: local.brandVersion };
    const auth = new URL((await browser('/web/bing-start', begin)).url);
    assert.equal(auth.searchParams.get('scope'), 'webmaster.read');
    assert.equal(
      auth.searchParams.get('redirect_uri'),
      process.env.FRONTEND_URL + '/hub/api/web/bing-callback'
    );
    const cb =
      hub +
      '/web/bing-callback?state=' +
      auth.searchParams.get('state') +
      '&code=code-fixture';
    const redirect = async () =>
      (await fetch(cb, { redirect: 'manual' })).headers.get('location');
    assert.equal(
      await redirect(),
      '/hub/?bing=select#' + brandId + '/overview'
    );
    assert.equal(await redirect(), '/hub/?bing=expired#brands');
    const choices = await cli(manager.key, 'sites');
    assert.equal(choices.source, 'pending');
    assert.deepEqual(choices.sites, [siteUrl]);
    assert(!JSON.stringify(choices).includes('fixture'));
    const select = {
      ...begin,
      version: choices.version,
      siteUrl,
      source: choices.source,
    };
    await assert.rejects(
      manage('Connect', { ...select, brandVersion: local.brandVersion + 1 }),
      /409/
    );
    await assert.rejects(
      manage('Connect', {
        ...select,
        siteUrl: 'https://unrelated.example.net/',
      })
    );
    await assert.rejects(get('Connect', select));
    const connected = await cli(
      manager.key,
      'connect',
      siteUrl,
      '--source',
      'pending',
      '--version',
      String(choices.version),
      '--brand-version',
      String(local.brandVersion)
    );
    assert.equal(connected.state, 'connected');
    assert.equal(refreshes, 1);
    await assert.rejects(manage('Connect', select), /409/);
    const { version } = connected,
      base = { brandId, version };
    assert.equal((await get('Status', { brandId })).verified, true);
    const daily = { ...base, group: 'daily', days: 2 };
    const first = await get('Report', daily);
    assert.equal(first.totals.current.clicks, 5);
    assert.equal(first.totals.current.impressions, 23);
    assert.equal(first.totals.current.ctr, 5 / 23);
    assert.equal(first.totals.previous, null);
    assert.equal(first.rows[1].current.clicks, 0);
    const count = requests;
    assert.deepEqual(await browser('/web/brandBingReport', daily), first);
    assert.deepEqual(
      await cli(growth.key, 'report', '--group', 'daily', '--days', '2'),
      first
    );
    assert.equal(requests, count);
    await assert.rejects(
      get('Report', { ...daily, version: version - 1 }),
      /409/
    );
    await assert.rejects(
      get('Report', {
        ...base,
        group: 'url',
        url: 'https://unrelated.example.net/',
      }),
      /403/
    );
    assert.equal(
      (await get('Report', { ...base, group: 'url', url: siteUrl })).rows[0]
        .httpStatus,
      200
    );
    const query = { ...base, group: 'query' };
    const q = await get('Report', query);
    assert.equal(q.rows[0].current.clickPosition, null);
    assert.equal(q.nextOffset, 100);
    const next = await get('Report', {
      ...query,
      reportId: q.reportId,
      offset: 100,
    });
    assert.equal(next.rows.length, 5);
    await assert.rejects(
      get('Report', { ...query, days: 2, reportId: q.reportId, offset: 100 }),
      /409/
    );
    assert.equal(
      (await get('Report', { ...base, group: 'page' })).rows[0].keys.page,
      siteUrl
    );
    await fs.writeFile(file, 'Page,Citations\n' + siteUrl + ',12\n');
    const upload = [
      'import',
      file,
      '--version',
      String(version),
      '--from',
      '2025-01-01',
      '--to',
      '2025-01-03',
      '--type',
      'ai',
      '--exported-on',
      '2025-01-04',
    ];
    await assert.rejects(cli(growth.key, ...upload), /403/);
    const preview = await cli(manager.key, ...upload);
    assert.equal(preview.saved, false);
    assert.deepEqual(preview.preview, [[siteUrl, '12']]);
    assert.equal(preview.exportedOn, '2025-01-04');
    assert.equal(preview.summary.top[0].citations, 12);
    const form = new FormData();
    for (const k of [
      'version',
      'type',
      'startDate',
      'endDate',
      'exportedOn',
      'sheet',
    ])
      form.append(k, String(preview[k]));
    form.append('file', new Blob([await fs.readFile(file)]), 'export.csv');
    const ui = await fetch(hub + '/web/bing-import/' + brandId, {
      method: 'POST',
      headers: { origin: process.env.FRONTEND_URL },
      body: form,
    });
    assert.equal(ui.status, 200);
    assert.deepEqual(await ui.json(), preview);
    assert.deepEqual((await get('Imports', base)).items, []);
    await assert.rejects(
      cli(manager.key, ...upload, '--confirm', '--digest', 'a'.repeat(64)),
      /409/
    );
    const save = () =>
      cli(manager.key, ...upload, '--confirm', '--digest', preview.digest);
    const item = await save();
    assert.equal((await save()).duplicate, true);
    assert.equal((await cli(growth.key, 'imports')).items.length, 1);
    const { importId, importVersion } = item,
      remove = { ...base, importId, importVersion, confirm: true };
    assert.deepEqual(
      (await get('Report', { ...base, group: 'import', importId })).rows,
      preview.preview
    );
    await assert.rejects(get('ImportRemove', remove));
    await assert.rejects(
      manage('ImportRemove', { ...remove, importVersion: importVersion + 1 }),
      /409/
    );
    assert.equal((await manage('ImportRemove', remove)).removed, true);
    assert.deepEqual((await get('Imports', base)).items, []);
    deny = true;
    await assert.rejects(
      get('Status', { brandId }),
      (e) => /403/.test(e.message) && !e.message.includes('fixture')
    );
    await assert.rejects(get('Report', { ...base, group: 'crawl' }), /403/);
    const saved = await cli(growth.key, 'report', '--saved', '--days', '2');
    assert.deepEqual(saved.totals, first.totals);
    const known = await cli(growth.key, 'status', '--local-only');
    assert.equal(
      known.snapshots.find((s) => s.group === 'crawl').error.status,
      403
    );
    assert(!JSON.stringify(known).includes('fixture'));
    // A renewed grant for the same site preserves history and immediately
    // retries a failed group instead of replaying the old access denial.
    deny = false;
    const renewal = new URL(
      (await browser('/web/bing-start', { ...begin, version })).url
    );
    const callback = await fetch(
      hub +
        '/web/bing-callback?state=' +
        renewal.searchParams.get('state') +
        '&code=new-fixture',
      { redirect: 'manual' }
    );
    assert.equal(callback.headers.get('referrer-policy'), 'no-referrer');
    const pending = await manage('Sites', { brandId });
    assert.equal(pending.source, 'pending');
    assert.equal(pending.state, 'connected');
    assert.ok((await get('Status', { brandId })).verified);
    const reconnected = await manage('Connect', {
      ...select,
      version: pending.version,
    });
    assert.equal(reconnected.siteId, connected.siteId);
    assert.equal(refreshes, 2);
    const renewed = { brandId, version: reconnected.version };
    assert.deepEqual(
      (await get('Report', { ...renewed, days: 2, saved: true })).totals,
      first.totals
    );
    const store = require('./store.cjs').createStore(
      db,
      dep('sharp'),
      '/uploads/.brand-hub'
    );
    const { bing } = require('./web.cjs').createWeb({ db, store, dep });
    await require('./bing.cjs').sweep(db, bing);
    const refreshed = await cli(growth.key, 'status', '--local-only');
    assert.equal(refreshed.snapshots.length, 4);
    assert.ok(
      refreshed.snapshots.every(
        (r) => r.connectionVersion === renewed.version && !r.error
      )
    );
    assert.equal(
      (await get('Report', { ...renewed, group: 'crawl', saved: true })).totals
        .current.inIndex,
      12
    );
    const disconnect = {
      ...renewed,
      brandVersion: local.brandVersion,
      siteUrl: null,
    };
    await assert.rejects(manage('Connect', disconnect));
    assert.equal(
      (await manage('Connect', { ...disconnect, confirm: true })).state,
      'disconnected'
    );
    await assert.rejects(get('Report', { ...daily, saved: true }), /409/);
    console.log(
      'Bing consent, token rotation, restricted MCP, UI, CLI, reports, imports and stale revisions OK'
    );
  } finally {
    globalThis.fetch = original;
    await fs.rm(file, { force: true });
  }
}
module.exports = { testBing };
