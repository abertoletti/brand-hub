const { fail } = require('./domain.cjs');
const {
  editorialModel,
  editorialTaskLabels,
  plannedEpisodes,
  plannedStepLabels,
  publicationStats,
} = require('./public/plan-model.js');

async function modelFor(store, org, brandId) {
  const [brand, plan, channels] = await Promise.all([
    store.get(org, brandId, 'brand'),
    store.plan.read(org, brandId),
    store.channels(org),
  ]);
  return editorialModel({ ...plan, channels }, [brand]);
}

// The UI model has parent pointers and Maps. Expose small, versioned references,
// so agents can request just one brief and make a precise review decision.
function tasks(model) {
  const groups = [];
  for (const [action, label] of Object.entries(editorialTaskLabels)) {
    for (const [{ series }, items] of model.grouped.get(action) || []) {
      groups.push({
        action,
        label,
        seriesId: series.id,
        name: series.data.name,
        items: items.map(({ entry, edition, post }) => ({
          episodeId: entry.row.id,
          episodeVersion: entry.row.version,
          number: entry.number,
          title: entry.row.data.title,
          plannedFor: entry.row.data.plannedFor,
          feedback: (edition?.row || entry.row).data.feedback || undefined,
          ...(edition && {
            editionId: edition.row.id,
            editionVersion: edition.row.version,
            channelId: edition.row.data.channelId,
            format: edition.row.data.format,
            account: edition.row.data.account,
            provider: edition.row.data.provider,
          }),
          post,
        })),
      });
    }
  }
  return {
    count: model.count,
    groups,
    pendingPosts: model.pending,
    unfiled: model.legacy.map(({ id, version, data }) => ({
      id,
      version,
      title: data.title,
    })),
  };
}

// The same open episodes the dashboard calendar shows next to the posts.
function planned(model, range) {
  const items = plannedEpisodes(model, range).map(
    ({ entry, plannedFor, step }) => ({
      episodeId: entry.row.id,
      episodeVersion: entry.row.version,
      number: entry.number,
      title: entry.row.data.title,
      seriesId: entry.group.series.id,
      series: entry.group.series.data.name,
      plannedFor,
      step,
      label: plannedStepLabels[step],
      editions: entry.editions.length,
      editionsInCalendar: entry.editions.filter((e) => e.posts.length).length,
    }),
  );
  const steps = {};
  for (const { step } of items) steps[step] = (steps[step] || 0) + 1;
  return { count: items.length, steps, items };
}

function summary(posts) {
  const { published, scheduled, drafts, errors, last, next } =
    publicationStats(posts);
  return {
    published: published.length,
    scheduled: scheduled.length,
    drafts: drafts.length,
    errors: errors.length,
    last: last?.publishDate ?? null,
    next: next?.publishDate ?? null,
  };
}

function episodeView(model, { episodeId, channelIds, providers }) {
  const entry = model.byEpisode.get(episodeId);
  if (!entry) fail('Episodio non disponibile per questo brand.', 404);
  // LinkedIn identities are distinct audiences in both the UI and MCP.
  const network = (p) => p === 'linkedin-page' ? p : p?.split('-')[0];
  const networks = new Map();
  for (const {
    row: { data },
  } of entry.editions)
    networks.set(data.channelId, network(data.provider));
  // An older calendar link can refer directly to the episode.
  for (const post of entry.posts)
    if (!networks.has(post.channelId))
      networks.set(post.channelId, network(post.provider));
  const matches = (id) =>
    (!channelIds || channelIds.includes(id)) &&
    (!providers || providers.includes(networks.get(id)));
  const posts = entry.posts.filter((p) => matches(p.channelId));
  const editions = entry.editions
    .filter(({ row }) => matches(row.data.channelId))
    .map(({ row, posts }) => ({ ...row, totals: summary(posts) }));
  const channels = [...networks.keys()].filter(matches);
  return {
    series: {
      id: entry.group.series.id,
      name: entry.group.series.data.name,
      paused: entry.group.series.data.paused,
    },
    episode: entry.row,
    number: entry.number,
    editions,
    mediaIds: [...new Set(editions.flatMap((e) => e.data.mediaIds))],
    totals: summary(posts),
    byChannel: channels.map((channelId) => ({
      channelId,
      provider: networks.get(channelId),
      ...summary(posts.filter((p) => p.channelId === channelId)),
    })),
    byProvider: [...new Set(channels.map((id) => networks.get(id)))].map(
      (provider) => ({
        provider,
        ...summary(posts.filter((p) => networks.get(p.channelId) === provider)),
      }),
    ),
    publications: publicationStats(posts),
  };
}

function registerPlanReads(
  { db, store },
  tool,
  z,
  { brandId, channelId, version },
) {
  tool(
    'brandEditorialTasks',
    'Read the same Da fare queue as the dashboard, grouped by action and series. Includes exact revisions, feedback, unfiled ideas and unlinked calendar drafts or errors.',
    { brandId },
    'read',
    async (org, a) => tasks(await modelFor(store, org, a.brandId)),
  );
  tool(
    'brandEpisodeGet',
    'Get an episode, channel editions, media IDs, scheduled and past publications, last/next dates and totals by network and account. Filter by channel IDs and/or network names such as instagram and youtube. Use linkedin-page for Pages and linkedin for personal profiles. Use brandAnalytics on each published postId.',
    {
      brandId,
      episodeId: brandId,
      channelIds: z.array(channelId).min(1).max(40).optional(),
      providers: z
        .array(z.string().trim().min(1).max(80))
        .min(1)
        .max(40)
        .optional(),
    },
    'read',
    async (org, a) => episodeView(await modelFor(store, org, a.brandId), a),
  );
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  tool(
    'brandPlannedEpisodes',
    'List episodes with a planned date that still need work, as shown in the dashboard calendar: step, label and how many editions are already in the calendar. from is inclusive and to exclusive, both local days (YYYY-MM-DD). Pass only to with the current day for overdue episodes. An episode leaves this list once every edition has a calendar post. Read actual posts with brandCalendar.',
    {
      brandId,
      seriesId: brandId.optional(),
      from: day.optional(),
      to: day.optional(),
    },
    'read',
    async (org, a) => planned(await modelFor(store, org, a.brandId), a),
  );
  tool(
    'brandPublicationPrepare',
    'Build the exact post and edition references from an approved revision without saving or publishing. Check integrationSchema and complete platform settings before brandPublish. Date is UTC.',
    {
      brandId,
      editionId: brandId,
      editionVersion: version,
      date: z.string().datetime(),
      type: z.enum(['draft', 'schedule', 'now']).optional(),
      isPremium: z.boolean().optional(),
    },
    'read',
    async (org, a) => {
      const { draft, channelIds } = await require('./composer.cjs').prepare(
        db,
        store,
        org,
        {
          brand: a.brandId,
          draft: a.editionId,
        },
      );
      if (!draft.episodeId || draft.version !== a.editionVersion)
        fail('Rileggi il contenuto per canale e la sua versione.', 409);
      const [id] = channelIds;
      if (!id) fail('Canale non disponibile.', 409);
      const { youtubeTitle, postType } = draft.overrides[id];
      const settings = [];
      if (youtubeTitle) settings.push({ key: 'title', value: youtubeTitle });
      if (postType) settings.push({ key: 'post_type', value: postType });
      const attachments = draft.media.map(
        ({ path, alt, thumbnail, thumbnailTimestamp }) => ({
          path,
          alt: alt || undefined,
          thumbnail: thumbnail || undefined,
          thumbnailTimestamp: thumbnailTimestamp ?? undefined,
        }),
      );
      return {
        brandId: a.brandId,
        editionId: draft.id,
        editionVersion: draft.version,
        post: {
          integrationId: id,
          date: a.date,
          type: a.type || 'draft',
          shortLink: false,
          isPremium: a.isPremium ?? false,
          postsAndComments: [{ content: draft.content, attachments }],
          settings,
        },
      };
    },
  );
}
module.exports = { registerPlanReads, modelFor, tasks, planned, episodeView };
