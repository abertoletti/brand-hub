// Run only in a disposable production image and PostgreSQL instance (see README).
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const dep = require('node:module').createRequire('/app/package.json');
const {
  startMcp,
} = require('/app/apps/backend/dist/libraries/nestjs-libraries/src/chat/start.mcp.js');
const { mountHub } = require('./server.cjs');
async function test() {
  assert.equal(process.env.BRAND_HUB_TEST_DB, 'disposable');
  const db = new (dep('@prisma/client').PrismaClient)();
  const app = dep('express')();
  const org = await db.organization.create({ data: { name: 'MCP fixture' } });
  const other = await db.organization.create({
    data: { name: 'Other fixture' },
  });
  const channel = await db.integration.create({
    data: {
      organizationId: org.id,
      name: 'Test',
      providerIdentifier: 'youtube',
      type: 'social',
      token: 'hidden-fixture',
      internalId: randomUUID(),
    },
  });
  const services = {
    PrismaService: db,
    AuthMiddleware: {
      use(req, res, next) {
        req.org = { ...org, users: [{ disabled: false }] };
        req.user = { name: 'Fixture' };
        next();
      },
    },
    OrganizationService: {
      getOrgByApiKey: (key) =>
        key === 'one' ? org : key === 'two' ? other : null,
    },
    LoadToolsService: { loadTools: async () => ({}) },
  };
  const nest = { get: (cls) => services[cls.name], use: app.use.bind(app) };
  await startMcp(nest);
  await mountHub(nest);
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  let seq = 0;
  async function rpc(method, params, key = 'one') {
    const res = await fetch(
      'http://127.0.0.1:' + server.address().port + '/mcp',
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + key,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: ++seq, method, params }),
      }
    );
    if (key === 'invalid') return assert.equal(res.status, 401);
    const raw = await res.text();
    assert.equal(res.status, 200, raw.slice(0, 300));
    const reply = JSON.parse(raw.match(/^data: (.*)$/m)?.[1] || raw);
    if (reply.error) throw Error(reply.error.message);
    return reply.result;
  }
  async function call(name, args = {}, key) {
    const result = await rpc('tools/call', { name, arguments: args }, key);
    const text = result.content[0].text;
    if (result.isError) throw Error(text);
    const parsed = JSON.parse(text);
    return parsed.output ?? parsed;
  }
  await rpc('tools/list', {}, 'invalid');
  await rpc('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'fixture', version: '1' },
  });
  const { tools } = await rpc('tools/list', {});
  assert.equal(tools.filter((t) => t.name.startsWith('brand')).length, 15);
  assert.equal(
    tools.find((t) => t.name === 'brandList').annotations.readOnlyHint,
    true
  );
  const a = await call('brandCreate', { name: 'Test A', tone: 'informale' });
  const b = await call('brandCreate', { name: 'Test B' });
  const brandId = a.id;
  assert.equal((await call('brandList')).length, 2);
  assert.deepEqual(await call('brandList', {}, 'two'), []);
  await assert.rejects(call('brandGet', { brandId }, 'two'));
  const base64 = (
    await dep('sharp')({
      create: { width: 12, height: 13, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer()
  ).toString('base64');
  const upload = { brandId, name: 'Logo', role: 'logo', base64 };
  await assert.rejects(call('brandAssetUpload', { ...upload, base64: 'YWJj' }));
  const padded = (size) =>
    Buffer.concat([Buffer.from(base64, 'base64')], size).toString('base64');
  await assert.rejects(
    call('brandAssetUpload', { ...upload, base64: padded(3000001) })
  );
  const image = await call('brandAssetUpload', {
    ...upload,
    base64: padded(3000000),
  });
  assert.equal(image.data.width, 12);
  await call('brandAssetUpdate', {
    brandId,
    assetId: image.id,
    version: 1,
    changes: { role: 'cover', name: 'Cover' },
  });
  assert.equal(
    (await call('brandAssetList', { brandId, role: 'cover' }))[0].data.name,
    'Cover'
  );
  const edit = {
    brandId,
    version: 1,
    changes: { logoId: image.id, tagline: 'Hello' },
  };
  await assert.rejects(call('brandUpdate', { ...edit, brandId: b.id }));
  assert.equal((await call('brandUpdate', edit)).data.tone, 'informale');
  await assert.rejects(call('brandUpdate', edit));
  const preview = await rpc('tools/call', {
    name: 'brandAssetPreview',
    arguments: { brandId, assetId: image.id },
  });
  assert.equal(
    preview.content[0].type,
    'image',
    preview.content[0].text?.slice(0, 500)
  );
  assert.equal(preview.structuredContent.version, 2);
  for (const [kind, width] of [
    ['avatar', 800],
    ['banner', 2560],
  ]) {
    const art = await call('brandArtworkCreate', {
      brandId,
      version: 2,
      kind,
      name: kind,
    });
    assert.equal(art.data.width, width);
  }
  const draft = await call('brandContentCreate', {
    brandId,
    title: 'Draft',
    variants: { x: { title: 'X', text: 'Hi' } },
  });
  const contentId = draft.id;
  await call('brandContentUpdate', {
    brandId,
    contentId,
    version: 1,
    changes: { variants: { facebook: { title: 'F', text: 'Ciao' } } },
  });
  assert.equal(
    (await call('brandContentGet', { brandId, contentId })).data.variants.x
      .text,
    'Hi'
  );
  assert.equal((await call('brandContentList', { brandId }))[0].version, 2);
  const [ch] = await call('brandChannelList');
  assert.equal(ch.id, channel.id);
  assert.ok(!('token' in ch));
  const link = { channelId: ch.id, brandId, previousBrandId: null };
  await assert.rejects(call('brandChannelAssign', link, 'two'));
  const results = await Promise.allSettled([
    call('brandChannelAssign', link),
    call('brandChannelAssign', { ...link, brandId: b.id }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const previousBrandId = (await call('brandChannelList'))[0].brandId;
  const target = previousBrandId === brandId ? b.id : brandId;
  await call('brandChannelAssign', {
    ...link,
    previousBrandId,
    brandId: target,
  });
  assert.deepEqual(
    (await call('brandGet', { brandId: previousBrandId })).data.channelIds,
    []
  );
  await call('brandChannelAssign', {
    ...link,
    previousBrandId: target,
    brandId: null,
  });
  assert.equal((await call('brandChannelList'))[0].brandId, null);
  // Read agent writes via the web API, then verify web edits via MCP.
  const hub = 'http://127.0.0.1:' + server.address().port + '/hub/api';
  const state = await (await fetch(hub + '/state')).json();
  assert.equal(state.assets.length, 3);
  assert.equal(state.contents[0].id, contentId);
  const current = state.brands.find((row) => row.id === brandId);
  assert.equal(current.data.logoId, image.id);
  const updated = await fetch(hub + '/brands/' + brandId, {
    method: 'PUT',
    headers: {
      origin: process.env.FRONTEND_URL,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ ...current, data: { ...current.data, tone: 'formal' } }),
  });
  assert.equal(updated.status, 200);
  assert.equal((await call('brandGet', { brandId })).data.tone, 'formal');
  console.log('15 Brand Hub tools passed via HTTP MCP');
  server.close();
  await db.$disconnect();
}
test().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  }
);
