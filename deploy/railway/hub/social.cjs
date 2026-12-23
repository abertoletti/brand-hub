const { fail } = require('./domain.cjs');
const { revision } = require('./usage.cjs');
const { socialMetric } = require('./public/social-model.js');
const { mediaKind } = require('./public/plan-model.js');
const {
  createHistory,
  boundedRead,
  milestones,
  checkpoint,
  day,
  utcDay,
} = require('./social-history.cjs');

function socialReader(app, base) {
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
  return {
    channel: (org, id, days) =>
      service('integrations/integration', 'IntegrationService').checkAnalytics(
        { id: org },
        id,
        String(days),
      ),
    post: (org, id, days = 30) =>
      service('posts/posts', 'PostsService').checkPostAnalytics(org, id, days),
  };
}
function attachment(post) {
  try {
    const files = JSON.parse(post.image || '[]');
    const file = files?.[0];
    const path = typeof file === 'string' ? file : file?.path;
    const type = mediaKind({ path });
    return {
      format:
        files?.length > 1
          ? 'Galleria'
          : type === 'video'
            ? 'Video'
            : type === 'image'
              ? 'Immagine'
              : 'Post',
      preview:
        file?.thumbnail || (type === 'image' || type === 'video' ? path : null),
    };
  } catch {
    return { format: 'Post' };
  }
}
async function recent({
  db,
  store,
  reader,
  history,
  org,
  channel,
  input,
  now,
  media,
}) {
  const { brandId, days, page = 1, format } = input;
  if (!brandId) fail('Seleziona un brand per le pubblicazioni.');
  const from = new Date(now - days * day);
  const [posts, links, editions] = await Promise.all([
    db.post.findMany({
      where: {
        organizationId: org,
        integrationId: channel.id,
        deletedAt: null,
        parentPostId: null,
        state: 'PUBLISHED',
        publishDate: { gt: from, lte: new Date(now) },
      },
      orderBy: [{ publishDate: 'desc' }, { id: 'asc' }],
      select: { id: true, publishDate: true, updatedAt: true, image: true },
    }),
    store.list(org, 'composition', brandId),
    store.list(org, 'edition', brandId),
  ]);
  const byPost = new Map(
    links.flatMap(({ data }) => data.postIds.map((id) => [id, data])),
  );
  const byEdition = new Map(
    editions
      .filter((e) => e.data.channelId === channel.id)
      .map((e) => [e.id, e.data]),
  );
  const all = posts.map((p) => {
    const link = byPost.get(p.id);
    const edition = byEdition.get(link?.editionId);
    const file = attachment(p);
    return {
      postId: p.id,
      version: revision(p),
      publishedAt: p.publishDate,
      format: edition?.format || file.format,
      episodeId: link?.episodeId || link?.draftId,
      editionId: link?.editionId,
      editionVersion: link?.version,
      ...(media && { preview: file.preview }),
    };
  });
  const matching = all.filter((p) => !format || p.format === format);
  const selected = matching.slice((page - 1) * 5, page * 5);
  const ids = selected.map((p) => p.postId);
  const [details, saved] = await Promise.all([
    db.post.findMany({
      where: {
        organizationId: org,
        integrationId: channel.id,
        id: { in: ids },
        deletedAt: null,
        parentPostId: null,
        state: 'PUBLISHED',
      },
      select: { id: true, title: true, content: true, releaseURL: true },
    }),
    history.samples(org, brandId, channel.id, ids),
  ]);
  // At most five publications per page. Preserve chronological order even
  // if one post is slower or its provider returns no data.
  const publications = await Promise.all(
    selected
      .filter((p) => details.some((d) => d.id === p.postId))
      .map(async (p) => {
        const post = details.find((d) => d.id === p.postId);
        const rows = await boundedRead(() => reader.post(org, p.postId), 20000);
        const metrics = (Array.isArray(rows) ? rows : [])
          .map((r) => socialMetric(r, channel.providerIdentifier))
          .filter(Boolean);
        return {
          ...p,
          title: (post.title || post.content || '').slice(0, 120),
          url: post.releaseURL,
          state: metrics.length ? 'available' : 'unavailable',
          readAt: new Date(),
          metrics,
          history: milestones.map((hours) => {
            const sample = saved.find(
              (s) => s.postId === p.postId && s.slot === String(hours),
            );
            return sample
              ? {
                  hours,
                  state: 'measured',
                  observedAt: sample.observedAt,
                  counters: sample.counters,
                }
              : { hours, state: checkpoint(p.publishedAt, hours, now) };
          }),
        };
      }),
  );
  return {
    from,
    to: new Date(now),
    window: 'publishedInRange',
    metricWindow: [
      'youtube',
      'instagram',
      'instagram-standalone',
      'facebook',
      'tiktok-business',
      'tiktok',
      'x',
    ].includes(channel.providerIdentifier)
      ? 'sincePublication'
      : 'providerDefault30Days',
    formats: [...new Set(all.map((p) => p.format))],
    page,
    total: matching.length,
    nextPage: page * 5 < matching.length ? page + 1 : null,
    publications,
  };
}
async function socialReport({
  db,
  store,
  reader,
  org,
  channel,
  input,
  media = false,
  now = Date.now(),
}) {
  const { brandId, channelId, view, days, channelVersion } = input;
  if (channel.refreshNeeded) fail('Ricollega il canale.', 409);
  if (channelVersion !== undefined && channelVersion !== channel.version)
    fail('Canale cambiato. Ricarica i canali.', 409);
  if (input.postId || (view !== 'recent' && (input.format || input.page)))
    fail('Verifica i filtri del report social.');
  const history = createHistory(db, store, reader);
  const provider = channel.providerIdentifier;
  const meta = {
    brandId,
    channelId,
    provider,
    channelVersion: channel.version,
    days,
    view,
  };
  if (view === 'recent')
    return {
      ...meta,
      ...(await recent({
        db,
        store,
        reader,
        history,
        org,
        channel,
        input,
        now,
        media,
      })),
    };
  const since = utcDay(now - days * day);
  const [rows, audience] = await Promise.all([
    boundedRead(() => reader.channel(org, channelId, days)),
    history.samples(org, brandId, channelId, [''], Date.parse(since)),
  ]);
  const metrics = (Array.isArray(rows) ? rows : [])
    .map((row) => socialMetric(row, provider, days))
    .filter(Boolean);
  const current = metrics.find((m) =>
    ['Subscribers', 'Followers'].includes(m.original),
  );
  // The clock can move between requests. A previously cached value may
  // belong to yesterday, so compare against the day of the actual reading.
  const currentDay = current?.observedAt ? Date.parse(current.observedAt) : now;
  const baselineDay = utcDay(currentDay - days * day);
  const baseline = audience.find((s) => s.slot === baselineDay);
  const initial = baseline?.counters[current?.original];
  return {
    ...meta,
    metrics,
    audience,
    audienceChange: Number.isFinite(initial) ? current.value - initial : null,
    audienceBaseline: Number.isFinite(initial) ? baseline.observedAt : null,
    timeZone:
      provider === 'youtube'
        ? 'America/Los_Angeles'
        : [
              'facebook',
              'tiktok-business',
              'instagram',
              'instagram-standalone',
            ].includes(provider)
          ? 'UTC'
          : null,
    observedAt: metrics.find((m) => m.observedAt)?.observedAt || null,
  };
}
module.exports = { socialReader, socialReport };
