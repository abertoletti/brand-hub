const { randomUUID } = require('node:crypto');
const { fail } = require('./domain.cjs');
const { linkDraft } = require('./composer.cjs');

// Keep updates on the posts service so Temporal, validation, tags and thread
// identity follow the same path as an edit from the publication editor.
async function loadPublication(db, store, org, { brandId, postId }) {
  const brand = await store.get(org, brandId, 'brand');
  const root = await db.post.findFirst({
    where: {
      id: postId,
      organizationId: org,
      parentPostId: null,
      deletedAt: null,
      integrationId: { in: brand.data.channelIds },
    },
    select: { group: true },
  });
  if (!root?.group) fail('Pubblicazione non trovata.', 404);
  const rows = await db.post.findMany({
    where: { group: root.group, organizationId: org, deletedAt: null },
    select: {
      id: true,
      parentPostId: true,
      updatedAt: true,
      state: true,
      publishDate: true,
      content: true,
      image: true,
      settings: true,
      delay: true,
      intervalInDays: true,
      integrationId: true,
      releaseId: true,
      releaseURL: true,
      tags: { select: { tag: { select: { name: true } } } },
    },
  });
  const ordered = [];
  let parentPostId = null;
  while (ordered.length < rows.length) {
    const children = rows.filter((row) => row.parentPostId === parentPostId);
    if (children.length !== 1) fail('Gruppo di post non valido.', 409);
    ordered.push(children[0]);
    parentPostId = children[0].id;
  }
  const [first] = ordered;
  if (
    first?.id !== postId ||
    !brand.data.channelIds.includes(first.integrationId) ||
    rows.some((r) => r.integrationId !== first.integrationId)
  )
    fail('Gruppo di post non disponibile per questo canale.', 409);
  const links = (await store.list(org, 'composition', brandId)).filter(
    ({ data }) => data.postIds.includes(postId),
  );
  const link = links[0]?.data;
  if (
    links.some(
      ({ data }) =>
        data.draftId !== link.draftId || data.version !== link.version,
    )
  )
    fail('Collegamenti discordanti per questo post.', 409);
  const settings = Object.entries(JSON.parse(first.settings || '{}') || {})
    .filter(([key]) => key !== '__type')
    .map(([key, value]) => ({ key, value }));
  const post = {
    integrationId: first.integrationId,
    date: first.publishDate,
    type: first.state === 'QUEUE' ? 'schedule' : 'draft',
    isPremium: false,
    shortLink: false,
    settings,
    postsAndComments: ordered.map((r) => ({
      content: r.content,
      attachments: (JSON.parse(r.image || '[]') || []).map((image) =>
        typeof image === 'string'
          ? image
          : {
              path: image.path,
              alt: image.alt ?? undefined,
              thumbnail: image.thumbnail || undefined,
              thumbnailTimestamp: image.thumbnailTimestamp ?? undefined,
            },
      ),
    })),
  };
  const revision = {
    brandId,
    postId,
    updatedAt: first.updatedAt,
    intervalInDays: first.intervalInDays,
    ...(link?.editionId && {
      editionId: link.editionId,
      editionVersion: link.version,
    }),
    post,
  };
  return { ordered, first, group: root.group, link, revision };
}

function registerPublications(
  { db, store, service, checkPost, postSchema, brandId, channelId, version },
  tool,
  z,
) {
  const ref = { brandId, postId: channelId };
  tool(
    'brandPublicationGet',
    'Read a calendar post with its thread, settings, recurrence, state and revision for an in-place edit. Use the root postId.',
    ref,
    'read',
    async (org, a) => {
      const { first, link, revision } = await loadPublication(
        db,
        store,
        org,
        a,
      );
      return {
        state: first.state,
        releaseURL: first.releaseURL,
        episodeId: link?.episodeId,
        revision,
      };
    },
  );
  tool(
    'brandPublicationUpdate',
    'After explicit authorization, edit or reschedule the full revision from brandPublicationGet (action save). Use withdraw to return to drafts, remove to move an unpublished calendar item to the trash, stopRepeat to end the future repetitions of a published repeating post and keep its history, or link to recover a missing approved edition link without posting again. Always check updatedAt. Published posts are immutable.',
    {
      ...ref,
      updatedAt: z.string().datetime(),
      confirm: z.literal(true),
      action: z.enum(['save', 'withdraw', 'remove', 'stopRepeat', 'link']),
      editionId: brandId.optional(),
      editionVersion: version.optional(),
      intervalInDays: z.number().int().min(1).max(3650).nullable().optional(),
      post: postSchema.optional(),
    },
    'update',
    async (org, a, actor) => {
      const { first, ordered, group, link, revision } = await loadPublication(
        db,
        store,
        org,
        a,
      );
      if (first.updatedAt.toISOString() !== a.updatedAt)
        fail('Post modificato. Rileggi la pubblicazione.', 409);
      const { action, postId, post } = a;
      if (action === 'link') {
        if (link || !a.editionId || !a.editionVersion || post)
          fail(
            'Indica un post senza collegamenti e un contenuto approvato.',
            409,
          );
        // Check the actual saved post, never caller-supplied content.
        await checkPost(org, {
          ...a,
          post: {
            ...revision.post,
            date: first.publishDate.toISOString(),
            type: 'draft',
          },
        });
        return linkDraft(db, store, org, {
          brand: a.brandId,
          draft: a.editionId,
          version: a.editionVersion,
          postIds: [postId],
        });
      }
      const posts = service('posts/posts', 'PostsService');
      if (action === 'stopRepeat') {
        if (!first.intervalInDays || first.state !== 'PUBLISHED')
          fail('Il post non è un’uscita ricorrente già pubblicata.', 409);
        await posts.deletePost(org, group, first.updatedAt, actor);
        return { postId, repeating: false, published: true };
      }
      if (
        ordered.some(
          (r) => r.state === 'PUBLISHED' || r.releaseId || r.releaseURL,
        ) ||
        (first.state === 'QUEUE' && first.publishDate.getTime() <= Date.now())
      )
        fail('Il post è già uscito o in fase di pubblicazione.', 409);
      if (action === 'remove') {
        const result = await posts.deletePost(org, group, first.updatedAt, actor);
        if (result?.id !== postId)
          fail('Verifica la rimozione in calendario.', 409);
        return { postId, removed: true };
      }
      if (action === 'withdraw') {
        if (first.state === 'DRAFT') fail('Post già in bozza.', 409);
        // Claim the exact revision, then let the posts service stop the workflow.
        const { count } = await db.post.updateMany({
          where: { id: postId, updatedAt: first.updatedAt, state: first.state, releaseId: null, deletedAt: null },
          data: { state: 'DRAFT' },
        });
        if (!count) fail('Post modificato. Rileggi la pubblicazione.', 409);
        return posts.changePostStatus(org, postId, 'draft');
      }
      if (
        !post ||
        post.integrationId !== first.integrationId ||
        post.postsAndComments.length !== ordered.length ||
        post.shortLink
      )
        fail('Conserva account e numero di messaggi. Disattiva gli URL brevi.');
      if (
        link?.editionId !== a.editionId ||
        (link?.editionId && link.version !== a.editionVersion)
      )
        fail('Conserva il riferimento alla versione approvata.', 409);
      const integration = await checkPost(org, a);
      const settings = Object.fromEntries(
        post.settings.map(({ key, value }) => [key, value]),
      );
      settings.__type = integration.providerIdentifier;
      const value = post.postsAndComments.map(
        ({ content, attachments }, i) => ({
          id: ordered[i].id,
          content,
          delay: ordered[i].delay,
          image: attachments.map((file) => ({
            id: randomUUID(),
            ...(typeof file === 'string' ? { path: file } : file),
          })),
        }),
      );
      const item = { integration, group, settings, value };
      const [validation] = await posts.validatePosts(org, [item]);
      if (
        !validation ||
        validation.emptyContent ||
        (post.type !== 'draft' &&
          (!validation.valid ||
            validation.errors !== true ||
            validation.tooLong ||
            validation.commentsNotSupported))
      )
        fail(
          validation?.settingsError ||
            (validation?.commentsNotSupported &&
              'Questo canale non pubblica commenti. Usa un solo contenuto.') ||
            'Controlla testo, media e opzioni del canale.',
        );
      const [saved] = await posts.createPost(
        org,
        {
          type: post.type,
          date: post.date,
          shortLink: false,
          inter:
            a.intervalInDays === undefined
              ? first.intervalInDays
              : a.intervalInDays,
          tags: first.tags.map(({ tag }) => ({
            value: tag.name,
            label: tag.name,
          })),
          posts: [item],
        },
        'MCP',
        true,
      );
      if (saved?.postId !== postId)
        fail('Controlla il calendario prima di procedere.', 409);
      return saved;
    },
  );
}
module.exports = { registerPublications };
