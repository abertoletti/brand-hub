// Run only in a disposable production image and PostgreSQL instance (see README).
// The limits of the plans, with billing on and on a private instance without it.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const dep = require('node:module').createRequire('/app/package.json');
const backend = '/app/apps/backend/dist/';
const libs = backend + 'libraries/nestjs-libraries/src/';
const { createStore } = require('./store.cjs');
const { issue, resolve } = require('./access.cjs');
const usage = require('./usage.cjs');
const { prepare } = require('./composer.cjs');
const { createLifecycle } = require('./lifecycle.cjs');

async function test() {
  assert.equal(process.env.BRAND_HUB_TEST_DB, 'disposable');
  const { PrismaClient } = dep('@prisma/client');
  const db = new PrismaClient();
  await db.$executeRawUnsafe('CREATE SCHEMA IF NOT EXISTS brand_hub');
  await db.$executeRawUnsafe('CREATE TABLE IF NOT EXISTS brand_hub.documents (org_id text NOT NULL,id text NOT NULL,kind text NOT NULL,version integer NOT NULL DEFAULT 1,data jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(org_id,id))');
  for (const name of ['access', 'usage', 'trash']) await require('./' + name + '.cjs').initialize(db);

  const load = (file, name) => require(libs + file + '.js')[name];
  const { pricing } = require(libs + 'database/prisma/subscriptions/pricing.js');
  const { PrismaRepository } = require(libs + 'database/prisma/prisma.service.js');
  const table = new PrismaRepository(db);
  const encryption = new (load('services/encryption.service', 'EncryptionService'))();
  const manager = new (load('integrations/integration.manager', 'IntegrationManager'))();
  const organizations = new (load('database/prisma/organizations/organization.service', 'OrganizationService'))(
    new (load('database/prisma/organizations/organization.repository', 'OrganizationRepository'))(table, table, table),
    { sendEmail: async () => {} }, { invitation: async () => {} },
  );
  const integrations = new (load('database/prisma/integrations/integration.service', 'IntegrationService'))(
    new (load('database/prisma/integrations/integration.repository', 'IntegrationRepository'))(table, table, table, table, table, table, encryption),
    { getAutoposts: async () => [] }, manager,
  );
  const subscriptions = new (load('database/prisma/subscriptions/subscription.service', 'SubscriptionService'))(
    new (load('database/prisma/subscriptions/subscription.repository', 'SubscriptionRepository'))(table, table, table, table, table),
    integrations, organizations,
  );
  const posts = new (load('database/prisma/posts/posts.service', 'PostsService'))(
    new (load('database/prisma/posts/posts.repository', 'PostsRepository'))(table, table, table, table, table, table, encryption, {}),
    manager, integrations, {}, {}, {}, {}, {}, subscriptions,
  );
  const { PermissionsService } = require(backend + 'apps/backend/src/services/auth/permissions/permissions.service.js');
  const { Sections, AuthorizationActions } = require(backend + 'apps/backend/src/services/auth/permissions/permission.exception.class.js');
  const permissions = new PermissionsService(subscriptions, posts, integrations, { getTotal: async () => 0 });
  const allowed = async (org, section, provider) =>
    (await permissions.check(org.id, org.createdAt, 'ADMIN', [[AuthorizationActions.Create, section]], undefined, provider)).can(AuthorizationActions.Create, section);

  const store = createStore(db, dep('sharp'), '/uploads/.brand-hub');
  const workspace = async (tier, data = {}) => {
    const org = await db.organization.create({ data: { name: 'Plan ' + (tier || 'FREE'), paymentId: 'cus_' + randomUUID(), ...data } });
    if (tier)
      await db.subscription.create({ data: { organizationId: org.id, subscriptionTier: tier, period: 'MONTHLY', totalChannels: pricing[tier].channel } });
    return org;
  };
  const connect = (org, providerIdentifier, data = {}) =>
    db.integration.create({ data: { organizationId: org.id, name: providerIdentifier, providerIdentifier, internalId: randomUUID(), token: 't', type: 'social', ...data } });
  const join = async (org, role, createdAt) => {
    const user = await db.user.create({ data: { email: randomUUID() + '@example.org', providerName: 'LOCAL', timezone: 0 } });
    await db.userOrganization.create({ data: { organizationId: org.id, userId: user.id, role, createdAt } });
    return user.id;
  };
  const post = (org, channel, data = {}) =>
    db.post.create({ data: { organizationId: org.id, integrationId: channel.id, content: 'Text', publishDate: new Date(), group: randomUUID(), ...data } });
  const planned = (type, date, ids = [randomUUID()]) =>
    ({ type, date, posts: ids.map((id) => ({ value: [{ id }] })) });
  const refused = (status) => (error) => {
    assert.equal(error.getStatus?.() ?? error.status, status, error.stack);
    return true;
  };

  // A private instance: no plan, no limit, whatever the workspace holds.
  delete process.env.STRIPE_PUBLISHABLE_KEY;
  const home = await workspace(null);
  assert.equal(await subscriptions.getPlan(home.id), undefined);
  assert.equal(await usage.plan(db, home.id), null);
  for (let i = 0; i < 3; i++) await store.createBrand(home.id, { name: 'Private ' + i });
  await usage.room(db, home.id, { brands: 1000, channels: 1000 });
  const tiktok = await connect(home, 'tiktok');
  await db.post.createMany({ data: Array.from({ length: 31 }, () => ({ organizationId: home.id, integrationId: tiktok.id, content: 'Text', publishDate: new Date(), group: randomUUID(), state: 'PUBLISHED' })) });
  await posts.checkPostsPerMonth(home.id, planned('now', new Date().toISOString()));
  await posts.updatePost((await db.post.findFirst({ where: { organizationId: home.id } })).id, 'release-home', 'https://example.org');
  assert.equal(await db.credits.count({ where: { organizationId: home.id } }), 0);
  assert.equal(await posts.canPublishMore(home.id), true);
  assert.equal(await posts.hasPostsLeft(home.id), true);
  assert.equal(await subscriptions.getMeteredPosts(home.id), undefined);
  assert.equal(await posts.canPublishMetered(home.id, 'x', 'https://example.org'), true);
  await posts.checkMeteredPosts(home.id, { type: 'now', date: new Date().toISOString(), posts: [{ settings: { __type: 'x' }, value: Array(700).fill({ content: 'https://example.org' }) }] });
  assert.equal(manager.isMetered('x'), false);
  assert.ok(manager.getAllPlugs().some((p) => p.identifier === 'x'));
  assert.ok(manager.getInternalPlugs('x').internalPlugs.length);
  for (const section of [Sections.CHANNEL, Sections.PAID_CHANNEL, Sections.AI, Sections.TEAM_MEMBERS]) assert.equal(await allowed(home, section, 'tiktok'), true, section);
  await integrations.enableChannel(home.id, undefined, tiktok.id, undefined);
  const key = await issue(db, home.id, { name: 'Agent', brandIds: null });
  assert.equal((await resolve(db, key.key)).id, home.id);
  for (let i = 0; i < 3; i++) assert.ok(await organizations.addUserToOrg((await db.user.create({ data: { email: randomUUID() + '@example.org', providerName: 'LOCAL', timezone: 0 } })).id, randomUUID(), home.id, 'USER'));

  process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_plans';

  // The free plan: one brand, three channels among the free ones, one person.
  const free = await workspace(null);
  await store.createBrand(free.id, { name: 'Only one' });
  await assert.rejects(store.createBrand(free.id, { name: 'Second' }), refused(403));
  assert.equal(await allowed(free, Sections.PAID_CHANNEL, 'tiktok'), false);
  assert.equal(await allowed(free, Sections.PAID_CHANNEL, 'x'), false);
  for (const provider of ['facebook', 'instagram', 'instagram-standalone', 'youtube']) assert.equal(await allowed(free, Sections.PAID_CHANNEL, provider), true, provider);
  const page = await connect(free, 'facebook');
  await connect(free, 'instagram');
  assert.equal(await allowed(free, Sections.CHANNEL), true);
  await connect(free, 'youtube');
  assert.equal(await allowed(free, Sections.CHANNEL), false);
  await assert.rejects(usage.room(db, free.id, { channels: 1 }), refused(403));
  assert.equal(await allowed(free, Sections.AI), false);
  assert.equal(await allowed(free, Sections.TEAM_MEMBERS), false);
  await assert.rejects(issue(db, free.id, { name: 'Agent', brandIds: null }), refused(403));
  assert.equal((await resolve(db, key.key)), null);
  await join(free, 'SUPERADMIN');
  assert.equal(await organizations.addUserToOrg((await db.user.create({ data: { email: randomUUID() + '@example.org', providerName: 'LOCAL', timezone: 0 } })).id, randomUUID(), free.id, 'USER'), false);
  await assert.rejects(organizations.inviteTeamMember(free, { name: 'Owner' }, { email: 'a@example.org', role: 'USER' }), refused(402));

  // Thirty posts a month: comments, drafts and saving again cost nothing.
  const now = new Date();
  const first = await post(free, page, { state: 'QUEUE' });
  const published = [];
  for (let i = 0; i < 28; i++) {
    const { id } = await post(free, page, { state: 'QUEUE' });
    if (i % 2) published.push((await posts.updatePost(id, 'release-' + id, 'https://example.org')).id);
  }
  const comment = await post(free, page, { state: 'QUEUE', parentPostId: first.id });
  await posts.updatePost(comment.id, 'release-comment', 'https://example.org');
  // The same answer twice is one publication, another date does not free a place.
  await posts.updatePost(published[0], 'release-' + published[0], 'https://example.org');
  await db.post.updateMany({ where: { id: { in: published } }, data: { publishDate: new Date(0) } });
  await post(free, page, { state: 'DRAFT' });
  await posts.checkPostsPerMonth(free.id, planned('schedule', now.toISOString()));
  await assert.rejects(posts.checkPostsPerMonth(free.id, planned('schedule', now.toISOString(), [randomUUID(), randomUUID()])), refused(402));
  await post(free, page, { state: 'QUEUE' });
  assert.equal(await posts.hasPostsLeft(free.id), false);
  await assert.rejects(posts.checkPostsPerMonth(free.id, planned('now', now.toISOString())), refused(402));
  await assert.rejects(posts.checkPostsPerMonth(free.id, planned('schedule', '2020-01-01T10:00:00')), refused(402));
  await assert.rejects(posts.checkPostsPerMonth(free.id, planned('schedule', now.toISOString(), [published[0]])), refused(402));
  await posts.checkPostsPerMonth(free.id, planned('schedule', now.toISOString(), [first.id]));
  await posts.checkPostsPerMonth(free.id, planned('draft', now.toISOString()));
  await posts.checkPostsPerMonth(free.id, planned('schedule', new Date(+now + 40 * 86400000).toISOString()));
  assert.equal(await posts.canPublishMore(free.id), true);
  for (const { id } of await db.post.findMany({ where: { organizationId: free.id, state: 'QUEUE' } })) await posts.updatePost(id, 'release-' + id, 'https://example.org');
  assert.equal(await posts.canPublishMore(free.id), false);
  // A repeated post is the same row, and counts every time it goes out.
  assert.equal(await subscriptions.countPublishedPosts(free.id, (await subscriptions.getPlan(free.id)).from), 30);
  await posts.updatePost(first.id, 'release-again', 'https://example.org');
  assert.equal(await subscriptions.countPublishedPosts(free.id, (await subscriptions.getPlan(free.id)).from), 31);

  // The month is counted from the start of the plan, also from the 31st.
  const late = await workspace(null, { createdAt: new Date('2026-01-31T10:00:00Z') });
  for (const [date, from, to] of [['2026-02-10', '2026-01-31', '2026-02-28'], ['2026-03-01', '2026-02-28', '2026-03-31'], ['2026-04-15', '2026-03-31', '2026-04-30'], ['2026-01-01', '2026-01-31', '2026-02-28']]) {
    const plan = await subscriptions.getPlan(late.id, new Date(date + 'T12:00:00Z'));
    assert.deepEqual([plan.from, plan.to].map((d) => d.toISOString().slice(0, 10)), [from, to], date);
  }

  // The paid plans.
  const personal = await workspace('STANDARD');
  assert.equal(await allowed(personal, Sections.PAID_CHANNEL, 'tiktok'), true);
  await store.createBrand(personal.id, { name: 'One' });
  await assert.rejects(store.createBrand(personal.id, { name: 'Two' }), refused(403));
  const own = await issue(db, personal.id, { name: 'Agent', brandIds: null });
  assert.equal((await resolve(db, own.key)).id, personal.id);
  await usage.room(db, (await workspace('PRO')).id, { brands: 10, channels: 40 });

  // X charges for every post: the plan includes some, a pack adds more, and a
  // post with a link takes fifteen. The rest of a thread counts too.
  const xPost = (messages, date = new Date(), type = 'now') => ({ type, date: date.toISOString(), posts: [{ settings: { __type: 'x' }, value: messages.map((content) => ({ id: randomUUID(), content })) }] });
  const link = '<p>Read <a href="https://example.org">this</a></p>';
  const publish = async (org, channel, content) => posts.updatePost((await post(org, channel, { content, state: 'QUEUE' })).id, 'x-' + randomUUID(), 'https://example.org');
  const metered = async (org) => { const { included, left, pack } = await subscriptions.getMeteredPosts(org.id); return [included, left, pack]; };
  const x = await connect(personal, 'x');
  assert.deepEqual(await metered(personal), [50, 50, 0]);
  await posts.checkMeteredPosts(personal.id, xPost([link, link, link, ...Array(5).fill('<p>Text</p>')]));
  await assert.rejects(posts.checkMeteredPosts(personal.id, xPost([link, link, link, ...Array(6).fill('<p>Text</p>')])), refused(402));
  await posts.checkMeteredPosts(personal.id, xPost(Array(60).fill('Text'), now, 'draft'));
  for (const content of [link, link, 'Text']) await publish(personal, x, content);
  assert.deepEqual(await metered(personal), [50, 19, 0]);
  const waiting = await post(personal, x, { content: link, state: 'QUEUE' });
  await posts.checkMeteredPosts(personal.id, xPost(Array(4).fill('Text')));
  const refusal = await posts.checkMeteredPosts(personal.id, xPost(Array(5).fill('Text'))).catch((e) => e);
  assert.match(refusal.message, /pack of posts/);
  await posts.checkMeteredPosts(personal.id, xPost(Array(50).fill('Text'), new Date(+now + 40 * 86400000), 'schedule'));
  await posts.checkMeteredPosts(personal.id, { ...planned('now', now.toISOString()), posts: [{ settings: { __type: 'facebook' }, value: [{ content: link }] }] });
  // The same publication twice, and one paid by the plan and the pack together.
  await posts.updatePost(waiting.id, 'x-waiting', 'https://example.org');
  await posts.updatePost(waiting.id, 'x-waiting', 'https://example.org');
  assert.deepEqual(await metered(personal), [50, 4, 0]);
  assert.equal(await posts.canPublishMetered(personal.id, 'x', link), false);
  assert.equal(await posts.canPublishMetered(personal.id, 'x', 'Text'), true);
  assert.equal(await posts.canPublishMetered(personal.id, 'facebook', link), true);
  for (let i = 0; i < 2; i++) await subscriptions.addPostsPack('cs_1', personal.id, 100);
  await subscriptions.addPostsPack('cs_lost', randomUUID(), 100);
  assert.deepEqual(await metered(personal), [50, 4, 100]);
  assert.equal(await posts.canPublishMetered(personal.id, 'x', link), true);
  await publish(personal, x, link);
  assert.deepEqual(await metered(personal), [50, 0, 89]);

  // Everything X turns into a link counts, and the tag of another post too.
  for (const text of ['https://acme.digital', 'acme.agency/offer', '<p>acme.pt</p>', '(post:abc-1)', '<p>exam<b>ple.com</b></p>']) assert.equal(manager.countMeteredPosts('x', [text]), 15, text);
  for (const text of ['Fine.', '<p>One.</p><p>It works</p>', 'me@example.org', '']) assert.equal(manager.countMeteredPosts('x', [text]), 1, text);
  assert.equal(manager.countMeteredPosts('facebook', ['https://example.org']), 0);

  // One pack is promised once, whatever the month. An edit can add a link. The
  // replies of a post that failed do not hold any.
  const busy = await workspace(null);
  await subscriptions.addPostsPack('cs_5', busy.id, 100);
  const account = await connect(busy, 'x');
  const next = new Date(+now + 40 * 86400000);
  const queue = (data) => post(busy, account, { state: 'QUEUE', ...data });
  const [one] = await Promise.all(Array.from({ length: 60 }, () => queue({ publishDate: next })));
  await posts.checkMeteredPosts(busy.id, xPost(Array(40).fill('Text')));
  await assert.rejects(posts.checkMeteredPosts(busy.id, xPost(Array(41).fill('Text'))), refused(402));
  const edit = (id, content) => ({ type: 'update', date: next.toISOString(), posts: [{ settings: { __type: 'x' }, value: [{ id, content }] }] });
  await posts.checkMeteredPosts(busy.id, edit(one.id, link));
  await Promise.all(Array.from({ length: 30 }, () => queue({ publishDate: next })));
  await assert.rejects(posts.checkMeteredPosts(busy.id, edit(one.id, link)), refused(402));
  await posts.checkMeteredPosts(busy.id, edit(one.id, 'Shorter'));
  const failed = await queue({ state: 'ERROR' });
  const [reply] = await Promise.all(Array.from({ length: 6 }, () => queue({ content: link, group: failed.group, parentPostId: failed.id })));
  const retouched = edit(failed.id, link);
  retouched.posts[0].value.push({ id: reply.id, content: link });
  await posts.checkMeteredPosts(busy.id, retouched);
  await posts.checkMeteredPosts(busy.id, xPost(Array(10).fill('Text')));
  await assert.rejects(posts.checkMeteredPosts(busy.id, xPost(Array(11).fill('Text'))), refused(402));

  // The free plan opens X only with a pack, and keeps it when a plan ends.
  const occasional = await workspace(null);
  assert.equal(await allowed(occasional, Sections.PAID_CHANNEL, 'x'), false);
  await subscriptions.addPostsPack('cs_2', occasional.id, 100);
  assert.equal(await allowed(occasional, Sections.PAID_CHANNEL, 'x'), true);
  assert.equal(await allowed(occasional, Sections.PAID_CHANNEL, 'tiktok'), false);
  assert.deepEqual(await metered(occasional), [0, 0, 100]);
  for (const provider of ['x', 'tiktok']) await connect(occasional, provider);
  await subscriptions.modifySubscription(occasional.paymentId, pricing.FREE.channel, 'FREE');
  assert.deepEqual((await db.integration.findMany({ where: { organizationId: occasional.id, disabled: false } })).map((c) => c.providerIdentifier), ['x']);

  // Nothing on X that costs and is not counted: no plugs, no live statistics.
  assert.ok(!manager.getAllPlugs().some((p) => p.identifier === 'x'));
  assert.deepEqual(manager.getInternalPlugs('x').internalPlugs, []);
  assert.deepEqual(await integrations.checkAnalytics({ id: personal.id }, x.id, '30'), []);
  const [early] = await db.post.findMany({ where: { integrationId: x.id, state: 'PUBLISHED' } });
  let reads = 0;
  const provider = manager.getSocialIntegration('x'), live = provider.postAnalytics;
  provider.postAnalytics = async () => { reads++; return [{ label: 'Likes', data: [{ total: '3', date: '2026-12-29' }] }]; };
  assert.deepEqual(await posts.checkPostAnalytics(personal.id, early.id, 30), []);
  assert.equal(reads, 0);
  await db.post.update({ where: { id: early.id }, data: { publishDate: new Date(+now - 8 * 86400000) } });
  await db.integration.update({ where: { id: x.id }, data: { tokenExpiration: new Date(+now + 86400000) } });
  for (let i = 0; i < 3; i++) assert.equal((await posts.checkPostAnalytics(personal.id, early.id, 30))[0].label, 'Likes');
  assert.equal(reads, 1);
  provider.postAnalytics = live;

  // The pack is added by the paid checkout only, and the webhook never fails.
  const { StripeService } = require(libs + 'services/stripe.service.js');
  const mails = [];
  const { BillingEmailService } = require(libs + 'services/payment/billing.email.service.js');
  const emails = new BillingEmailService({ sendEmail: async (to, subject, html) => { mails.push({ to, subject, html }); } }, organizations);
  const stripe = new StripeService(subscriptions, organizations, {}, emails);
  const checkout = (session, type = 'checkout.session.completed') => stripe.processWebhook({ type, data: { object: { id: 'cs_3', mode: 'payment', payment_status: 'paid', metadata: { service: 'gitroom', organizationId: occasional.id, posts: '100' }, ...session } } });
  await checkout({ payment_status: 'unpaid' });
  await checkout({ mode: 'subscription', metadata: { service: 'gitroom' } });
  await checkout({ metadata: { organizationId: occasional.id, posts: '100' } });
  assert.deepEqual(await metered(occasional), [0, 0, 100]);
  assert.deepEqual(await checkout({}, 'checkout.session.async_payment_succeeded'), { ok: true });
  assert.deepEqual(await checkout({}), { ok: true });
  assert.deepEqual(await metered(occasional), [0, 0, 200]);
  assert.deepEqual(await checkout({ id: 'cs_4', metadata: { service: 'gitroom', organizationId: 'missing', posts: '100' } }), { ok: true });

  // A paid plan is tried once, without a card, and nothing is charged unless
  // the customer asks for it.
  const Stripe = dep('stripe');
  const makeRequest = Stripe.StripeResource.prototype._makeRequest;
  const calls = [], notes = [], refunds = [], debits = [];
  let current = [], customer = {}, sessions = [], invoices = [], customers = 0, finalized = [], broken = 0, refundsDown = false;
  Stripe.StripeResource.prototype._makeRequest = async function (args, spec) {
    const path = spec.fullPath || spec.path || '';
    const call = `${spec.method || 'GET'} ${path}`;
    if (broken && broken--) throw new Error('Stripe is down');
    if (call === 'POST /v1/subscriptions') { calls.push(['create', args[0]]); current = [{ id: 'sub_1', created: 1, status: 'trialing', trial_end: 1900000000, cancel_at: 1900000000, items: { data: [{ id: 'si_1', current_period_end: 1900000000, price: { unit_amount: 900 } }] }, metadata: args[0].metadata }]; return current[0]; }
    if (call.startsWith('DELETE /v1/subscriptions/')) { calls.push(['cancel', args[0]]); current = current.filter((s) => s.id !== args[0]); return { latest_invoice: args[1]?.invoice_now ? { id: 'in_credit', status: 'draft' } : null }; }
    if (call.endsWith('/finalize')) { finalized.push(args[0]); return {}; }
    if (call.startsWith('POST /v1/subscriptions/')) {
      const changed = current.find((s) => s.id === args[0]);
      const { metadata } = args[1];
      (metadata?.noticed || metadata?.confirmed ? notes : calls).push(['update', args[1]]);
      changed.metadata = { ...changed.metadata, ...metadata };
      return changed;
    }
    if (call === 'GET /v1/subscriptions') return { data: current.filter((s) => !['active', 'trialing'].includes(args[0].status) || s.status === args[0].status) };
    if (call.startsWith('GET /v1/subscriptions/')) return { ...current[0], latest_invoice: null };
    if (call === 'GET /v1/invoices') return { data: invoices };
    if (call.startsWith('GET /v1/invoices/')) return { payments: { data: [{ payment: { payment_intent: { id: 'pi_' + args[0], status: 'succeeded' } } }] } };
    if (call.startsWith('GET /v1/payment_intents/')) return { latest_charge: { amount_captured: args[0] === 'pi_in_old' ? 900 : 1000, amount_refunded: 0 } };
    if (call === 'POST /v1/refunds') { if (refundsDown) throw new Error('No funds'); refunds.push([args[0].payment_intent, args[0].amount]); return {}; }
    if (call.startsWith('GET /v1/checkout/sessions/')) return sessions.find((s) => s.id === args[0]);
    if (call.includes('/balance_transactions')) { debits.push(args[1].amount); return {}; }
    if (call.startsWith('GET /v1/customers/')) return { id: args[0], ...customer };
    if (call === 'POST /v1/customers') { await new Promise((r) => setTimeout(r, 50)); return { id: 'cus_new_' + ++customers }; }
    if (call === 'POST /v1/checkout/sessions') { calls.push(['checkout', args[0]]); return { url: 'https://checkout.example.org' }; }
    if (call.includes('/v1/checkout/sessions')) return { data: sessions };
    if (call.includes('billing_portal')) { calls.push(['portal', args[0]]); return { url: 'https://billing.example.org' }; }
    if (call.includes('/v1/prices')) return { data: [{ id: 'price_1', recurring: { interval: 'month' }, unit_amount: 900, currency: 'eur' }], id: 'price_1' };
    if (call.includes('/v1/products')) return { data: [{ id: 'prod_1', name: 'STANDARD', active: true }], id: 'prod_1' };
    throw new Error('Unexpected Stripe call ' + call);
  };
  // Two purchases opened together have the same customer.
  const redis = load('redis/redis.service', 'ioRedis');
  const { set } = redis;
  redis.set = async (key, ...rest) => (rest.includes('NX') && redis.data.has(key) ? null : set.call(redis, key, ...rest));
  const hurried = await workspace(null);
  await join(hurried, 'SUPERADMIN');
  await db.organization.update({ where: { id: hurried.id }, data: { paymentId: null } });
  const packs = await Promise.all([1, 2].map(() => stripe.buyPostsPack(hurried.id, { startNow: 'yes' })));
  assert.equal(packs.length, 2);
  assert.deepEqual(calls.splice(0).map(([, sent]) => sent.customer), ['cus_new_1', 'cus_new_1']);
  redis.set = set;
  const curious = await workspace(null);
  await db.organization.update({ where: { id: curious.id }, data: { allowTrial: true, paymentId: 'cus_curious' } });
  await join(curious, 'SUPERADMIN');
  const event = (type, status, id = 'sub_1') => stripe.processWebhook({ id: 'evt', type: 'customer.subscription.' + type, data: { object: { id, status, customer: 'cus_curious', metadata: { service: 'gitroom' } } } });
  const started = await stripe.startTrial(curious.id, 'user', { billing: 'STANDARD', period: 'MONTHLY' });
  const [[, trialSent]] = calls;
  assert.deepEqual([trialSent.trial_period_days, trialSent.cancel_at_period_end, trialSent.trial_settings.end_behavior.missing_payment_method, trialSent.metadata.billing], [7, true, 'cancel', 'STANDARD']);
  assert.deepEqual(await event('created', 'trialing'), { ok: true });
  const trying = () => db.organization.findUnique({ where: { id: curious.id }, include: { subscription: true } });
  let state = await trying();
  assert.deepEqual([state.isTrailing, state.allowTrial, state.subscription.subscriptionTier, +state.subscription.cancelAt], [true, false, 'STANDARD', 1900000000000]);
  assert.equal(await stripe.checkSubscription(curious.id, started.id), 2);
  assert.deepEqual(await metered(curious), [15, 15, 0]);
  assert.equal(await allowed(curious, Sections.PAID_CHANNEL, 'tiktok'), true);
  // Another plan is tried in the same days, and a card is asked only to pay.
  await stripe.subscribe(curious.id, 'user', { billing: 'STANDARD', period: 'MONTHLY' });
  assert.deepEqual([calls.at(-1)[1].cancel_at_period_end, calls.at(-1)[1].trial_end, calls.at(-1)[1].proration_behavior], [true, 1900000000, 'none']);
  assert.equal(mails.length, 0);
  const consent = { startNow: 'yes', language: 'it' };
  await assert.rejects(stripe.finishTrial(state, {}), refused(400));
  assert.deepEqual(await stripe.finishTrial(state, consent), { requiresAction: false, url: 'https://billing.example.org' });
  assert.match(calls.at(-1)[1].flow_data.after_completion.redirect.return_url, /\/billing\?finishTrial=card$/);
  assert.ok(calls.every(([, sent]) => sent.trial_end !== 'now'));
  customer = { invoice_settings: { default_payment_method: 'pm_1' } };
  assert.deepEqual(await stripe.finishTrial(state, { ...consent, billing: 'ULTIMATE' }), { requiresAction: false });
  assert.deepEqual(calls.at(-1), ['update', { metadata: consent, cancel_at_period_end: false, trial_end: 'now' }]);
  // The events come late, twice and in any order: Stripe's present counts.
  Object.assign(current[0], { status: 'active', cancel_at: null });
  await event('updated', 'active');
  await event('created', 'trialing');
  // The paid contract is confirmed in writing, once.
  assert.deepEqual(mails.map((m) => m.subject), ['Il piano Personal è attivo']);
  assert.match(mails[0].html, /9,00 € al mese, IVA inclusa.*entro 14 giorni.*Recedere dal contratto qui.*la parte che non hai usato/s);
  await assert.rejects(stripe.startTrial(curious.id, 'user', { billing: 'PRO', period: 'MONTHLY' }), refused(400));
  current[0].status = 'past_due';
  assert.deepEqual(await stripe.subscribe(curious.id, 'user', { billing: 'PRO', period: 'MONTHLY' }), { portal: 'https://billing.example.org' });
  state = await trying();
  assert.deepEqual([state.isTrailing, state.subscription.cancelAt], [false, null]);
  assert.deepEqual(await metered(curious), [50, 50, 0]);
  // A paid plan replaces a trial, whichever came first. Of two paid ones the
  // oldest stays and the days of the other are not lost.
  const day = (days) => Math.round(Date.now() / 1000) + days * 86400;
  const plan = (id, created, status, billing) => ({ id, created, status, customer: 'cus_curious', cancel_at: null, items: { data: [{ id: 'si_' + id, current_period_start: day(-1), current_period_end: day(29), price: { unit_amount: 1000 } }] }, metadata: { service: 'gitroom', billing, period: 'MONTHLY', uniqueId: id } });
  const tier = async () => (await trying()).subscription?.subscriptionTier;
  current = [plan('sub_1', 1, 'trialing', 'STANDARD'), plan('sub_2', 2, 'active', 'PRO')];
  await event('created', 'active', 'sub_2');
  assert.deepEqual([calls.at(-1), await tier()], [['cancel', 'sub_1'], 'PRO']);
  current.push(plan('sub_3', 3, 'active', 'TEAM'), { ...plan('other', 0, 'active', 'ULTIMATE'), metadata: {} });
  await event('created', 'active', 'sub_3');
  assert.deepEqual([calls.at(-1), await tier()], [['cancel', 'sub_3'], 'PRO']);
  assert.deepEqual(finalized, ['in_credit']);
  // The end of an old subscription does not touch the one that is on, and an
  // unpaid first payment changes nothing.
  await event('deleted', 'canceled', 'sub_1');
  assert.equal(await tier(), 'PRO');
  current = [];
  await event('updated', 'incomplete_expired', 'sub_4');
  assert.equal(await tier(), 'PRO');
  // Stripe unreachable for a moment, then for longer: never an exception, and
  // the billing page gives back what was paid. It never takes a plan away.
  broken = 1;
  assert.deepEqual(await event('deleted', 'canceled', 'sub_2'), { ok: true });
  state = await trying();
  assert.deepEqual([state.subscription, state.allowTrial], [null, false]);
  assert.deepEqual(await metered(curious), [0, 0, 0]);
  current = [plan('sub_5', 5, 'active', 'PRO')];
  sessions = [{ id: 'cs_9', mode: 'payment', payment_status: 'paid', metadata: { service: 'gitroom', organizationId: curious.id, posts: '100' } }];
  broken = 3;
  assert.deepEqual(await event('created', 'active', 'sub_5'), { ok: false });
  assert.equal(await tier(), undefined);
  for (let i = 0; i < 2; i++) assert.deepEqual(await stripe.syncSubscription(curious.id), { active: true });
  assert.equal(await tier(), 'PRO');
  assert.deepEqual(await metered(curious), [150, 150, 100]);
  current = [];
  assert.deepEqual(await stripe.syncSubscription(curious.id), { active: false });
  assert.equal(await tier(), 'PRO');
  // A plan nobody pays any more is not kept.
  current = [plan('sub_5', 5, 'unpaid', 'PRO')];
  await event('updated', 'unpaid', 'sub_5');
  assert.equal(await tier(), undefined);
  current = [];
  await assert.rejects(stripe.startTrial(curious.id, 'user', { billing: 'PRO', period: 'MONTHLY' }), refused(400));

  // The notices before a renewal and before the end of a trial, once each. A
  // cancelled plan has none, and a plan whose events were lost is stored.
  const subjects = async () => { mails.length = 0; await stripe.sendNotices(); return mails.map((m) => m.subject.replace(/ on .*/, '')); };
  const due = (item, days) => { item.items.data[0].current_period_end = day(days); return item; };
  const yearly = due(plan('sub_6', 6, 'active', 'PRO'), 31);
  Object.assign(yearly.metadata, { period: 'YEARLY', confirmed: 'PRO_YEARLY' });
  current = [yearly];
  assert.deepEqual(await subjects(), []);
  assert.equal(await tier(), 'PRO');
  due(yearly, 29);
  assert.deepEqual(await subjects(), ['The Personal Plus plan renews']);
  assert.match(mails[0].html, /€10.00 a year.*cancel before/s);
  assert.deepEqual(await subjects(), []);
  due(yearly, 28).cancel_at = day(28);
  assert.deepEqual(await subjects(), []);
  current = [{ ...plan('sub_7', 7, 'trialing', 'PRO'), trial_end: day(4), cancel_at: day(4) }];
  assert.deepEqual(await subjects(), []);
  current[0].trial_end = day(2);
  assert.deepEqual(await subjects(), ['Your trial of the Personal Plus plan ends']);
  assert.deepEqual(await subjects(), []);
  broken = 1;
  await assert.rejects(stripe.sendNotices(), /Stripe is down/);

  // Withdrawing within 14 days: the days used are kept only if the customer
  // asked to start at once. A renewal cannot be withdrawn from.
  const line = (amount, from = -1, to = 29, off = 0) => ({ amount, discount_amounts: off ? [{ amount: off }] : null, period: { start: day(from), end: day(to) } });
  const bill = (id, paidDaysAgo, amount_paid, billing_reason, lines = [line(1000)], total = amount_paid) => ({ id, amount_paid, billing_reason, total, currency: 'eur', status_transitions: { paid_at: day(-paidDaysAgo) }, lines: { data: lines } });
  const offered = async () => (await stripe.getWithdrawals(curious.id)).map((w) => [w.id, w.paid, w.refund]);
  sessions = [];
  current = [plan('sub_8', 8, 'trialing', 'PRO')];
  assert.deepEqual(await offered(), []);
  current[0].status = 'active';
  invoices = [bill('in_1', 1, 1000, 'subscription_create')];
  assert.deepEqual(await offered(), [['sub_8', 10, 10]]);
  current[0].metadata.startNow = 'yes';
  assert.deepEqual(await offered(), [['sub_8', 10, 9.67]]);
  invoices = [bill('in_1', 16, 1000, 'subscription_create')];
  assert.deepEqual(await offered(), []);
  invoices = [bill('in_1', 1, 1000, 'subscription_cycle'), bill('in_old', 31, 900, 'subscription_create')];
  assert.deepEqual(await offered(), []);
  // The first payment after a trial is not a renewal, and a new plan has its days.
  invoices = [bill('in_1', 1, 1000, 'subscription_cycle')];
  assert.equal((await offered()).length, 1);
  invoices = [bill('in_1', 1, 100, 'subscription_update'), bill('in_old', 20, 900, 'subscription_create')];
  assert.deepEqual(await offered(), [['sub_8', 10, 9.67]]);
  // The free invoice of a trial is not a purchase. A coupon lowers the refund.
  invoices = [bill('in_1', 1, 500, 'subscription_update', [line(1000, -1, 29, 500)]), bill('in_trial', 8, 0, 'subscription_create', [line(0, -8, -1)])];
  assert.deepEqual(await offered(), [['sub_8', 5, 4.84]]);
  // From a year to a cheaper month: what is left of the year is on the account
  // of the customer, and is given back once.
  invoices = [bill('in_1', 1, 0, 'subscription_update', [line(-18000), line(910)], -17090), bill('in_old', 20, 19000, 'subscription_create', [line(19000, -20, 345)])];
  customer.balance = -17090;
  assert.deepEqual(await offered(), [['sub_8', 190, 179.7]]);
  customer.balance = 0;
  assert.deepEqual(await offered(), [['sub_8', 190, 8.8]]);
  customer.balance = -50;
  invoices = [bill('in_1', 1, 100, 'subscription_update', [line(800)]), bill('in_old', 20, 900, 'subscription_create', undefined, -50)];
  await event('updated', 'active', 'sub_8');
  assert.equal(await tier(), 'PRO');
  await assert.rejects(stripe.withdraw(curious.id, 'sub_other'), refused(400));
  assert.equal(refunds.length, 0);
  // The refund does not wait for what is stored here: the event repairs it.
  const remove = subscriptions.deleteSubscription;
  subscriptions.deleteSubscription = async () => { throw new Error('Database is down'); };
  assert.equal((await stripe.withdraw(curious.id, 'sub_8')).refunded, 8.24);
  subscriptions.deleteSubscription = remove;
  assert.deepEqual([calls.at(-1), refunds, debits], [['cancel', 'sub_8'], [['pi_in_1', 824]], [50]]);
  assert.deepEqual(mails.at(-1).subject, 'Refund 0.50 by hand');
  await event('deleted', 'canceled', 'sub_8');
  assert.equal(await tier(), undefined);
  await assert.rejects(stripe.withdraw(curious.id, 'sub_8'), refused(400));

  // Cancelling after an upgrade that was not paid ends the plan at once: the
  // days paid before it are reported to be refunded.
  current = [{ ...plan('sub_9', 9, 'past_due', 'ULTIMATE'), latest_invoice: { status: 'open' } }];
  invoices = [bill('in_old', 1, 1000, 'subscription_create')];
  assert.equal((await stripe.setToCancel(curious.id, true)).unchanged, undefined);
  assert.deepEqual([calls.at(-1), mails.at(-1).subject], [['cancel', 'sub_9'], 'Refund 9.67 by hand']);

  // A pack: the posts already used are paid, and the refund happens once.
  await subscriptions.removePostsPack('cs_9', curious.id, 100);
  const bought = (id, startNow, daysAgo = 1) => ({ id, mode: 'payment', payment_status: 'paid', payment_intent: 'pi_' + id, amount_total: 500, currency: 'eur', created: day(-daysAgo) + sessions.length, metadata: { service: 'gitroom', organizationId: curious.id, posts: '100', startNow } });
  const paidPack = async (session) => { sessions.push(session); mails.length = 0; for (let i = 0; i < 2; i++) await stripe.processWebhook({ type: 'checkout.session.completed', data: { object: session } }); };
  const forged = { ...consent, posts: '1000000', organizationId: 'other', billing: 'ULTIMATE' };
  await stripe.buyPostsPack(curious.id, forged);
  assert.deepEqual(calls.at(-1)[1].metadata, { service: 'gitroom', organizationId: curious.id, posts: '100', ...consent });
  await paidPack(bought('cs_10', 'yes'));
  assert.deepEqual(mails.map((m) => m.subject), ['You bought 100 posts for X']);
  assert.match(mails[0].html, /€5, VAT included.*Withdraw from contract here/s);
  const curiousX = await connect(curious, 'x');
  await publish(curious, curiousX, link);
  await publish(curious, curiousX, link);
  assert.deepEqual(await metered(curious), [0, 0, 70]);
  assert.deepEqual(await offered(), [['cs_10', 5, 3.5]]);
  await paidPack(bought('cs_11', undefined));
  await paidPack(bought('cs_12', 'yes', 16));
  assert.deepEqual((await offered()).map(([id]) => id).sort(), ['cs_10', 'cs_11']);
  refunds.length = 0;
  const twice = await Promise.allSettled([stripe.withdraw(curious.id, 'cs_11'), stripe.withdraw(curious.id, 'cs_11')]);
  assert.deepEqual(twice.map((t) => t.status).sort(), ['fulfilled', 'rejected']);
  assert.deepEqual(refunds, [['pi_cs_11', 500]]);
  // The posts used are taken from the oldest pack, which is not refunded.
  assert.deepEqual(await offered(), [['cs_10', 5, 5]]);

  // A refund that fails does not hide the withdrawal: the owner is told, and
  // the receipt carries what was declared.
  refundsDown = true;
  const owed = await stripe.withdraw(curious.id, 'cs_10');
  assert.equal(owed.refunded, 0);
  mails.length = 0;
  process.env.EMAIL_FROM_ADDRESS = 'owner@example.org';
  await emails.withdrawn({ id: 'cs_10', name: 'Ada <b>', email: 'ada@example.org', language: 'it' }, owed, curious.id);
  assert.deepEqual(mails.map((m) => [m.to, m.subject]), [['ada@example.org', 'Abbiamo ricevuto il tuo recesso'], ['owner@example.org', `Withdrawal: refund ${owed.refund.toFixed(2)} by hand`]]);
  assert.match(mails[0].html, /Nome: Ada &lt;b&gt;.*ada@example.org.*\d\d:\d\d:\d\d \(Europe\/Rome\)/s);
  // Without Stripe nothing is sent.
  delete process.env.STRIPE_PUBLISHABLE_KEY;
  broken = 1;
  await stripe.sendNotices();
  assert.equal(broken, 1);
  process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_plans';
  Stripe.StripeResource.prototype._makeRequest = makeRequest;

  // A smaller team keeps the owner and who joined first, a larger one everybody.
  const team = await workspace('ULTIMATE');
  const people = [await join(team, 'USER', new Date(1000)), await join(team, 'SUPERADMIN', new Date(2000))];
  for (let i = 3; i < 9; i++) people.push(await join(team, i % 2 ? 'ADMIN' : 'USER', new Date(i * 1000)));
  const active = async () => (await db.userOrganization.findMany({ where: { organizationId: team.id, disabled: false }, orderBy: { createdAt: 'asc' } })).map((m) => people.indexOf(m.userId));
  const move = async (tier) => {
    await subscriptions.modifySubscription(team.paymentId, pricing[tier].channel, tier);
    if (tier === 'FREE') await db.subscription.deleteMany({ where: { organizationId: team.id } });
    else await db.subscription.upsert({ where: { organizationId: team.id }, create: { organizationId: team.id, subscriptionTier: tier, period: 'MONTHLY', totalChannels: pricing[tier].channel }, update: { subscriptionTier: tier, totalChannels: pricing[tier].channel } });
  };
  await move('TEAM');
  assert.deepEqual(await active(), [0, 1, 2, 3, 4]);
  await move('ULTIMATE');
  assert.equal((await active()).length, 8);

  // Back to the free plan: TikTok and X stop, the three connected first stay on.
  const linked = [];
  for (const [i, provider] of ['youtube', 'instagram', 'facebook', 'facebook', 'x', 'tiktok'].entries())
    linked.push((await connect(team, provider, { createdAt: new Date((i + 1) * 1000) })).id);
  await move('FREE');
  assert.deepEqual(await active(), [1]);
  const [firstId, secondId, thirdId, newestId, xId, tiktokId] = linked;
  const scope = await store.createBrand(team.id, { name: 'Smaller plan' });
  await store.updateBrand(team.id, scope.id, scope.version, { channelIds: linked });
  const shown = async () => { const { channelIds, disabledChannelIds } = await prepare(db, store, team.id, { brand: scope.id }); return [channelIds, disabledChannelIds]; };
  assert.deepEqual(await shown(), [[firstId, secondId, thirdId], [newestId, xId, tiktokId]]);
  await assert.rejects(integrations.enableChannel(team.id, 100, tiktokId, false), refused(402));

  // A channel comes back when the plan includes it and has room for it.
  const { channelReactivate } = createLifecycle({ db, store, app: { get: (service) => (service.name === 'SubscriptionService' ? subscriptions : integrations) } });
  const reactivate = async (id) => channelReactivate(team.id, { channelId: id, version: usage.revision(await db.integration.findUnique({ where: { id } })), confirm: true });
  await assert.rejects(reactivate(tiktokId), /non comprende questo social/);
  await assert.rejects(reactivate(newestId), /comprende 3 canali attivi/);
  await db.integration.update({ where: { id: firstId }, data: { disabled: true } });
  await reactivate(newestId);
  assert.deepEqual((await shown())[0], [secondId, thirdId, newestId]);
  await move('ULTIMATE');
  assert.equal(await db.integration.count({ where: { organizationId: team.id, disabled: true } }), 0);

  await db.$disconnect();
  console.log('Plans verified');
}
test().catch((error) => { console.error(error); process.exit(1); });
