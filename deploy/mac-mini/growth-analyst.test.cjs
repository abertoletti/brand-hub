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
  'brandStoreApps',
  'brandStoreStatus',
  'brandStoreReport',
];
const selections = ['brandSearchProperties', 'brandAnalyticsStreams'];
const writes = [
  'brandSeoGoalSave',
  'brandSeoGoalArchive',
  'brandSearchConnect',
  'brandAnalyticsConnect',
];
const read = [...names, 'brandContentList'];
const all = [
  ...names,
  ...selections,
  ...writes,
  'brandStoreProjects',
  'brandStoreAssign',
  'brandStoreSync',
  'brandUpdate',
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
      tools: patch.write ? all : read,
      brandIds: null,
      write: false,
      publish: false,
      ...patch,
    },
    service: {
      tools: async () =>
        all.map((name) => ({
          name,
          annotations: {
            readOnlyHint: !writes.includes(name),
            destructiveHint: writes.includes(name),
          },
        })),
      call: async (name, args) => {
        if (name === 'brandList')
          return [{ id: brandId, name: 'Example', channelIds: ['private'] }];
        if (args.version === 3) throw Error('409 stale Web version');
        return { ...args };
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
      { brandId, version: 4 }
    );
  for (const name of [...selections, ...writes])
    assert((await call(name, { brandId, version: 4 })).isError, name);
  for (const name of all.slice(
    names.length + selections.length + writes.length
  ))
    assert(
      (await call(name, {}, () => assert.fail('Denied before connecting')))
        .isError
    );
  for (const patch of [
    { brandIds: [brandId] },
    { publish: true },
    { purge: true },
    { write: true, publish: true },
    { write: true, purge: true },
    { write: undefined },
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
test('A write key adds SEO goals and Google associations only', async () => {
  const { handle } = await import('./growth-analyst.mjs');
  const writer = open({ write: true });
  const call = (name, args) =>
    handle({ method: 'tools/call', params: { name, arguments: args } }, writer);
  const expected = [...names, ...selections, ...writes];
  const { tools } = await handle({ method: 'tools/list' }, writer);
  assert.deepEqual(tools.map((t) => t.name).sort(), [...expected].sort());
  assert.deepEqual(
    JSON.parse((await call('brandStatus')).content[0].text).tools,
    expected
  );
  for (const name of [...selections, ...writes]) {
    const args = { brandId, version: 4, brandVersion: 2 };
    const result = await call(name, args);
    assert(!result.isError, name);
    assert.deepEqual(JSON.parse(result.content[0].text), args);
    assert((await call(name, { version: 4 })).isError, name);
  }
  // A first GA4 or Search Console association can start from version 0.
  for (const name of ['brandSearchConnect', 'brandAnalyticsConnect'])
    assert(!(await call(name, { brandId, version: 0 })).isError);
  for (const name of ['brandSeoGoalSave', 'brandSeoGoalArchive'])
    assert((await call(name, { brandId })).isError);
  const limited = open({ write: false, tools: all });
  for (const name of writes)
    assert(
      (
        await handle(
          {
            method: 'tools/call',
            params: { name, arguments: { brandId, version: 4 } },
          },
          limited
        )
      ).isError,
      name
    );
  const stale = await call('brandSeoGoalSave', { brandId, version: 3 });
  assert(stale.isError);
  assert.match(stale.content[0].text, /409 stale Web version.*Rileggi/);
  for (const name of ['brandUpdate', 'brandPublish', 'brandContentList'])
    assert((await call(name, { brandId })).isError, name);
});
