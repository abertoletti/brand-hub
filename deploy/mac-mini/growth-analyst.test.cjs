const test = require('node:test');
const assert = require('node:assert/strict');
const names = [
  'brandStatus',
  'brandList',
  'brandWebsiteList',
  'brandSearchAnalytics',
  'brandSeoGoalsList',
  'brandSeoGoalReport',
  'brandUrlInspection',
  'brandAnalyticsStatus',
  'brandAnalyticsReport',
];
const all = [
  ...names,
  'brandSeoGoalSave',
  'brandSeoGoalArchive',
  'brandAnalyticsConnect',
  'brandAnalyticsStreams',
  'brandPublish',
  'brandTrashPurge',
  'brandArchive',
  'brandContentList',
];
const brandId = '11111111-2222-4333-a444-555555555555';
function open(patch = {}) {
  return async () => ({
    status: {
      workspace: 'example',
      tools: all,
      brandIds: null,
      write: false,
      publish: false,
      ...patch,
    },
    service: {
      tools: async () =>
        all.map((name) => ({ name, annotations: { readOnlyHint: true } })),
      call: async (name, args) => {
        if (name === 'brandList')
          return [{ id: brandId, name: 'Example', channelIds: ['private'] }];
        if (args.version === 3) throw Error('409 stale Web version');
        return { brandId: args.brandId };
      },
    },
  });
}
test('Growth Analyst exposes only available Web reads across brands', async () => {
  const { handle } = await import('./growth-analyst.mjs');
  const list = () => handle({ method: 'tools/list' }, open());
  assert.deepEqual(
    (await list()).tools.map((t) => t.name),
    names
  );
  const call = (name, args, provider = open()) =>
    handle(
      { method: 'tools/call', params: { name, arguments: args } },
      provider
    );
  assert.deepEqual(
    JSON.parse((await call('brandStatus')).content[0].text).tools,
    names
  );
  assert.deepEqual(JSON.parse((await call('brandList')).content[0].text), [
    { id: brandId, name: 'Example' },
  ]);
  for (const name of names.slice(2))
    assert.deepEqual(
      JSON.parse((await call(name, { brandId, version: 4 })).content[0].text),
      { brandId }
    );
  for (const name of all.slice(names.length))
    assert(
      (await call(name, {}, () => assert.fail('Denied before connecting')))
        .isError
    );
  for (const patch of [
    { brandIds: [brandId] },
    { publish: true },
    { purge: true },
    { write: true },
  ])
    await assert.rejects(call('brandStatus', {}, open(patch)), /scope/);
  const stale = await call('brandAnalyticsReport', { brandId, version: 3 });
  assert(stale.isError);
  assert.match(stale.content[0].text, /409/);
  const prior = names.slice(0, 4);
  assert.deepEqual(
    (await handle({ method: 'tools/list' }, open({ tools: prior }))).tools.map(
      (t) => t.name
    ),
    prior
  );
  assert(
    (await call('brandAnalyticsStatus', { brandId }, open({ tools: prior })))
      .isError
  );
});
