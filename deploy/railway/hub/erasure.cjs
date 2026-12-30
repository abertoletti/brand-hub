const { randomUUID } = require('node:crypto');
const { createTrash } = require('./trash.cjs');
const usage = require('./usage.cjs');

// Deleting an account hides its workspace at once and keeps the rows. This
// erases them for good, with their files, once the waiting time is over. Only
// an installation that sets BRAND_HUB_ERASE_DELETED_DAYS erases anything.
const hour = 3600000;
const day = 24 * hour;
function waitingDays(value = process.env.BRAND_HUB_ERASE_DELETED_DAYS) {
  if (!value) return null;
  // YouTube data must be gone within seven days of the request.
  if (!/^[1-6]$/.test(value)) {
    console.error('[Brand Folio] BRAND_HUB_ERASE_DELETED_DAYS must be a whole number from 1 to 6. Nothing is erased.');
    return null;
  }
  return Number(value);
}

function createErasure({ db, store, storage }, days, clock = Date.now) {
  const trash = createTrash({ db, store, storage });
  const work = (fn) => db.$transaction(fn, { timeout: 300000, maxWait: 10000 });
  const expired = () => ({ lte: new Date(clock() - days * day) });

  // Every stored file the workspace mentions. Whether another workspace still
  // uses it is checked later, right before the file is removed.
  async function files(tx, org) {
    const where = { organizationId: org };
    const [media, clips, channels, posts, names] = await Promise.all([
      tx.media.findMany({ where, select: { path: true, thumbnail: true } }),
      tx.clippingClip.findMany({ where: { clipping: where }, select: { path: true, thumbnail: true } }),
      tx.integration.findMany({ where, select: { picture: true } }),
      tx.post.findMany({ where: { ...where, image: { not: null } }, select: { image: true } }),
      tx.$queryRawUnsafe(
        "SELECT DISTINCT m[1] AS name FROM brand_hub.documents,regexp_matches(data::text,'([0-9a-f]{64}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})','g') m WHERE org_id=$1 UNION SELECT id FROM brand_hub.documents WHERE org_id=$1",
        org,
      ),
    ]);
    const urls = [
      ...media.concat(clips).flatMap((f) => [f.path, f.thumbnail]),
      ...channels.map((c) => c.picture),
      ...posts.flatMap((p) => trash.imagePaths(p.image)),
    ].filter(Boolean);
    const stored = await trash.privateFiles(names.map((n) => n.name));
    return [
      ...[...new Set(urls)].map((name) => ({ area: 'public', name })),
      ...stored.map((name) => ({ area: 'private', name })),
    ];
  }

  // The database refuses to drop a workspace while any row still points to it,
  // so a table that is missing here stops the whole erasure and is reported.
  async function rows(tx, org) {
    const where = { organizationId: org };
    const own = { organization: { id: org } };
    const threads = (await tx.mastra_threads.findMany({ where: { resourceId: org }, select: { id: true } })).map((t) => t.id);
    await tx.mastra_messages.deleteMany({ where: { OR: [{ resourceId: org }, { thread_id: { in: threads } }] } });
    await tx.mastra_thread_state.deleteMany({ where: { threadId: { in: threads } } });
    await tx.mastra_observational_memory.deleteMany({ where: { OR: [{ resourceId: org }, { threadId: { in: threads } }] } });
    await tx.mastra_workflow_snapshot.deleteMany({ where: { resourceId: org } });
    await tx.mastra_resources.deleteMany({ where: { id: org } });
    await tx.mastra_threads.deleteMany({ where: { resourceId: org } });

    await tx.comments.updateMany({ where, data: { parentId: null } });
    await tx.comments.deleteMany({ where });
    await tx.errors.deleteMany({ where });
    await tx.tagsPosts.deleteMany({ where: { OR: [{ post: own }, { tag: { orgId: org } }] } });
    await tx.tags.deleteMany({ where: { orgId: org } });
    await tx.post.updateMany({ where, data: { parentPostId: null } });
    await tx.post.deleteMany({ where });
    await tx.integrationsWebhooks.deleteMany({ where: { OR: [{ integration: own }, { webhook: own }] } });
    await tx.webhooks.deleteMany({ where });
    await tx.plugs.deleteMany({ where });
    await tx.exisingPlugData.deleteMany({ where: { integration: own } });
    await tx.integration.deleteMany({ where });
    await tx.customer.deleteMany({ where: { orgId: org } });
    await tx.clippingClip.deleteMany({ where: { clipping: where } });
    for (const table of ['clipping', 'autoPost', 'sets', 'signatures', 'notifications', 'credits', 'gitHub', 'thirdParty', 'subscription'])
      await tx[table].deleteMany({ where });
    await tx.usedCodes.deleteMany({ where: { orgId: org } });
    await tx.oAuthSelfHostedAuthorization.deleteMany({ where: { oauthApp: where } });
    await tx.oAuthAuthorization.deleteMany({ where: { OR: [where, { oauthApp: where }] } });
    await tx.oAuthApp.deleteMany({ where });
    // Pictures chosen by people and apps that stay.
    await tx.user.updateMany({ where: { picture: where }, data: { pictureId: null } });
    await tx.socialMediaAgency.updateMany({ where: { logo: where }, data: { logoId: null } });
    await tx.oAuthApp.updateMany({ where: { picture: where }, data: { pictureId: null } });
    await tx.media.deleteMany({ where });
    await tx.userOrganization.deleteMany({ where });
    for (const table of ['documents', 'agent_keys', 'social_samples'])
      await tx.$executeRawUnsafe(`DELETE FROM brand_hub.${table} WHERE org_id=$1`, org);
    await tx.organization.delete({ where: { id: org }, select: { id: true } });
  }

  // The files wait in the same list as a purge, written together with the
  // deletion: a restart or a storage failure never forgets one.
  function workspace(org) {
    return work(async (tx) => {
      await usage.lock(tx, org);
      const found = await tx.organization.findFirst({ where: { id: org, deletedAt: expired() }, select: { id: true } });
      if (!found) return false;
      for (const { area, name } of await files(tx, org))
        await tx.$executeRawUnsafe(
          'INSERT INTO brand_hub.reclaim(id,org_id,area,name,record_id) VALUES($1::uuid,$2,$3,$4,$5)',
          randomUUID(), org, area, name, 'workspace',
        );
      await rows(tx, org);
      return true;
    });
  }
  async function leftovers() {
    const orgs = await db.$queryRawUnsafe(
      'SELECT DISTINCT org_id AS id FROM brand_hub.reclaim r WHERE NOT EXISTS (SELECT 1 FROM "Organization" o WHERE o.id=r.org_id)',
    );
    const freed = { files: 0, bytes: 0, kept: 0, failed: [] };
    for (const { id } of orgs)
      for (const job of await trash.jobs(db, id)) await trash.reclaim(id, job, 'erasure', freed);
    await db.$executeRawUnsafe(
      'DELETE FROM brand_hub.audit a WHERE NOT EXISTS (SELECT 1 FROM "Organization" o WHERE o.id=a.org_id) AND NOT EXISTS (SELECT 1 FROM brand_hub.reclaim r WHERE r.org_id=a.org_id)',
    );
    return freed;
  }
  // What a person wrote in a workspace that stays loses its author.
  function person(id) {
    return work(async (tx) => {
      const found = await tx.user.findFirst({ where: { id, deletedAt: expired() }, select: { id: true } });
      if (!found) return false;
      const where = { userId: id };
      await tx.comments.updateMany({ where, data: { userId: null, displayName: null } });
      await tx.itemUser.deleteMany({ where });
      await tx.oAuthAuthorization.deleteMany({ where });
      await tx.socialMediaAgencyNiche.deleteMany({ where: { agency: where } });
      await tx.socialMediaAgency.deleteMany({ where });
      await tx.userOrganization.deleteMany({ where });
      await tx.user.delete({ where: { id }, select: { id: true } });
      return true;
    });
  }

  let busy = false;
  async function sweep() {
    if (busy) return null;
    busy = true;
    try {
      const result = { workspaces: 0, people: 0, failed: 0 };
      const where = { where: { deletedAt: expired() }, select: { id: true } };
      for (const [name, erase, found] of [
        ['workspaces', workspace, await db.organization.findMany(where)],
        ['people', person, await db.user.findMany(where)],
      ])
        for (const { id } of found)
          try {
            if (await erase(id)) result[name]++;
          } catch (error) {
            // One account must not hold back the others. The next round retries.
            result.failed++;
            console.error('[Brand Folio] Could not erase', name, id, error.code || error.name);
          }
      const { files: removed, kept, failed } = await leftovers();
      return { ...result, files: removed, keptFiles: kept, failedFiles: failed.length };
    } finally {
      busy = false;
    }
  }
  return { sweep };
}
function startErasure(runtime) {
  const days = waitingDays();
  if (!days || process.env.BRAND_HUB_TEST_DB === 'disposable') return;
  const erasure = createErasure(runtime, days);
  const tick = () =>
    erasure
      .sweep()
      .then((result) => {
        if (result && Object.values(result).some(Boolean)) console.log('[Brand Folio] Deleted accounts erased', JSON.stringify(result));
      })
      .catch((error) => console.error('[Brand Folio] Account erasure failed', error.code || error.name));
  setTimeout(tick, 60000).unref();
  setInterval(tick, hour).unref();
}
module.exports = { createErasure, startErasure, waitingDays };
