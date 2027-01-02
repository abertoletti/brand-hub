const { fail } = require('./domain.cjs');
const usage = require('./usage.cjs');
const { createTrash, kinds, workspaceKinds } = require('./trash.cjs');
const root = '/app/apps/backend/dist/libraries/nestjs-libraries/src/';

// Taking records out of use without losing them. Every change names an exact
// revision, can be previewed with dryRun and needs an explicit confirmation.
const messages = {
  not_found: 'non disponibile per questo brand',
  not_linked: 'il post non fa parte di questo collegamento',
  has_channels: 'ha canali associati',
  web_connected: 'ha Search Console collegato',
  ga_connected: 'ha uno stream GA4 collegato',
  bing_connected: 'ha Bing Webmaster Tools collegato',
  store_connected: 'scollega prima il progetto in Analytics → Store app → Gestisci progetti',
  scheduled: 'ha uscite programmate',
  pending: 'ha bozze o errori nel calendario',
  active_scheduled: 'il post è ancora programmato',
  active_pending: 'il post è ancora nel calendario',
  active_published: 'il post è pubblicato e visibile nel calendario',
};
function createLifecycle({ db, store, app, storage }) {
  const trash = createTrash({ db, store, storage });
  const work = (fn) => db.$transaction(fn, { timeout: 15000, maxWait: 10000 });
  const service = (file, name) => app.get(require(root + 'database/prisma/' + file + '.service.js')[name], { strict: false });

  // Publishing media. The stored file stays where it is until a purge.
  async function mediaRows(tx, org, brandId, items) {
    const links = await store.list(org, 'media', undefined, tx);
    const rows = await tx.media.findMany({
      where: { organizationId: org, deletedAt: null, id: { in: items.map((i) => i.id) } },
      select: { id: true, name: true, originalName: true, updatedAt: true },
    });
    return items.map((item) => {
      const link = links.find((l) => l.data.mediaId === item.id);
      const row = rows.find((r) => r.id === item.id);
      return { ...item, link, row: row && (link?.data.brandId || null) === (brandId || null) ? row : null };
    });
  }
  const describe = ({ id, version, row }, blockers) => ({
    id, version,
    ...(row && { title: row.originalName || row.name, currentVersion: usage.revision(row) }),
    blockers: [
      ...(!row ? [{ code: 'not_found', message: messages.not_found }] : []),
      ...(row && usage.revision(row) !== version ? [{ code: 'version_conflict', message: usage.reasons.version_conflict }] : []),
      ...(row ? blockers : []),
    ],
  });
  function mediaDelete(org, a, actor) {
    usage.batch(a.items, 100);
    return work(async (tx) => {
      const uses = await usage.mediaUsage(tx, org, a.items.map((i) => i.id));
      const rows = await mediaRows(tx, org, a.brandId, a.items);
      const checked = rows.map((r) => describe(r, uses.find((u) => u.id === r.id).blockers));
      const preview = usage.settle(checked, a, { brandId: a.brandId || null });
      if (preview) return preview;
      const deletedAt = new Date();
      await tx.media.updateMany({ where: { organizationId: org, id: { in: a.items.map((i) => i.id) } }, data: { deletedAt } });
      await usage.record(tx, org, actor, 'trash', a.items.map(({ id }) => ({ kind: 'media', id, brandId: a.brandId })));
      return { deleted: checked.length, deletedAt: deletedAt.toISOString(), items: checked.map(({ id, title }) => ({ id, title })) };
    });
  }
  function mediaUnassign(org, a, actor) {
    usage.batch(a.items, 100);
    return work(async (tx) => {
      const uses = await usage.mediaUsage(tx, org, a.items.map((i) => i.id));
      await store.get(org, a.brandId, 'brand', tx);
      const rows = await mediaRows(tx, org, a.brandId, a.items);
      // Published posts keep their file with or without the assignment.
      const checked = rows.map((r) => describe(r, uses.find((u) => u.id === r.id).blockers.filter((b) => !['published', 'workspace_use'].includes(b.code))));
      const preview = usage.settle(checked, a, { brandId: a.brandId });
      if (preview) return preview;
      await tx.$executeRawUnsafe('DELETE FROM brand_hub.documents WHERE org_id=$1 AND kind=\'media\' AND id=ANY($2::text[])', org, rows.map((r) => r.link.id));
      await usage.record(tx, org, actor, 'unassign', a.items.map(({ id }) => ({ kind: 'media', id, brandId: a.brandId })));
      return { brandId: a.brandId, unassigned: checked.length, items: checked.map(({ id, title }) => ({ id, title })) };
    });
  }

  // Channels. The posts service owns the change, so the calendar, the public
  // API and the Hub apply the same rules and stop the same workflows.
  async function channelRetire(org, a, actor) {
    const { channelId, version, mode, queued = 'block', dryRun = false, confirm } = a;
    if (!dryRun && confirm !== true) fail('Conferma esplicita richiesta.');
    const posts = service('posts/posts', 'PostsService');
    const options = { mode, queued, updatedAt: new Date(version), actor };
    const seen = await posts.retireChannel(org, channelId, { ...options, dryRun: true });
    const { usage: uses, ...counts } = seen;
    if (mode === 'trash' && seen.used && !dryRun)
      fail('Il canale ha post o collegamenti. Usa archive o disconnect: ' + [...uses.map((u) => u.code), ...(seen.posts ? ['has_posts'] : [])].join(', '), 409);
    const waiting = seen.scheduled + seen.repeating;
    const result = {
      ...counts, mode, channelId, usage: uses.map(({ code, message, count }) => ({ code, message, count })),
      postsKept: seen.posts, credentials: mode === 'archive' ? 'kept' : 'erased', analytics: mode === 'archive' ? 'readable' : 'after_reconnect',
    };
    if (dryRun)
      return { ...result, dryRun, ready: !(mode === 'trash' && seen.used) && !seen.publishing && (!waiting || queued === 'draft'), needsQueuedDecision: waiting > 0 && queued !== 'draft' };
    const done = await posts.retireChannel(org, channelId, options);
    return { ...result, scheduled: undefined, repeating: undefined, publishing: undefined, movedToDrafts: done.scheduled, repetitionsStopped: done.repeating };
  }
  async function channelReactivate(org, { channelId, version, confirm }, actor) {
    if (confirm !== true) fail('Conferma esplicita richiesta.');
    const row = await db.integration.findFirst({
      where: { id: channelId, organizationId: org, deletedAt: null, inBetweenSteps: false },
      select: { createdAt: true, updatedAt: true, disabled: true, refreshNeeded: true, providerIdentifier: true },
    });
    if (!row) fail('Canale non disponibile.', 404);
    if (usage.revision(row) !== version) fail('La versione è cambiata. Ricarica prima di continuare.', 409);
    if (row.refreshNeeded) fail('reconnect_required · Ricollega l’account con un nuovo accesso: le credenziali non vengono ripristinate.', 409);
    if (!row.disabled) fail('Il canale è già attivo.', 409);
    const plan = await usage.plan(db, org);
    const pack = !!(await service('subscriptions/subscription', 'SubscriptionService').getPackPosts(org));
    const integrations = service('integrations/integration', 'IntegrationService');
    if (plan) {
      if (!plan.all_channels && !integrations.isFreeChannel(row.providerIdentifier, pack))
        fail('Il tuo piano non comprende questo social. Passa a un piano superiore per riattivare il canale.', 403);
      const active = await db.integration.count({ where: { organizationId: org, deletedAt: null, disabled: false } });
      if (active >= plan.channel)
        fail(`Il tuo piano comprende ${plan.channel} canali attivi. Archiviane uno o passa a un piano superiore per riattivare questo.`, 403);
    }
    await integrations.enableChannel(org, plan?.channel, channelId, plan?.all_channels, pack);
    await usage.record(db, org, actor, 'reactivate', [{ kind: 'channel', id: channelId }]);
    return { channelId, active: true, postsStayDrafts: true };
  }

  // An unused brand leaves the lists. Its records stay exactly as they are and
  // come back with it. Nothing below it is deleted.
  function brandArchive(org, a, actor) {
    usage.batch([{ id: a.brandId, version: a.version }]);
    return store.plan.write(org, a.brandId, async (tx) => {
      const row = await store.get(org, a.brandId, 'brand', tx);
      const { add, list } = usage.reasonList();
      if (row.version !== a.version) add('version_conflict');
      for (const id of row.data.channelIds) add('has_channels', id);
      const [site] = await store.list(org, 'web-site', a.brandId, tx);
      if (site?.data.active) add('web_connected', site.id);
      const [analytics] = await store.list(org, 'ga-site', a.brandId, tx);
      if (analytics?.data.active) add('ga_connected', analytics.id);
      const [bing] = await store.list(org, 'bing-site', a.brandId, tx);
      if (bing?.data.active) add('bing_connected', bing.id);
      for (const project of await store.list(org, 'store-project', a.brandId, tx))
        add('store_connected', project.id);
      const links = await store.list(org, 'composition', a.brandId, tx);
      const posts = await tx.post.findMany({
        where: { organizationId: org, id: { in: links.flatMap((l) => l.data.postIds) }, deletedAt: null, state: { not: 'PUBLISHED' } },
        select: { id: true, state: true },
      });
      for (const post of posts) add(post.state === 'QUEUE' ? 'scheduled' : 'pending', post.id);
      const kept = Object.fromEntries((await tx.$queryRawUnsafe(
        "SELECT kind,count(*)::int AS n FROM brand_hub.documents WHERE org_id=$1 AND data->>'brandId'=$2 AND kind IN ('series','content','edition','asset','media','composition','profile-artwork','deletion','seo-goal') GROUP BY kind",
        org, a.brandId,
      )).map((r) => [r.kind, r.n]));
      const [keys] = await tx.$queryRawUnsafe('SELECT count(*)::int AS n FROM brand_hub.agent_keys WHERE org_id=$1 AND revoked_at IS NULL AND brands ? $2', org, a.brandId);
      const checked = [{ id: row.id, version: a.version, title: row.data.name, currentVersion: row.version, blockers: list(messages) }];
      const preview = usage.settle(checked, a, { brandId: a.brandId, kept, agentKeys: keys.n });
      if (preview) return preview;
      const deletedAt = new Date().toISOString();
      const count = await tx.$executeRawUnsafe(
        "UPDATE brand_hub.documents SET kind='deletion',data=jsonb_build_object('brandId',id,'kind',kind,'version',version,'data',data,'deletedAt',$1::text,'deletedBy',$2::text),version=version+1,updated_at=now() WHERE org_id=$3 AND id=$4 AND kind='brand' AND version=$5",
        deletedAt, actor || 'workspace', org, a.brandId, a.version,
      );
      if (!count) fail('La versione è cambiata. Ricarica prima di continuare.', 409);
      await usage.record(tx, org, actor, 'archive', [{ kind: 'brand', id: a.brandId, brandId: a.brandId }]);
      return { brandId: a.brandId, archived: true, archivedAt: deletedAt, name: row.data.name, kept, agentKeys: keys.n };
    });
  }

  // Links between an approved content and its calendar posts. A post that left
  // the calendar keeps blocking its content until the link is detached here.
  async function linkStates(tx, org, brandId) {
    const links = await store.list(org, 'composition', brandId, tx);
    const posts = new Map((await tx.post.findMany({
      where: { organizationId: org, id: { in: links.flatMap((l) => l.data.postIds) } },
      select: { id: true, state: true, deletedAt: true, publishDate: true, releaseId: true, releaseURL: true },
    })).map((p) => [p.id, p]));
    return links.map((link) => ({
      link,
      posts: link.data.postIds.map((postId) => {
        const post = posts.get(postId);
        const published = !!post && (post.state === 'PUBLISHED' || !!post.releaseId || !!post.releaseURL);
        return {
          postId, published,
          state: !post ? 'missing' : post.deletedAt ? 'in_trash' : published ? 'published' : post.state === 'QUEUE' ? 'scheduled' : 'pending',
          stale: !post || !!post.deletedAt, publishDate: post?.publishDate || null,
        };
      }),
    }));
  }
  async function calendarLinks(org, { brandId, stale }) {
    await store.get(org, brandId, 'brand');
    return (await linkStates(db, org, brandId))
      .map(({ link: { id, version, data }, posts }) => ({
        id, version, contentId: data.draftId, episodeId: data.episodeId || null, editionId: data.editionId || null, contentVersion: data.version,
        posts, detached: data.detached || [],
      }))
      .filter((l) => !stale || l.posts.some((p) => p.stale));
  }
  function linkDetach(org, a, actor) {
    usage.batch(a.items);
    return store.plan.write(org, a.brandId, async (tx) => {
      const states = await linkStates(tx, org, a.brandId);
      const checked = a.items.map(({ id, version, postIds }) => {
        const found = states.find((s) => s.link.id === id);
        const { add, list } = usage.reasonList();
        if (!found) add('not_found');
        else {
          if (found.link.version !== version) add('version_conflict');
          for (const postId of postIds) {
            const post = found.posts.find((p) => p.postId === postId);
            if (!post) add('not_linked', postId);
            else if (!post.stale) add('active_' + post.state, postId);
          }
        }
        return { id, version, postIds, ...(found && { title: found.link.data.draftId, currentVersion: found.link.version }), blockers: list(messages) };
      });
      const preview = usage.settle(checked, a, { brandId: a.brandId });
      if (preview) return preview;
      const at = new Date().toISOString();
      for (const { id, version, postIds } of a.items) {
        const { link, posts } = states.find((s) => s.link.id === id);
        await store.save(org, id, 'composition', {
          ...link.data,
          postIds: link.data.postIds.filter((p) => !postIds.includes(p)),
          detached: [
            ...(link.data.detached || []),
            ...posts.filter((p) => postIds.includes(p.postId)).map(({ postId, state, published, publishDate }) => ({ postId, state, published, publishDate, detachedAt: at, by: actor || 'workspace' })),
          ],
        }, version, tx);
      }
      await usage.record(tx, org, actor, 'detach', a.items.map(({ id, postIds }) => ({ kind: 'link', id, brandId: a.brandId, details: { posts: postIds.length } })));
      return { brandId: a.brandId, detached: a.items.reduce((n, i) => n + i.postIds.length, 0), items: a.items.map(({ id, version, postIds }) => ({ id, version: version + 1, postIds })) };
    });
  }
  return { trash, mediaDelete, mediaUnassign, channelRetire, channelReactivate, brandArchive, calendarLinks, linkDetach };
}

// The same definitions serve MCP, the CLI and the dashboard.
function operations(z, lifecycle, { store, connections }) {
  const uuid = z.string().uuid();
  const id = z.string().min(1).max(200);
  const version = z.number().int().positive();
  const decision = { dryRun: z.boolean().optional(), confirm: z.literal(true).optional() };
  const refs = (max, key = id) => z.array(z.object({ id: key, version }).strict()).min(1).max(max);
  const page = z.number().int().min(1).max(200).optional();
  const { trash } = lifecycle;
  const scope = { brandId: uuid.optional() };
  const chosen = {
    ...scope,
    items: z.array(z.object({ kind: z.enum(kinds), id, version }).strict()).min(1).max(200),
  };
  const confirmed = { ...chosen, preview: z.string().min(1).max(200), confirm: z.literal(true) };
  return [
    ['brandTrashList',
      'List the trash: brands, series, episodes, drafts, editions, private images, profile artwork, posts, publishing media, channels and files without a record. Returns names, exact versions and dates, never texts. Pass brandId for one brand; without it you need access to every brand. Nothing leaves the trash on its own.',
      { ...scope, kinds: z.array(z.enum(kinds)).max(kinds.length).optional(), search: z.string().trim().min(1).max(120).optional(), page },
      'read', (org, a) => trash.list(org, a)],
    ['brandTrashPreview',
      'Check a restore or a permanent purge for exact trashed records before doing it. Returns every blocker, the effects, the bytes and, when ready, a preview token valid for 15 minutes for this selection, caller and state only. Writes nothing. Show it to the owner.',
      { ...chosen, action: z.enum(['restore', 'purge']) },
      'read', (org, a, actor) => trash.preview(org, a, actor)],
    ['brandTrashRestore',
      'Restore the exact records of a restore preview, all or none, after explicit approval. Posts come back as drafts and are never scheduled or published again, published posts come back as history, channels come back disconnected and need a new login.',
      confirmed, 'update', (org, a, actor) => trash.restore(org, a, actor)],
    ['brandTrashPurge',
      'Erase trashed records and their unshared files forever. This cannot be undone. Requires the separate purge permission, the token of a purge preview, confirm true and the exact phrase from that preview, which the owner must approve for this selection. Published posts and records still in use are refused. A file that cannot be removed stays in the trash as kind file: purge it again to retry.',
      { ...confirmed, phrase: z.string().min(1).max(40) },
      'update', (org, a, actor) => trash.purge(org, a, actor)],
    ['brandTrashHistory',
      'Read who deleted, archived, detached, restored or purged which record. IDs and dates only.',
      { ...scope, page }, 'read', (org, a) => trash.history(org, a)],
    ['brandMediaDelete',
      'Move unused publishing media to the trash by exact id and version, all or none. Blocked while an edition, a scheduled, pending or published post, another workspace record or a record that can still be restored uses the file. Start with dryRun true, then repeat with confirm true after approval. The stored file stays until a purge. Without brandId the files must have no brand, and you need access to every brand.',
      { ...scope, items: refs(100), ...decision }, 'update', lifecycle.mediaDelete],
    ['brandMediaUnassign',
      'Remove the brand from unused publishing media without deleting them. Blocked while editions or unpublished posts use the file. Requires media edit access on all brands. Start with dryRun true.',
      { brandId: uuid, items: refs(100), ...decision }, 'update', lifecycle.mediaUnassign],
    ['brandChannelRetire',
      'Take a channel out of use and keep its posts. archive stops publishing and keeps the login, so analytics stay readable. disconnect also erases the stored login; connecting the same account again resumes the same channel. trash is only for a channel that was never used. With scheduled or repeating posts pass queued draft to move them to drafts, otherwise nothing changes. Use version from brandChannelList and start with dryRun true.',
      { channelId: id, version, mode: z.enum(['archive', 'disconnect', 'trash']), queued: z.enum(['block', 'draft']).optional(), ...decision },
      'update', lifecycle.channelRetire],
    ['brandChannelReactivate',
      'Enable an archived channel again. Its posts stay drafts. A disconnected channel answers reconnect_required, because the owner must sign in again.',
      { channelId: id, version, confirm: z.literal(true) }, 'update', lifecycle.channelReactivate],
    ['brandConnectionRemove',
      'Erase an unused stored Meta or Google connection with its grants and cached channel inventory. Never goes to the trash and cannot be undone. Blocked while a channel of that login is connected. Requires the purge permission. Start with dryRun true, then pass its revision with confirm true. Access given at Google or Meta is revoked there by the owner.',
      { connectionId: id, revision: z.string().regex(/^[a-f0-9]{64}$/).optional(), ...decision },
      'update', (org, a, actor) => connections().remove(org, a, actor)],
    ['brandEpisodeArrange',
      'Set the order of a series, and move episodes into it from other series of the same brand. Send every episode of the resulting series, in order, with exact versions. IDs, approvals, editions, calendar links and schedules stay. Start with dryRun true to see old and new numbers.',
      { brandId: uuid, seriesId: uuid, items: refs(200, uuid), ...decision }, 'update', (org, a, actor) => store.plan.arrange(org, a, actor)],
    ['brandArchive',
      'Archive an unused brand by exact version. Blocked by assigned channels, a connected Search Console property or GA4 stream and scheduled or pending posts. Its records stay untouched and return with brandTrashRestore. Requires identity edit access on all brands. Start with dryRun true.',
      { brandId: uuid, version, ...decision }, 'update', lifecycle.brandArchive],
    ['brandCalendarLinks',
      'List the links between contents and calendar posts, with the state of each post: scheduled, pending, published, in_trash or missing. stale true returns only links to posts that left the calendar.',
      { brandId: uuid, stale: z.boolean().optional() }, 'read', lifecycle.calendarLinks],
    ['brandCalendarLinkDetach',
      'Detach posts that are in the trash or missing from the content they were created from. The link keeps a history of what was detached. A post still in the calendar is refused. Start with dryRun true.',
      { brandId: uuid, items: z.array(z.object({ id: uuid, version, postIds: z.array(id).min(1).max(40) }).strict()).min(1).max(200), ...decision },
      'update', lifecycle.linkDetach],
    ['brandProfileArtworkDelete',
      'Move unused versions of profile artwork to the trash by exact id and version. The selected version and versions used by a review, an update or its evidence are blocked. Start with dryRun true.',
      { brandId: uuid, items: refs(200, uuid), ...decision }, 'update', (org, a, actor) => store.plan.remove(org, { ...a, kind: 'artwork' }, actor)],
  ];
}
// Irreversible: a separate permission for agents, administrators in the dashboard.
const irreversible = ['brandTrashPurge', 'brandConnectionRemove'];
const administrative = [...irreversible, 'brandArchive'];

function mountLifecycle(runtime) {
  const { router, store, wrap, dep, connections } = runtime;
  const { z } = dep('zod');
  const { admin } = require('./access.cjs');
  for (const [name, , fields, , run] of operations(z, createLifecycle(runtime), { store, connections }))
    router.post(
      '/api/lifecycle/' + name,
      wrap(async (req, res) => {
        const input = z.object(fields).strict().safeParse(req.body);
        if (!input.success) fail('Selezione non valida.');
        const whole = input.data.items?.some((i) => workspaceKinds.includes(i.kind) && name !== 'brandTrashPreview');
        if ((administrative.includes(name) || whole) && !admin(req))
          fail('Accesso riservato agli amministratori.', 403);
        res.json(await run(req.org.id, input.data, 'user:' + req.user.id));
      }),
    );
}
module.exports = { createLifecycle, operations, mountLifecycle, irreversible };
