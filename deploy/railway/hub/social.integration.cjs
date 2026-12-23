const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createHistory, day } = require('./social-history.cjs');

module.exports = async function verify({
  db,
  org,
  call,
  cliAs,
  browser,
  growth,
  reader,
  brandId,
  channelId,
  otherBrand,
}) {
  assert.equal(process.env.BRAND_HUB_TEST_DB, 'disposable');
  const input = { brandId, channelId, days: 7, view: 'overview' };
  const overview = await call('brandAnalytics', input, growth.key);
  assert.equal(overview.metrics[0].value, 7);
  const path =
    '/analytics/' + channelId + '?brandId=' + brandId + '&days=7&view=';
  assert.deepEqual(await browser(path + 'overview'), overview);
  const stale = { ...input, channelVersion: overview.channelVersion - 1 };
  await assert.rejects(call('brandAnalytics', stale, growth.key), /409/);
  await browser(
    path + 'overview&channelVersion=' + stale.channelVersion,
    null,
    409,
  );
  await assert.rejects(
    call(
      'brandAnalytics',
      { ...input, view: 'recent', brandId: otherBrand },
      reader.key,
    ),
    /403/,
  );
  const published = new Date(Date.now() - day - 60000);
  const post = await db.post.create({
    data: {
      organizationId: org,
      integrationId: channelId,
      group: randomUUID(),
      content: 'Synthetic test',
      image: '[{"path":"/uploads/sample.mp4"}]',
      state: 'PUBLISHED',
      publishDate: published,
    },
  });
  let now = Date.now(),
    reads = 0;
  const store = require('./store.cjs').createStore(db);
  const collector = createHistory(
    db,
    store,
    {
      post: async (owner, id) => {
        assert.equal(id, post.id);
        reads++;
        return [{ label: 'Views', data: [{ total: reads === 1 ? 0 : 8 }] }];
      },
      channel: async () => [{ label: 'Subscribers', data: [{ total: 12 }] }],
    },
    () => now,
  );
  await collector.refresh();
  await collector.refresh();
  assert.equal(reads, 1);
  const recent = {
    ...input,
    view: 'recent',
    format: 'Video',
    channelVersion: overview.channelVersion,
  };
  const get = async () =>
    (await call('brandAnalytics', recent, growth.key)).publications[0];
  const result = await get();
  assert.equal(result.postId, post.id);
  assert.equal(result.preview, undefined);
  assert.equal(result.history[0].counters.Views, 0);
  assert.equal(result.history[1].state, 'pending');
  assert.equal(result.metrics[0].value, 42);
  assert.deepEqual(
    result.history,
    (await browser(path + 'recent&format=Video')).publications[0].history,
  );
  const cli = await cliAs(
    growth.key,
    'analytics',
    '--brand',
    brandId,
    '--channel',
    channelId,
    '--view',
    'recent',
    '--days',
    '7',
    '--format',
    'Video',
    '--channel-version',
    String(overview.channelVersion),
  );
  assert.deepEqual(cli[0].report.publications[0].history, result.history);
  assert.equal(
    (await call('brandAnalytics', input, growth.key)).audience[0].counters
      .Subscribers,
    12,
  );
  now += 6 * day;
  await collector.refresh();
  assert.equal(reads, 2);
  assert.equal((await get()).history[1].counters.Views, 8);
  assert.deepEqual(
    await collector.samples(org, otherBrand, channelId, [post.id]),
    [],
  );
  await db.post.delete({ where: { id: post.id } });
  await collector.refresh();
  assert.deepEqual(
    await collector.samples(org, brandId, channelId, [post.id]),
    [],
  );
  console.log('Social history, scoped MCP, CLI and dashboard parity passed');
};
