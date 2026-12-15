const { fail } = require('./domain.cjs');
const { version, available } = require('./access.cjs');
function register(
  { db, app, base, agentTools, getAuth, store },
  tool,
  z,
  tools,
) {
  const brandId = z.string().uuid();
  const channelId = z.string().min(1).max(200);
  const service = (path, name) =>
    app.get(
      require(
        base +
          '/libraries/nestjs-libraries/src/database/prisma/' +
          path +
          '.service.js',
      )[name],
      { strict: false },
    );
  async function channels(org, id) {
    const brand = await store.get(org, id, 'brand');
    return (await store.channels(org)).filter((c) =>
      brand.data.channelIds.includes(c.id),
    );
  }
  tool(
    'brandStatus',
    'Get workspace ID, agent permissions and available Brand Hub operations.',
    {},
    'read',
    async (org) => {
      const auth = getAuth();
      return {
        version,
        workspace: org,
        brandIds: auth.agent ? auth.brandIds : null,
        write: auth.agent ? auth.write : true,
        publish: auth.agent ? auth.publish : true,
        tools: Object.keys(tools).filter((id) => available(auth, id)),
      };
    },
  );
  tool(
    'brandCalendar',
    'Read scheduled, draft and published posts for a brand by UTC time range. Up to 200 rows per page.',
    {
      brandId,
      from: z.string().datetime(),
      to: z.string().datetime(),
      offset: z.number().int().min(0).optional(),
    },
    'read',
    async (org, a) => {
      if (Date.parse(a.to) <= Date.parse(a.from))
        fail('Intervallo non valido.');
      const ids = (await channels(org, a.brandId)).map((c) => c.id);
      return db.post.findMany({
        where: {
          organizationId: org,
          integrationId: { in: ids },
          deletedAt: null,
          publishDate: { gte: new Date(a.from), lt: new Date(a.to) },
        },
        select: {
          id: true,
          integrationId: true,
          state: true,
          publishDate: true,
          content: true,
          releaseURL: true,
        },
        orderBy: [{ publishDate: 'asc' }, { id: 'asc' }],
        take: 200,
        skip: a.offset || 0,
      });
    },
  );
  tool(
    'brandAnalytics',
    'Read channel metrics or metrics for a published post. Empty data means unavailable.',
    {
      brandId,
      channelId,
      postId: channelId.optional(),
      days: z.number().int().min(1).max(365),
    },
    'read',
    async (org, a) => {
      if (!(await channels(org, a.brandId)).some((c) => c.id === a.channelId))
        fail('Canale non associato.', 403);
      if (a.postId) {
        const post = await db.post.findFirst({
          where: {
            organizationId: org,
            integrationId: a.channelId,
            id: a.postId,
            deletedAt: null,
          },
          select: { id: true },
        });
        if (!post) fail('Post non trovato.', 404);
        return service('posts/posts', 'PostsService').checkPostAnalytics(
          org,
          a.postId,
          a.days,
        );
      }
      return service(
        'integrations/integration',
        'IntegrationService',
      ).checkAnalytics({ id: org }, a.channelId, String(a.days));
    },
  );
  tool(
    'brandMediaList',
    'List publishing media uploaded for this brand via the CLI.',
    { brandId },
    'read',
    async (org, a) => {
      await store.get(org, a.brandId, 'brand');
      const ids = (await store.list(org, 'media', a.brandId)).map(
        (row) => row.data.mediaId,
      );
      return db.media.findMany({
        where: { organizationId: org, deletedAt: null, id: { in: ids } },
        select: { id: true, originalName: true, path: true, status: true },
        orderBy: { createdAt: 'desc' },
      });
    },
  );
  const version = z.number().int().positive();
  const ref = z.object({ id: brandId, version }).strict();
  const edit = { brandId, id: brandId.optional(), version: version.optional() };
  const idea = {
    title: z.string().min(1).max(150),
    body: z.string().max(5000).optional(),
    motion: z.string().max(2000).optional(),
    sources: z.string().max(2000).optional(),
  };
  tool(
    'brandEditorialList',
    'Read a brand’s series, episodes, account-specific editions, publication history and available formats.',
    { brandId },
    'read',
    (org, a) => store.plan.read(org, a.brandId),
  );
  tool(
    'brandSeriesSave',
    'Create or update a series. Optional episodes create independent draft ideas atomically. Use source to retain a legacy proposal.',
    {
      ...edit,
      name: z.string().min(1).max(120),
      description: z.string().max(2000).optional(),
      cadence: z.string().max(120).optional(),
      paused: z.boolean().optional(),
      episodes: z.array(z.object(idea).strict()).max(100).optional(),
      source: ref.optional(),
    },
    'update',
    (org, a) => store.plan.series(org, a),
  );
  tool(
    'brandEpisodeSave',
    'Save a draft episode in a series. Editing the brief resets its approval.',
    { ...edit, seriesId: brandId, ...idea },
    'update',
    (org, a) => store.plan.episode(org, a),
  );
  tool(
    'brandEditionSave',
    'Save one draft for one channel and format of an approved episode. Supply the entire revision including any media IDs.',
    {
      ...edit,
      episodeId: brandId,
      channelId,
      format: z.string().min(1).max(80),
      title: z.string().max(150).optional(),
      text: z.string().max(5000).optional(),
      mediaIds: z.array(channelId).max(30).optional(),
    },
    'update',
    (org, a) => store.plan.edition(org, a),
  );
  tool(
    'brandEditorialReview',
    'Record explicit approval or change requests for exact revisions in a single transaction. Never schedules posts.',
    {
      brandId,
      kind: z.enum(['episode', 'edition']),
      items: z.array(ref).min(1).max(200),
      approved: z.boolean(),
      feedback: z.string().max(1500).optional(),
    },
    'update',
    (org, a) => store.plan.review(org, a),
  );
  const schedule = agentTools.integrationSchedulePostTool;
  if (schedule)
    tool(
      'brandPublish',
      'Create one calendar draft, schedule or publish now to an assigned channel. Use integrationSchema first. Set confirm only after explicit approval. Check brandCalendar before retrying.',
      {
        brandId,
        confirm: z.literal(true),
        editionId: brandId.optional(),
        editionVersion: version.optional(),
        post: schedule.inputSchema.shape.socialPost.element,
      },
      'update',
      async (org, a) => {
        const post = a.post;
        if (Boolean(a.editionId) !== Boolean(a.editionVersion))
          fail('Indica contenuto e versione insieme.');
        if (a.editionId) {
          const { row, files } = await store.plan.ready(
            org,
            a.brandId,
            a.editionId,
            a.editionVersion,
          );
          if (row.data.channelId !== post.integrationId)
            fail('Canale diverso dal contenuto selezionato.');
          if (
            post.postsAndComments.length !== 1 ||
            post.postsAndComments[0].content !==
              require('./composer.cjs').paragraphs(row.data.text)
          )
            fail('Il testo non corrisponde alla versione approvata.');
          const paths = post.postsAndComments.flatMap((p) =>
            p.attachments.map((v) => (typeof v === 'string' ? v : v.path)),
          );
          if (
            paths.length !== files.length ||
            files.some((f, i) => f.path !== paths[i])
          )
            fail('I media non corrispondono alla versione approvata.');
        }
        const permitted = (await channels(org, a.brandId)).find(
          (c) => c.id === post.integrationId,
        );
        if (!permitted || permitted.disabled || permitted.refreshNeeded)
          fail('Canale non disponibile.', 403);
        if (
          post.settings.some((s) =>
            ['__proto__', 'prototype', 'constructor', '__type'].includes(s.key),
          )
        )
          fail('Impostazione riservata.');
        // Do not accept another brand's publishing media via a restricted key.
        const attachments = post.postsAndComments.flatMap((p) =>
          p.attachments.flatMap((v) =>
            typeof v === 'string' ? [v] : [v.path, v.thumbnail].filter(Boolean),
          ),
        );
        if (
          attachments.length &&
          getAuth().agent &&
          getAuth().brandIds !== null
        ) {
          const ids = (await store.list(org, 'media', a.brandId)).map(
            (row) => row.data.mediaId,
          );
          const media = await db.media.findMany({
            where: { id: { in: ids }, organizationId: org, deletedAt: null },
            select: { path: true },
          });
          if (!attachments.every((path) => media.some((m) => m.path === path)))
            fail('Media non associato al brand.', 403);
        }
        const result = await schedule.execute(
          { socialPost: [post] },
          { requestContext: new Map() },
        );
        if (!result?.output)
          fail('Pubblicazione non confermata. Controlla il calendario.');
        if (a.editionId) {
          try {
            await require('./composer.cjs').linkDraft(db, store, org, {
              brand: a.brandId,
              draft: a.editionId,
              version: a.editionVersion,
              postIds: result.output.map((p) => p.postId),
            });
          } catch {
            return {
              posts: result.output,
              linked: false,
              warning:
                'Post salvato. Controlla il calendario prima di procedere. Non ripetere l’invio.',
            };
          }
        }
        return result.output;
      },
    );
}
module.exports = { register };
