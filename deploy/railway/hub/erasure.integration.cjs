// Run only in a disposable production image and PostgreSQL instance (see README).
// Accounts are deleted through the compiled upstream service, then erased here.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { randomUUID, createHash } = require('node:crypto');
const dep = require('node:module').createRequire('/app/package.json');
const libs = '/app/apps/backend/dist/libraries/nestjs-libraries/src/';
const { createStore } = require('./store.cjs');
const { createErasure, startErasure, waitingDays } = require('./erasure.cjs');
const { issue } = require('./access.cjs');
const usage = require('./usage.cjs');
const day = 86400000;

async function test() {
  assert.equal(process.env.BRAND_HUB_TEST_DB, 'disposable');
  // Off unless the installation asks for it with a valid number of days.
  assert.equal(waitingDays(undefined), null);
  assert.equal(waitingDays(''), null);
  for (const value of ['0', '7', '-1', '1.5', 'true', '30']) assert.equal(waitingDays(value), null, value);
  assert.equal(waitingDays('2'), 2);

  const { PrismaClient, Prisma } = dep('@prisma/client');
  const db = new PrismaClient();
  await db.$executeRawUnsafe('CREATE SCHEMA IF NOT EXISTS brand_hub');
  await db.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS brand_hub.documents (org_id text NOT NULL,id text NOT NULL,kind text NOT NULL,version integer NOT NULL DEFAULT 1,data jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(org_id,id))');
  for (const name of ['access', 'usage', 'trash']) await require('./' + name + '.cjs').initialize(db);
  await require('./social-history.cjs').createHistory(db, null, null).initialize();
  assert.equal(startErasure({ db }), undefined);

  const load = (file, name) => require(libs + file + '.js')[name];
  const prisma = require(libs + 'database/prisma/prisma.service.js');
  const table = new prisma.PrismaRepository(db), transaction = new prisma.PrismaTransaction(db);
  const encryption = new (load('services/encryption.service', 'EncryptionService'))();
  const users = new (load('database/prisma/users/users.service', 'UsersService'))(
    new (load('database/prisma/users/users.repository', 'UsersRepository'))(table, transaction),
    new (load('database/prisma/organizations/organization.repository', 'OrganizationRepository'))(table, table, table),
    new (load('database/prisma/integrations/integration.repository', 'IntegrationRepository'))(table, table, table, table, table, table, encryption),
    {},
  );

  const root = '/uploads/.brand-hub';
  await fs.mkdir(root + '/profiles/observed', { recursive: true });
  const store = createStore(db, dep('sharp'), root);
  const publicUrl = (name) => process.env.FRONTEND_URL + '/uploads/' + name;
  const upload = async (name) => { await fs.writeFile('/uploads/' + name, name); return publicUrl(name); };
  const exists = (path) => fs.stat(path).then(() => true, () => false);
  const document = (org, id, kind, data) =>
    db.$executeRawUnsafe('INSERT INTO brand_hub.documents(org_id,id,kind,data) VALUES($1,$2,$3,$4::jsonb)', org, id, kind, JSON.stringify(data));

  // One row in every table that belongs to a workspace, and every kind of file.
  const shared = await upload('shared-' + randomUUID() + '.png');
  // A post can name any address, also another spelling of someone else's file.
  const victim = await upload('victim-' + randomUUID() + '.png');
  const spelled = [victim, victim.replace('/uploads/', '/uploads/./'), victim.replace('/uploads/', '/uploads//'), victim.replace(process.env.FRONTEND_URL, ''), victim.replace('/uploads/', '/uploads/x/../')];
  async function workspace(name, { owner, member }) {
    const org = (await db.organization.create({ data: { name } })).id;
    const own = { organizationId: org };
    await db.userOrganization.create({ data: { ...own, userId: owner, role: 'SUPERADMIN' } });
    if (member) await db.userOrganization.create({ data: { ...own, userId: member, role: 'USER' } });
    const file = (label) => upload(label + '-' + randomUUID() + '.png');
    const urls = { media: await file('media'), thumbnail: await file('thumbnail'), clip: await file('clip'), picture: await file('picture'), pasted: await file('pasted') };
    const media = await db.media.create({ data: { ...own, name: 'a.png', path: urls.media, thumbnail: urls.thumbnail } });
    await db.media.create({ data: { ...own, name: 'gone.png', path: shared, deletedAt: new Date() } });
    const customer = await db.customer.create({ data: { orgId: org, name: 'Client' } });
    const channel = await db.integration.create({ data: { ...own, name: 'Trail Notes', providerIdentifier: 'youtube', internalId: randomUUID(), token: 'channel-secret', refreshToken: 'refresh-secret', type: 'social', picture: urls.picture, customerId: customer.id } });
    const post = (data) => db.post.create({ data: { ...own, integrationId: channel.id, content: 'Private text', publishDate: new Date(), group: randomUUID(), ...data } });
    const parent = await post({ image: JSON.stringify([{ id: 'x', path: urls.pasted }, { id: 'y', path: 'https://example.org/external.png' }]) });
    await post({ parentPostId: parent.id });
    const comment = await db.comments.create({ data: { ...own, postId: parent.id, userId: owner, content: 'Owner note' } });
    await db.comments.create({ data: { ...own, postId: parent.id, userId: member || owner, displayName: 'Teammate', parentId: comment.id, content: 'Reply' } });
    await db.errors.create({ data: { ...own, message: 'failed', platform: 'youtube', postId: parent.id } });
    const tag = await db.tags.create({ data: { orgId: org, name: 'tag', color: '#fff' } });
    await db.tagsPosts.create({ data: { postId: parent.id, tagId: tag.id } });
    const hook = await db.webhooks.create({ data: { ...own, name: 'hook', url: 'https://example.org' } });
    await db.integrationsWebhooks.create({ data: { integrationId: channel.id, webhookId: hook.id } });
    await db.plugs.create({ data: { ...own, integrationId: channel.id, plugFunction: 'f', data: '{}', activated: true } });
    await db.exisingPlugData.create({ data: { integrationId: channel.id, methodName: 'm', value: 'v' } });
    const clipping = await db.clipping.create({ data: { ...own, url: 'https://example.org', integrations: '[]' } });
    await db.clippingClip.create({ data: { clippingId: clipping.id, title: 't', content: 'c', start: 0, end: 1, path: urls.clip } });
    await db.autoPost.create({ data: { ...own, title: 't', content: 'c', onSlot: false, syncLast: false, url: 'https://example.org', active: false, lastUrl: '', addPicture: false, generateContent: false, integrations: '[]' } });
    await db.sets.create({ data: { ...own, name: 's', content: '{}' } });
    await db.signatures.create({ data: { ...own, content: 's', autoAdd: false } });
    await db.notifications.create({ data: { ...own, content: 'n' } });
    await db.credits.create({ data: { ...own, credits: 1 } });
    await db.gitHub.create({ data: { ...own, token: 'github-secret' } });
    await db.thirdParty.create({ data: { ...own, identifier: 'i', name: 'n', internalId: randomUUID(), apiKey: 'third-secret' } });
    await db.subscription.create({ data: { ...own, subscriptionTier: 'STANDARD', period: 'MONTHLY', totalChannels: 5, deletedAt: new Date() } });
    await db.usedCodes.create({ data: { orgId: org, code: randomUUID() } });
    const oauth = await db.oAuthApp.create({ data: { ...own, name: 'app', redirectUrl: 'https://example.org', clientId: randomUUID(), pictureId: media.id } });
    await db.oAuthAuthorization.create({ data: { ...own, oauthAppId: oauth.id, userId: owner } });
    await db.oAuthSelfHostedAuthorization.create({ data: { oauthAppId: oauth.id, mcpUrl: 'https://example.org', apiKey: 'k' } });
    await db.user.update({ where: { id: owner }, data: { pictureId: media.id } });
    const thread = randomUUID(), at = { createdAt: new Date(), updatedAt: new Date() };
    await db.mastra_threads.create({ data: { id: thread, resourceId: org, title: 'Chat', ...at } });
    await db.mastra_messages.create({ data: { id: randomUUID(), thread_id: thread, content: 'Private chat', role: 'user', type: 'text', createdAt: at.createdAt } });
    await db.mastra_resources.create({ data: { id: org, ...at } });

    // Hub records with private images, credentials, keys and samples.
    const brand = randomUUID(), asset = randomUUID(), trashed = randomUUID(), art = randomUUID();
    const observed = createHash('sha256').update(org).digest('hex');
    await document(org, brand, 'brand', { name, channelIds: [channel.id], logoId: asset });
    await document(org, asset, 'asset', { brandId: brand, name: 'Logo' });
    await document(org, trashed, 'deletion', { kind: 'asset', brandId: brand, data: { name: 'Old' } });
    await document(org, randomUUID(), 'profile-artwork', { brandId: brand, folder: art });
    await document(org, randomUUID(), 'profile-audit', { brandId: brand, before: { sha256: observed } });
    await document(org, 'meta-' + randomUUID(), 'meta-credentials', { token: 'hub-secret' });
    for (const id of [asset, trashed]) await fs.writeFile(root + '/' + id + '.png', 'image');
    await fs.mkdir(root + '/profiles/' + art);
    await fs.writeFile(root + '/profiles/' + art + '/image.png', 'artwork');
    await fs.writeFile(root + '/profiles/observed/' + observed, 'observed');
    // Reading a profile protects a recent copy, and these are from before.
    await fs.utimes(root + '/profiles/observed/' + observed, new Date(1e12), new Date(1e12));
    const { key } = await issue(db, org, { name: 'QA', brandIds: null });
    assert.ok(key);
    await db.$executeRawUnsafe("INSERT INTO brand_hub.social_samples VALUES($1,$2,$3,$4,'24',now(),'{\"Views\":1}')", org, brand, channel.id, parent.id);
    await usage.record(db, org, 'user:' + owner, 'archive', [{ kind: 'brand', id: brand }]);
    return {
      id: org, channel: channel.id,
      files: [...Object.values(urls).map((u) => u.replace(process.env.FRONTEND_URL, '')),
        ...[asset + '.png', trashed + '.png', 'profiles/' + art, 'profiles/observed/' + observed].map((f) => root + '/' + f)],
    };
  }
  const person = async (name) => (await db.user.create({ data: { email: name + '-' + randomUUID() + '@example.org', name, password: 'x', providerName: 'LOCAL', timezone: 0, activated: true } })).id;
  const [leaving, staying, waiting] = [await person('leaving'), await person('staying'), await person('waiting')];
  const agency = await db.socialMediaAgency.create({ data: { userId: leaving, name: 'a', shortDescription: 's', description: 'd' } });
  await db.socialMediaAgencyNiche.create({ data: { agencyId: agency.id, niche: 'travel' } });
  await db.itemUser.create({ data: { userId: leaving, key: 'k' } });
  const gone = await workspace('Leaving workspace', { owner: leaving, member: staying });
  const kept = await workspace('Staying workspace', { owner: staying, member: leaving });
  const later = await workspace('Waiting workspace', { owner: waiting });
  await db.media.create({ data: { organizationId: kept.id, name: 'victim.png', path: victim } });
  await db.post.create({ data: { organizationId: gone.id, integrationId: gone.channel, content: 'Borrowed', publishDate: new Date(), group: randomUUID(), image: JSON.stringify(spelled.map((path) => ({ id: 'z', path }))) } });

  // Every table with a workspace, read from the schema: a new one must be added
  // to the fixtures and to the erasure. The first is a marketplace leftover.
  const unused = ['MessagesGroup'];
  const owned = Prisma.dmmf.datamodel.models.flatMap((m) =>
    m.fields.filter((f) => f.type === 'Organization' && f.relationFromFields?.length && !unused.includes(m.name) && f.relationName !== 'submittedForOrg')
      .map((f) => [m.name[0].toLowerCase() + m.name.slice(1), f.relationFromFields[0]]));
  assert.ok(owned.length > 20);
  const hub = (await db.$queryRawUnsafe("SELECT table_name AS name FROM information_schema.columns WHERE table_schema='brand_hub' AND column_name='org_id'")).map((t) => t.name);
  assert.ok(hub.length >= 5);
  const count = async (org) => {
    const result = {};
    for (const [model, field] of owned) result[model] = await db[model].count({ where: { [field]: org } });
    for (const name of hub) result[name] = (await db.$queryRawUnsafe(`SELECT count(*)::int AS n FROM brand_hub.${name} WHERE org_id=$1`, org))[0].n;
    result.chats = await db.mastra_threads.count({ where: { resourceId: org } }) + await db.mastra_resources.count({ where: { id: org } });
    return result;
  };
  const before = { gone: await count(gone.id), kept: await count(kept.id), later: await count(later.id) };
  for (const [name, n] of Object.entries(before.gone)) if (name !== 'reclaim') assert.ok(n > 0, 'no fixture for ' + name);

  // Nobody asked: nothing changes, whatever the age of the data.
  let now = Date.now() + 30 * day;
  let broken = false;
  const disk = { removeFile: async (url) => { if (broken) throw Object.assign(Error('storage'), { code: 'EIO' }); await fs.rm('/uploads/' + url.split('/').pop()); } };
  const { sweep } = createErasure({ db, store, storage: () => disk }, 2, () => now);
  const nothing = { workspaces: 0, people: 0, failed: 0, files: 0, keptFiles: 0, failedFiles: 0 };
  assert.deepEqual(await sweep(), nothing);

  await users.deleteAccount(leaving);
  const hidden = await db.integration.findUnique({ where: { id: gone.channel } });
  assert.ok(hidden.deletedAt && !/secret/.test(hidden.token + hidden.refreshToken), 'credentials are unusable at once');
  assert.ok(hidden.picture, 'the picture leaves with its file');
  // Still inside the waiting time.
  now = Date.now() + 2 * day - 3600000;
  assert.deepEqual(await sweep(), nothing);
  assert.equal(await db.organization.count({ where: { id: gone.id } }), 1);

  // The rows go in one step. A storage failure leaves only files to retry.
  now = Date.now() + 2 * day + 60000;
  broken = true;
  const [first, overlap] = await Promise.all([sweep(), sweep()]);
  assert.equal(overlap, null);
  assert.deepEqual([first.workspaces, first.people, first.failed, first.failedFiles], [1, 1, 0, 5]);
  assert.equal(await db.organization.count({ where: { id: gone.id } }), 0);
  assert.equal(await db.user.count({ where: { id: leaving } }), 0);
  assert.equal((await count(gone.id)).reclaim, 5);
  await db.user.update({ where: { id: waiting }, data: { deletedAt: new Date(now) } });
  broken = false;
  const second = await sweep();
  assert.deepEqual([second.workspaces, second.people, second.files, second.failedFiles], [0, 0, 5, 0]);
  for (const [name, n] of Object.entries(await count(gone.id))) assert.equal(n, 0, name);
  for (const file of gone.files) assert.equal(await exists(file), false, file);
  assert.ok(await exists(victim.replace(process.env.FRONTEND_URL, '')), 'another spelling never removes a file in use');
  assert.ok(await exists(shared.replace(process.env.FRONTEND_URL, '')), 'a file used by another workspace stays');
  assert.deepEqual(await sweep(), nothing);

  // The other workspaces keep every row and file. Only the author is missing.
  const after = await count(kept.id);
  assert.equal(after.userOrganization, 1);
  assert.deepEqual({ ...after, userOrganization: 2 }, before.kept);
  assert.deepEqual(await count(later.id), before.later);
  for (const file of [...kept.files, ...later.files]) assert.ok(await exists(file), file);
  const comments = await db.comments.findMany({ where: { organizationId: kept.id }, orderBy: { createdAt: 'asc' } });
  assert.deepEqual(comments.map((c) => [c.userId, c.content]), [[staying, 'Owner note'], [null, 'Reply']]);
  console.log('Erasure: off by default, waits, erases every owned row and file, retries storage, other workspaces untouched');
}
test().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
