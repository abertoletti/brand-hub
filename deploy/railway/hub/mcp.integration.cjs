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
  // Mirror the production /api prefix so the downloadable client runs unchanged.
  app.use((req, res, next) => {
    if (req.url.startsWith('/api/'))
      req.url = req.originalUrl = req.url.slice(4);
    next();
  });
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
  const {
    IntegrationSchedulePostTool,
  } = require('/app/apps/backend/dist/libraries/nestjs-libraries/src/chat/tools/integration.schedule.post.js');
  const schedule = new IntegrationSchedulePostTool(
    {
      validatePosts: async () => [{ valid: true, errors: true }],
      createPost: async () => [{ postId: 'fixture', integration: channel.id }],
    },
    { getIntegrationById: async () => channel },
  ).run();
  const services = {
    PostsService: {
      checkPostAnalytics: async (owner, id) => [
        { label: id, data: [{ total: owner === org.id ? 42 : 0 }] },
      ],
    },
    MediaService: {
      saveFile: (organizationId, name, path, originalName) =>
        db.media.create({ data: { organizationId, name, path, originalName } }),
    },
    IntegrationService: {
      checkAnalytics: async () => [{ label: 'synthetic' }],
    },
    PrismaService: db,
    AuthMiddleware: {
      use(req, res, next) {
        req.org = { ...org, users: [{ disabled: false, role: 'SUPERADMIN' }] };
        req.user = { name: 'Fixture' };
        next();
      },
    },
    OrganizationService: {
      getOrgByApiKey: (key) =>
        key === 'one' ? org : key === 'two' ? other : null,
    },
    LoadToolsService: {
      loadTools: async (widget) =>
        widget ? {} : { integrationSchedulePostTool: schedule },
    },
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
      },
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
  assert.equal(tools.filter((t) => t.name.startsWith('brand')).length, 25);
  assert.equal(
    tools.find((t) => t.name === 'brandList').annotations.readOnlyHint,
    true,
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
    call('brandAssetUpload', { ...upload, base64: padded(3000001) }),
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
    'Cover',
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
    preview.content[0].text?.slice(0, 500),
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
    'Hi',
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
    [],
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
    body: JSON.stringify({
      ...current,
      data: { ...current.data, tone: 'formal' },
    }),
  });
  assert.equal(updated.status, 200);
  assert.equal((await call('brandGet', { brandId })).data.tone, 'formal');
  const createKey = async (options) => {
    const response = await fetch(hub + '/agents', {
      method: 'POST',
      headers: {
        origin: process.env.FRONTEND_URL,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name: 'QA', brandIds: [brandId], ...options }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  const reader = await createKey({});
  const writer = await createKey({ write: true });
  const publisher = await createKey({ publish: true });
  assert.equal((await call('brandStatus', {}, reader.key)).write, false);
  assert.deepEqual(
    (await call('brandList', {}, reader.key)).map((b) => b.id),
    [brandId],
  );
  await assert.rejects(call('brandGet', { brandId: b.id }, reader.key));
  await assert.rejects(
    call('brandContentCreate', { brandId, title: 'Denied' }, reader.key),
  );
  await assert.rejects(
    call('brandContentCreate', { brandId: b.id, title: 'Denied' }, writer.key),
  );
  await assert.rejects(call('brandChannelAssign', link, writer.key));
  await call('brandContentCreate', { brandId, title: 'Allowed' }, writer.key);
  await call('brandChannelAssign', link);
  const post = {
    integrationId: ch.id,
    isPremium: false,
    shortLink: false,
    type: 'draft',
    date: new Date().toISOString(),
    postsAndComments: [{ content: '<p>QA</p>', attachments: [] }],
    settings: [],
  };
  const publish = { brandId, confirm: true, post };
  await assert.rejects(call('brandPublish', publish, writer.key));
  await assert.rejects(
    call('brandPublish', { ...publish, brandId: b.id }, publisher.key),
  );
  assert.equal(
    (await call('brandPublish', publish, publisher.key))[0].postId,
    'fixture',
  );
  assert.equal(
    (
      await call(
        'brandAnalytics',
        { brandId, channelId: ch.id, days: 7 },
        reader.key,
      )
    )[0].label,
    'synthetic',
  );
  assert.equal(
    (
      await call(
        'brandCalendar',
        { brandId, from: '2026-01-01T00:00:00Z', to: '2027-01-01T00:00:00Z' },
        reader.key,
      )
    ).length,
    0,
  );
  assert.deepEqual(await call('brandMediaList', { brandId }, reader.key), []);
  const { promisify } = require('node:util');
  const exec = promisify(require('node:child_process').execFile);
  const cli = async (...args) => {
    const { stdout } = await exec(
      process.execPath,
      [__dirname + '/public/brandhub.mjs', ...args],
      {
        env: {
          ...process.env,
          BRANDHUB_API_KEY: writer.key,
          BRANDHUB_URL: new URL(hub).origin,
        },
      },
    );
    return JSON.parse(stdout);
  };
  assert.equal((await cli('status')).write, true);
  assert.equal((await cli('brands', 'list')).length, 1);
  assert.equal((await cli('brands', 'get', brandId)).id, brandId);
  assert.equal((await cli('calendar', '--brand', brandId)).length, 0);
  const pngFile = '/tmp/' + randomUUID() + '.png';
  await require('node:fs/promises').writeFile(
    pngFile,
    Buffer.from(base64, 'base64'),
  );
  assert.equal(
    (await cli('assets', 'upload', pngFile, '--brand', brandId))[0].data
      .brandId,
    brandId,
  );
  const [media] = await cli('media', 'upload', pngFile, '--brand', brandId);
  assert.equal(
    (await cli('media', 'list', '--brand', brandId))[0].id,
    media.id,
  );
  await require('node:fs/promises').unlink(pngFile);

  // Exercise the same endpoints used by the browser against the disposable DB.
  async function browser(path, body, status = 200) {
    const response = await fetch(
      hub + path,
      body
        ? {
            method: 'POST',
            headers: {
              origin: process.env.FRONTEND_URL,
              'content-type': 'application/json',
            },
            body: JSON.stringify(body),
          }
        : {},
    );
    const result = await response.json();
    assert.equal(
      response.status,
      status,
      `${path}: ${result.error || 'unexpected response'}`,
    );
    return result;
  }
  const orphan = await db.media.create({
    data: {
      organizationId: org.id,
      name: 'unassigned',
      path: '/uploads/example.png',
    },
  });
  const foreign = await db.media.create({
    data: {
      organizationId: other.id,
      name: 'other',
      path: '/uploads/other.png',
    },
  });
  assert.deepEqual(
    (await browser('/library?unassigned=1')).results.map((m) => m.id),
    [orphan.id],
  );
  await browser('/library/assign', { mediaId: foreign.id, brandId }, 404);
  await browser('/library/assign', { mediaId: orphan.id, brandId: b.id });
  await browser('/library/assign', { mediaId: orphan.id, brandId: b.id });
  await browser('/library/assign', { mediaId: orphan.id, brandId }, 409);
  assert.deepEqual(
    (await browser('/library?brands=' + brandId)).results.map((m) => m.id),
    [media.id],
  );
  assert.equal(
    (await browser(`/library?brands=${brandId},${b.id}`)).results.length,
    2,
  );
  await browser('/library?brands=' + randomUUID(), null, 409);
  const series = await browser('/series', {
    brandId,
    name: 'Weekly',
    cadence: 'Monday',
    paused: true,
  });
  const episode = { title: 'Episode', brandId, seriesId: series.id };
  await browser('/contents', { ...episode, brandId: b.id }, 400);
  const saved = await browser('/contents', episode);
  assert.equal(saved.data.seriesId, series.id);
  await browser(
    '/series',
    { id: series.id, brandId, version: 0, name: 'Stale' },
    409,
  );
  const meta = await browser('/state');
  assert.equal(meta.series.length, 1);
  assert.equal(meta.workspace, org.id);
  assert.equal(
    (await browser(`/analytics/${ch.id}?days=30`))[0].label,
    'synthetic',
  );
  await browser('/analytics/unknown?days=30', null, 404);
  const day = '2026-03-01T00:00:00Z';
  const otherChannel = await db.integration.create({
    data: {
      organizationId: org.id,
      name: 'Account B',
      providerIdentifier: 'x',
      type: 'social',
      token: 'fake',
      internalId: randomUUID(),
    },
  });
  await browser('/channels/assign', {
    channelId: otherChannel.id,
    brandId: b.id,
  });
  await browser(
    '/channels/assign',
    { channelId: otherChannel.id, brandId },
    409,
  );
  for (const integrationId of [ch.id, otherChannel.id]) {
    await db.post.create({
      data: {
        organizationId: org.id,
        integrationId,
        content: 'sample',
        publishDate: new Date(day),
        group: randomUUID(),
        intervalInDays: 7,
      },
    });
  }
  const source = '/composer?brand=' + brandId;
  const seed = await browser(source + '&draft=' + saved.id);
  assert.equal(seed.draft.id, saved.id);
  assert.ok(seed.channelIds.includes(ch.id));
  assert.ok(!seed.channelIds.includes(otherChannel.id));
  await browser('/composer?brand=' + b.id + '&draft=' + saved.id, null, 404);
  await browser(source + '&draft=' + saved.id + '&post=invalid', null, 400);
  const ownPost = await db.post.findFirstOrThrow({
    where: { integrationId: ch.id, content: 'sample' },
  });
  const foreignPost = await db.post.findFirstOrThrow({
    where: { integrationId: otherChannel.id },
  });
  assert.equal(
    (await browser(source + '&post=' + ownPost.id)).post.group,
    ownPost.group,
  );
  await browser(source + '&post=' + foreignPost.id, null, 404);
  await browser('/composer?brand=unassigned&post=' + ownPost.id, null, 404);
  const relation = {
    brand: brandId,
    draft: saved.id,
    version: saved.version,
    postIds: [ownPost.id],
  };
  await browser('/composer/link', { ...relation, version: 0 }, 409);
  await browser(
    '/composer/link',
    { ...relation, postIds: [foreignPost.id] },
    404,
  );
  await browser('/composer/link', relation);
  assert.equal((await browser('/state')).linkedPosts[0].postId, ownPost.id);
  assert.equal(
    (await browser(source + '&draft=' + saved.id)).draft.version,
    saved.version,
  );
  console.log('Composer draft, channel, post and saved link checks passed');
  const range = `/posts?from=${day}&to=2026-03-08T00:00:00Z`;
  assert.equal((await browser(range)).results.length, 2);
  assert.equal((await browser(range + '&brands=' + brandId)).results.length, 1);
  assert.equal(
    (await browser('/posts?view=recurring&brands=' + b.id)).results[0]
      .integrationId,
    otherChannel.id,
  );
  assert.equal(
    (await browser(`/posts?from=2026-02-28T00:00:00Z&to=${day}`)).results
      .length,
    0,
  );
  await browser(range + '&brands=invalid', null, 409);
  await browser('/posts?from=bad&to=bad', null, 400);
  const proposal = {
    brandId,
    name: 'Fuel',
    description: 'Brief',
    source: { id: contentId, version: 2 },
    episodes: [{ title: 'First', body: 'A' }, { title: 'Second' }],
  };
  await assert.rejects(call('brandSeriesSave', proposal, reader.key));
  await assert.rejects(
    call('brandSeriesSave', { ...proposal, brandId: b.id }, writer.key),
  );
  const created = await call('brandSeriesSave', proposal, writer.key);
  assert.equal(created.episodes.length, 2);
  await assert.rejects(call('brandSeriesSave', proposal, writer.key));
  await assert.rejects(
    call('brandContentUpdate', {
      brandId,
      contentId,
      version: 2,
      changes: { body: 'Overwrite the original' },
    }),
  );
  await browser(source + '&draft=' + contentId, null, 409);
  await browser(source + '&draft=' + created.episodes[0].id, null, 409);
  assert.equal(
    (await call('brandContentGet', { brandId, contentId })).version,
    2,
  );
  const [first, second] = created.episodes;
  const approve = {
    brandId,
    kind: 'episode',
    items: [first, second].map(({ id, version }) => ({ id, version })),
    approved: true,
  };
  await browser(
    '/review',
    { ...approve, items: [approve.items[0], { id: second.id, version: 10 }] },
    409,
  );
  assert.equal(
    (await call('brandContentGet', { brandId, contentId: first.id })).version,
    1,
  );
  const create = {
    brandId,
    episodeId: first.id,
    channelId: ch.id,
    format: 'Short',
    title: 'Short',
    text: 'Good',
    mediaIds: [media.id],
  };
  await assert.rejects(call('brandEditionSave', create, writer.key));
  await call('brandEditorialReview', approve, writer.key);
  await browser('/editions', { ...create, mediaIds: [orphan.id] }, 400);
  await browser('/editions', { ...create, channelId: otherChannel.id }, 400);
  const edition = await call('brandEditionSave', create, writer.key);
  const video = await browser('/editions', { ...create, format: 'Video' });
  assert.notEqual(edition.id, video.id);
  const open = source + '&draft=' + edition.id;
  await browser(open, null, 409);
  await browser('/review', {
    brandId,
    kind: 'edition',
    items: [{ id: edition.id, version: 1 }],
    approved: true,
  });
  const prepared = await browser(open);
  assert.deepEqual(prepared.channelIds, [ch.id]);
  assert.equal(prepared.draft.media[0].id, media.id);
  assert.equal(prepared.draft.content, '<p>Good</p>');
  await browser(source + '&draft=' + first.id, null, 409);
  await browser(open.replace(brandId, b.id), null, 404);
  for (const state of ['PUBLISHED', 'PUBLISHED', 'QUEUE']) {
    const row = await db.post.create({
      data: {
        organizationId: org.id,
        integrationId: ch.id,
        content: 'Good',
        publishDate: new Date(day),
        group: randomUUID(),
        state,
      },
    });
    const rel = {
      brand: brandId,
      draft: edition.id,
      version: 2,
      postIds: [row.id],
    };
    await browser('/composer/link', rel);
    await browser('/composer/link', rel);
    const metrics = '/publications/' + row.id + '/analytics?brandId=';
    await browser(metrics + b.id, null, 404);
    if (state === 'PUBLISHED')
      assert.equal((await browser(metrics + brandId))[0].label, row.id);
    else await browser(metrics + brandId, null, 404);
  }
  const snapshot = await call('brandEditorialList', { brandId }, reader.key);
  assert.equal(
    snapshot.linkedPosts.filter((p) => p.editionId === edition.id).length,
    3,
  );
  assert.equal(snapshot.editions.length, 2);
  await assert.rejects(
    call('brandEditorialList', { brandId: b.id }, reader.key),
  );
  await browser('/editions', {
    ...create,
    id: edition.id,
    version: 2,
    text: 'Second revision',
  });
  await browser(open, null, 409);
  const stream = await new Promise((resolve, reject) => {
    const child = require('node:child_process').execFile(
      process.execPath,
      [
        __dirname + '/public/brandhub.mjs',
        'media',
        'upload',
        '-',
        '--brand',
        brandId,
        '--name',
        'stream.png',
      ],
      {
        env: {
          ...process.env,
          BRANDHUB_API_KEY: writer.key,
          BRANDHUB_URL: new URL(hub).origin,
        },
      },
      (err, out) => (err ? reject(err) : resolve(JSON.parse(out))),
    );
    child.stdin.end(Buffer.from(base64, 'base64'));
  });
  assert.equal(stream[0].originalName, 'stream.png');
  console.log(
    'Series, atomic approvals, editions, media streaming and repeat publication checks passed',
  );
  console.log(
    'Browser calendar, series, multi-brand media, analytics and ownership checks passed',
  );

  const uploadURL = hub.replace(
    '/hub/api',
    '/brand-api/v1/brands/' + brandId + '/assets',
  );
  const form = new FormData();
  form.set('role', 'logo');
  form.set('file', new Blob([Buffer.from(base64, 'base64')]), 'logo.png');
  for (const [key, status] of [
    [reader.key, 403],
    [writer.key, 200],
  ]) {
    assert.equal(
      (
        await fetch(uploadURL, {
          method: 'POST',
          headers: { authorization: 'Bearer ' + key },
          body: form,
        })
      ).status,
      status,
    );
  }
  assert.equal(
    (
      await fetch(hub + '/agents/' + reader.id, {
        method: 'DELETE',
        headers: { origin: process.env.FRONTEND_URL },
      })
    ).status,
    200,
  );
  await assert.rejects(call('brandList', {}, reader.key));
  console.log(
    '25 Brand Hub tools, key isolation, uploads and revocation passed via HTTP',
  );
  server.close();
  await db.$disconnect();
}
test().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
