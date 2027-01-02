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
  process.env.YOUTUBE_CLIENT_ID = 'fixture';
  process.env.YOUTUBE_CLIENT_SECRET = 'fixture';
  process.env.BING_WEBMASTER_CLIENT_ID = 'fixture';
  process.env.BING_WEBMASTER_CLIENT_SECRET = 'fixture';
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
  let persist = false;
  const posting = {
    validatePosts: async (_, [{ value }]) => [
      { name: 'Fixture', valid: true, errors: true, commentsNotSupported: value.length > 1 },
    ],
    async createPost(organizationId, body, method, keepGroup) {
      if (!persist) return [{ postId: 'fixture', integration: channel.id }];
      assert.equal(method, 'MCP');
      const { integration, group, value, settings } = body.posts[0];
      const data = {
        organizationId,
        group,
        integrationId: integration.id,
        publishDate: new Date(body.date),
        state: body.type === 'draft' ? 'DRAFT' : 'QUEUE',
        content: value[0].content,
        image: JSON.stringify(value[0].image),
        settings: JSON.stringify(settings),
        intervalInDays: body.inter || null,
      };
      const saved = keepGroup
        ? await db.post.update({ where: { id: value[0].id }, data })
        : await db.post.create({ data });
      return [{ postId: saved.id, integration: integration.id }];
    },
    changePostStatus: (organizationId, id, status) =>
      db.post.update({
        where: { organizationId, id },
        data: { state: status.toUpperCase() },
        select: { id: true, state: true },
      }),
    async deletePost(organizationId, group) {
      const { id } = await db.post.findFirst({
        where: { organizationId, group },
      });
      return db.post.update({
        where: { id },
        data: { deletedAt: new Date() },
        select: { id: true },
      });
    },
  };
  const schedule = new IntegrationSchedulePostTool(posting, {
    getIntegrationById: (organizationId, id) =>
      db.integration.findFirst({ where: { organizationId, id, deletedAt: null } }),
  }).run();
  const services = {
    PostsService: {
      ...posting,
      getEditableReleases: async () => [],
      checkPostAnalytics: async (owner, id) => [
        { label: id, data: [{ total: owner === org.id ? 42 : 0 }] },
      ],
    },
    MediaService: {
      saveFile: (organizationId, name, path, originalName) =>
        db.media.create({ data: { organizationId, name, path, originalName } }),
    },
    IntegrationService: {
      checkAnalytics: async (owner, id, days) => [{
        label: 'synthetic',
        data: [{ date: '2026-03-01', total: owner.id === org.id && id === channel.id ? Number(days) : 0 }],
      }],
    },
    PrismaService: db,
    AuthMiddleware: {
      use(req, res, next) {
        req.org = { ...org, users: [{ disabled: false, role: 'SUPERADMIN' }] };
        req.user = { id: 'fixture-user', name: 'Fixture' };
        next();
      },
    },
    OrganizationService: {
      getOrgByApiKey: (key) =>
        key === 'one' ? org : key === 'two' ? other : null,
    },
    LoadToolsService: {
      loadTools: async (widget) =>
        widget
          ? {}
          : {
              integrationSchedulePostTool: schedule,
              triggerTool: dep('@mastra/core/tools').createTool({
                id: 'triggerTool',
                description: 'Synthetic provider lookup',
                inputSchema: dep('zod').z.object({
                  integrationId: dep('zod').z.string(),
                  methodName: dep('zod').z.string(),
                  dataSchema: dep('zod').z.array(dep('zod').z.any()),
                }),
                execute: async ({ integrationId }) => ({
                  output: { integrationId },
                }),
              }),
            },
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
  const brandTools = tools.filter((t) => t.name.startsWith('brand'));
  // Every dashboard editorial route needs an agent equivalent in the same release.
  const parity = {
    '/api/posts': ['brandPostList', 'brandCalendar'],
    '/api/library': ['brandMediaSearch'],
    '/api/library/assign': ['brandMediaAssign'],
    '/api/channels/assign': ['brandChannelAssign'],
    '/api/series': [
      'brandSeriesSave',
      'brandEditorialList',
      'brandEditorialTasks',
    ],
    '/api/episodes': ['brandEpisodeGet', 'brandEpisodeSave'],
    '/api/plan': ['brandEpisodePlan', 'brandPlannedEpisodes'],
    '/api/editions': ['brandEditionSave'],
    '/api/review': ['brandEditorialReview'],
    '/api/posts/move': ['brandPublicationUpdate'],
    '/api/delete': ['brandEditorialDelete', 'brandAssetDelete'],
    '/api/mediaSelection': ['brandMediaList'],
    '/api/publications/:post/analytics': ['brandAnalytics'],
    '/api/analytics/:channel': ['brandAnalytics'],
    '/api/episodes/:episode/results': ['brandEpisodeResults'],
    '/api/composer': ['brandPublicationPrepare', 'brandPublicationGet'],
    '/api/composer/link': ['brandPublicationUpdate', 'brandPublish'],
  };
  const routes = [];
  const registerRoute = (route) => routes.push(route);
  const fixture = {
    router: { get: registerRoute, post: registerRoute },
    wrap: (fn) => fn,
  };
  require('./editorial.cjs').routes(fixture);
  require('./composer.cjs').mount(fixture);
  assert.deepEqual(
    routes.sort(),
    Object.keys(parity).sort(),
    'Update the agent operation map for changed editorial routes',
  );
  for (const [route, ops] of Object.entries(parity))
    for (const op of ops)
      assert.ok(
        brandTools.some((t) => t.name === op),
        route + ' requires ' + op,
      );
  const skill = require('node:fs').readFileSync(
    __dirname + '/public/SKILL.md',
    'utf8',
  );
  for (const { name } of brandTools)
    assert.ok(
      skill.includes('`' + name + '`'),
      'Document ' + name + ' in the downloadable skill',
    );
  console.log(
    brandTools.length + ' Brand Folio tools covered by the packaged skill',
  );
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
  const manager = await createKey({
    brandIds: null,
    permissions: require('./permissions.cjs').presets.admin.permissions,
  });
  const managerStatus = await call('brandStatus', {}, manager.key);
  assert.equal(managerStatus.version, require('./access.cjs').version);
  assert.deepEqual(
    managerStatus.tools.sort(),
    brandTools.map((t) => t.name).sort(),
  );
  const readerStatus = await call('brandStatus', {}, reader.key);
  for (const op of [
    'brandMediaAssign',
    'brandPublish',
    'brandPublicationUpdate',
    'brandConnectionList',
    'brandYouTubeApply',
    'brandEditorialDelete',
    'brandAssetDelete',
  ])
    assert.ok(!readerStatus.tools.includes(op));
  assert.ok(readerStatus.tools.includes('brandEpisodeGet'));
  const inventory = await call('brandConnectionList', {}, manager.key);
  assert.ok(!JSON.stringify(inventory).includes('hidden-fixture'));
  assert.equal(inventory.credentials[0].provider, 'google');
  await assert.rejects(
    call('brandConnectionRefresh', { connectionId: 'missing' }, manager.key),
  );
  await assert.rejects(call('brandConnectionList', {}, writer.key));
  await assert.rejects(
    call(
      'brandConnectionAssign',
      {
        connectionId: channel.id,
        resourceKey: 'youtube:missing',
        brandId,
        previousBrandId: null,
      },
      manager.key,
    ),
  );
  await assert.rejects(
    call(
      'brandYouTubePreview',
      { brandId: b.id, channelId: channel.id },
      manager.key,
    ),
  );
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
  const lookup = {
    brandId,
    channelId: ch.id,
    methodName: 'test',
    dataSchema: [],
  };
  assert.equal(
    (await call('brandChannelLookup', lookup, manager.key)).integrationId,
    ch.id,
  );
  await assert.rejects(
    call('brandChannelLookup', { ...lookup, brandId: b.id }, manager.key),
  );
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
  await assert.rejects(
    call(
      'brandPublish',
      {
        ...publish,
        post: {
          ...post,
          type: 'schedule',
          date: new Date(Date.now() + 3600000).toISOString(),
          postsAndComments: [...post.postsAndComments, { content: '<p>Comment</p>', attachments: [] }],
        },
      },
      publisher.key,
    ),
    /does not support comments/,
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
  const cliAs = async (key, ...args) => {
    const { stdout } = await exec(
      process.execPath,
      [__dirname + '/public/brandhub.mjs', ...args],
      {
        env: {
          ...process.env,
          TZ: 'Europe/Rome',
          BRANDHUB_API_KEY: key,
          BRANDHUB_URL: new URL(hub).origin,
        },
      },
    );
    return JSON.parse(stdout);
  };
  const cli = (...args) => cliAs(writer.key, ...args);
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
  const growth = await require('./permissions.integration.cjs').testPermissions({
    dep, createKey, cliAs, call, hub, brandId, foreignId: b.id, pngFile,
  });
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
  await require('./web.integration.cjs').testWeb({
    call, cli, cliAs, browser, hub, brandId, foreignId: b.id, reader, writer, manager, dep, growth,
  });
  await require('./bing.integration.cjs').testBing({
    call, cliAs, browser, hub, brandId, foreignId: b.id, reader, growth, manager, createKey, db, dep,
  });
  await require('./stores.integration.cjs').testStores({
    call, cliAs, browser, workspace: org.id, brandId, foreignId: b.id, reader, writer, manager, dep, growth, createKey,
  });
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
  await assert.rejects(call('brandMediaSearch', {}, manager.key));
  await assert.rejects(
    call('brandMediaSearch', { unassigned: true }, reader.key),
  );
  await assert.rejects(
    call('brandMediaSearch', { unassigned: true, brandId }, manager.key),
  );
  assert.equal(
    (await call('brandMediaSearch', { unassigned: true }, manager.key))
      .results[0].id,
    orphan.id,
  );
  await assert.rejects(
    call('brandMediaAssign', { mediaId: orphan.id, brandId }, writer.key),
  );
  await call(
    'brandMediaAssign',
    { mediaId: orphan.id, brandId: b.id },
    manager.key,
  );
  await assert.rejects(
    call('brandMediaAssign', { mediaId: orphan.id, brandId }, manager.key),
  );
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
  const socialInput = { brandId, channelId: ch.id, days: 90 };
  const chart = await call('brandAnalytics', socialInput, reader.key);
  assert.equal(chart[0].data[0].total, 90);
  assert.deepEqual(chart, await browser(`/analytics/${ch.id}?days=90`));
  assert.deepEqual(
    chart,
    (
      await cli(
        'analytics',
        '--brand',
        brandId,
        '--channel',
        ch.id,
        '--days',
        '90',
      )
    )[0].metrics,
  );
  await assert.rejects(
    call('brandAnalytics', { ...socialInput, brandId: b.id }, reader.key),
  );
  await require('./social.integration.cjs')({
    db,org:org.id,call,cliAs,browser,growth,reader,brandId,channelId:ch.id,otherBrand:b.id,
  });
  const expired = await db.integration.create({
    data: {
      organizationId: org.id,
      name: 'Reconnect',
      providerIdentifier: 'instagram',
      type: 'social',
      token: 'fixture',
      internalId: randomUUID(),
      refreshNeeded: true,
    },
  });
  await call('brandChannelAssign', { ...link, channelId: expired.id });
  const mixed = await cliAs(
    reader.key,
    'analytics',
    '--brand',
    brandId,
    '--days',
    '90',
  );
  assert.equal(mixed.length, 2);
  assert.deepEqual(
    mixed.find((row) => row.channel === ch.id),
    { channel: ch.id, metrics: chart },
  );
  assert.deepEqual(
    mixed.find((row) => row.channel === expired.id),
    {
      channel: expired.id,
      refreshNeeded: true,
      metrics: [],
    },
  );
  await assert.rejects(
    call(
      'brandAnalytics',
      { ...socialInput, channelId: expired.id },
      reader.key,
    ),
    /409 Ricollega il canale/,
  );
  await assert.rejects(
    cliAs(reader.key, 'analytics', '--brand', brandId, '--channel', expired.id),
    /409 Ricollega il canale/,
  );
  await call('brandChannelAssign', {
    channelId: expired.id,
    previousBrandId: brandId,
    brandId: null,
  });
  await db.integration.delete({ where: { id: expired.id } });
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
  const workspaceReader = await createKey({ brandIds: null });
  const unassigned = { brandId: null, channelId: otherChannel.id, days: 30 };
  const noBrand = { brandId: null, from: day, to: '2026-03-02T00:00:00Z' };
  const free = await call('brandCalendar', noBrand, workspaceReader.key);
  assert.deepEqual(
    free.map((p) => p.integrationId),
    [otherChannel.id],
  );
  assert.deepEqual(
    await cliAs(
      workspaceReader.key,
      'calendar',
      '--brand',
      'unassigned',
      '--month',
      '2026-03',
    ),
    free,
  );
  const freeMetrics = await call(
    'brandAnalytics',
    unassigned,
    workspaceReader.key,
  );
  const channelUrl = '/analytics/' + otherChannel.id + '?days=30&brandId=';
  assert.deepEqual(freeMetrics, await browser(channelUrl + 'unassigned'));
  assert.deepEqual(
    await cliAs(
      workspaceReader.key,
      'analytics',
      '--brand',
      'unassigned',
      '--channel',
      otherChannel.id,
    ),
    [{ channel: otherChannel.id, metrics: freeMetrics }],
  );
  await browser(channelUrl + brandId, null, 404);
  await assert.rejects(call('brandCalendar', noBrand, reader.key), /403/);
  await assert.rejects(call('brandAnalytics', unassigned, reader.key), /403/);
  await assert.rejects(
    call(
      'brandAnalytics',
      { ...unassigned, postId: free[0].id },
      workspaceReader.key,
    ),
  );
  await browser('/channels/assign', {
    channelId: otherChannel.id,
    brandId: b.id,
  });
  await browser(
    '/channels/assign',
    { channelId: otherChannel.id, brandId },
    409,
  );
  assert.deepEqual(
    await call('brandCalendar', noBrand, workspaceReader.key),
    [],
  );
  await assert.rejects(
    call('brandAnalytics', unassigned, workspaceReader.key),
    /403/,
  );
  await browser(channelUrl + 'unassigned', null, 404);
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
  // March in Rome includes a DST transition. The next local midnight belongs to April.
  const month = {
    from: '2026-02-28T23:00:00.000Z',
    to: '2026-03-31T22:00:00.000Z',
  };
  const boundaries = [];
  for (const date of [month.from, '2026-03-31T21:59:59Z', month.to]) {
    const item = await db.post.create({
      data: {
        organizationId: org.id,
        integrationId: ch.id,
        content: 'Boundary',
        title: 'Calendar',
        batchId: randomUUID(),
        group: randomUUID(),
        publishDate: new Date(date),
      },
    });
    boundaries.push(item.id);
  }
  const monthly = await call(
    'brandCalendar',
    { brandId, ...month },
    reader.key,
  );
  assert.deepEqual(
    monthly.map((row) => row.id),
    [boundaries[0], ownPost.id, boundaries[1]],
  );
  assert.deepEqual(
    monthly,
    (
      await browser(
        '/posts?' + new URLSearchParams({ ...month, brands: brandId }),
      )
    ).results,
  );
  assert.deepEqual(
    monthly,
    await cli('calendar', '--brand', brandId, '--month', '2026-03'),
  );
  await assert.rejects(
    cli('calendar', '--brand', brandId, '--month', '2026-13'),
  );
  await assert.rejects(
    cli('calendar', '--brand', brandId, '--month', '2026-03', '--to', month.to),
  );
  await assert.rejects(
    call('brandCalendar', { brandId: b.id, ...month }, reader.key),
  );
  await db.post.deleteMany({ where: { id: { in: boundaries } } });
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
  const tasks = await cli('editorial', 'todo', '--brand', brandId);
  const ideas = tasks.groups.find(
    (g) => g.seriesId === created.id && g.action === 'ideas',
  );
  assert.deepEqual(
    ideas.items.map((i) => i.episodeId),
    [first.id, second.id],
  );
  assert.equal(
    tasks.unfiled.some((item) => item.id === contentId),
    false,
  );
  assert.equal(
    (await cli('episodes', 'list', '--series', created.id, '--brand', brandId))
      .length,
    2,
  );
  await assert.rejects(
    call('brandEditorialTasks', { brandId: b.id }, reader.key),
  );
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
  const prepareArgs = {
    brandId,
    editionId: edition.id,
    editionVersion: 2,
    date: new Date(Date.now() + 86400000).toISOString(),
  };
  await assert.rejects(
    call(
      'brandPublicationPrepare',
      { ...prepareArgs, editionVersion: 1 },
      reader.key,
    ),
  );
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
  const episodeArgs = { brandId, episodeId: first.id };
  const detail = await call('brandEpisodeGet', episodeArgs, reader.key);
  assert.equal(detail.totals.published, 2);
  assert.equal(detail.totals.scheduled, 1);
  assert.equal(detail.byProvider[0].provider, 'youtube');
  assert.equal(detail.byChannel[0].channelId, ch.id);
  assert.deepEqual(detail.mediaIds, [media.id]);
  assert.equal(
    (
      await call(
        'brandMediaList',
        { brandId, mediaIds: detail.mediaIds },
        reader.key,
      )
    )[0].path,
    media.path,
  );
  await assert.rejects(
    call('brandMediaList', { brandId, mediaIds: [orphan.id] }, reader.key),
  );
  // The dashboard, MCP and CLI read the same comparison.
  const episodePath =
    '/episodes/' + first.id + '/results?brandId=' + brandId + '&window=';
  for (const window of ['24h', 'now']) {
    const compared = await call(
      'brandEpisodeResults',
      { ...episodeArgs, window },
      reader.key,
    );
    const shown = await browser(episodePath + window);
    const terminal = await cli(
      'episodes',
      'results',
      first.id,
      '--brand',
      brandId,
      '--window',
      window,
    );
    const rows = (r) =>
      r.publications.map(({ observedAt, ...publication }) => publication);
    assert.equal(compared.total, 2);
    assert.equal(compared.episodeVersion, detail.episode.version);
    assert.deepEqual(rows(shown), rows(compared));
    assert.deepEqual(rows(terminal), rows(compared));
    assert.deepEqual(shown.unpublished, compared.unpublished);
    assert(compared.unpublished.some((p) => p.state === 'scheduled'));
    if (window === 'now')
      assert(compared.publications.every((p) => p.views === null));
  }
  const outdated = detail.episode.version + 1;
  await assert.rejects(
    call(
      'brandEpisodeResults',
      { ...episodeArgs, episodeVersion: outdated },
      reader.key,
    ),
    /409/,
  );
  await browser(episodePath + '24h&episodeVersion=' + outdated, null, 409);
  await browser(episodePath + '48h', null, 400);
  await browser(episodePath.replace(brandId, b.id) + '24h', null, 404);
  await assert.rejects(
    call('brandEpisodeResults', { ...episodeArgs, brandId: b.id }, reader.key),
    /403/,
  );
  const [live] = detail.publications.published;
  const metrics = { brandId, channelId: ch.id, postId: live.postId, days: 30 };
  assert.equal(
    (await call('brandAnalytics', metrics, reader.key))[0].label,
    live.postId,
  );
  await assert.rejects(
    call(
      'brandAnalytics',
      { ...metrics, postId: detail.publications.next.postId },
      reader.key,
    ),
  );
  assert.equal(
    (
      await cli(
        'episodes',
        'get',
        first.id,
        '--brand',
        brandId,
        '--providers',
        'instagram',
      )
    ).editions.length,
    0,
  );
  assert.equal(
    (
      await cli(
        'editions',
        'list',
        '--episode',
        first.id,
        '--brand',
        brandId,
        '--channels',
        ch.id,
      )
    ).length,
    2,
  );
  await assert.rejects(
    call('brandEpisodeGet', { ...episodeArgs, brandId: b.id }, manager.key),
  );
  const send = async (input, ...args) =>
    new Promise((resolve, reject) => {
      const child = require('node:child_process').execFile(
        process.execPath,
        [
          __dirname + '/public/brandhub.mjs',
          ...args,
          '--brand',
          brandId,
          '--file',
          '-',
        ],
        {
          env: {
            ...process.env,
            BRANDHUB_API_KEY: manager.key,
            BRANDHUB_URL: new URL(hub).origin,
          },
        },
        (err, out) => (err ? reject(err) : resolve(JSON.parse(out))),
      );
      child.stdin.end(JSON.stringify(input));
    });
  const freshSeries = await send({ name: 'Trial' }, 'series', 'save');
  const trial = await send(
    { title: 'One', seriesId: freshSeries.id },
    'episodes',
    'save',
  );
  const decision = {
    kind: 'episode',
    items: [{ id: trial.id, version: trial.version }],
    approved: true,
  };
  await assert.rejects(send(decision, 'editorial', 'review'));
  await send(decision, 'editorial', 'review', '--confirm');
  await assert.rejects(send(decision, 'editorial', 'review', '--confirm'));
  await send({ ...create, episodeId: trial.id }, 'editions', 'save');
  const draftPost = await cli(
    'posts',
    'prepare',
    '--edition',
    edition.id,
    '--version',
    '2',
    '--brand',
    brandId,
    '--date',
    prepareArgs.date,
  );
  assert.equal(
    draftPost.post.postsAndComments[0].content,
    prepared.draft.content,
  );
  assert.equal(
    draftPost.post.postsAndComments[0].attachments[0].path,
    media.path,
  );
  assert.equal(draftPost.post.settings[0].value, 'Short');
  assert.equal(draftPost.post.type, 'draft');
  assert.equal(draftPost.confirm, undefined);
  await assert.rejects(send(draftPost, 'posts', 'publish'));
  await assert.rejects(
    send({ ...draftPost, brandId: b.id }, 'posts', 'publish', '--confirm'),
  );
  await assert.rejects(
    send(
      draftPost,
      'posts',
      'publish',
      '--confirm',
      '--version',
      '3',
      '--edition',
      edition.id,
    ),
  );
  await assert.rejects(
    send(
      draftPost.post,
      'posts',
      'publish',
      '--confirm',
      '--edition',
      edition.id,
    ),
  );
  await assert.rejects(
    send(
      { ...draftPost, post: { ...draftPost.post, settings: [] } },
      'posts',
      'publish',
      '--confirm',
    ),
  );
  persist = true;
  const [newPost] = await send(draftPost, 'posts', 'publish', '--confirm');
  const result = await cli('posts', 'get', newPost.postId, '--brand', brandId);
  assert.equal(result.episodeId, first.id);
  assert.equal(result.revision.editionId, edition.id);
  assert.equal(result.revision.editionVersion, 2);
  assert.equal(result.state, 'DRAFT');
  const draftAction = {
    action: 'save',
    ...result.revision,
    intervalInDays: 7,
    post: { ...result.revision.post, type: 'schedule' },
  };
  await assert.rejects(
    call(
      'brandPublicationUpdate',
      { ...draftAction, confirm: true },
      writer.key,
    ),
  );
  await assert.rejects(
    send({ ...draftAction, editionVersion: 3 }, 'posts', 'update', '--confirm'),
  );
  await assert.rejects(
    send(
      {
        ...draftAction,
        post: { ...draftAction.post, postsAndComments: post.postsAndComments },
      },
      'posts',
      'update',
      '--confirm',
    ),
  );
  await assert.rejects(
    call(
      'brandPublicationGet',
      { brandId: b.id, postId: newPost.postId },
      manager.key,
    ),
  );
  assert.ok(
    (
      await cli('posts', 'list', '--brand', brandId, '--view', 'drafts')
    ).results.some((r) => r.id === newPost.postId),
  );
  const savedPost = await send(draftAction, 'posts', 'update', '--confirm');
  assert.equal(savedPost.postId, newPost.postId);
  await assert.rejects(send(draftAction, 'posts', 'update', '--confirm'));
  const revised = await cli('posts', 'get', newPost.postId, '--brand', brandId);
  assert.equal(revised.state, 'QUEUE');
  assert.equal(revised.revision.intervalInDays, 7);
  const scheduled = await cli('calendar', '--brand', brandId);
  assert.equal(
    scheduled.find((row) => row.id === newPost.postId).editionId,
    edition.id,
  );
  const withdraw = {
    action: 'withdraw',
    postId: newPost.postId,
    updatedAt: revised.revision.updatedAt,
  };
  const back = await send(withdraw, 'posts', 'update', '--confirm');
  assert.equal(back.state, 'DRAFT');
  const readBack = await cli(
    'posts',
    'get',
    newPost.postId,
    '--brand',
    brandId,
  );
  assert.ok(
    (
      await send(
        {
          ...withdraw,
          action: 'remove',
          updatedAt: readBack.revision.updatedAt,
        },
        'posts',
        'update',
        '--confirm',
      )
    ).removed,
  );
  await assert.rejects(cli('posts', 'get', newPost.postId, '--brand', brandId));
  await assert.rejects(
    send(
      { action: 'remove', postId: live.postId, updatedAt: live.updatedAt },
      'posts',
      'update',
      '--confirm',
    ),
  );
  const [again] = await send(
    draftPost.post,
    'posts',
    'publish',
    '--confirm',
    '--edition',
    edition.id,
    '--version',
    '2',
  );
  assert.equal(
    (await cli('posts', 'get', again.postId, '--brand', brandId)).episodeId,
    first.id,
  );
  const [missing] = await send(draftPost.post, 'posts', 'publish', '--confirm');
  const missingRevision = (
    await cli('posts', 'get', missing.postId, '--brand', brandId)
  ).revision;
  const recover = {
    action: 'link',
    postId: missing.postId,
    updatedAt: missingRevision.updatedAt,
    editionId: edition.id,
    editionVersion: 2,
  };
  assert.ok((await send(recover, 'posts', 'update', '--confirm')).ok);
  await assert.rejects(send(recover, 'posts', 'update', '--confirm'));
  assert.equal((await call('brandEpisodeGet', episodeArgs)).totals.drafts, 2);
  console.log(
    'CLI and MCP editorial tasks, post preparation, scheduling, recovery and analytics passed',
  );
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
  assert.equal(stream[0].kind, 'image');

  // Uploads keep the schema default type 'image', videos included, as every
  // upstream upload does. kind is derived from the stored file instead.
  const box = (name, body) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(8 + body.length);
    head.write(name, 4);
    return Buffer.concat([head, body]);
  };
  const mp4 = Buffer.concat([
    box('ftyp', Buffer.from('isom\0\0\x02\0isomiso2avc1mp41', 'latin1')),
    box('mdat', Buffer.alloc(256)),
  ]);
  const mp4File = '/tmp/' + randomUUID() + '.mp4';
  await require('node:fs/promises').writeFile(mp4File, mp4);
  const [clip] = await cli('media', 'upload', mp4File, '--brand', brandId);
  await require('node:fs/promises').unlink(mp4File);
  const [piped] = await new Promise((resolve, reject) => {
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
        'piped.mp4',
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
    child.stdin.end(mp4);
  });
  for (const file of [clip, piped]) {
    assert.equal(file.kind, 'video');
    assert.match(file.path, /\.mp4$/);
    assert.match(file.originalName, /\.mp4$/);
  }
  // Rows saved before this release: the same columns, never rewritten.
  const legacyRow = (name, path, originalName) =>
    db.media.create({
      data: { organizationId: org.id, name, path, originalName },
    });
  const legacy = await legacyRow(
    'c3d4.mp4',
    'https://pub.example.r2.dev/2026/12/01/c3d4.mp4',
    'master.mp4',
  );
  const renamed = await legacyRow(
    'e5f6.png',
    '/uploads/2026/12/01/e5f6.png',
    'clip.mp4',
  );
  for (const row of [legacy, renamed])
    await call('brandMediaAssign', { mediaId: row.id, brandId }, manager.key);
  const ids = [legacy.id, clip.id, piped.id, renamed.id, stream[0].id];
  const kinds = { [stream[0].id]: 'image', [renamed.id]: 'unknown' };
  const expected = ids.map((id) => [id, 'image', kinds[id] || 'video']);
  const shape = (files) => files.map((m) => [m.id, m.type, m.kind]);
  const stored = () =>
    db.media.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' } });
  const before = await stored();
  assert.ok(before.every((m) => m.type === 'image'));
  assert.deepEqual(
    shape(
      await call('brandMediaList', { brandId, mediaIds: ids }, reader.key),
    ),
    expected,
  );
  assert.deepEqual(
    shape(await browser('/mediaSelection', { brandId, mediaIds: ids })),
    expected,
  );
  const byId = (files) =>
    shape(files.filter((m) => ids.includes(m.id))).sort((x, y) =>
      x[0].localeCompare(y[0]),
    );
  const sorted = [...expected].sort((x, y) => x[0].localeCompare(y[0]));
  assert.deepEqual(byId(await call('brandMediaList', { brandId })), sorted);
  assert.deepEqual(byId(await cli('media', 'list', '--brand', brandId)), sorted);
  assert.deepEqual(
    byId((await call('brandMediaSearch', { brandId }, reader.key)).results),
    sorted,
  );
  assert.deepEqual(
    byId((await browser('/library?brands=' + brandId)).results),
    sorted,
  );
  // An unapproved edition keeps its links, then is approved and prepared
  // without any request to a social network.
  const reel = await call(
    'brandEditionSave',
    { ...create, format: 'Short', mediaIds: [legacy.id, clip.id] },
    writer.key,
  );
  assert.deepEqual(
    shape(
      await call(
        'brandMediaList',
        { brandId, mediaIds: reel.data.mediaIds },
        reader.key,
      ),
    ),
    expected.slice(0, 2),
  );
  const unchanged = await call('brandEpisodeGet', episodeArgs, reader.key);
  const listed = unchanged.editions.find((e) => e.id === reel.id);
  assert.equal(listed.version, reel.version);
  assert.equal(listed.data.approved, false);
  assert.deepEqual(listed.data.mediaIds, [legacy.id, clip.id]);
  await call(
    'brandEditorialReview',
    {
      brandId,
      kind: 'edition',
      items: [{ id: reel.id, version: reel.version }],
      approved: true,
    },
    writer.key,
  );
  const composed = await browser(source + '&draft=' + reel.id);
  assert.deepEqual(
    composed.draft.media.map((m) => [m.id, m.kind]),
    [
      [legacy.id, 'video'],
      [clip.id, 'video'],
    ],
  );
  const dryRun = await call(
    'brandPublicationPrepare',
    { ...prepareArgs, editionId: reel.id, editionVersion: reel.version + 1 },
    reader.key,
  );
  assert.deepEqual(
    dryRun.post.postsAndComments[0].attachments.map((a) => a.path),
    [legacy.path, clip.path],
  );
  assert.deepEqual(await stored(), before);
  console.log(
    'Video kind across upload, CLI, MCP, library, editions and preparation passed',
  );
  console.log(
    'Series, atomic approvals, editions, media streaming and repeat publication checks passed',
  );
  console.log(
    'Browser calendar, series, multi-brand media, analytics and ownership checks passed',
  );

  // Planned dates. They keep approvals, versions are exact and a batch is all
  // or none.
  const plannedPosts = await db.post.count();
  const plannedSeries = await call(
    'brandSeriesSave',
    {
      brandId,
      name: 'Planned series',
      episodes: [
        { title: 'Dated', plannedFor: '2027-01-06' },
        { title: 'Undated' },
      ],
    },
    writer.key,
  );
  const [dated, undated] = plannedSeries.episodes;
  const plannedRange = { brandId, seriesId: plannedSeries.id };
  const listPlanned = (more = {}, key = reader.key) =>
    call('brandPlannedEpisodes', { ...plannedRange, ...more }, key);
  assert.deepEqual(
    (await listPlanned()).items.map((i) => [i.episodeId, i.plannedFor, i.step]),
    [[dated.id, '2027-01-06', 'ideas']],
  );
  const [approvedIdea] = await call(
    'brandEditorialReview',
    { brandId, kind: 'episode', items: [{ id: dated.id, version: 1 }], approved: true },
    writer.key,
  );
  const dates = {
    brandId,
    items: [
      { id: dated.id, version: approvedIdea.version, plannedFor: '2027-01-13T19:00' },
      { id: undated.id, version: 1, plannedFor: '2027-01-20' },
    ],
  };
  // A read-only key does not even see the tool.
  await assert.rejects(call('brandEpisodePlan', dates, reader.key));
  await assert.rejects(
    call('brandEpisodePlan', { ...dates, brandId: b.id }, writer.key),
  );
  for (const plannedFor of ['2027-02-30', '2027-01-06T25:00', 'tomorrow', ''])
    await browser(
      '/plan',
      { brandId, items: [{ ...dates.items[1], plannedFor }] },
      400,
    );
  const stalePlan = {
    brandId,
    items: [dates.items[1], { ...dates.items[0], version: 1 }],
  };
  const { error: conflict } = await browser('/plan', stalePlan, 409);
  assert.match(conflict, new RegExp('Dated \\(' + dated.id + '\\) v2'));
  assert.equal((await listPlanned()).count, 1);
  const datesFile = '/tmp/' + randomUUID() + '.json';
  const writeDates = (value) =>
    require('node:fs/promises').writeFile(datesFile, JSON.stringify(value));
  await writeDates(dates);
  const setDates = (...more) =>
    cli('episodes', 'plan', '--brand', brandId, '--file', datesFile, ...more);
  const previewed = await setDates('--dry-run');
  assert.equal(previewed.changed, 2);
  assert.equal((await listPlanned()).count, 1);
  await writeDates(previewed);
  assert.deepEqual(
    (await setDates()).items.map((i) => [i.from, i.plannedFor, i.version]),
    [
      ['2027-01-06', '2027-01-13T19:00', 3],
      [null, '2027-01-20', 2],
    ],
  );
  // A repeated request finds the same dates and saves nothing.
  assert.equal((await setDates()).changed, 0);
  assert.deepEqual((await listPlanned()).steps, { produce: 1, ideas: 1 });
  assert.deepEqual(
    (
      await cli('episodes', 'planned', '--brand', brandId, '--series', plannedSeries.id,
        '--from', '2027-01-13', '--to', '2027-01-20')
    ).items.map((i) => i.title),
    ['Dated'],
  );
  await assert.rejects(listPlanned({ brandId: b.id }), /403/);
  // Editing the idea reopens it and keeps its date. The dashboard clears it.
  const edited = await call(
    'brandEpisodeSave',
    { brandId, seriesId: plannedSeries.id, id: dated.id, version: 3, title: 'Dated again' },
    writer.key,
  );
  assert.equal(edited.data.plannedFor, '2027-01-13T19:00');
  assert.equal(edited.data.approved, false);
  await browser('/plan', {
    brandId,
    items: [{ id: dated.id, version: edited.version, plannedFor: null }],
  });
  assert.deepEqual(
    (await listPlanned()).items.map((i) => i.title),
    ['Undated'],
  );
  assert.equal(await db.post.count(), plannedPosts);
  console.log('Planned dates, conflicts, repeats and access checks passed');

  await require('./linkedin.integration.cjs')({
    db, org: org.id, hub, services, browser, call, cliAs, createKey, manager, outsider: reader,
  });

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
    'Brand Folio tools, key isolation, uploads and revocation passed via HTTP',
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
