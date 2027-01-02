const { fail } = require('./domain.cjs');
const { revision, plain } = require('./usage.cjs');
const { socialMetric } = require('./public/social-model.js');
const { mediaKind } = require('./public/plan-model.js');
const { modelFor, episodeView } = require('./agent-plan.cjs');
const { platforms, platformFor } = require('./profile-rules.cjs');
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
    post: async (org, id, days = 30) => {
      const posts = service('posts/posts', 'PostsService');
      const data = await posts.checkPostAnalytics(org, id, days);
      if (!data?.missing) return data;
      // A video sent to the TikTok inbox has its real id only after the person
      // publishes it. Resolving the link stores it, then the results exist.
      await posts.getReleaseURL(org, id);
      return posts.checkPostAnalytics(org, id, days);
    },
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
// Where every read is paid, a public instance reads a post only once, a week
// after it is out (see checkPostAnalytics).
const readOnce = (provider) =>
  !!process.env.STRIPE_PUBLISHABLE_KEY &&
  !!platforms[platformFor(provider)]?.paid;
const metricWindow = (provider) =>
  [
    'youtube',
    'instagram',
    'instagram-standalone',
    'facebook',
    'linkedin',
    'linkedin-page',
    'tiktok-business',
    'tiktok',
    'x',
  ].includes(provider)
    ? 'sincePublication'
    : 'providerDefault30Days';
function diagnostics(rows) {
  const unavailable = (Array.isArray(rows) ? rows : [])
    .filter((r) => r?.unavailable)
    .map(({ label, unavailable: code }) => ({ label, code }));
  return unavailable.length ? { unavailable } : {};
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
          title: post.title?.slice(0, 120) || plain(post.content, 120),
          url: post.releaseURL,
          state: metrics.length ? 'available' : 'unavailable',
          readAt: new Date(),
          ...diagnostics(rows),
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
    metricWindow: metricWindow(channel.providerIdentifier),
    ...(readOnce(channel.providerIdentifier) && { readOnce: true }),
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
    ...diagnostics(rows),
    audience,
    audienceChange: Number.isFinite(initial) ? current.value - initial : null,
    audienceBaseline: Number.isFinite(initial) ? baseline.observedAt : null,
    timeZone:
      provider === 'youtube'
        ? 'America/Los_Angeles'
        : [
              'facebook',
              'linkedin',
              'linkedin-page',
              'tiktok-business',
              'instagram',
              'instagram-standalone',
            ].includes(provider)
          ? 'UTC'
          : null,
    observedAt: metrics.find((m) => m.observedAt)?.observedAt || null,
    ...(readOnce(provider) && { readOnce: true }),
  };
}
// Compare the publications of one episode in a single window. The 24h and 7d
// windows only use samples saved at that age. The current window reads at most
// ten posts per page and leaves out providers that charge for each request.
const resultWindows = { now: null, '24h': 24, '7d': 168 };
async function episodeResults({
  db,
  store,
  reader,
  org,
  input,
  unpublished = false,
  now = Date.now(),
}) {
  const { brandId, episodeId, window = '24h', page = 1 } = input;
  if (!Object.hasOwn(resultWindows, window)) fail('Finestra non valida.');
  const hours = resultWindows[window];
  const [model, channelList] = await Promise.all([
    modelFor(store, org, brandId),
    store.channels(org),
  ]);
  const view = episodeView(model, input);
  if (
    input.episodeVersion !== undefined &&
    input.episodeVersion !== view.episode.version
  )
    fail('Episodio cambiato. Ricarica l’episodio.', 409);
  const channels = new Map(channelList.map((c) => [c.id, c]));
  const editions = new Map(view.editions.map((e) => [e.id, e.data]));
  function identify(channelId, edition, provider) {
    const channel = channels.get(channelId);
    return {
      channelId,
      channelVersion: channel?.version,
      provider: channel?.providerIdentifier || provider || edition?.provider,
      account: channel?.customName || channel?.name || edition?.account,
      format: edition?.format || null,
    };
  }
  const sameOutput = (a, b) =>
    a.channelId === b.channelId && a.format === b.format;
  const { published, scheduled, drafts, errors } = view.publications;
  const all = published.map((p) => ({
    postId: p.postId,
    version: revision(p),
    ...identify(p.channelId, editions.get(p.editionId), p.provider),
    editionId: p.editionId,
    editionVersion: p.version,
    publishedAt: p.publishDate,
    url: p.releaseURL,
  }));
  // Newest first. Number the occurrences from the oldest one.
  all.forEach((row, i) => {
    const older = all.slice(i + 1);
    row.occurrence = older.filter((p) => sameOutput(p, row)).length + 1;
    row.occurrences = all.filter((p) => sameOutput(p, row)).length;
    row.republication =
      !!row.editionId && older.some((p) => p.editionId === row.editionId);
  });
  const size = hours ? Math.max(1, all.length) : 10;
  const selected = all.slice((page - 1) * size, page * size);
  const history = createHistory(db, store, reader);
  const saved = !hours
    ? []
    : (
        await Promise.all(
          [...new Set(selected.map((p) => p.channelId))].map((id) =>
            history.samples(
              org,
              brandId,
              id,
              selected.filter((p) => p.channelId === id).map((p) => p.postId),
            ),
          ),
        )
      ).flat();
  function measured(row, rows, observedAt) {
    const metrics = rows
      .map((r) => socialMetric(r, row.provider))
      .filter(Boolean);
    // Impressions, reach, plays and reactions are different measures. They stay
    // in metrics under their own name and never fill views or likes.
    const find = (label) => metrics.find((m) => m.original === label) || null;
    return {
      state: metrics.length ? 'measured' : 'unavailable',
      ...diagnostics(rows),
      observedAt,
      metricWindow: metricWindow(row.provider),
      views: find('Views'),
      likes: find('Likes'),
      metrics,
    };
  }
  async function read(row) {
    if (hours) {
      const sample = saved.find(
        (s) => s.postId === row.postId && s.slot === String(hours),
      );
      if (!sample) return { state: checkpoint(row.publishedAt, hours, now) };
      return measured(
        row,
        Object.entries(sample.counters).map(([label, total]) => ({
          label,
          data: [{ total }],
        })),
        sample.observedAt,
      );
    }
    if (channels.get(row.channelId)?.refreshNeeded)
      return { state: 'reconnect' };
    if (platforms[platformFor(row.provider)]?.paid)
      return { state: 'onRequest' };
    const rows = await boundedRead(
      () => reader.post(org, row.postId),
      20000,
      null,
    );
    if (!rows) return { state: 'failed' };
    return measured(row, Array.isArray(rows) ? rows : [], new Date());
  }
  const publications = [];
  for (let i = 0; i < selected.length; i += 5)
    publications.push(
      ...(await Promise.all(
        selected.slice(i, i + 5).map(async (row) => ({
          ...row,
          ...(await read(row)),
        })),
      )),
    );
  return {
    brandId,
    episodeId,
    episodeVersion: view.episode.version,
    window,
    windowHours: hours,
    windows: Object.keys(resultWindows),
    filters: { channelIds: input.channelIds, providers: input.providers },
    readAt: new Date(now),
    page,
    total: all.length,
    nextPage: page * size < all.length ? page + 1 : null,
    publications,
    comparable: hours ? comparable(publications) : [],
    ...(unpublished && { unpublished: page === 1 ? waiting() : [] }),
  };
  // One row for each output that is not out yet, however many dates it has.
  function waiting() {
    const rows = [];
    for (const [posts, state] of [
      [errors, 'error'],
      [scheduled, 'scheduled'],
      [drafts, 'draft'],
    ])
      for (const p of posts) {
        const item = {
          state,
          ...identify(p.channelId, editions.get(p.editionId), p.provider),
          editionId: p.editionId,
          postId: p.postId,
          publishDate: p.publishDate,
          count: 1,
        };
        const same = rows.find((r) => r.state === state && sameOutput(r, item));
        if (same) same.count++;
        else rows.push(item);
      }
    for (const e of view.editions) {
      const item = {
        state: 'notPublished',
        ...identify(e.data.channelId, e.data),
        editionId: e.id,
      };
      if (![...all, ...rows].some((r) => sameOutput(r, item))) rows.push(item);
    }
    return rows;
  }
}
// Medians need at least two posts with the same provider, format, metric and age.
function comparable(publications) {
  const groups = new Map();
  for (const p of publications)
    for (const field of ['views', 'likes']) {
      if (!p[field] || !p.format) continue;
      const key = JSON.stringify([p.provider, p.format, field]);
      if (!groups.has(key))
        groups.set(key, {
          provider: p.provider,
          format: p.format,
          metric: field,
          title: p[field].title,
          values: [],
        });
      groups.get(key).values.push(p[field].value);
    }
  return [...groups.values()]
    .filter((g) => g.values.length > 1)
    .map(({ values, ...group }) => {
      values.sort((a, b) => a - b);
      const middle = Math.floor(values.length / 2);
      return {
        ...group,
        count: values.length,
        median:
          values.length % 2
            ? values[middle]
            : (values[middle - 1] + values[middle]) / 2,
      };
    });
}
module.exports = { socialReader, socialReport, episodeResults, resultWindows };
