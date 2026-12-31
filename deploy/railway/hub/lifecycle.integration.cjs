// Run only in a disposable production image and PostgreSQL instance (see README).
// Posts, media and channels go through the compiled upstream services.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { randomUUID, createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const dep = require('node:module').createRequire('/app/package.json');
const libs = '/app/apps/backend/dist/libraries/nestjs-libraries/src/';
const { startMcp } = require(libs + 'chat/start.mcp.js');
const { mountHub } = require('./server.cjs');
const { createTrash } = require('./trash.cjs');
const { createStore } = require('./store.cjs');
const { connectionContext } = require('./connections.cjs');
const { inventoryId } = require('./credentials.cjs');
const { paragraphs } = require('./composer.cjs');
const { issue: create } = require('./access.cjs');

const refs = (rows) => rows.map(({ id, version }) => ({ id, version }));
const codes = (item) => item.blockers.map((b) => b.code).sort();
const day = 86400000;

// The upstream services with their real repositories. Only the workflow engine
// is a fixture that remembers which posts still have a running workflow, and no
// login can be renewed.
function upstream(db, running) {
  const load = (file, name) => require(libs + file + '.js')[name];
  const prisma = require(libs + 'database/prisma/prisma.service.js');
  const table = new prisma.PrismaRepository(db), transaction = new prisma.PrismaTransaction(db);
  const encryption = new (load('services/encryption.service', 'EncryptionService'))();
  const temporal = {
    client: {
      getRawClient: () => ({
        workflow: {
          async *list({ query }) {
            const id = /postId="([^"]+)"/.exec(query)[1];
            if (running.has(id)) yield { workflowId: id };
          },
          start: async () => {},
        },
      }),
      getWorkflowHandle: async (id) => ({ describe: async () => ({ status: { name: 'RUNNING' } }), terminate: async () => running.delete(id) }),
    },
  };
  const PostsRepository = load('database/prisma/posts/posts.repository', 'PostsRepository');
  const PostsService = load('database/prisma/posts/posts.service', 'PostsService');
  const MediaRepository = load('database/prisma/media/media.repository', 'MediaRepository');
  const MediaService = load('database/prisma/media/media.service', 'MediaService');
  const IntegrationRepository = load('database/prisma/integrations/integration.repository', 'IntegrationRepository');
  const IntegrationService = load('database/prisma/integrations/integration.service', 'IntegrationService');
  const postRepository = new PostsRepository(table, table, table, table, table, table, encryption, transaction);
  const integrationRepository = new IntegrationRepository(table, table, table, table, table, table, encryption);
  const mediaRepository = new MediaRepository(table, transaction);
  const integrations = new IntegrationService(integrationRepository, {}, {}, {}, {}, temporal, encryption, mediaRepository);
  const media = new MediaService(mediaRepository, {}, {}, {}, temporal);
  const facebook = new (load('integrations/social/facebook.provider', 'FacebookProvider'))();
  const providers = { getSocialIntegration: (name) => ({ facebook })[name] };
  const posts = new PostsService(postRepository, providers, integrations, media, {}, {}, temporal, { refresh: async () => false });
  return { posts, postRepository, integrationRepository, media, integrations, DeletePostTool: load('chat/tools/delete.post.tool', 'DeletePostTool'), ScheduleTool: load('chat/tools/integration.schedule.post', 'IntegrationSchedulePostTool') };
}

async function test() {
  assert.equal(process.env.BRAND_HUB_TEST_DB, 'disposable');
  const db = new (dep('@prisma/client').PrismaClient)();
  const app = dep('express')();
  app.use((req, res, next) => {
    if (req.url.startsWith('/api/')) req.url = req.originalUrl = req.url.slice(4);
    next();
  });
  const org = await db.organization.create({ data: { name: 'Lifecycle fixture' } });
  const other = await db.organization.create({ data: { name: 'Other workspace' } });
  const running = new Set();
  const { posts, postRepository, integrationRepository, media, integrations, DeletePostTool, ScheduleTool } = upstream(db, running);
  const deleteTool = new DeletePostTool(posts);
  let role = 'ADMIN';
  const services = {
    PrismaService: db, PostsService: posts, IntegrationService: integrations,
    SubscriptionService: { getPackPosts: async () => 0 },
    AuthMiddleware: { use(req, res, next) { req.org = { ...org, users: [{ disabled: false, role }] }; req.user = { id: 'owner', name: 'Fixture' }; next(); } },
    OrganizationService: { getOrgByApiKey: (key) => (key === 'one' ? org : key === 'two' ? other : null) },
    OAuthService: { getOrgByOAuthToken: (key) => (key === 'pos_owner' ? { organization: org } : null) },
    LoadToolsService: { loadTools: async (mcpOnly) => (mcpOnly ? {} : { [deleteTool.name]: deleteTool.run(), integrationSchedulePostTool: new ScheduleTool(posts, integrations).run() }) },
  };
  const nest = { get: (cls) => services[cls.name], use: app.use.bind(app) };
  await startMcp(nest);
  await mountHub(nest);
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;

  async function call(name, args, key = 'one') {
    const response = await fetch(origin + '/mcp', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const raw = await response.text();
    const { result, error } = JSON.parse(raw.match(/^data: *(.*)$/m)?.[1] || raw);
    if (error || result.isError) throw Error(error?.message || result.content[0].text);
    const data = JSON.parse(result.content[0].text);
    return data.output ?? data;
  }
  async function web(route, body, status = 200, headers = { origin: process.env.FRONTEND_URL }) {
    const response = await fetch(origin + '/hub/api' + route, body
      ? { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {});
    const data = await response.json();
    assert.equal(response.status, status, route + ': ' + JSON.stringify(data).slice(0, 500));
    return data;
  }
  const run = (key, args, input = '') => new Promise((resolve) => {
    const child = execFile(process.execPath, [__dirname + '/public/brandhub.mjs', ...args],
      { env: { ...process.env, BRANDHUB_API_KEY: key, BRANDHUB_URL: origin }, maxBuffer: 32e6 },
      (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
    child.stdin.end(input);
  });
  const cli = async (...args) => {
    const input = typeof args.at(-1) === 'object' ? JSON.stringify(args.pop()) : '';
    const { code, stdout, stderr } = await run('one', args, input);
    if (code) throw Error(code + ' ' + stderr + stdout);
    return JSON.parse(stdout);
  };
  const issue = async (brandIds, options) => (await create(db, org.id, { name: 'QA', brandIds, ...options })).key;
  const walk = async (folder) => (await fs.readdir(folder, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => f.parentPath + '/' + f.name).sort();
  // Other suites can share this database, so look at these two workspaces only.
  const workspaces = [org.id, other.id], mine = { organizationId: { in: workspaces } };
  // The complete stored state, files included, to prove what did not change.
  const dump = async () => ({
    documents: await db.$queryRawUnsafe('SELECT org_id,id,kind,version,data,updated_at FROM brand_hub.documents WHERE org_id=ANY($1::text[]) ORDER BY org_id,id', workspaces),
    posts: await db.post.findMany({ where: mine, orderBy: { id: 'asc' } }),
    media: await db.media.findMany({ where: mine, orderBy: { id: 'asc' } }),
    channels: await db.integration.findMany({ where: mine, orderBy: { id: 'asc' } }),
    jobs: await db.$queryRawUnsafe('SELECT id::text,attempts,last_error FROM brand_hub.reclaim ORDER BY id'),
    audit: (await db.$queryRawUnsafe('SELECT count(*)::int AS n FROM brand_hub.audit'))[0].n,
    files: await walk('/uploads'),
  });
  async function denied(action, pattern) {
    const before = await dump();
    await assert.rejects(async () => action(), pattern);
    assert.deepEqual(await dump(), before);
  }
  async function refused(route, body, status, headers) {
    const before = await dump();
    const data = await web(route, body, status, headers);
    assert.deepEqual(await dump(), before);
    return data;
  }
  // Everything except the named records stayed exactly as it was.
  function same(before, after, ids) {
    const gone = new Set(ids);
    for (const area of ['documents', 'posts', 'media', 'channels'])
      assert.deepEqual(after[area].filter((r) => !gone.has(r.id)), before[area].filter((r) => !gone.has(r.id)), area);
  }

  const channel = (providerIdentifier, data = {}) => db.integration.create({
    data: { organizationId: org.id, name: 'Trail Notes', providerIdentifier, internalId: randomUUID(), token: 'secret-token', refreshToken: 'secret-refresh', type: 'social', ...data },
  });
  const [instagram, facebook, rivalChannel] = [await channel('instagram'), await channel('facebook'), await channel('x')];
  const { id: brandId } = await call('brandCreate', { name: 'Trail Notes' });
  const { id: rival } = await call('brandCreate', { name: 'Rival' });
  for (const [c, target] of [[instagram, brandId], [facebook, brandId], [rivalChannel, rival]])
    await call('brandChannelAssign', { channelId: c.id, previousBrandId: null, brandId: target });
  const reader = await issue([brandId], {}), writer = await issue([brandId], { write: true });
  const purger = await issue([brandId], { write: true, purge: true }), outsider = await issue([rival], { write: true, purge: true });
  const allWriter = await issue(null, { write: true });
  await assert.rejects(issue([brandId], { purge: true }), /./, 'purge needs write');

  const file = async (name, brand = brandId, bytes = 1000) => {
    const stored = '/uploads/2027/' + randomUUID() + '.png';
    await fs.mkdir('/uploads/2027', { recursive: true });
    await fs.writeFile(stored, Buffer.alloc(bytes, 1));
    const row = await db.media.create({ data: { organizationId: org.id, name: name + '.png', originalName: name + '.png', path: process.env.FRONTEND_URL + stored } });
    if (brand) await call('brandMediaAssign', { brandId: brand, mediaId: row.id });
    return { ...row, stored };
  };
  const image = (row) => JSON.stringify([{ id: row.id, path: row.path }]);
  const post = (data = {}) => db.post.create({
    data: { organizationId: org.id, integrationId: instagram.id, content: '<p>Fixture</p>', publishDate: new Date(Date.now() + 30 * day), group: randomUUID(), state: 'QUEUE', ...data },
  });
  const revision = async (model, id) => { const r = await db[model].findUnique({ where: { id } }); return +(r.updatedAt || r.createdAt); };
  const pick = async (kind, id) => ({ kind, id, version: kind === 'post' || kind === 'media' ? await revision(kind, id) : await revision('integration', id) });
  const preview = (action, items, scope = { brandId }, key) => call('brandTrashPreview', { ...scope, action, items }, key);
  async function settle(action, items, scope = { brandId }, key) {
    const seen = await preview(action, items, scope, key);
    assert.equal(seen.ready, true, JSON.stringify(seen.items.filter((i) => i.blockers.length)));
    return call(action === 'purge' ? 'brandTrashPurge' : 'brandTrashRestore',
      { ...scope, items, preview: seen.preview, confirm: true, ...(action === 'purge' && { phrase: seen.phrase }) }, key);
  }
  const blockersOf = async (action, item, scope) => codes((await preview(action, [item], scope)).items[0]);

  // 15 episodes, 6 approved with 36 scheduled posts, 9 deleted with the format
  // that the previous version wrote.
  const series = await call('brandSeriesSave', { brandId, name: 'Slow trails', episodes: Array.from({ length: 15 }, (_, i) => ({ title: 'Episode ' + (i + 1), body: 'Idea ' + (i + 1) })) });
  const keep = [1, 4, 6, 9, 12, 14];
  await call('brandEditorialReview', { brandId, kind: 'episode', items: refs(series.episodes.filter((e) => keep.includes(e.data.position))), approved: true });
  const drafts = series.episodes.filter((e) => !keep.includes(e.data.position));
  for (const row of drafts.slice(0, 3)) row.version = (await call('brandEditorialReview', { brandId, kind: 'episode', items: refs([row]), approved: false, feedback: 'Try another angle' }))[0].version;
  const plan = () => call('brandEditorialList', { brandId });
  const active = (await plan()).contents.filter((c) => c.data.seriesId);
  const original = new Map(active.map((c) => [c.id, c.data]));
  const approved = active.filter((c) => c.data.approved);
  const uploads = [], editions = [];
  for (const [i, episode] of approved.entries()) {
    uploads.push(await file('Upload ' + i));
    const draft = await call('brandEditionSave', { brandId, episodeId: episode.id, channelId: instagram.id, format: 'Reel', text: 'Caption ' + i, mediaIds: [uploads[i].id] });
    const [edition] = await call('brandEditorialReview', { brandId, kind: 'edition', items: refs([draft]), approved: true });
    editions.push(edition);
    for (let n = 0; n < 6; n++) {
      const row = await post({ content: paragraphs('Caption ' + i), image: image(uploads[i]), publishDate: new Date(Date.now() + (i * 6 + n + 2) * day) });
      running.add(row.id);
      await web('/composer/link', { brand: brandId, draft: edition.id, version: edition.version, postIds: [row.id] });
    }
  }
  assert.equal(await db.post.count({ where: { organizationId: org.id, state: 'QUEUE' } }), 36);
  const beforeDeletion = await dump();
  for (const { id } of drafts)
    await db.$executeRawUnsafe(
      "UPDATE brand_hub.documents SET kind='deletion',data=jsonb_build_object('brandId',data->>'brandId','kind',kind,'version',version,'data',data,'deletedAt','2026-12-20T10:00:00.000Z','deletedBy','workspace'),version=version+1 WHERE org_id=$1 AND id=$2", org.id, id);

  // Inventory: scoped, searchable, without texts, and the same everywhere.
  const inventory = await call('brandTrashList', { brandId, kinds: ['episode'] });
  assert.equal(inventory.total, 9);
  assert.deepEqual(inventory.results.map((r) => r.position).sort((a, b) => a - b), drafts.map((d) => d.data.position));
  assert.equal(inventory.results.filter((r) => r.feedback).length, 3);
  assert.doesNotMatch(JSON.stringify(inventory), /Idea |another angle/);
  assert.deepEqual(await web('/lifecycle/brandTrashList', { brandId, kinds: ['episode'] }), inventory);
  assert.deepEqual(await cli('trash', 'list', '--brand', brandId, '--kinds', 'episode'), inventory);
  assert.deepEqual(await call('brandTrashList', { brandId, kinds: ['episode'] }, reader), inventory);
  assert.equal((await call('brandTrashList', { brandId, search: 'episode 13' })).total, 1);
  assert.equal((await call('brandTrashList', { brandId, search: '%' })).total, 0);
  assert.equal((await call('brandTrashList', { brandId: rival })).total, 0);
  await denied(() => call('brandTrashList', { brandId }, outsider), /./);
  await denied(() => call('brandTrashList', {}, reader), /./);
  assert.equal((await call('brandTrashList', {}, 'two')).total, 0);

  // Restore some, purge others, independently. Confirmation failures first.
  const trashed = inventory.results.map(({ kind, id, version }) => ({ kind, id, version })).sort((a, b) => original.get(a.id).position - original.get(b.id).position);
  const back = trashed.slice(0, 4), erase = trashed.slice(4, 7), left = trashed.slice(7);
  const seen = await preview('restore', back);
  assert.equal(seen.ready, true);
  const confirmed = { brandId, items: back, preview: seen.preview, confirm: true };
  await denied(() => call('brandTrashRestore', { ...confirmed, confirm: false }), /./);
  await denied(() => call('brandTrashRestore', { ...confirmed, preview: 'x' }), /409 .*anteprima/i);
  await denied(() => call('brandTrashRestore', { ...confirmed, items: trashed.slice(0, 5) }), /409 .*anteprima/);
  await denied(() => call('brandTrashRestore', { ...confirmed, items: back.map((i) => ({ ...i, version: i.version + 1 })) }), /409 .*version_conflict/);
  await denied(() => call('brandTrashRestore', confirmed, writer), /409 .*anteprima/, 'a token belongs to its caller');
  await denied(() => call('brandTrashRestore', confirmed, reader), /./);
  await denied(() => call('brandTrashRestore', { ...confirmed, brandId: rival }, outsider), /404/);
  await denied(() => call('brandTrashRestore', { ...confirmed, items: [...back, { kind: 'episode', id: approved[0].id, version: approved[0].version }] }), /409 .*not_in_trash/);
  await denied(() => call('brandTrashPurge', { ...confirmed, phrase: 'PURGE 4' }), /409 .*anteprima/, 'a restore preview never purges');
  const hidden = await preview('restore', back, { brandId: rival }, outsider);
  assert.ok(hidden.items.every((i) => codes(i).includes('not_found') && !i.title));
  const purgeSeen = await preview('purge', erase);
  const purge = { brandId, items: erase, preview: purgeSeen.preview, confirm: true, phrase: 'PURGE 3' };
  assert.equal(purgeSeen.phrase, 'PURGE 3');
  await denied(() => call('brandTrashPurge', { ...purge, phrase: 'purge 3' }), /400/);
  await denied(() => call('brandTrashPurge', { ...purge, phrase: undefined }), /./);
  for (const key of [reader, writer]) await denied(() => call('brandTrashPurge', purge, key), /./);
  const web403 = (name, body) => refused('/lifecycle/' + name, body, 403);
  role = 'USER';
  await web403('brandTrashPurge', purge);
  role = 'ADMIN';
  await refused('/lifecycle/brandTrashPurge', purge, 409);
  await refused('/lifecycle/brandTrashRestore', confirmed, 403, { origin: 'https://example.org' });
  const realNow = Date.now;
  Date.now = () => realNow() + 16 * 60000;
  await denied(() => call('brandTrashRestore', confirmed), /409 .*scaduta/);
  Date.now = realNow;

  // Position 2 was taken in the meantime, so that episode goes to the end.
  const intruder = await call('brandEpisodeSave', { brandId, seriesId: series.id, title: 'Intruder' });
  await db.$executeRawUnsafe("UPDATE brand_hub.documents SET data=jsonb_set(data,'{position}','2') WHERE org_id=$1 AND id=$2", org.id, intruder.id);
  await denied(() => call('brandTrashRestore', confirmed), /409 .*anteprima/, 'the result differs from the preview');
  let before = await dump();
  const restored = await settle('restore', back);
  assert.equal(restored.restored, 4);
  let after = await dump();
  same(before, after, back.map((i) => i.id));
  for (const [i, { id, version }] of back.entries()) {
    const row = after.documents.find((d) => d.id === id);
    assert.deepEqual([row.kind, row.version], ['content', version + 1]);
    assert.deepEqual(row.data, { ...original.get(id), position: i ? original.get(id).position : 16 });
  }
  assert.equal(after.documents.find((d) => d.id === back[1].id).data.feedback, 'Try another angle');
  await denied(() => call('brandTrashRestore', confirmed), /409 .*not_in_trash/);
  const erasePreview = await cli('trash', 'preview', 'purge', ...erase.map((i) => i.kind + ':' + i.id + ':' + i.version), '--brand', brandId);
  assert.notEqual((await run('one', ['trash', 'purge', '--file', '-', '--brand', brandId, '--confirm'], JSON.stringify(erasePreview))).code, 0, 'the phrase is never read from the file');
  assert.notEqual((await run('one', ['trash', 'restore', '--file', '-', '--brand', brandId, '--confirm'], JSON.stringify(erasePreview))).code, 0);
  before = await dump();
  assert.equal((await cli('trash', 'purge', '--file', '-', '--brand', brandId, '--phrase', 'PURGE 3', '--confirm', erasePreview)).purged, 3);
  after = await dump();
  same(before, after, erase.map((i) => i.id));
  assert.ok(!after.documents.some((d) => erase.some((e) => e.id === d.id)));
  // The two episodes still in the trash, 36 posts, 6 approvals and files did not move.
  assert.deepEqual(after.documents.filter((d) => left.some((l) => l.id === d.id)).length, 2);
  for (const area of ['posts', 'media', 'channels', 'files']) assert.deepEqual(after[area], beforeDeletion[area], area);
  const numbers = async () => Object.fromEntries(await Promise.all(approved.map(async (a) => [a.id, (await call('brandEpisodeGet', { brandId, episodeId: a.id })).number])));
  assert.deepEqual(Object.values(await numbers()).sort((a, b) => a - b), keep, 'numbers survive a purge');
  const next = await call('brandEpisodeSave', { brandId, seriesId: series.id, title: 'Next' });
  assert.equal(next.data.position, 17);
  console.log('Trash: 9 legacy deletions listed, 4 restored, 3 purged, 2 kept, 6 approvals and 36 posts unchanged');

  // Publishing media. Every use blocks, through the Hub and the media library.
  const free = await file('Free'), spare = await file('Spare');
  const check = async (id, scope = { brandId }) => (await call('brandMediaDelete', { ...scope, items: [{ id, version: await revision('media', id) }], dryRun: true })).items[0];
  assert.deepEqual(codes(await check(uploads[0].id)), ['in_edition', 'scheduled']);
  const states = { pending: { state: 'DRAFT' }, published: { state: 'PUBLISHED', releaseId: 'r', releaseURL: 'https://example.org/p' }, restorable: { state: 'DRAFT', deletedAt: new Date() } };
  const held = {};
  for (const [code, data] of Object.entries(states)) {
    held[code] = await file('Held ' + code);
    held[code].post = await post({ ...data, image: image(held[code]) });
    assert.deepEqual(codes(await check(held[code].id)), [code]);
    await denied(async () => media.deleteMedia(org.id, held[code].id, 'user:owner'), /in use/);
  }
  const signature = await db.signatures.create({ data: { organizationId: org.id, content: '<img src="' + spare.path + '">', autoAdd: false } });
  assert.deepEqual(codes(await check(spare.id)), ['workspace_use']);
  await db.signatures.delete({ where: { id: signature.id } });
  await denied(async () => media.deleteMedia(other.id, free.id), /not found/i);
  await denied(async () => call('brandMediaDelete', { brandId, items: [{ id: free.id, version: await revision('media', free.id) }, { id: uploads[0].id, version: await revision('media', uploads[0].id) }], confirm: true }), /409 .*Bloccati 1 su 2/);
  await denied(() => call('brandMediaDelete', { brandId, items: [{ id: free.id, version: 1 }], confirm: true }), /409 .*version_conflict/);
  const freeRef = { id: free.id, version: await revision('media', free.id) };
  await denied(() => call('brandMediaDelete', { brandId, items: [freeRef] }), /400 .*Conferma/);
  await denied(() => call('brandMediaDelete', { brandId, items: [freeRef], confirm: true }, reader), /./);
  await denied(() => call('brandMediaDelete', { brandId: rival, items: [freeRef], confirm: true }, outsider), /404/);
  await denied(() => call('brandMediaDelete', { items: [freeRef], confirm: true }, writer), /./);
  await denied(() => call('brandMediaUnassign', { brandId, items: [freeRef], confirm: true }, writer), /./);
  await denied(async () => call('brandMediaUnassign', { brandId, items: [{ id: uploads[1].id, version: await revision('media', uploads[1].id) }], confirm: true }), /409 .*in_edition/);
  assert.equal((await call('brandMediaUnassign', { brandId, items: [freeRef], confirm: true })).unassigned, 1);
  assert.ok((await call('brandMediaSearch', { unassigned: true })).results.some((m) => m.id === free.id));
  await call('brandMediaAssign', { brandId, mediaId: free.id });
  assert.equal((await cli('media', 'delete', free.id + ':' + freeRef.version, '--brand', brandId, '--confirm')).deleted, 1);
  assert.equal((await fs.stat(free.stored)).size, 1000, 'the trash keeps the file');
  const body = (value, settings = {}) => ({ integration: { id: instagram.id }, group: randomUUID(), settings: { __type: 'instagram', ...settings }, value });
  await denied(() => postRepository.createOrUpdatePost('draft', org.id, new Date().toISOString(), body([{ content: 'x', image: [{ id: free.id, path: free.path }] }]), []), /trash/);
  await settle('restore', [await pick('media', free.id)]);
  assert.equal((await call('brandMediaSearch', { brandId, search: 'Free' })).results[0].id, free.id, 'back with its brand');

  // Purge: shared files stay, a storage failure can be retried, bytes are real.
  const twin = await db.media.create({ data: { organizationId: other.id, name: 'Twin', path: free.path } });
  const trashMedia = async (id) => { await call('brandMediaDelete', { brandId, items: [{ id, version: await revision('media', id) }], confirm: true }); return pick('media', id); };
  let gone = await trashMedia(free.id);
  let result = await settle('purge', [gone]);
  assert.deepEqual([result.files, result.reclaimedBytes], [0, 0]);
  await fs.stat(free.stored);
  await db.media.delete({ where: { id: twin.id } });
  const broken = await file('Broken', brandId, 2500);
  gone = await trashMedia(broken.id);
  assert.equal((await preview('purge', [gone])).bytes, 2500);
  const store = createStore(db, dep('sharp'), '/uploads/.brand-hub');
  let attempts = 0;
  const failing = createTrash({ db, store, storage: () => ({ removeFile: async () => { attempts++; throw Object.assign(Error('secret path ' + broken.path), { code: 'EIO' }); } }) });
  const failingPreview = await failing.preview(org.id, { brandId, action: 'purge', items: [gone] }, 'user:owner');
  result = await failing.purge(org.id, { brandId, items: [gone], preview: failingPreview.preview, phrase: failingPreview.phrase, confirm: true }, 'user:owner');
  assert.equal(attempts, 1);
  assert.equal(result.failedFiles.length, 1);
  await fs.stat(broken.stored);
  assert.equal(await db.media.count({ where: { id: broken.id } }), 0);
  const [job] = (await call('brandTrashList', { kinds: ['file'] })).results;
  assert.deepEqual([job.id, job.error, job.version], [result.failedFiles[0].id, 'EIO', 2]);
  const retry = { kind: 'file', id: job.id, version: job.version };
  await denied(() => call('brandTrashPreview', { brandId, action: 'purge', items: [retry] }, purger), /./);
  assert.deepEqual(await blockersOf('restore', retry, {}), ['not_restorable']);
  result = await settle('purge', [retry], {});
  assert.deepEqual([result.files, result.reclaimedBytes, result.failedFiles], [1, 2500, []]);
  await assert.rejects(fs.stat(broken.stored), /ENOENT/);
  assert.equal((await call('brandTrashList', { kinds: ['file'] })).total, 0);
  // Cloud storage erases by name only, so a path with folders is left alone.
  const cloud = { STORAGE_PROVIDER: 'cloudflare', CLOUDFLARE_BUCKET_URL: 'https://files.example.org' }, erasedNames = [];
  const local = { ...process.env };
  Object.assign(process.env, cloud);
  const bucket = createTrash({ db, store, storage: () => ({ removeFile: async (name) => { erasedNames.push(name); } }) });
  for (const [name, effect] of [['flat.png'], ['other/nested.png', 'external_file_kept']]) {
    const row = await db.media.create({ data: { organizationId: org.id, name, path: 'https://files.example.org/' + name, deletedAt: new Date() } });
    const items = [await pick('media', row.id)];
    const answer = await bucket.preview(org.id, { action: 'purge', items }, 'user:owner');
    assert.deepEqual([answer.items[0].effects, answer.unknownBytes], [effect ? [effect] : [], effect ? 0 : 1]);
    await bucket.purge(org.id, { items, preview: answer.preview, phrase: answer.phrase, confirm: true }, 'user:owner');
  }
  assert.deepEqual(erasedNames, ['https://files.example.org/flat.png']);
  for (const key of Object.keys(cloud)) if (local[key] === undefined) delete process.env[key]; else process.env[key] = local[key];
  // Someone else starts to use the file before the retry: it stays.
  const reused = await file('Reused');
  gone = await trashMedia(reused.id);
  const laterPreview = await failing.preview(org.id, { brandId, action: 'purge', items: [gone] }, 'user:owner');
  await failing.purge(org.id, { brandId, items: [gone], preview: laterPreview.preview, phrase: laterPreview.phrase, confirm: true }, 'user:owner');
  await db.media.create({ data: { organizationId: other.id, name: 'Reused', path: reused.path } });
  const [waitingJob] = (await call('brandTrashList', { kinds: ['file'] })).results;
  result = await settle('purge', [{ kind: 'file', id: waitingJob.id, version: waitingJob.version }], {});
  assert.deepEqual([result.files, result.keptFiles], [0, 1]);
  await fs.stat(reused.stored);
  const restorable = await pick('post', held.restorable.post.id);
  await db.media.update({ where: { id: held.restorable.id }, data: { deletedAt: new Date() } });
  const heldMedia = await pick('media', held.restorable.id);
  assert.deepEqual(await blockersOf('purge', heldMedia), ['restorable']);
  assert.deepEqual(await blockersOf('restore', restorable), ['media_in_trash']);
  await settle('restore', [restorable, heldMedia]);
  console.log('Media: uses blocked in the Hub and the library, shared file kept, failed removal retried');

  // Posts: the legacy agent tool for a workspace key and an OAuth token.
  const ask = (row, more = {}, key) => call('deletePostTool', { id: row.id, updatedAt: row.updatedAt.toISOString(), confirm: true, ...more }, key);
  const history = held.published.post;
  const queued = await db.post.findFirst({ where: { organizationId: org.id, state: 'QUEUE' }, orderBy: { publishDate: 'desc' } });
  for (const key of ['one', 'pos_owner']) {
    const refusal = async (row, more, pattern) => {
      const start = await dump();
      const answer = await ask(row, more, key).then((r) => JSON.stringify(r), (e) => e.message);
      assert.match(answer, pattern);
      assert.deepEqual(await dump(), start);
    };
    await refusal(history, {}, /history/);
    await refusal(queued, { updatedAt: new Date(1).toISOString() }, /changed/);
    await refusal(queued, { confirm: false }, /./);
    await refusal(queued, { confirm: undefined }, /./);
    await refusal(queued, { updatedAt: undefined }, /./);
    await refusal(await post({ publishDate: new Date(Date.now() - 5000) }), {}, /published right now/);
  }
  await db.post.deleteMany({ where: { organizationId: org.id, publishDate: { lt: new Date() }, state: 'QUEUE' } });
  await denied(() => ask(queued, {}, 'two').then((r) => { throw Error(JSON.stringify(r)); }), /./);
  await denied(() => ask(queued, {}, writer), /./);
  const loose = await post({ content: '<p>Loose</p>' });
  const comment = await post({ content: '<p>Comment</p>', parentPostId: loose.id, group: loose.group });
  running.add(loose.id);
  assert.equal((await ask(loose, {}, 'pos_owner')).postId, loose.id);
  assert.ok(!running.has(loose.id), 'its workflow stopped');
  const weekly = await post({ state: 'PUBLISHED', releaseId: 'w', releaseURL: 'https://example.org/w', intervalInDays: 7, publishDate: new Date(Date.now() - 20 * day) });
  running.add(weekly.id);
  assert.deepEqual(await ask(weekly), { postId: weekly.id, stopped: true });
  const stopped = await db.post.findUnique({ where: { id: weekly.id } });
  assert.deepEqual([stopped.state, stopped.releaseId, stopped.deletedAt, stopped.intervalInDays, running.has(weekly.id)], ['PUBLISHED', 'w', null, null, false]);
  // Moving from the calendar: all or nothing, never a post that is out or going out.
  const move = (rows, date, status) => web('/posts/move', { items: rows.map((r) => ({ id: r.id, updatedAt: r.updatedAt })), date: new Date(date).toISOString() }, status);
  const soon = Date.now() + 40 * day;
  const waiting = await post({ content: '<p>Move</p>', publishDate: new Date(Date.now() + 30 * day) });
  const draft = await post({ content: '<p>Move draft</p>', state: 'DRAFT', publishDate: new Date(Date.now() + 30 * day) });
  running.add(waiting.id);
  const due = await post({ publishDate: new Date(Date.now() + 30_000) });
  const sent = await post({ releaseId: 'sent', publishDate: new Date(Date.now() + 30 * day) });
  const foreign = await post({ organizationId: other.id, publishDate: new Date(Date.now() + 30 * day) });
  for (const [rows, date, status] of [
    [[waiting, history], soon, 409],
    [[waiting, due], soon, 409],
    [[waiting, sent], soon, 409],
    [[waiting, { ...draft, updatedAt: new Date(1) }], soon, 409],
    [[waiting, { id: 'missing', updatedAt: new Date() }], soon, 404],
    [[waiting, foreign], soon, 404],
    [[waiting, waiting], soon, 400],
    [[], soon, 400],
    [[waiting], Date.now() - day, 400],
  ]) {
    const start = await dump();
    await move(rows, date, status);
    assert.deepEqual(await dump(), start);
    assert.ok(running.has(waiting.id));
  }
  assert.deepEqual(await move([waiting, draft], soon), { moved: 2 });
  const movedRows = await db.post.findMany({ where: { id: { in: [waiting.id, draft.id] } } });
  assert.deepEqual(movedRows.map((r) => r.publishDate.getTime()), [soon, soon]);
  assert.deepEqual(movedRows.map((r) => r.state).sort(), ['DRAFT', 'QUEUE']);
  assert.ok(!running.has(waiting.id), 'the old wait is stopped');
  await db.post.deleteMany({ where: { id: { in: [waiting.id, draft.id, due.id, sent.id, foreign.id] } } });
  // The Hub path: withdraw, remove and stopRepeat with the same exact revision.
  const update = (row, action, key) => call('brandPublicationUpdate', { brandId, postId: row.id, updatedAt: row.updatedAt.toISOString(), action, confirm: true }, key);
  for (const action of ['withdraw', 'remove']) await denied(() => update(history, action), /409/);
  await denied(() => update({ ...queued, updatedAt: new Date(1) }, 'remove'), /409/);
  const again = await post({ state: 'PUBLISHED', releaseId: 'a', intervalInDays: 3, publishDate: new Date(Date.now() - 20 * day) });
  assert.equal((await update(again, 'stopRepeat')).repeating, false);
  let single = await post({ content: '<p>Single</p>' });
  await update(single, 'withdraw');
  single = await db.post.findUnique({ where: { id: single.id } });
  assert.equal(single.state, 'DRAFT');
  await update(single, 'remove');

  // A post that is out changes on its platform first, then in the calendar.
  const network = globalThis.fetch, graph = [];
  let reply = () => Response.json({ success: true });
  globalThis.fetch = async (url, options = {}) => {
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname !== 'graph.facebook.com') return network(url, options);
    graph.push([options.method || 'GET', pathname.split('/').pop(), searchParams.get('access_token'), options.body && JSON.parse(options.body)]);
    return reply();
  };
  const past = { integrationId: facebook.id, state: 'PUBLISHED', publishDate: new Date(Date.now() - 2 * day) };
  const live = await post({ ...past, releaseId: '10_20', releaseURL: 'https://www.facebook.com/20', intervalInDays: 7 });
  const reply1 = await post({ ...past, releaseId: '10_20_30', parentPostId: live.id, group: live.group });
  const video = await post({ ...past, releaseId: '40' });
  const lost = await post({ ...past, releaseId: '10_50', deletedAt: new Date() });
  const theirs = await post({ ...past, releaseId: '10_60', organizationId: other.id });
  const [stale, closed] = [await channel('facebook', { refreshNeeded: true }), await channel('facebook', { deletedAt: new Date() })];
  const asleep = await post({ ...past, releaseId: '10_70', integrationId: stale.id });
  const orphan = await post({ ...past, releaseId: '10_80', integrationId: closed.id });
  assert.deepEqual((await web('/posts?view=published')).results.filter((p) => p.editable).map((p) => p.id), [live.id]);
  const { PostsController } = require('/app/apps/backend/dist/apps/backend/src/api/routes/posts.controller.js');
  assert.deepEqual(Reflect.getMetadata('check_policy', PostsController.prototype.deleteRelease), [['create', 'admin']], 'an administrator deletes what is public');
  for (const row of [reply1, video, lost, theirs, orphan, history, queued])
    for (const action of [() => posts.getReleaseText(org.id, row.id), () => posts.updateReleaseText(org.id, row.id, 'No'), () => posts.deleteRelease(org.id, row.id)])
      await denied(action, /can not be changed/);
  assert.deepEqual(graph, []);
  // Whatever the platform refuses stays as it was in the calendar too.
  for (const [answer, status, pattern] of [
    [{ error: { message: '(#200) Permissions error', code: 200 } }, 400, /missing permissions/],
    [{ error: { message: 'Error validating access token', code: 200 } }, 400, /reconnect/],
    [{ success: false }, 200, /did not confirm/],
  ]) {
    reply = () => Response.json(answer, { status });
    await denied(() => posts.updateReleaseText(org.id, live.id, '<p>No</p>'), pattern);
    await denied(() => posts.deleteRelease(org.id, live.id), pattern);
  }
  graph.length = 0;
  reply = () => Response.json({ message: 'On the page', success: true });
  assert.deepEqual(await posts.getReleaseText(org.id, live.id), { text: 'On the page' });
  before = await dump();
  await posts.updateReleaseText(org.id, live.id, '<p>One &amp; two</p><p></p><p>&lt;three&gt;</p>');
  after = await dump();
  same(before, after, [live.id]);
  const edited = after.posts.find((p) => p.id === live.id);
  assert.deepEqual({ ...edited, content: live.content, updatedAt: live.updatedAt }, live);
  assert.equal(edited.content, '<p>One &amp; two</p><p></p><p>&lt;three&gt;</p>');
  running.add(live.id);
  assert.deepEqual(await posts.deleteRelease(org.id, live.id, 'user:owner'), { id: live.id });
  assert.deepEqual(graph, [
    ['GET', '10_20', 'secret-token', undefined],
    ['POST', '10_20', 'secret-token', { message: 'One & two\n\n<three>' }],
    ['DELETE', '10_20', 'secret-token', undefined],
  ]);
  globalThis.fetch = network;
  // Nothing says it is published any more: a draft in the trash, not history.
  same(before, await dump(), [live.id, reply1.id]);
  for (const { id } of [live, reply1]) {
    const row = await db.post.findUnique({ where: { id } });
    assert.deepEqual([row.state, row.releaseId, row.releaseURL, row.intervalInDays, !!row.deletedAt], ['DRAFT', null, null, null, true]);
  }
  assert.ok(!running.has(live.id), 'its repetition stopped');
  const [entry] = (await call('brandTrashHistory', {})).results;
  assert.deepEqual([entry.action, entry.id, entry.actor, entry.details], ['delete-release', live.id, 'user:owner', { releaseId: '10_20' }]);
  await settle('restore', [await pick('post', live.id)]);
  assert.equal((await db.post.findUnique({ where: { id: live.id } })).state, 'DRAFT');
  await update(await db.post.findUnique({ where: { id: live.id } }), 'remove');
  await settle('purge', [await pick('post', live.id)]);
  await db.post.deleteMany({ where: { id: { in: [video, lost, theirs, asleep, orphan].map((p) => p.id) } } });
  await db.integration.deleteMany({ where: { id: { in: [stale.id, closed.id] } } });
  console.log('Releases: changed and deleted on the platform first, refusals change nothing');

  // Restore: a scheduled post is a draft again, with its comment and no workflow.
  before = await dump();
  await settle('restore', [await pick('post', loose.id)]);
  const [parentRow, childRow] = [await db.post.findUnique({ where: { id: loose.id } }), await db.post.findUnique({ where: { id: comment.id } })];
  assert.deepEqual([parentRow.state, parentRow.deletedAt, childRow.state, childRow.deletedAt, childRow.parentPostId], ['DRAFT', null, 'DRAFT', null, loose.id]);
  assert.ok(!running.has(loose.id));
  same(before, await dump(), [loose.id, comment.id]);
  // A published post that an earlier version deleted returns as history only.
  await db.post.update({ where: { id: history.id }, data: { deletedAt: new Date() } });
  const lostHistory = await pick('post', history.id);
  assert.deepEqual(await blockersOf('purge', lostHistory), ['published']);
  await settle('restore', [lostHistory]);
  assert.deepEqual([(await db.post.findUnique({ where: { id: history.id } })).state, running.has(history.id)], ['PUBLISHED', false]);
  before = await dump();
  await settle('purge', [await pick('post', single.id)], { brandId }, purger);
  same(before, await dump(), [single.id]);
  assert.equal(await db.post.count({ where: { id: single.id } }), 0);
  console.log('Posts: published history kept for workspace and OAuth callers, restore never schedules');

  // Calendar links: only posts that left the calendar can be detached.
  const linked = editions[5];
  const linkOf = async () => (await call('brandCalendarLinks', { brandId })).filter((l) => l.contentId === linked.id && l.posts.length);
  const target = await db.post.findUnique({ where: { id: (await linkOf())[0].posts[0].postId } });
  assert.deepEqual(await call('brandCalendarLinks', { brandId, stale: true }), []);
  let [link] = (await linkOf()).filter((l) => l.posts.some((p) => p.postId === target.id));
  const detach = (l, more = {}, key) => call('brandCalendarLinkDetach', { brandId, items: [{ id: l.id, version: l.version, postIds: [target.id] }], confirm: true, ...more }, key);
  await denied(() => detach(link), /409 .*active_scheduled/);
  await update(target, 'remove');
  assert.deepEqual(await blockersOf('purge', await pick('post', target.id)), ['linked']);
  assert.equal((await call('brandCalendarLinks', { brandId, stale: true })).length, 1);
  await denied(() => detach({ ...link, version: link.version + 1 }), /409 .*version_conflict/);
  await denied(() => detach(link, { confirm: undefined }), /400/);
  await denied(() => detach(link, {}, reader), /./);
  await denied(() => detach(link, { brandId: rival }, outsider), /404/);
  before = await dump();
  assert.equal((await cli('links', 'detach', link.id + ':' + link.version, '--posts', target.id, '--brand', brandId, '--confirm')).detached, 1);
  after = await dump();
  same(before, after, [link.id]);
  const kept = after.documents.find((d) => d.id === link.id).data;
  assert.deepEqual([kept.postIds, kept.detached[0].postId, kept.detached[0].published], [[], target.id, false]);
  await settle('purge', [await pick('post', target.id)]);
  assert.equal(await db.post.count({ where: { organizationId: org.id, state: 'QUEUE' } }), 35);
  console.log('Links: active posts refused, a removed post detached with its history');

  // Order and moves inside the brand keep identity, approvals and schedules.
  const second = await call('brandSeriesSave', { brandId, name: 'Second', episodes: [{ title: 'Guest' }, { title: 'Stays' }] });
  const current = async () => (await plan()).contents.filter((c) => c.data.seriesId === series.id).sort((a, b) => a.data.position - b.data.position);
  const order = [...(await current())].reverse();
  const wanted = refs([...order, second.episodes[0]]);
  const arrange = (items, more = {}, key) => call('brandEpisodeArrange', { brandId, seriesId: series.id, items, ...more }, key);
  await denied(() => arrange(wanted.slice(1), { confirm: true }), /409 .*tutti gli episodi/);
  await denied(() => arrange(wanted), /400/);
  await denied(() => arrange(wanted.map((i, n) => (n ? i : { ...i, version: i.version + 1 })), { confirm: true }), /409/);
  await denied(() => arrange(wanted, { confirm: true }, reader), /./);
  await denied(() => arrange(wanted, { confirm: true, brandId: rival }, outsider), /404/);
  const rehearsal = await dump();
  assert.equal((await arrange(wanted, { dryRun: true })).dryRun, true);
  assert.deepEqual(await dump(), rehearsal);
  await cli('episodes', 'arrange', ...wanted.map((i) => i.id + ':' + i.version), '--brand', brandId, '--series', series.id, '--confirm');
  after = await dump();
  same(rehearsal, after, wanted.map((i) => i.id));
  assert.deepEqual((await current()).map((c) => c.id), wanted.map((i) => i.id));
  for (const row of [...order, second.episodes[0]]) {
    const now = after.documents.find((d) => d.id === row.id).data;
    assert.deepEqual({ ...now, seriesId: 0, position: 0 }, { ...row.data, seriesId: 0, position: 0 });
  }
  const erased = erase.map((e) => original.get(e.id).position);
  assert.ok(!(await current()).some((c) => erased.includes(c.data.position)), 'never the number of an erased episode');
  console.log('Series: complete reorder and a move between series, contents and schedules unchanged');

  await channels();
  await pictures();
  await brands();
  await connections();
  await artwork();
  await races();
  await dashboard();

  // The history names actors and records, never contents.
  const audit = JSON.stringify(await db.$queryRawUnsafe('SELECT at,actor,action,kind,record_id,brand_id,details FROM brand_hub.audit WHERE org_id=$1', org.id));
  assert.doesNotMatch(audit, /secret-|Episode |Fixture|uploads|Trail|https?:/);
  for (const action of ['trash', 'restore', 'purge', 'archive', 'disconnect', 'reactivate', 'unassign', 'detach', 'arrange', 'stop-repeat', 'erase-connection', 'erase-file', 'keep-file'])
    assert.ok(audit.includes(`"${action}"`), action);
  assert.ok((await cli('trash', 'history', '--brand', brandId)).results.length);
  await denied(() => call('brandTrashHistory', { brandId }, outsider), /./);
  server.close();
  await db.$disconnect();

  async function channels() {
    const retire = async (id, mode, more = { confirm: true }, key) => call('brandChannelRetire', { channelId: id, version: await revision('integration', id), mode, ...more }, key);
    const [waiting, total] = [await db.post.count({ where: { integrationId: instagram.id, state: 'QUEUE' } }), await db.post.count({ where: { integrationId: instagram.id } })];
    assert.equal(waiting, 35);
    const seen = await retire(instagram.id, 'archive', { dryRun: true });
    assert.deepEqual([seen.ready, seen.needsQueuedDecision, seen.scheduled, seen.postsKept], [false, true, 35, total]);
    await denied(() => retire(instagram.id, 'archive'), /scheduled posts|409/);
    await denied(() => retire(instagram.id, 'trash', { confirm: true, queued: 'draft' }), /409/);
    await denied(() => call('brandChannelRetire', { channelId: instagram.id, version: 1, mode: 'archive', queued: 'draft', confirm: true }), /./);
    await denied(() => retire(instagram.id, 'archive', { queued: 'draft' }), /400/);
    for (const key of [writer, reader, 'two']) await denied(() => retire(instagram.id, 'archive', { confirm: true, queued: 'draft' }, key), /./);
    // The older dashboard and public API routes end in the same rule.
    const { IntegrationsController } = require('/app/apps/backend/dist/apps/backend/src/api/routes/integrations.controller.js');
    const { PublicIntegrationsController } = require('/app/apps/backend/dist/apps/backend/src/public-api/routes/v1/public.integrations.controller.js');
    await denied(async () => IntegrationsController.prototype.deleteChannel.call({ _postService: posts }, org, { id: 'owner' }, { id: instagram.id }), /scheduled posts/);
    await denied(async () => PublicIntegrationsController.prototype.deleteChannel.call({ _postsService: posts }, org, instagram.id), /scheduled posts/);
    const near = await post({ publishDate: new Date(Date.now() - 1000) });
    await denied(() => retire(instagram.id, 'archive', { confirm: true, queued: 'draft' }), /published right now/);
    await db.post.delete({ where: { id: near.id } });

    const start = await dump();
    const done = await retire(instagram.id, 'archive', { confirm: true, queued: 'draft' });
    assert.equal(done.movedToDrafts, 35);
    let end = await dump();
    assert.deepEqual(end.posts.map((p) => p.id), start.posts.map((p) => p.id));
    assert.deepEqual(end.posts.map((p) => ({ ...p, state: 0, updatedAt: 0 })), start.posts.map((p) => ({ ...p, state: 0, updatedAt: 0 })));
    assert.deepEqual([end.documents, end.media, end.files], [start.documents, start.media, start.files]);
    assert.equal(end.posts.filter((p) => p.state === 'QUEUE').length, 0);
    assert.equal(end.posts.filter((p) => p.state === 'PUBLISHED').length, start.posts.filter((p) => p.state === 'PUBLISHED').length);
    assert.equal(running.size, 0, 'no workflow survives');
    let row = await db.integration.findUnique({ where: { id: instagram.id } });
    assert.deepEqual([row.disabled, row.deletedAt, row.token], [true, null, 'secret-token']);
    await call('brandChannelReactivate', { channelId: instagram.id, version: await revision('integration', instagram.id), confirm: true });
    assert.equal(await db.post.count({ where: { organizationId: org.id, state: 'QUEUE' } }), 0, 'reactivation schedules nothing');
    await PublicIntegrationsController.prototype.deleteChannel.call({ _postsService: posts }, org, instagram.id, 'draft');
    row = await db.integration.findUnique({ where: { id: instagram.id } });
    assert.deepEqual([row.deletedAt, row.token, row.refreshToken, row.refreshNeeded], [null, '', '', true], 'a used channel disconnects');
    await denied(async () => call('brandChannelReactivate', { channelId: instagram.id, version: await revision('integration', instagram.id), confirm: true }), /409|reconnect/);
    assert.deepEqual((await dump()).posts.map((p) => p.id), start.posts.map((p) => p.id));

    // Never used: trash, restore disconnected, purge. A channel deleted by an
    // earlier version still has its login, which no restore brings back.
    const avatar = await file('Avatar', null, 700);
    await db.media.delete({ where: { id: avatar.id } });
    const unused = await channel('threads', { picture: avatar.path });
    await cli('channels', 'trash', unused.id + ':' + (await revision('integration', unused.id)), '--confirm');
    row = await db.integration.findUnique({ where: { id: unused.id } });
    assert.ok(row.deletedAt && row.token === '');
    const shown = await file('Shown', null);
    const legacy = await channel('linkedin', { deletedAt: new Date(), picture: shown.path });
    const listed = (await call('brandTrashList', { kinds: ['channel'] })).results;
    assert.deepEqual(listed.map((c) => [c.id, !!c.credentials]).sort(), [[unused.id, false], [legacy.id, true]].sort());
    assert.doesNotMatch(JSON.stringify(listed), /secret-/);
    await settle('restore', [await pick('channel', legacy.id)], {});
    row = await db.integration.findUnique({ where: { id: legacy.id } });
    assert.deepEqual([row.deletedAt, row.token, row.refreshToken, row.refreshNeeded], [null, '', '', true]);
    await retire(legacy.id, 'trash');
    const old = await post({ integrationId: legacy.id, state: 'DRAFT', deletedAt: new Date() });
    assert.deepEqual(await blockersOf('purge', await pick('channel', legacy.id), {}), ['has_posts']);
    role = 'USER';
    await web403('brandTrashRestore', { items: [await pick('channel', legacy.id)], preview: 'x', confirm: true });
    role = 'ADMIN';
    before = await dump();
    const leaving = [await pick('channel', legacy.id), await pick('post', old.id), await pick('channel', unused.id)];
    assert.deepEqual((await preview('purge', leaving, {})).items.filter((i) => i.effects.includes('shared_file_kept')).map((i) => i.id), [legacy.id]);
    const emptied = await settle('purge', leaving, {});
    same(before, await dump(), [legacy.id, old.id, unused.id]);
    assert.deepEqual([emptied.files, emptied.reclaimedBytes], [1, 700]);
    await assert.rejects(fs.stat(avatar.stored), /ENOENT/);
    await fs.stat(shown.stored);
    // Connecting a page again merges the temporary login into the channel.
    const page = await channel('facebook', { internalId: 'merged-page', token: '', refreshToken: '', refreshNeeded: true, disabled: true });
    const login = await channel('facebook', { internalId: 'login', inBetweenSteps: true });
    const [past, planned] = [await post({ integrationId: login.id, state: 'PUBLISHED', releaseId: 'm' }), await post({ integrationId: page.id, state: 'DRAFT' })];
    await integrationRepository.updateIntegration(login.id, { organizationId: org.id, internalId: 'merged-page', name: 'Page', token: 'new-token', inBetweenSteps: false });
    const [survivor, leftover] = [await db.integration.findUnique({ where: { id: page.id } }), await db.integration.findUnique({ where: { id: login.id } })];
    assert.deepEqual([survivor.deletedAt, survivor.disabled, survivor.refreshNeeded, survivor.refreshToken], [null, false, false, 'secret-refresh']);
    assert.ok(leftover.deletedAt && leftover.token === '' && leftover.refreshToken === '');
    for (const { id } of [past, planned]) {
      const now = await db.post.findUnique({ where: { id } });
      assert.deepEqual([now.integrationId, now.deletedAt], [page.id, null]);
    }
    console.log('Channels: posts kept, queued posts only move with a decision, no login comes back');
  }

  async function brands() {
    const { id, version } = await call('brandCreate', { name: 'Side project' });
    const extra = await channel('bluesky');
    await call('brandChannelAssign', { channelId: extra.id, previousBrandId: null, brandId: id });
    const line = await call('brandSeriesSave', { brandId: id, name: 'Inside', episodes: [{ title: 'Kept inside' }] });
    const spareFile = await file('Side file', id);
    const goal = await store.save(org.id, null, 'seo-goal', { brandId: id, goal: { intent: 'Kept intent' } });
    let row = await call('brandGet', { brandId: id });
    await denied(() => call('brandArchive', { brandId: id, version: row.version, confirm: true }), /409 .*has_channels/);
    await call('brandChannelAssign', { channelId: extra.id, previousBrandId: id, brandId: null });
    row = await call('brandGet', { brandId: id });
    await denied(() => call('brandArchive', { brandId: id, version, confirm: true }), /409 .*version_conflict/);
    await denied(() => call('brandArchive', { brandId: id, version: row.version }), /400/);
    await denied(() => call('brandArchive', { brandId: id, version: row.version, confirm: true }, writer), /./);
    role = 'USER';
    await web403('brandArchive', { brandId: id, version: row.version, confirm: true });
    role = 'ADMIN';
    before = await dump();
    const archivePreview = await call('brandArchive', { brandId: id, version: row.version, dryRun: true });
    assert.equal(archivePreview.kept['seo-goal'], 1);
    await cli('brands', 'archive', id, '--version', String(row.version), '--confirm');
    after = await dump();
    same(before, after, [id]);
    assert.ok(!(await call('brandList', {})).some((b) => b.id === id));
    await denied(() => call('brandEditorialList', { brandId: id }), /404/);
    await denied(() => call('brandEpisodeSave', { brandId: id, seriesId: line.id, title: 'Late' }), /404/);
    const ref = (await call('brandTrashList', { kinds: ['brand'] })).results.map(({ kind, id, version }) => ({ kind, id, version }));
    assert.equal(ref.length, 1);
    assert.deepEqual(await blockersOf('purge', ref[0], {}), ['has_records']);
    await settle('restore', ref, {}, allWriter);
    assert.deepEqual((await call('brandGet', { brandId: id })).data, row.data);
    assert.equal((await call('brandEditorialList', { brandId: id })).contents[0].id, line.episodes[0].id);
    assert.equal((await call('brandMediaSearch', { brandId: id })).results[0].id, spareFile.id);
    assert.deepEqual(await store.get(org.id, goal.id, 'seo-goal'), goal);
    // Empty it and erase it completely.
    const empty = await call('brandCreate', { name: 'Empty' });
    const gaId = 'ga4:' + empty.id;
    await store.create(org.id, gaId, 'ga-site', { brandId: empty.id, active: { streamId: '123' } });
    const archive = () => call('brandArchive', { brandId: empty.id, version: empty.version, confirm: true });
    await denied(archive, /409 .*ga_connected/);
    await call('brandAnalyticsConnect', { brandId: empty.id, brandVersion: empty.version, version: 1, streamId: null });
    const project = await call('brandStoreAssign', { brandId: empty.id, action: 'create', version: 0, project: { name: 'Test', playId: 'org.example.store' }, confirm: true });
    const blocked = await call('brandArchive', { brandId: empty.id, version: empty.version, dryRun: true });
    assert.equal(blocked.ready, false);
    assert.deepEqual(codes(blocked.items[0]), ['store_connected']);
    await denied(archive, /409 .*store_connected/);
    const unlinked = await call('brandStoreAssign', { brandId: empty.id, appId: project.appId, action: 'unlink', version: 1, confirm: true });
    const snapshot = await store.save(org.id, null, 'store-report', { brandId: empty.id });
    const otherSnapshot = await store.save(org.id, null, 'store-report', { brandId: rival });
    await archive();
    await call('brandStoreAssign', { brandId: rival, appId: project.appId, action: 'link', version: unlinked.version, confirm: true });
    const [item] = (await call('brandTrashList', { kinds: ['brand'] })).results.map(({ kind, id, version }) => ({ kind, id, version }));
    const effects = (await preview('purge', [item], {})).items[0].effects;
    assert(effects.includes('store_reports_erased:1'));
    assert(effects.includes('web_reports_erased:1'));
    await denied(() => settle('purge', [item], {}, allWriter), /./);
    before = await dump();
    await settle('purge', [item], {});
    const purged = await dump();
    assert.ok(!purged.documents.some((r) => r.id === gaId));
    assert.ok(!purged.documents.some((r) => r.id === snapshot.id));
    assert.deepEqual(await store.get(org.id, otherSnapshot.id, 'store-report'), otherSnapshot);
    assert.equal((await store.get(org.id, project.appId, 'store-project')).data.brandId, rival);
    same(before, purged, [empty.id, gaId, snapshot.id]);
    console.log('Brands: archive refused while in use, restored with every record, empty brand purged');
  }

  async function connections() {
    const { encrypt } = connectionContext({ db, list: store.list, dep });
    const add = (id, kind, data) => db.$executeRawUnsafe('INSERT INTO brand_hub.documents(org_id,id,kind,data) VALUES($1,$2,$3,$4::jsonb)', org.id, id, kind, JSON.stringify(data));
    for (const [provider, platform] of [['meta', 'facebook'], ['google', 'youtube']]) {
      const page = await channel(platform, { internalId: 'page-' + platform, token: 'page-token', refreshToken: 'page-refresh' });
      const grantId = randomUUID(), cacheId = inventoryId(provider + ':owner');
      await add(grantId, 'connection', { provider, name: 'Owner', credentials: encrypt({ token: 'grant-secret', refreshToken: 'grant-secret', rootId: 'owner' }, org.id) });
      await add(cacheId, 'inventory', { identity: 'Owner', refreshedAt: new Date().toISOString(), status: 'ready', warnings: [], resources: encrypt([{ platform, externalId: page.internalId, name: 'Page', token: 'inventory-secret', canConnect: true }], org.id) });
      const read = async () => (await call('brandConnectionList', {})).credentials;
      const grant = (await read()).find((c) => c.id === grantId);
      assert.deepEqual([grant.stored, grant.connected], [true, 1]);
      assert.doesNotMatch(JSON.stringify(await read()), /secret|page-token/);
      const remove = (more, key) => call('brandConnectionRemove', { connectionId: grantId, ...more }, key);
      let seen = await remove({ dryRun: true });
      assert.deepEqual([seen.ready, seen.blockers[0].code], [false, 'connected_channels']);
      await denied(() => remove({ revision: seen.revision, confirm: true }), /409 .*connected_channels/);
      await call('brandChannelRetire', { channelId: page.id, version: await revision('integration', page.id), mode: 'disconnect', confirm: true });
      seen = await remove({ dryRun: true });
      assert.equal(seen.ready, true);
      await denied(() => remove({ revision: '0'.repeat(64), confirm: true }), /409/);
      await denied(() => remove({ revision: seen.revision }), /400/);
      for (const key of [allWriter, purger, outsider]) await denied(() => remove({ revision: seen.revision, confirm: true }, key), /./);
      role = 'USER';
      await web403('brandConnectionRemove', { connectionId: grantId, revision: seen.revision, confirm: true });
      role = 'ADMIN';
      before = await dump();
      await cli('connections', 'remove', grantId, '--revision', seen.revision, '--confirm');
      after = await dump();
      same(before, after, [grantId, cacheId]);
      assert.ok(!after.documents.some((d) => ['connection', 'inventory'].includes(d.kind)));
      assert.ok(!(await read()).some((c) => c.id === grantId));
      // An inventory whose login is already gone is listed and can be erased.
      await add(cacheId, 'inventory', { identity: 'Owner', refreshedAt: new Date().toISOString(), status: 'ready', warnings: [], resources: encrypt([{ platform, externalId: 'gone', name: 'Gone', token: 'inventory-secret' }], org.id) });
      const [orphaned] = (await read()).filter((c) => c.orphaned);
      const last = await call('brandConnectionRemove', { connectionId: orphaned.id, dryRun: true });
      await call('brandConnectionRemove', { connectionId: orphaned.id, revision: last.revision, confirm: true });
    }
    const listed = JSON.stringify(await call('brandTrashList', {}));
    assert.doesNotMatch(listed, /Owner|secret/);
    console.log('Connections: refused while a channel is connected, then erased with grants and inventory, never in the trash');
  }

  async function artwork() {
    const png = (await dep('sharp')({ create: { width: 1200, height: 1200, channels: 3, background: '#335544' } }).png().toBuffer()).toString('base64');
    const asset = await call('brandAssetUpload', { brandId, name: 'Source', role: 'photo', base64: png });
    const select = (focal) => call('brandProfileArtworkSelect', { brandId, assetId: asset.id, slot: 'avatar', channelIds: [facebook.id], fit: 'cover', focalPoint: focal });
    for (const x of [0.2, 0.5, 0.8]) await select({ x, y: 0.5 });
    const versions = async () => (await call('brandProfileArtworkHistory', { brandId, channelIds: [facebook.id] })).versions;
    const list = await versions();
    assert.equal(list.length, 3);
    const chosen = list.find((v) => v.selected), spareVersion = list.at(-1);
    assert.notEqual(chosen.artworkId, spareVersion.artworkId);
    const item = (v) => ({ id: v.artworkId, version: v.revision });
    const remove = (rows, more = { confirm: true }, key) => call('brandProfileArtworkDelete', { brandId, items: rows.map(item), ...more }, key);
    await denied(() => remove([spareVersion, chosen]), /409/);
    await denied(() => remove([spareVersion], {}), /400/);
    await denied(() => remove([spareVersion], { confirm: true }, reader), /./);
    const files = await walk('/uploads/.brand-hub/profiles');
    await cli('profiles', 'delete', spareVersion.artworkId + ':' + spareVersion.revision, '--brand', brandId, '--confirm');
    assert.deepEqual(await walk('/uploads/.brand-hub/profiles'), files);
    assert.deepEqual((await versions()).map((v) => v.version), list.slice(0, 2).map((v) => v.version), 'version numbers stay');
    const trashedArt = async () => (await call('brandTrashList', { brandId, kinds: ['artwork'] })).results.map(({ kind, id, version }) => ({ kind, id, version }));
    await settle('restore', await trashedArt());
    assert.equal((await versions()).length, 3);
    const [again] = (await versions()).filter((v) => v.artworkId === spareVersion.artworkId);
    await remove([again]);
    const outcome = await settle('purge', await trashedArt(), { brandId }, purger);
    assert.ok(outcome.files === 1 && outcome.reclaimedBytes > 0);
    assert.ok((await walk('/uploads/.brand-hub/profiles')).length < files.length);
    assert.deepEqual((await versions()).map((v) => v.version), list.slice(0, 2).map((v) => v.version));
    // The source image was only used by versions that are still there.
    assert.deepEqual(codes((await call('brandAssetDelete', { brandId, items: refs([asset]), dryRun: true })).items[0]), ['profile_history']);
    const unused = await call('brandAssetUpload', { brandId, name: 'Unused', role: 'photo', base64: png });
    await call('brandAssetDelete', { brandId, items: refs([unused]), confirm: true });
    const [privateItem] = (await call('brandTrashList', { brandId, kinds: ['asset'] })).results;
    await settle('purge', [{ kind: 'asset', id: privateItem.id, version: privateItem.version }]);
    await assert.rejects(fs.stat('/uploads/.brand-hub/' + unused.id + '.png'), /ENOENT/);

    // Leftover private files: only old ones that nothing mentions.
    const orphan = randomUUID(), fresh = randomUUID();
    for (const name of [orphan, fresh]) await fs.writeFile('/uploads/.brand-hub/' + name + '.png', Buffer.alloc(700));
    const observed = createHash('sha256').update('old').digest('hex');
    await fs.mkdir('/uploads/.brand-hub/profiles/observed', { recursive: true });
    await fs.writeFile('/uploads/.brand-hub/profiles/observed/' + observed, 'old');
    for (const name of [orphan + '.png', 'profiles/observed/' + observed, asset.id + '.png']) await fs.utimes('/uploads/.brand-hub/' + name, new Date(1e12), new Date(1e12));
    const leftovers = (await call('brandTrashList', { kinds: ['file'] })).results;
    assert.deepEqual(leftovers.map((f) => f.id).sort(), ['asset/' + orphan + '.png', 'observed/' + observed]);
    await denied(() => preview('purge', [{ kind: 'file', id: 'asset/../../etc', version: 1 }], {}).then((p) => { if (!p.ready) throw Error('blocked'); }), /blocked/);
    const swept = await settle('purge', leftovers.map(({ kind, id, version }) => ({ kind, id, version })), {});
    assert.deepEqual([swept.files, swept.reclaimedBytes], [2, 703]);
    await fs.stat('/uploads/.brand-hub/' + fresh + '.png');
    await fs.stat('/uploads/.brand-hub/' + asset.id + '.png');
    console.log('Artwork: selected versions kept, unused versions and leftover files purged with their bytes');
  }

  // A channel keeps one picture: the copy it replaces leaves the storage too.
  async function pictures() {
    const { id: workspace } = await db.organization.create({ data: { name: 'Pictures' } });
    const { storage } = integrations;
    const stored = async () => (await fs.readdir('/uploads')).filter((name) => name.startsWith('avatar-')).map((name) => process.env.FRONTEND_URL + '/uploads/' + name).sort();
    let failing = false;
    // Only the download from the platform is a fixture, the files are real.
    integrations.storage = {
      uploadSimple: async (url) => {
        if (url.endsWith('broken')) throw Error('Unsupported file type.');
        const name = 'avatar-' + randomUUID() + '.png';
        await fs.writeFile('/uploads/' + name, url);
        return process.env.FRONTEND_URL + '/uploads/' + name;
      },
      removeFile: async (url) => { if (failing) throw Error('storage'); await storage.removeFile(url); },
    };
    const connect = async (picture, internalId = 'person') =>
      (await integrations.createOrUpdateIntegration(undefined, false, workspace, 'Fixture', picture, 'social', internalId, 'facebook', 'token', '', 3600, 'fixture', internalId === 'person')).picture;

    const first = await connect('https://platform.example/one', 'page');
    assert.deepEqual(await stored(), [first]);
    // A token refresh passes the stored picture, or none at all.
    for (const same of [first, undefined, '', 'https://platform.example/broken']) assert.equal(await connect(same, 'page'), first);
    assert.deepEqual(await stored(), [first]);
    const second = await connect('https://platform.example/two', 'page');
    assert.notEqual(second, first);
    assert.deepEqual(await stored(), [second]);
    // A file of the library or of another channel is not a copy of this one.
    const library = await db.media.create({ data: { name: 'library', path: second, organizationId: other.id } });
    const third = await connect('https://platform.example/three', 'page');
    assert.deepEqual(await stored(), [second, third].sort());
    await db.media.delete({ where: { id: library.id } });
    const twin = await db.integration.create({ data: { organizationId: other.id, internalId: 'twin', name: 'Twin', picture: third, providerIdentifier: 'facebook', type: 'social', token: '' } });
    const fourth = await connect('https://platform.example/four', 'page');
    assert.deepEqual(await stored(), [second, third, fourth].sort());
    await db.integration.delete({ where: { id: twin.id } });
    const attached = await post({ image: image({ id: 'x', path: fourth }) });
    const fifth = await connect('https://platform.example/five', 'page');
    const written = await post({ content: '<img src="' + fifth + '">' });
    const sixth = await connect('https://platform.example/six', 'page');
    assert.deepEqual(await stored(), [second, third, fourth, fifth, sixth].sort());
    await db.post.deleteMany({ where: { id: { in: [attached.id, written.id] } } });
    // A storage that does not answer never stops a connection.
    failing = true;
    const seventh = await connect('https://platform.example/seven', 'page');
    assert.deepEqual(await stored(), [second, third, fourth, fifth, sixth, seventh].sort());
    failing = false;
    // Whatever address the server of a customer gives, it is copied, and no
    // spelling of it ever removes a file of someone else.
    const target = await file('Target', null), address = process.env.FRONTEND_URL + '/uploads/';
    const name = target.stored.split('/').pop();
    const crafted = ['imagedelivery.net/../2027/' + name, '2027/' + name, '2027/' + name + '/.', '2027/' + name + '?x'];
    assert.notEqual(await connect(address + crafted[0], 'page'), address + crafted[0]);
    for (const path of crafted) {
      await db.integration.updateMany({ where: { organizationId: workspace, internalId: 'page' }, data: { picture: address + path } });
      await connect('https://platform.example/next', 'page');
      await fs.stat(target.stored);
    }
    for (const url of await stored()) await storage.removeFile(url);

    // Choosing the page after a new login: the photo of the person leaves too,
    // and never stays on a page without a picture of its own.
    const choose = async (id, picture) => {
      integrations._integrationManager = { getSocialIntegration: () => ({ fetchPageInformation: async () => ({ id, name: 'Page', access_token: 'token', picture, username: 'page' }) }) };
      const person = await connect('https://platform.example/person');
      const row = await db.integration.findFirst({ where: { organizationId: workspace, internalId: 'person' } });
      assert.equal(row.picture, person);
      await integrations.saveProviderPage(workspace, row.id, {});
      return (await db.integration.findFirst({ where: { organizationId: workspace, internalId: id } })).picture;
    };
    const own = await choose('page', 'https://platform.example/page');
    assert.deepEqual(await stored(), [own]);
    for (const [id, picture, expected] of [['page', 'https://platform.example/broken', own], ['page', '', own], ['new', 'https://platform.example/broken', null], ['empty', undefined, null]]) {
      assert.equal(await choose(id, picture), expected);
      assert.deepEqual(await stored(), [own]);
    }
    for (const url of await stored()) await storage.removeFile(url);
    integrations.storage = storage;
    console.log('Pictures: one stored copy for each channel, files in use kept');
  }

  // Hold the workspace lock so both requests wait, then release them.
  async function contend(...actions) {
    let results;
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', org.id);
      results = Promise.allSettled(actions.map(async (action, i) => {
        await new Promise((resolve) => setTimeout(resolve, i * 60));
        return action();
      }));
      await new Promise((resolve) => setTimeout(resolve, 400));
    }, { timeout: 10000 });
    return results;
  }
  async function races() {
    const wins = {};
    const race = async (label, one, two) => {
      const outcome = await contend(one, two);
      assert.equal(outcome.filter((r) => r.status === 'fulfilled').length, 1, label + ' ' + outcome.map((r) => r.reason?.message || 'ok'));
      (wins[label] ||= []).push(outcome[0].status === 'fulfilled' ? 1 : 2);
    };
    const episodes = (await call('brandSeriesSave', { brandId, name: 'Race', episodes: ['A', 'B', 'C'].map((title) => ({ title })) })).episodes;
    const toTrash = async (row) => { const v = (await plan()).contents.find((c) => c.id === row.id); await call('brandEditorialDelete', { brandId, kind: 'episode', items: refs([v]), confirm: true }); return { kind: 'episode', id: row.id, version: v.version + 1 }; };
    for (const flip of [false, true]) {
      const item = await toTrash(episodes[flip ? 1 : 0]);
      const [r, p] = [await preview('restore', [item]), await preview('purge', [item])];
      const both = [
        () => call('brandTrashRestore', { brandId, items: [item], preview: r.preview, confirm: true }),
        () => call('brandTrashPurge', { brandId, items: [item], preview: p.preview, phrase: p.phrase, confirm: true }),
      ];
      await race('restore/purge', ...(flip ? both.reverse() : both));
      const shot = await file('Race ' + flip);
      const mediaRef = { id: shot.id, version: await revision('media', shot.id) };
      const uses = [
        () => call('brandMediaDelete', { brandId, items: [mediaRef], confirm: true }),
        () => call('brandEditionSave', { brandId, episodeId: approved[1].id, channelId: facebook.id, format: 'Post', text: 'Race ' + flip, mediaIds: [shot.id] }),
      ];
      await race('media delete/edition', ...(flip ? uses.reverse() : uses));
    }
    const twice = await toTrash(episodes[2]);
    const p = await preview('purge', [twice]);
    const again = () => call('brandTrashPurge', { brandId, items: [twice], preview: p.preview, phrase: p.phrase, confirm: true });
    await race('purge twice', again, again);

    // The library deletes a file while the calendar saves a post that uses it.
    for (let i = 0; i < 6; i++) {
      const shot = await file('Calendar race ' + i);
      const save = () => postRepository.createOrUpdatePost('draft', org.id, new Date(Date.now() + day).toISOString(), { integration: { id: facebook.id }, settings: { __type: 'facebook' }, value: [{ content: 'Race', image: [{ id: shot.id, path: shot.path }] }] }, []);
      const drop = () => media.deleteMedia(org.id, shot.id);
      const outcome = await Promise.allSettled(i % 2 ? [save(), drop()] : [drop(), save()]);
      assert.equal(outcome.filter((r) => r.status === 'fulfilled').length, 1, outcome.map((r) => r.reason?.message || 'ok').join(' | '));
      const now = await db.media.findUnique({ where: { id: shot.id } });
      assert.equal(!now.deletedAt, (await db.post.count({ where: { image: { contains: shot.path }, deletedAt: null } })) === 1);
    }
    // Two people delete the same revision of a post, one of them edits it.
    const row = await post({ integrationId: facebook.id });
    // A revision is a time in milliseconds, so the edit needs a later one.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const outcome = await Promise.allSettled([posts.deletePost(org.id, row.group, row.updatedAt, 'a'), db.post.updateMany({ where: { id: row.id, updatedAt: row.updatedAt, deletedAt: null }, data: { content: 'edited' } }).then(({ count }) => { if (!count) throw Error('lost'); })]);
    assert.equal(outcome.filter((r) => r.status === 'fulfilled').length, 1);
    console.log('Races passed: ' + JSON.stringify(wins));
  }

  // The served pages with their real scripts and requests.
  async function dashboard() {
    const { JSDOM, VirtualConsole } = dep('jsdom');
    const screen = await call('brandSeriesSave', { brandId, name: 'Screen', episodes: ['One', 'Two', 'Three'].map((title) => ({ title })) });
    await call('brandEditorialDelete', { brandId, kind: 'episode', items: refs([screen.episodes[0], screen.episodes[2]]), confirm: true });
    const picture = await file('Screen picture');
    const lonely = await channel('mastodon', { name: 'Lonely channel' });
    await call('brandChannelAssign', { channelId: lonely.id, previousBrandId: null, brandId });
    const problems = [], virtualConsole = new VirtualConsole();
    virtualConsole.on('jsdomError', (error) => /CSS stylesheet|Not implemented/.test(error.message) || problems.push(error.message));
    const { window } = await JSDOM.fromURL(origin + '/hub/#trash', {
      runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole,
      beforeParse(view) {
        // The channel list belongs to the upstream API, which is not mounted here.
        view.fetch = async (route, options = {}) => route === '/api/integrations/list' ? Response.json({ integrations: [{ id: lonely.id, name: lonely.name, originalName: lonely.name, time: JSON.parse(lonely.postingTimes), additionalSettings: lonely.additionalSettings }] }) : fetch(new URL(route, origin), { ...options, headers: { ...options.headers, origin: process.env.FRONTEND_URL } });
        Object.assign(view.HTMLDialogElement.prototype, {
          showModal() { this.open = true; }, close() { this.open = false; this.dispatchEvent(new view.Event('close')); },
        });
        view.HTMLElement.prototype.scrollIntoView = () => {};
        view.scrollTo = () => {};
        view.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
      },
    });
    const $ = (selector) => window.document.querySelector(selector);
    const button = (text, root = window.document) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(text) && !b.hidden && !b.disabled);
    const until = async (check, label) => {
      for (let i = 0; i < 200; i++) {
        const value = await check();
        if (value) return value;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw Error(`Dashboard: ${label} · ${problems.join(' | ')} · ${$('#toast')?.textContent} · ${$('#dialog')?.textContent.slice(0, 500)} · ${$('#app')?.textContent.slice(0, 600)}`);
    };
    const dialog = (text) => until(() => $('#dialog').open && $('#dialog').textContent.includes(text) && $('#dialog'), text);
    const submit = () => $('#dialog form').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    const clean = () => assert.doesNotMatch(window.document.body.innerHTML, /undefined|\[object Object\]|NaN/);
    const go = (hash) => { window.location.hash = hash; };
    const checkbox = (id) => $(`#trash-list input[value="episode:${id}"]`);

    await until(() => checkbox(screen.episodes[0].id), 'trash list');
    assert.ok($('#trash-restore').disabled && $('#trash-purge').disabled, 'nothing is selected by default');
    clean();
    checkbox(screen.episodes[0].id).click();
    button('Ripristina').click();
    await dialog('Nessun post verrà programmato');
    submit();
    await until(() => !checkbox(screen.episodes[0].id), 'restored');
    checkbox(screen.episodes[2].id).click();
    button('Elimina per sempre').click();
    await dialog('PURGE 1');
    let state = await dump();
    $('#dialog [name=phrase]').value = 'PURGE';
    submit();
    await until(() => /frase/.test($('#dialog').textContent + $('#toast').textContent), 'wrong phrase');
    assert.deepEqual(await dump(), state);
    $('#dialog [name=phrase]').value = 'PURGE 1';
    submit();
    await until(async () => !(await dump()).documents.some((d) => d.id === screen.episodes[2].id), 'purged');
    go('#trash/history');
    await until(() => /Eliminato per sempre/.test($('#app').textContent), 'history');
    clean();

    go('#' + brandId + '/contents/series/' + screen.id);
    (await until(() => button('Ordina episodi'), 'arrange')).click();
    await dialog('Ordina Screen');
    $('[data-move="1"][data-by="-1"]').click();
    submit();
    await until(async () => (await dump()).documents.find((d) => d.id === screen.episodes[1].id).data.position < (await dump()).documents.find((d) => d.id === screen.episodes[0].id).data.position, 'new order');

    go('#' + brandId + '/files');
    go('#' + brandId + '/media');
    go('#' + brandId);
    (await until(() => $('#retire-' + lonely.id), 'channel action')).click();
    await dialog('Gestisci Lonely channel');
    $('#retire-channel').click();
    await dialog('Archivia o disconnetti Lonely channel');
    $('#dialog [value=disconnect]').click();
    submit();
    await until(() => button('Conferma', $('#dialog')), 'channel preview');
    clean();
    submit();
    await until(async () => (await db.integration.findUnique({ where: { id: lonely.id } })).token === '', 'channel disconnected');
    (await until(() => $('#stale-links'), 'links')).click();
    await dialog('Collegamenti da sistemare');
    window.eval(`removeMedia({ id: ${JSON.stringify(picture.id)}, version: ${await revision('media', picture.id)} }, ${JSON.stringify(brandId)}, async () => {})`);
    await dialog('Elimina file');
    submit();
    await until(async () => (await db.media.findUnique({ where: { id: picture.id } })).deletedAt, 'media deleted');
    go('#agents');
    await until(() => /Agenti e API/.test($('#app').textContent), 'agents');
    (await until(() => $('#archive-brand') || (go('#' + brandId), $('#archive-brand')), 'archive')).click();
    await dialog('Operazione non disponibile');
    assert.ok(!$('#dialog [type=submit]'));
    clean();
    assert.deepEqual(problems, []);
    window.close();
    console.log('Dashboard: restore, typed purge, history, order, channel, links and media passed');
  }
}

test().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
