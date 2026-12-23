// Disposable PostgreSQL and the real CLI/MCP/browser transports, with only Google stubbed.
const assert = require('node:assert/strict');

async function testWeb({
  call,
  cli,
  cliAs,
  browser,
  hub,
  brandId,
  foreignId,
  reader,
  growth,
  writer,
  manager,
  dep,
}) {
  const name = 'brandSearchAnalytics';
  const site = await call('brandWebsiteList', { brandId }, reader.key);
  assert.equal(site.state, 'missing_website');
  const brand = await call(
    'brandUpdate',
    {
      brandId,
      version: site.brandVersion,
      changes: { website: 'www.example.org' },
    },
    writer.key
  );
  assert.equal(brand.data.website, 'https://www.example.org');
  assert.equal(
    (await cli('web', 'status', '--brand', brandId)).state,
    'disconnected'
  );
  const request = { brandId, version: 0, brandVersion: brand.version };
  const { url } = await browser('/web/start', request);
  const authURL = new URL(url);
  assert.equal(
    authURL.searchParams.get('scope'),
    'https://www.googleapis.com/auth/webmasters.readonly'
  );
  assert.equal(
    authURL.searchParams.get('redirect_uri'),
    process.env.FRONTEND_URL + '/integrations/social/youtube'
  );
  const state = authURL.searchParams.get('state');
  assert.match(state, /^hub_web_[a-f0-9]{64}$/);
  const callbackPath = hub + '/oauth/google/callback?state=';
  const social = await fetch(callbackPath + 'hub_' + 'a'.repeat(64), {
    redirect: 'manual',
  });
  assert.match(
    social.headers.get('location'),
    /connection=expired#connections/
  );
  const oauth = dep('googleapis').google.auth.OAuth2.prototype;
  const { getToken, request: original } = oauth;
  const property = 'sc-domain:example.org';
  try {
    oauth.getToken = async ({ code, codeVerifier }) => {
      assert.equal(code, 'code');
      assert.ok(codeVerifier);
      return {
        tokens: {
          refresh_token: 'private-refresh-token',
          access_token: 'access',
        },
      };
    };
    const searches = [];
    oauth.request = async (opts) => {
      if (!opts.data)
        return {
          data: {
            siteEntry: [
              property,
              'sc-domain:other.org',
              'https://www.example.org/',
            ].map((siteUrl) => ({ siteUrl, permissionLevel: 'siteOwner' })),
          },
        };
      assert.ok(
        opts.url.includes('sc-domain%3Aexample.org/searchAnalytics/query')
      );
      assert.equal(opts.data.type, 'web');
      searches.push(opts.data);
      const { dimensions, dataState, startDate } = opts.data;
      if (dataState === 'all')
        return { data: { metadata: { first_incomplete_date: '2026-03-01' } } };
      const current = startDate === '2026-02-01';
      const metric = {
        impressions: 10000,
        clicks: current ? 200 : 300,
        position: 5,
      };
      const rows = !dimensions
        ? [metric]
        : dimensions[0] === 'date'
        ? [{ ...metric, keys: [startDate] }]
        : Array.from({ length: 101 }, (_, i) => ({
            ...metric,
            keys: dimensions.map((d) =>
              d === 'query' ? 'topic ' + i : 'https://www.example.org/' + i
            ),
          }));
      return {
        data: {
          rows,
          responseAggregationType:
            dimensions?.includes('page') ||
            opts.data.dimensionFilterGroups?.[0].filters.some(
              (f) => f.dimension === 'page'
            )
              ? 'byPage'
              : 'byProperty',
        },
      };
    };
    const callback = () =>
      fetch(callbackPath + state + '&code=code', {
        redirect: 'manual',
      }).then((r) => r.headers.get('location'));
    assert.match(await callback(), /web=select/);
    assert.match(await callback(), /web=expired/);
    const props = await call('brandSearchProperties', { brandId }, manager.key);
    assert.deepEqual(props.properties, [property, 'https://www.example.org/']);
    assert.ok(!JSON.stringify(props).includes('private-refresh-token'));
    await assert.rejects(
      call('brandSearchProperties', { brandId }, writer.key)
    );
    const connect = { ...request, version: props.version, property };
    await assert.rejects(call('brandSearchConnect', connect, reader.key));
    await assert.rejects(
      call(
        'brandSearchConnect',
        { ...connect, property: 'sc-domain:other.org' },
        manager.key
      )
    );
    const connected = await call('brandSearchConnect', connect, manager.key);
    assert.equal(connected.state, 'connected');
    assert.deepEqual(
      await browser('/web/brandWebsiteList', { brandId }),
      connected
    );
    await assert.rejects(call('brandSearchConnect', connect, manager.key));
    const { version } = connected;
    const args = { brandId, version, group: 'queryPage' };
    await assert.rejects(
      call(name, { ...args, version: version - 1 }, reader.key)
    );
    await assert.rejects(
      call(name, { ...args, brandId: foreignId }, reader.key)
    );
    await assert.rejects(call(name, args, 'two'));
    await browser('/web/' + name, { ...args, version: version - 1 }, 409);
    const viaUI = await browser('/web/' + name, args);
    const result = await call(name, args, reader.key);
    const viaCLI = await cli(
      'web',
      'search',
      '--brand',
      brandId,
      '--group',
      'queryPage'
    );
    for (const key of [
      'reportId',
      'dates',
      'rows',
      'trend',
      'totals',
      'property',
      'coverage',
      'filters',
      'rowCount',
    ]) {
      assert.deepEqual(viaUI[key], result[key]);
      assert.deepEqual(viaCLI[key], result[key]);
    }
    assert.equal(result.totals.delta.ctrPoints, -1);
    assert.equal(result.rows.length, 100);
    const next = await call(
      name,
      { brandId, version, cursor: result.nextCursor },
      reader.key
    );
    assert.equal(next.rows.length, 1);
    assert.equal(next.nextCursor, null);
    assert.equal(
      (
        await call(
          name,
          { brandId, version, cursor: next.previousCursor },
          reader.key
        )
      ).rows.length,
      100
    );
    assert.match(
      (
        await call(
          name,
          { brandId, version, csv: true, cursor: result.nextCursor },
          reader.key
        )
      ).csv,
      /delta_ctr_pp/
    );
    const filtered = {
      ...args,
      query: { operator: 'contains', expression: 'topic' },
      page: { operator: 'contains', expression: 'example.org' },
    };
    const full = await browser('/web/' + name, filtered);
    const same = await call(name, filtered, reader.key);
    assert.deepEqual(full.totals, same.totals);
    assert.equal(same.totalAggregation, 'byPage');
    assert.equal(same.reportId, full.reportId);
    assert.notEqual(same.reportId, result.reportId);
    const detail = {
      ...filtered,
      ...full.dates.current,
      reportId: full.reportId,
      group: 'page',
      sort: 'position',
    };
    searches.length = 0;
    const table = await call(name, detail, reader.key);
    const uiTable = await browser('/web/' + name, detail);
    const cliTable = await cliAs(
      reader.key,
      'web',
      'search',
      '--brand',
      brandId,
      '--version',
      String(version),
      '--report-id',
      full.reportId,
      '--from',
      detail.startDate,
      '--to',
      detail.endDate,
      '--group',
      'page',
      '--sort',
      'position',
      '--query',
      'topic',
      '--page',
      'example.org'
    );
    for (const key of [
      'reportId',
      'dates',
      'property',
      'filters',
      'rows',
      'group',
      'sort',
      'rowAggregation',
      'coverage',
    ]) {
      assert.deepEqual(uiTable[key], table[key]);
      assert.deepEqual(cliTable[key], table[key]);
    }
    assert.equal(table.reportId, full.reportId);
    assert.equal(table.rowAggregation, 'byPage');
    assert.equal(table.totals, undefined);
    assert.equal(table.trend, undefined);
    const tail = await call(
      name,
      { brandId, version, cursor: table.nextCursor },
      reader.key
    );
    assert.equal(tail.offset, 100);
    assert.equal(tail.reportId, table.reportId);
    assert.equal(tail.trend, undefined);
    await assert.rejects(
      call(name, { ...detail, brandId: foreignId }, reader.key)
    );
    await assert.rejects(
      call(name, { ...detail, version: version - 1 }, reader.key)
    );
    await assert.rejects(call(name, { ...detail, country: 'ITA' }, reader.key));
    await browser(
      '/web/' + name,
      { ...detail, reportId: result.reportId },
      409
    );
    assert.equal(searches.length, 6);
    for (const q of searches) {
      assert.deepEqual(q.dimensions, ['page']);
      assert.deepEqual(q.dimensionFilterGroups[0].filters, full.filters);
    }
    const archive = await call(
      name,
      { brandId, version, saved: true },
      reader.key
    );
    assert.deepEqual(archive.totals, result.totals);
    assert.equal(archive.rows.length, 0);
    const afterChange =
      await require('./insights.integration.cjs').testInsights({
        call,
        cli,
        cliAs,
        browser,
        reader,
        growth,
        writer,
        manager,
        foreignId,
        oauth,
        callbackPath,
        brandId,
        brandVersion: brand.version,
        version,
      });
    const changed = await call(
      'brandUpdate',
      {
        brandId,
        version: brand.version,
        changes: { website: 'https://another.example.net' },
      },
      writer.key
    );
    assert.equal(
      (await call('brandWebsiteList', { brandId }, reader.key)).state,
      'website_changed'
    );
    await assert.rejects(
      call(name, { brandId, version, saved: true }, reader.key)
    );
    await assert.rejects(
      call(name, { brandId, version, cursor: result.nextCursor }, reader.key)
    );
    await browser(
      '/web/brandSearchConnect',
      { ...connect, version, property: null },
      409
    );
    await afterChange(changed);
    const off = await browser('/web/brandSearchConnect', {
      ...connect,
      brandVersion: changed.version,
      version,
      property: null,
    });
    assert.equal(off.state, 'disconnected');
    await assert.rejects(
      call(name, { brandId, version, cursor: result.nextCursor }, reader.key)
    );
    await assert.rejects(
      call(name, { brandId, version: off.version }, reader.key)
    );
    console.log(
      'Search Console OAuth, read-only MCP, CLI, UI, cursor, permissions and revisions OK'
    );
  } finally {
    oauth.getToken = getToken;
    oauth.request = original;
  }
}
module.exports = { testWeb };
