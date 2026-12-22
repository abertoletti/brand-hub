// Called only by test-image.sh, through the real HTTP and MCP transports.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { shift, today } = require('./store-data.cjs');
const { gzipSync } = require('node:zlib');
const { generateKeyPairSync } = require('node:crypto');

function appleResponse(url, init, endDate) {
  const entry = (id, attributes) => ({ id, attributes });
  const list = (...data) => Response.json({ data });
  if (url.hostname === 'fixture.s3.amazonaws.com') {
    assert(!init.headers.authorization);
    const type = url.pathname.slice(1);
    const header =
      'Date\tApp Apple Identifier\tTerritory\tSource Type\tCounts\t';
    const suffix = type === 'views' ? 'Event\tPage Type' : 'Download Type';
    const rows = [header + suffix];
    for (let i = 0; i < 56; i++) {
      const event =
        type === 'views' ? 'Page view\tProduct page' : 'First-time Download';
      rows.push(
        [
          shift(endDate, -i),
          '123456789',
          'IT',
          'Search',
          String(i < 28 ? 15 : 10),
          event,
        ].join('\t'),
      );
    }
    return new Response(gzipSync(rows.join('\n')));
  }
  assert(init.headers.authorization.startsWith('Bearer '));
  if (url.pathname.endsWith('/reports'))
    return list(
      entry('views', { name: 'App Store Discovery and Engagement Standard' }),
      entry('downloads', { name: 'App Store Downloads Standard' }),
    );
  const type = url.pathname.split('/')[3];
  if (url.pathname.endsWith('/instances'))
    return list(entry(type, { processingDate: endDate, granularity: 'DAILY' }));
  assert(url.pathname.endsWith('/segments'));
  return list(entry(type, { url: 'https://fixture.s3.amazonaws.com/' + type }));
}

async function testStores({
  call,
  cliAs,
  browser,
  workspace,
  brandId,
  foreignId,
  reader,
  writer,
  manager,
  dep,
}) {
  assert.equal(process.env.BRAND_HUB_TEST_DB, 'disposable');
  const root = await fs.mkdtemp(join(tmpdir(), 'store-fixture-'));
  const env = process.env.BRAND_HUB_STORES_FILE;
  const file = join(root, 'config.json');
  const config = [
    {
      workspace,
      brandId,
      appId: 'example',
      market: 'IT',
      name: 'Sample',
      play: {
        id: 'org.example.app',
        bucket: 'pubsite_prod_rev_12345',
        key: 'service.json',
      },
      apple: {
        id: '123456789',
        issuerId: '12345678-2222-4333-a444-555555555555',
        keyId: 'EXAMPLE123',
        key: 'key.p8',
        requests: ['ongoing'],
      },
    },
  ];
  const auth = dep('google-auth-library').JWT.prototype;
  const original = global.fetch,
    token = auth.getAccessToken;
  try {
    await fs.writeFile(file, JSON.stringify(config));
    await fs.writeFile(
      join(root, 'service.json'),
      JSON.stringify({
        type: 'service_account',
        private_key: 'fixture-secret',
        client_email: 'test@example.invalid',
      }),
    );
    process.env.BRAND_HUB_STORES_FILE = file;
    const endDate = shift(today(new Date(), 'America/Los_Angeles'), -7);
    let unavailable = false;
    auth.getAccessToken = async function () {
      assert.deepEqual(this.scopes, [
        'https://www.googleapis.com/auth/devstorage.read_only',
      ]);
      return { token: 'test-only' };
    };
    global.fetch = async (url, init) => {
      const u = new URL(url);
      if (
        ['api.appstoreconnect.apple.com', 'fixture.s3.amazonaws.com'].includes(
          u.hostname,
        )
      )
        return appleResponse(u, init, endDate);
      if (u.hostname !== 'storage.googleapis.com') return original(url, init);
      assert.equal(init.headers.authorization, 'Bearer test-only');
      if (unavailable) return new Response('fixture-secret', { status: 403 });
      const match = decodeURIComponent(u.pathname).match(
        /store_performance_org\.example\.app_(\d{6})_country\.csv$/,
      );
      if (!match) return new Response('', { status: 404 });
      const csv = [
        'Date,Package name,Country,Store listing visitors,Store listing acquisitions,Store listing conversion rate',
      ];
      for (let n = 0; n < 56; n++) {
        const d = shift(endDate, -n);
        if (d.replaceAll('-', '').slice(0, 6) === match[1])
          csv.push(
            [
              d,
              'org.example.app',
              'IT',
              n % 2 ? 100 : 10,
              n >= 28 ? 1 : 2,
              0,
            ].join(','),
          );
      }
      return new Response(Buffer.from('\ufeff' + csv.join('\r\n'), 'utf16le'));
    };
    const catalog = async () => call('brandStoreApps', { brandId }, reader.key);
    const listed = await catalog();
    assert.deepEqual(
      listed,
      await browser('/stores/brandStoreApps', { brandId }),
    );
    assert.deepEqual(
      listed,
      await cliAs(reader.key, 'stores', 'apps', '--brand', brandId),
    );
    assert(!JSON.stringify(listed).includes('service.json'));
    assert.equal(
      (await call('brandStoreApps', { brandId: foreignId }, manager.key)).state,
      'disconnected',
    );
    await assert.rejects(
      call('brandStoreApps', { brandId: foreignId }, reader.key),
      /403/,
    );
    await assert.rejects(call('brandStoreApps', { brandId }, 'two'), /404/);
    const [apple, play] = listed.apps[0].sources;
    const scope = { brandId, sourceId: play.sourceId };
    const update = { ...scope, version: 0 };
    for (const key of [reader.key, writer.key])
      await assert.rejects(call('brandStoreSync', update, key));
    const sync = await call('brandStoreSync', update, manager.key);
    assert.equal(sync.state, 'ready');
    assert.equal(sync.completeThrough, endDate);
    await assert.rejects(call('brandStoreSync', update, manager.key), /409/);
    await browser('/stores/brandStoreReport', update, 409);
    await assert.rejects(call('brandStoreReport', update, reader.key), /409/);
    assert.deepEqual(sync, await call('brandStoreStatus', scope, reader.key));
    await browser(
      '/stores/brandStoreStatus',
      { ...scope, brandId: foreignId },
      404,
    );
    await assert.rejects(
      call('brandStoreStatus', { ...scope, brandId: foreignId }, manager.key),
      /404/,
    );
    const q = {
      ...scope,
      version: sync.version,
      market: 'IT',
      days: 28,
      endDate,
      limit: 10,
    };
    const report = await call('brandStoreReport', q, reader.key);
    assert.deepEqual(report, await browser('/stores/brandStoreReport', q));
    assert.deepEqual(
      report,
      await cliAs(
        reader.key,
        'stores',
        'report',
        '--brand',
        brandId,
        '--source',
        scope.sourceId,
        '--version',
        String(sync.version),
        '--market',
        'it',
        '--end',
        endDate,
        '--days',
        '28',
        '--limit',
        '10',
      ),
    );
    assert.equal(report.rows.length, 10);
    assert.equal(report.totalRows, 28);
    assert.equal(report.nextOffset, 10);
    const next = await call(
      'brandStoreReport',
      { ...q, offset: 10 },
      reader.key,
    );
    assert.notEqual(report.rows[0].key, next.rows[0].key);
    assert.deepEqual(report.metrics, next.metrics);
    const rate = report.metrics.find((m) => m.key === 'conversion');
    assert.equal(rate.current, 56 / 1540);
    assert.equal(rate.previous, 28 / 1540);
    assert.equal(rate.delta, rate.current - rate.previous);
    unavailable = true;
    const failure = await browser('/stores/brandStoreSync', {
      ...scope,
      version: sync.version,
    });
    assert.equal(failure.state, 'denied');
    assert.equal(failure.lastSuccess, sync.lastSuccess);
    assert(!JSON.stringify(failure).includes('fixture-secret'));
    assert.deepEqual(
      (
        await call(
          'brandStoreReport',
          { ...q, version: failure.version },
          reader.key,
        )
      ).metrics,
      report.metrics,
    );
    const missing = await call(
      'brandStoreSync',
      { brandId, sourceId: apple.sourceId, version: 0 },
      manager.key,
    );
    assert.equal(missing.state, 'configuration');
    assert.equal(missing.lastSuccess, null);
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    await fs.writeFile(
      join(root, 'key.p8'),
      privateKey.export({ format: 'pem', type: 'pkcs8' }),
      { mode: 0o600 },
    );
    const appleStatus = await cliAs(
      manager.key,
      'stores',
      'sync',
      '--brand',
      brandId,
      '--source',
      apple.sourceId,
      '--version',
      String(missing.version),
      '--confirm',
    );
    assert.equal(appleStatus.completeThrough, endDate);
    const appleQuery = {
      ...q,
      sourceId: apple.sourceId,
      version: appleStatus.version,
    };
    const ios = await call('brandStoreReport', appleQuery, reader.key);
    assert.deepEqual(
      ios,
      await browser('/stores/brandStoreReport', appleQuery),
    );
    assert.deepEqual(
      ios,
      await cliAs(
        reader.key,
        'stores',
        'report',
        '--brand',
        brandId,
        '--source',
        apple.sourceId,
        '--version',
        String(appleStatus.version),
        '--market',
        'IT',
        '--end',
        endDate,
        '--days',
        '28',
        '--limit',
        '10',
      ),
    );
    assert.equal(
      ios.metrics.find((m) => m.key === 'firstDownloads').delta,
      140,
    );
    assert.equal(
      ios.metrics.find((m) => m.key === 'impressions').current,
      null,
    );
    assert.equal((await catalog()).apps[0].sources[1].state, 'denied');
    await fs.writeFile(file, '[]');
    await assert.rejects(call('brandStoreStatus', scope, reader.key), /404/);
    console.log(
      'Store report parity, permissions, versions, pagination, rate and provider failure passed',
    );
  } finally {
    global.fetch = original;
    auth.getAccessToken = token;
    if (env === undefined) delete process.env.BRAND_HUB_STORES_FILE;
    else process.env.BRAND_HUB_STORES_FILE = env;
    await fs.rm(root, { recursive: true, force: true });
  }
}
module.exports = { testStores };
