const { fail, text } = require('./domain.cjs');
const { mediaKind } = require('./public/plan-model.js');
const { revision } = require('./usage.cjs');

// A missing selection means the entire workspace, including unassigned channels.
// Never widen an explicit filter when a brand disappears or the URL is malformed.
async function selection(store, org, query) {
  if (query === undefined) return null;
  if (typeof query !== 'string' || !query) fail('Selezione brand non valida.');
  const ids = new Set(query.split(','));
  const brands = (await store.list(org, 'brand')).filter((b) => ids.has(b.id));
  if (brands.length !== ids.size) fail('Ricarica la selezione dei brand.', 409);
  return brands;
}
// A null brand means only unassigned channels, never the entire workspace.
async function reportChannels(store, org, brandId) {
  if (brandId === null) {
    const assigned = new Set(
      (await store.list(org, 'brand')).flatMap((b) => b.data.channelIds),
    );
    return (await store.channels(org)).filter((c) => !assigned.has(c.id));
  }
  const brand = await store.get(org, brandId, 'brand');
  return (await store.channels(org)).filter((c) =>
    brand.data.channelIds.includes(c.id),
  );
}
function pageNumber(page = '1') {
  const n = Number(page);
  if (!Number.isSafeInteger(n) || n < 1 || n > 100000)
    fail('Pagina non valida.');
  return n;
}
async function postList(db, store, org, q) {
  const brands = await selection(store, org, q.brands);
  if (new Date(q.to) - new Date(q.from) > 32 * 86400000)
    fail('Periodo non valido.');
  const take = 100;
  const results = await postRows(
    db,
    org,
    brands?.flatMap((b) => b.data.channelIds),
    q,
    (pageNumber(q.page) - 1) * take,
    take + 1,
  );
  return { results: results.slice(0, take), more: results.length > take };
}
async function postRows(db, org, channelIds, q, skip, take) {
  const where = { organizationId: org, deletedAt: null, parentPostId: null };
  if (channelIds) where.integrationId = { in: channelIds };
  if (q.view === 'recurring') where.intervalInDays = { gt: 0 };
  else if (q.view === 'published') where.state = 'PUBLISHED';
  else if (q.view === 'drafts') where.state = 'DRAFT';
  else {
    const from = new Date(q.from),
      to = new Date(q.to);
    if (!(to > from)) fail('Periodo non valido.');
    where.publishDate = { gte: from, lt: to };
  }
  return db.post.findMany({
    where,
    select: {
      id: true,
      integrationId: true,
      publishDate: true,
      updatedAt: true,
      state: true,
      title: true,
      content: true,
      batchId: true,
      intervalInDays: true,
      releaseURL: true,
    },
    orderBy: [
      {
        publishDate:
          q.view === 'published' || q.view === 'drafts' ? 'desc' : 'asc',
      },
      { id: 'asc' },
    ],
    take,
    skip,
  });
}

// The rules of brandPublicationUpdate: a post that is out, going out or changed
// by someone else never moves, and all the posts move or none does.
async function movePosts(db, posts, org, { items, date }) {
  const when = new Date(date);
  if (
    !Array.isArray(items) ||
    !items.length ||
    items.length > 40 ||
    new Set(items.map((i) => i?.id)).size !== items.length ||
    items.some(
      (i) => typeof i.id !== 'string' || !i.id || isNaN(new Date(i.updatedAt)),
    ) ||
    typeof date !== 'string' ||
    isNaN(when)
  )
    fail('Scegli il giorno e l’orario.');
  const rows = await db.post.findMany({
    where: {
      id: { in: items.map((i) => i.id) },
      organizationId: org,
      deletedAt: null,
      parentPostId: null,
    },
    select: { id: true, state: true, publishDate: true },
  });
  if (rows.length !== items.length)
    fail('Post non trovato. Ricarica il calendario.', 404);
  const now = Date.now();
  if (
    rows.some(
      (r) =>
        !['DRAFT', 'QUEUE'].includes(r.state) ||
        // A minute to stop the old wait before it publishes.
        (r.state === 'QUEUE' && r.publishDate.getTime() <= now + 60_000),
    )
  )
    fail('Il post è già uscito o in fase di pubblicazione.', 409);
  if (when.getTime() <= now && rows.some((r) => r.state === 'QUEUE'))
    fail('Scegli una data futura.');
  await db.$transaction(async (tx) => {
    for (const { id, state } of rows) {
      const { updatedAt } = items.find((i) => i.id === id);
      const { count } = await tx.post.updateMany({
        where: {
          id,
          state,
          updatedAt: new Date(updatedAt),
          releaseId: null,
          releaseURL: null,
          deletedAt: null,
        },
        data: { publishDate: when },
      });
      if (!count) fail('Post modificato. Ricarica il calendario.', 409);
    }
  });
  // The posts service restarts the waiting workflow on the new date.
  for (const { id } of rows)
    await posts.changeDate(org, id, when.toISOString(), 'schedule');
  return { moved: rows.length };
}

async function library(db, store, org, q) {
  const brands = await selection(store, org, q.brands);
  const links = await store.list(org, 'media');
  const owners = new Map(links.map((l) => [l.data.mediaId, l.data.brandId]));
  const active = new Set((brands || (await store.list(org, 'brand'))).map((b) => b.id));
  const where = { organizationId: org, deletedAt: null };
  if (q.ready === '1') where.status = { not: 'processing' };
  if (brands) {
    const ids = new Set(brands.map((b) => b.id));
    where.id = {
      in: [...owners].filter(([, owner]) => ids.has(owner)).map(([id]) => id),
    };
  } else if (q.unassigned === '1') where.id = { notIn: [...owners.keys()] };
  if (q.search)
    where.originalName = { contains: text(q.search, 120), mode: 'insensitive' };
  const take = 18,
    skip = (pageNumber(q.page) - 1) * take;
  const [count, rows] = await Promise.all([
    db.media.count({ where }),
    db.media.findMany({
      where,
      skip,
      take,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        name: true,
        originalName: true,
        type: true,
        path: true,
        thumbnail: true,
        createdAt: true,
        updatedAt: true,
        alt: true,
        thumbnailTimestamp: true,
        status: true,
      },
    }),
  ]);
  return {
    pages: Math.ceil(count / take),
    results: rows.map((m) => ({
      ...m,
      version: revision(m),
      kind: mediaKind(m),
      brandId: owners.get(m.id) || null,
      ...(owners.has(m.id) && !active.has(owners.get(m.id)) && { brandArchived: true }),
    })),
  };
}
async function assignMedia(db, store, org, { brandId, mediaId }) {
  if (typeof brandId !== 'string' || typeof mediaId !== 'string')
    fail('Seleziona brand e file.');
  await store.get(org, brandId, 'brand');
  return db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      org,
    );
    const file = await tx.media.findFirst({
      where: { id: mediaId, organizationId: org, deletedAt: null },
      select: { id: true },
    });
    if (!file) fail('File non disponibile.', 404);
    const [existing] = await tx.$queryRawUnsafe(
      "SELECT data FROM brand_hub.documents WHERE org_id=$1 AND kind='media' AND data->>'mediaId'=$2",
      org,
      mediaId,
    );
    if (existing && existing.data.brandId !== brandId)
      fail('File già assegnato. Ricarica la libreria.', 409);
    if (!existing)
      await store.save(org, null, 'media', { brandId, mediaId }, null, tx);
    return { brandId, mediaId };
  });
}

function routes({ router, db, store, app, base, wrap }) {
  function service(path, name) {
    return app.get(
      require(
        base +
          '/libraries/nestjs-libraries/src/database/prisma/' +
          path +
          '.service.js',
      )[name],
      { strict: false },
    );
  }
  router.get(
    '/api/posts',
    wrap(async (req, res) => {
      const page = await postList(db, store, req.org.id, req.query);
      // Only the posts service knows which published posts can still change.
      const editable = await service(
        'posts/posts',
        'PostsService',
      ).getEditableReleases(
        req.org.id,
        page.results.map((p) => p.id),
      );
      res.json({
        ...page,
        results: page.results.map((p) => ({
          ...p,
          ...(editable.includes(p.id) && { editable: true }),
        })),
      });
    }),
  );
  router.post(
    '/api/posts/move',
    wrap(async (req, res) =>
      res.json(
        await movePosts(
          db,
          service('posts/posts', 'PostsService'),
          req.org.id,
          req.body,
        ),
      ),
    ),
  );
  router.get(
    '/api/library',
    wrap(async (req, res) =>
      res.json(await library(db, store, req.org.id, req.query)),
    ),
  );
  router.post(
    '/api/library/assign',
    wrap(async (req, res) =>
      res.json(await assignMedia(db, store, req.org.id, req.body)),
    ),
  );
  router.post(
    '/api/channels/assign',
    wrap(async (req, res) => {
      const { channelId, brandId } = req.body;
      if (
        typeof channelId !== 'string' ||
        typeof brandId !== 'string' ||
        !brandId
      )
        fail('Scegli un canale e un brand.');
      res.json(
        await store.assign(req.org.id, {
          channelId,
          previousBrandId: null,
          brandId,
        }),
      );
    }),
  );

  for (const [path, action] of Object.entries({
    series: 'series',
    episodes: 'episode',
    plan: 'plan',
    editions: 'edition',
    review: 'review',
    mediaSelection: 'media',
  })) {
    router.post(
      '/api/' + path,
      wrap(async (req, res) => {
        const result =
          action === 'media'
            ? await store.plan.media(
                req.org.id,
                req.body.brandId,
                req.body.mediaIds,
              )
            : await store.plan[action](req.org.id, req.body);
        res.json(result);
      }),
    );
  }
  router.post(
    '/api/delete',
    wrap(async (req, res) =>
      res.json(
        await store.plan.remove(req.org.id, req.body, 'user:' + req.user.id),
      ),
    ),
  );
  router.get(
    '/api/publications/:post/analytics',
    wrap(async (req, res) => {
      const org = req.org.id,
        brandId = req.query.brandId;
      if (typeof brandId !== 'string' || !brandId) fail('Brand mancante.');
      const brand = await store.get(org, brandId, 'brand');
      const post = await db.post.findFirst({
        where: {
          organizationId: org,
          id: req.params.post,
          deletedAt: null,
          parentPostId: null,
          state: 'PUBLISHED',
          integrationId: { in: brand.data.channelIds },
        },
        select: { id: true, integrationId: true },
      });
      if (!post) fail('Pubblicazione non disponibile.', 404);
      try {
        const data = await require('./social.cjs')
          .socialReader(app, base)
          .post(org, post.id);
        res.json(Array.isArray(data) ? data : []);
      } catch {
        fail('Risultati non disponibili per questa pubblicazione.', 502);
      }
    }),
  );
  router.get(
    '/api/episodes/:episode/results',
    wrap(async (req, res) => {
      const { brandId, window, channels, page, episodeVersion } = req.query;
      if (typeof brandId !== 'string' || !brandId) fail('Brand mancante.');
      if (
        [window, channels].some(
          (v) => v !== undefined && (typeof v !== 'string' || !v),
        )
      )
        fail('Verifica i filtri dei risultati.');
      const { socialReader, episodeResults } = require('./social.cjs');
      res.json(
        await episodeResults({
          db,
          store,
          reader: socialReader(app, base),
          org: req.org.id,
          unpublished: true,
          input: {
            brandId,
            episodeId: req.params.episode,
            window,
            channelIds: channels?.split(','),
            page: page === undefined ? undefined : pageNumber(page),
            episodeVersion:
              episodeVersion === undefined ? undefined : Number(episodeVersion),
          },
        }),
      );
    }),
  );
  router.get(
    '/api/analytics/:channel',
    wrap(async (req, res) => {
      const days = Number(req.query.days);
      if (![7, 30, 60, 90].includes(days)) fail('Periodo non valido.');
      const { brandId } = req.query;
      if (brandId !== undefined && (typeof brandId !== 'string' || !brandId))
        fail('Brand non valido.');
      // Older dashboard versions passed only the channel ID.
      const channels =
        brandId === undefined
          ? await store.channels(req.org.id)
          : await reportChannels(
              store,
              req.org.id,
              brandId === 'unassigned' ? null : brandId,
            );
      const channel = channels.find((c) => c.id === req.params.channel);
      // An archived channel keeps its login, so its results stay readable.
      if (!channel || channel.refreshNeeded)
        fail('Canale non disponibile.', 404);
      const { socialReader, socialReport } = require('./social.cjs');
      const reader = socialReader(app, base);
      if (req.query.view !== undefined) {
        const { view, format, page, channelVersion } = req.query;
        if (
          !brandId ||
          !['overview', 'recent'].includes(view) ||
          (format !== undefined &&
            (typeof format !== 'string' ||
              !format.trim() ||
              format.length > 100))
        )
          fail('Verifica i filtri del report social.');
        const input = {
          view,
          format: format?.trim(),
          days,
          brandId: brandId === 'unassigned' ? null : brandId,
          channelId: channel.id,
          page: page === undefined ? undefined : pageNumber(page),
          channelVersion:
            channelVersion === undefined ? undefined : Number(channelVersion),
        };
        res.json(
          await socialReport({
            db,
            store,
            reader,
            org: req.org.id,
            channel,
            input,
            media: true,
          }),
        );
        return;
      }
      try {
        const rows = await reader.channel(req.org.id, channel.id, days);
        res.json(rows);
      } catch {
        fail('Metriche non disponibili per questo canale.', 502);
      }
    }),
  );
}
module.exports = {
  routes,
  selection,
  reportChannels,
  postList,
  postRows,
  library,
  assignMedia,
};
