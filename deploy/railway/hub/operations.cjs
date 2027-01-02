const { fail } = require('./domain.cjs');
const { version: apiVersion, available } = require('./access.cjs');
const { fromKey, transfers } = require('./permissions.cjs');
const {
  reportChannels,
  postList,
  postRows,
  library,
  assignMedia,
} = require('./editorial.cjs');
const { connectionService } = require('./agent-connections.cjs');
const { mediaKind } = require('./public/plan-model.js');
const { revision } = require('./usage.cjs');
function register(
  { db, app, base, agentTools, getAuth, store, dep, profiles },
  tool,
  z,
  tools,
) {
  const brandId = z.string().uuid();
  require('./access.cjs').registerPolicies({ db, getAuth }, tool, z);
  const web = require('./web.cjs');
  const { storeOperations, createStores } = require('./stores.cjs');
  function canReadStore(provider) {
    const auth = getAuth();
    return !auth.agent || ['read', 'write'].includes(fromKey(auth)[provider]);
  }
  for (const operation of storeOperations(z, createStores({ db, store, dep, canReadStore })))
    tool(...operation);
  for (const operation of web.operations(z, web.createWeb({ db, store, dep })))
    tool(...operation);
  const channelId = z.string().min(1).max(200);
  const service = (path, name) =>
    app.get(
      require(base +
        '/libraries/nestjs-libraries/src/database/prisma/' +
        path +
        '.service.js')[name],
      { strict: false },
    );
  const channels = (org, id) => reportChannels(store, org, id);
  tool(
    'brandStatus',
    'Get workspace ID, key revision, permissions by area, file transfers and exact available operations. Check tools before each operation. A write flag alone does not grant other edits.',
    {},
    'read',
    async (org) => {
      const auth = getAuth();
      return {
        version: apiVersion,
        workspace: org,
        keyId: auth.agent || null,
        revision: auth.revision ?? null,
        permissions: auth.agent ? fromKey(auth) : null,
        transfers: transfers(auth),
        brandIds: auth.agent ? auth.brandIds : null,
        write: auth.agent ? auth.write : true,
        publish: auth.agent ? auth.publish : true,
        purge: auth.agent ? auth.purge : true,
        tools: Object.keys(tools)
          .filter((id) => available(auth, id))
          .concat(agentTools.integrationSchema && available(auth, 'integrationSchema') ? ['integrationSchema'] : []),
      };
    },
  );
  tool(
    'brandCalendar',
    'Read a brand calendar, including drafts and failures. Planned episodes without posts are in brandPlannedEpisodes. Null brandId selects unassigned channels for workspace-wide readers only. Pass UTC instants of local week or month boundaries (from inclusive, to exclusive). Up to 200 variants per page. Group equal nonempty batchId, publishDate and state within one brand.',
    {
      brandId: brandId.nullable(),
      from: z.string().datetime(),
      to: z.string().datetime(),
      offset: z.number().int().min(0).optional(),
    },
    'read',
    async (org, a) => {
      const ids = (await channels(org, a.brandId)).map((c) => c.id);
      const posts = await postRows(db, org, ids, a, a.offset || 0, 200);
      if (!posts.length || a.brandId === null) return posts;
      const links = await store.list(org, 'composition', a.brandId);
      const byId = new Map(
        links.flatMap(({ data }) =>
          data.postIds.map((id) => [
            id,
            {
              episodeId: data.episodeId || data.draftId,
              editionId: data.editionId,
              editionVersion: data.version,
            },
          ]),
        ),
      );
      return posts.map((post) => ({ ...post, ...byId.get(post.id) }));
    },
  );
  tool(
    'brandAnalytics',
    'Read a channel or published post. Use view overview for grouped channel metrics and daily audience history, recent for 5 published posts per page with 24h and 7d samples (optional format, page, assigned brand only). Omit postId with view. Optional channelVersion from brandChannelList. Null brandId selects an unassigned channel for workspace-wide readers only. Empty data means unavailable. A profile needing reconnection returns 409. Continue with other authorized channels. X postsInPeriod is a single snapshot. Keep linkedin-page and linkedin separate. Page engagement uses unit ratio. LinkedIn unavailable entries describe missing permissions, configuration, rate limits and provider failures. Facebook profiles use up to 90 completed UTC days.',
    {
      brandId: brandId.nullable(),
      channelId,
      postId: channelId.optional(),
      view: z.enum(['overview', 'recent']).optional(),
      channelVersion: z.number().int().nonnegative().optional(),
      page: z.number().int().min(1).max(100000).optional(),
      format: z.string().trim().min(1).max(100).optional(),
      days: z.number().int().min(1).max(365),
    },
    'read',
    async (org, a) => {
      const channel = (await channels(org, a.brandId)).find(
        (c) => c.id === a.channelId,
      );
      if (!channel) fail('Canale non associato.', 403);
      const { socialReport, socialReader } = require('./social.cjs');
      const reader = socialReader(app, base);
      if (a.view)
        return socialReport({
          db,
          store,
          reader,
          org,
          channel,
          input: a,
          media: available(getAuth(), 'brandMediaList'),
        });
      if (a.format || a.page || a.channelVersion !== undefined)
        fail('Specifica la vista del report social.');
      if (a.postId) {
        if (a.brandId === null)
          fail('Seleziona un brand per i risultati del post.');
        const post = await db.post.findFirst({
          where: {
            organizationId: org,
            integrationId: a.channelId,
            id: a.postId,
            deletedAt: null,
            parentPostId: null,
            state: 'PUBLISHED',
          },
          select: { id: true },
        });
        if (!post) fail('Post non trovato.', 404);
        return reader.post(org, a.postId, a.days);
      }
      if (channel.refreshNeeded) fail('Ricollega il canale.', 409);
      return reader.channel(org, a.channelId, a.days);
    },
  );
  tool(
    'brandEpisodeResults',
    'Compare the published posts of one episode in one window. 24h (default) and 7d use only samples saved at that age and never contact a provider. now reads current counters, up to 10 posts per page. Each row has account, format, publishedAt, observedAt, revisions, occurrence, metrics with definitions, views and likes. views and likes are null when the provider returns only other measures such as Impressions, Reach, Plays or Reactions, which stay in metrics under their own name. state is measured, pending, due, missed, unavailable, failed, reconnect or onRequest (the provider charges, use brandAnalytics with postId only if authorized). Never add views across networks. comparable has medians for posts with the same provider, format and age. Keys that can read the editorial plan also get unpublished rows. A stale episodeVersion returns 409.',
    {
      brandId,
      episodeId: brandId,
      episodeVersion: z.number().int().positive().optional(),
      window: z.enum(['now', '24h', '7d']).optional(),
      channelIds: z.array(channelId).min(1).max(40).optional(),
      providers: z
        .array(z.string().trim().min(1).max(80))
        .min(1)
        .max(40)
        .optional(),
      page: z.number().int().min(1).max(100000).optional(),
    },
    'read',
    async (org, a) => {
      const { episodeResults, socialReader } = require('./social.cjs');
      return episodeResults({
        db,
        store,
        reader: socialReader(app, base),
        org,
        input: a,
        unpublished: available(getAuth(), 'brandEpisodeGet'),
      });
    },
  );
  tool(
    'brandMediaList',
    'List publishing media for the brand. Pass mediaIds from an edition for details in the exact selected order. kind is image, video or unknown; type is the raw upstream column and stays image for most videos.',
    { brandId, mediaIds: z.array(channelId).max(30).optional() },
    'read',
    async (org, a) => {
      await store.get(org, a.brandId, 'brand');
      if (a.mediaIds) return store.plan.media(org, a.brandId, a.mediaIds);
      const ids = (await store.list(org, 'media', a.brandId)).map(
        (row) => row.data.mediaId,
      );
      const files = await db.media.findMany({
        where: { organizationId: org, deletedAt: null, id: { in: ids } },
        select: {
          id: true,
          originalName: true,
          path: true,
          type: true,
          status: true,
          updatedAt: true,
        },
        orderBy: { createdAt: 'desc' },
      });
      return files.map(({ updatedAt, ...file }) => ({ ...file, version: revision({ updatedAt }), kind: mediaKind(file) }));
    },
  );
  const version = z.number().int().positive();
  require('./agent-connections.cjs').registerConnections(
    { db, store, dep, brandId, channelId, version },
    tool,
    z,
  );
  require('./agent-profiles.cjs').registerProfiles(profiles, tool, z);
  const lifecycle = require('./lifecycle.cjs');
  for (const operation of lifecycle.operations(z, lifecycle.createLifecycle({ db, store, app }), {
    store,
    connections: () => connectionService({ db, store, dep }),
  }))
    tool(...operation);
  const page = z.number().int().min(1).max(100000).optional();
  tool(
    'brandPostList',
    'List calendar drafts, recurring posts or published posts for a brand. Pages start at 1, use more to continue.',
    { brandId, view: z.enum(['drafts', 'recurring', 'published']), page },
    'read',
    (org, a) =>
      postList(db, store, org, {
        brands: a.brandId,
        view: a.view,
        page: a.page,
      }),
  );
  tool(
    'brandMediaSearch',
    'Search publishing files with metadata, kind (image, video or unknown) and availability. Supply either brandId or unassigned=true (workspace-wide access). Pages start at 1.',
    {
      brandId: brandId.optional(),
      unassigned: z.boolean().optional(),
      search: z.string().max(120).optional(),
      ready: z.boolean().optional(),
      page,
    },
    'read',
    (org, a) => {
      if (Boolean(a.brandId) === Boolean(a.unassigned))
        fail('Indica un brand oppure cerca i media senza brand.');
      return library(db, store, org, {
        brands: a.brandId,
        unassigned: a.unassigned ? '1' : undefined,
        search: a.search,
        ready: a.ready ? '1' : undefined,
        page: a.page,
      });
    },
  );
  tool(
    'brandMediaAssign',
    'Attach an existing unassigned publishing file to a brand. Requires media edit access on all brands. Never moves a file from another brand.',
    { brandId, mediaId: channelId },
    'update',
    (org, a) => assignMedia(db, store, org, a),
  );
  require('./agent-plan.cjs').registerPlanReads({ db, store }, tool, z, {
    brandId,
    channelId,
    version,
  });
  const ref = z.object({ id: brandId, version }).strict();
  const edit = { brandId, id: brandId.optional(), version: version.optional() };
  const idea = {
    title: z.string().min(1).max(150),
    body: z.string().max(5000).optional(),
    motion: z.string().max(2000).optional(),
    sources: z.string().max(2000).optional(),
    plannedFor: z.string().max(16).nullable().optional(),
  };
  tool(
    'brandEditorialList',
    'List all series, episodes (contents with data.seriesId), account editions, history and formats. Use brandEditorialTasks for next actions and brandEpisodeGet for one episode.',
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
    'Save a draft episode in a series. Editing the brief resets its approval. To change only the planned date use brandEpisodePlan.',
    { ...edit, seriesId: brandId, ...idea },
    'update',
    (org, a) => store.plan.episode(org, a),
  );
  tool(
    'brandEpisodePlan',
    'Set, move or clear the planned date of up to 200 episodes, all or none. plannedFor is a local day with an optional time (2026-03-04 or 2026-03-04T19:00), null removes it. Send the day alone to remove the time. The dashboard calendar shows these episodes as work to do. Keeps approvals and posts and never schedules or publishes. dryRun true changes nothing. Repeating a saved request is safe.',
    {
      brandId,
      items: z
        .array(ref.extend({ plannedFor: z.string().max(16).nullable() }).strict())
        .min(1)
        .max(200),
      dryRun: z.boolean().optional(),
    },
    'update',
    (org, a) => store.plan.plan(org, a),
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
  const removal = {
    items: z.array(ref).min(1).max(200),
    dryRun: z.boolean().optional(),
    confirm: z.literal(true).optional(),
  };
  tool(
    'brandEditorialDelete',
    'Delete unused editorial records of one kind by exact id and version, all or none: episode (unapproved, without editions), edition (unapproved, never in the calendar), series (without episodes or a converted source) or draft (standalone, never converted or in the calendar). Start with dryRun true and show the owner the items and blockers. Then repeat the same items with confirm true after explicit approval. Records move to the trash, where brandTrashRestore can bring them back. Never deletes related records, posts or media, and the other episodes keep their numbers.',
    {
      brandId,
      kind: z.enum(['episode', 'edition', 'series', 'draft']),
      ...removal,
    },
    'update',
    (org, a, actor) => store.plan.remove(org, a, actor),
  );
  tool(
    'brandAssetDelete',
    'Delete unused private images from the brand library by exact id and version, all or none. The official logo and images used by a social profile, its artwork, reviews or evidence are blocked. Start with dryRun true, then repeat with confirm true after explicit approval. Moves the record to the trash and keeps the stored file until a purge. Never touches publishing media.',
    { brandId, ...removal },
    'update',
    (org, a, actor) => store.plan.remove(org, { ...a, kind: 'asset' }, actor),
  );
  if (agentTools.triggerTool)
    tool(
      'brandChannelLookup',
      'Look up platform settings and mention IDs with a helper listed by integrationSchema for this assigned channel. Provider access may be refreshed.',
      {
        brandId,
        channelId,
        methodName: channelId,
        dataSchema: z
          .array(
            z.object({ key: channelId, value: z.string().max(2000) }).strict(),
          )
          .max(50),
      },
      'update',
      async (org, a) => {
        if (
          !(await channels(org, a.brandId)).some(
            (c) => c.id === a.channelId && !c.disabled,
          )
        )
          fail('Canale non associato o disabilitato.', 403);
        const result = await agentTools.triggerTool.execute(
          {
            integrationId: a.channelId,
            methodName: a.methodName,
            dataSchema: a.dataSchema,
          },
          { requestContext: new Map() },
        );
        return result.output;
      },
    );
  async function checkPost(org, a) {
    const post = a.post;
    if (
      !z.string().datetime().safeParse(post.date).success ||
      (post.type === 'schedule' && Date.parse(post.date) <= Date.now())
    )
      fail('Usa un orario UTC valido e futuro per la programmazione.');
    if (
      !post.postsAndComments.length ||
      new Set(post.settings.map((item) => item.key)).size !==
        post.settings.length
    )
      fail('Controlla contenuto e impostazioni duplicate.');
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
      const setting = (key) => post.settings.find((s) => s.key === key)?.value;
      const provider = row.data.provider.split('-')[0];
      if (
        provider === 'youtube' &&
        row.data.title &&
        setting('title') !== row.data.title
      )
        fail('Il titolo non corrisponde alla versione approvata.');
      if (
        ['instagram', 'facebook'].includes(provider) &&
        (setting('post_type') === 'story') !== (row.data.format === 'Storia')
      )
        fail('Il formato non corrisponde alla versione approvata.');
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
    if (attachments.length && getAuth().agent && getAuth().brandIds !== null) {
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
    return permitted;
  }
  const schedule = agentTools.integrationSchedulePostTool;
  if (!schedule) return;
  const postSchema = schedule.inputSchema.shape.socialPost.element.strict();
  require('./agent-publications.cjs').registerPublications(
    {
      db,
      store,
      service,
      checkPost,
      postSchema,
      brandId,
      channelId,
      version,
    },
    tool,
    z,
  );
  tool(
    'brandPublish',
    'Create one calendar draft, schedule or publish now. For an episode use brandPublicationPrepare, keep editionId and editionVersion and check integrationSchema. Set confirm only after explicit approval. Check brandCalendar before retrying.',
    {
      brandId,
      confirm: z.literal(true),
      editionId: brandId.optional(),
      editionVersion: version.optional(),
      post: postSchema,
    },
    'update',
    async (org, a) => {
      await checkPost(org, a);
      const post = a.post;
      const result = await schedule.execute(
        { socialPost: [post] },
        { requestContext: new Map() },
      );
      if (result?.output?.errors) fail(String(result.output.errors));
      if (!Array.isArray(result?.output) || !result.output.length)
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
