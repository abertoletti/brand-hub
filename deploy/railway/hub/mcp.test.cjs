const test = require('node:test');
const assert = require('node:assert/strict');
const dep = require('./test-dependencies.cjs');
const { buildTools } = require('./mcp.cjs');
const { createStore } = require('./store.cjs');

test('Brand Folio tools load without network or database and fail closed', async () => {
  const tools = buildTools({}, () => undefined, dep);
  assert.equal(Object.keys(tools).length, 15);
  for (const tool of Object.values(tools)) {
    assert.equal(tool.mcp.annotations.openWorldHint, false);
  }
  await assert.rejects(
    tools.brandList.execute({}),
    /Workspace non autenticato/
  );
});

test('only explicit identity fields can be changed through brandUpdate', async () => {
  let args;
  const tools = buildTools(
    {
      updateBrand: (...values) => {
        args = values;
        return { version: 2 };
      },
    },
    () => ({ id: 'org' }),
    dep
  );
  const brandId = require('node:crypto').randomUUID();
  const valid = { brandId, version: 1, changes: { tone: 'friendly' } };
  await tools.brandUpdate.execute(valid);
  assert.deepEqual(args, ['org', brandId, 1, valid.changes]);
  for (const changes of [
    {},
    { channelIds: ['a'] },
    { name: '' },
    { color: 'red' },
    { logoId: 'bogus' },
  ]) {
    assert.equal(
      tools.brandUpdate.inputSchema.safeParse({ ...valid, changes }).success,
      false
    );
  }
});
test('new brand cannot claim arbitrary channels or assets', async () => {
  const db = {
    $executeRawUnsafe: async () => 1,
    $queryRawUnsafe: async () => [],
    $transaction: (run) => run(db),
  };
  const store = createStore(db);
  const result = await store.createBrand('org', {
    name: 'Test',
    logoId: require('node:crypto').randomUUID(),
    channelIds: ['secret'],
  });
  assert.equal(result.data.logoId, '');
  assert.deepEqual(result.data.channelIds, []);
});

test('only successful preview tools send native MCP images instead of JSON text', () => {
  const { toolResult } = require('./transport.cjs');
  const content = [{ type: 'image', data: 'cG5n', mimeType: 'image/png' }];
  const output = { content, structuredContent: { version: 3 } };
  const result = { content: [{ type: 'text', text: JSON.stringify(output) }], isError: false };
  for (const toolName of ['brandAssetPreview', 'brandProfileImage']) {
    assert.deepEqual(toolResult.transform({ toolName, output, result }), { ...output, isError: false });
    assert.equal(toolResult.transform({ toolName, result: { isError: true } }), undefined);
  }
  assert.equal(toolResult.transform({ toolName: 'brandGet', output, result }), undefined);
});
