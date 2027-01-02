const { fail, platforms } = require('./domain.cjs');

// The editorial store holds plain text. The publication editor expects paragraphs.
function paragraphs(text) {
  if (!text) return '';
  const safe = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return safe
    .split(/\r?\n/)
    .map((line) => `<p>${line}</p>`)
    .join('');
}
function editorialCopy(row, channels) {
  const { title, body, variants } = row.data;
  const overrides = {};
  for (const channel of channels) {
    const key = channel.providerIdentifier.split('-')[0];
    const variant = platforms.includes(key) && variants?.[key];
    if (!variant) continue;
    const content = paragraphs(variant.text);
    // Internal draft titles must never leak to a public caption.
    const youtubeTitle = key === 'youtube' ? variant.title : '';
    if (content || youtubeTitle)
      overrides[channel.id] = { content, youtubeTitle };
  }
  return {
    id: row.id,
    version: row.version,
    title,
    content: paragraphs(body),
    overrides,
  };
}

async function prepare(db, store, org, { brand, draft, post }) {
  if (
    typeof brand !== 'string' ||
    !brand ||
    (draft !== undefined &&
      (post !== undefined || typeof draft !== 'string' || !draft)) ||
    (post !== undefined && (typeof post !== 'string' || !post))
  )
    fail('Composizione non valida.');
  const all = await store.channels(org);
  let profile;
  if (brand === 'unassigned' && post) {
    const brands = await store.list(org, 'brand');
    const used = new Set(brands.flatMap((b) => b.data.channelIds));
    profile = {
      id: brand,
      data: {
        name: 'Senza brand',
        logoId: '',
        color: '#53695f',
        channelIds: all.filter((c) => !used.has(c.id)).map((c) => c.id),
      },
    };
  } else {
    profile = await store.get(org, brand, 'brand');
  }
  const { id, data } = profile;
  const channels = all.filter((c) => data.channelIds.includes(c.id));
  const result = {
    brand: { id, name: data.name, color: data.color, logoId: data.logoId },
    channelIds: channels
      .filter((c) => !c.disabled && !c.refreshNeeded)
      .map((c) => c.id),
    // Shown in the composer, never selectable.
    disabledChannelIds: channels
      .filter((c) => c.disabled && !c.refreshNeeded)
      .map((c) => c.id),
  };
  if (draft) {
    const row = await store.get(org, draft, 'content').catch((err) => {
      if (err.status !== 404) throw err;
      return null;
    });
    if (row) {
      if (row.data.brandId !== brand)
        fail('Bozza non disponibile per questo brand.', 404);
      if (row.data.editorial || (await store.plan.isSource(org, brand, draft)))
        fail('Apri il contenuto per canale, non l’idea privata.', 409);
      result.draft = editorialCopy(row, channels);
    } else {
      const {
        row: edition,
        parent,
        files,
      } = await store.plan.ready(org, brand, draft);
      const e = edition.data;
      result.channelIds = result.channelIds.filter((id) => id === e.channelId);
      result.disabledChannelIds = result.disabledChannelIds.filter((id) => id === e.channelId);
      const provider = e.provider.split('-')[0];
      result.draft = {
        id: draft,
        version: edition.version,
        episodeId: parent.id,
        title: parent.data.title + ' · ' + e.format,
        content: paragraphs(e.text),
        media: files,
        overrides: {
          [e.channelId]: {
            content: '',
            youtubeTitle: provider === 'youtube' ? e.title : '',
            ...(['instagram', 'facebook'].includes(provider)
              ? { postType: e.format === 'Storia' ? 'story' : 'post' }
              : {}),
          },
        },
      };
    }
  }
  if (post) {
    const root = await db.post.findFirst({
      where: {
        id: post,
        organizationId: org,
        deletedAt: null,
        parentPostId: null,
        integrationId: { in: data.channelIds },
      },
      select: { id: true, group: true, integrationId: true },
    });
    if (!root || !root.group)
      fail('Post non disponibile per questo brand.', 404);
    result.post = root;
  }
  return result;
}

// Persist only the relationship. Editing and scheduling stay on the normal posts API.
async function linkDraft(db, store, org, { brand, draft, version, postIds }) {
  if (
    !Array.isArray(postIds) ||
    !postIds.length ||
    postIds.length > 40 ||
    postIds.some((id) => typeof id !== 'string' || !id) ||
    typeof draft !== 'string' ||
    !draft
  )
    fail('Post non validi.');
  const source = await prepare(db, store, org, { brand, draft });
  if (source.draft.version !== version) fail('La bozza è cambiata.', 409);
  const posts = await db.post.findMany({
    where: {
      organizationId: org,
      deletedAt: null,
      parentPostId: null,
      id: { in: postIds },
      integrationId: { in: source.channelIds },
    },
    select: { id: true, batchId: true },
  });
  if (
    posts.length !== postIds.length ||
    new Set(posts.map((p) => p.batchId)).size !== 1
  )
    fail('Post non disponibili.', 404);
  const episodeId = source.draft.episodeId;
  const kind = episodeId ? 'edition' : 'content';
  // Deletions take the same lock, so a link never points to a deleted draft.
  await store.plan.write(org, brand, async (tx) => {
    if ((await store.get(org, draft, kind, tx)).version !== version)
      fail('La bozza è cambiata.', 409);
    await store.save(
      org,
      null,
      'composition',
      {
        brandId: brand,
        draftId: draft,
        ...(episodeId ? { episodeId, editionId: draft } : {}),
        version,
        postIds,
      },
      null,
      tx,
    );
  });
  return { ok: true };
}
async function linkedPosts(db, store, org, brands) {
  const links = (
    await store.list(
      org,
      'composition',
      brands.length === 1 ? brands[0].id : undefined,
    )
  ).filter((l) => brands.some((b) => b.id === l.data.brandId));
  if (!links.length) return [];
  const posts = await db.post.findMany({
    where: {
      organizationId: org,
      deletedAt: null,
      parentPostId: null,
      id: { in: links.flatMap((l) => l.data.postIds) },
    },
    select: {
      id: true,
      state: true,
      integrationId: true,
      integration: { select: { providerIdentifier: true } },
      publishDate: true,
      updatedAt: true,
      releaseURL: true,
    },
  });
  const owners = new Map(
    brands.flatMap((b) => b.data.channelIds.map((id) => [id, b.id])),
  );
  const byId = new Map(posts.map((p) => [p.id, p]));
  const seen = new Set(),
    results = [];
  for (const { data } of links)
    for (const postId of data.postIds) {
      const post = byId.get(postId);
      if (
        !post ||
        owners.get(post.integrationId) !== data.brandId ||
        seen.has(postId)
      )
        continue;
      seen.add(postId);
      results.push({
        brandId: data.brandId,
        episodeId: data.episodeId || data.draftId,
        editionId: data.editionId,
        version: data.version,
        draftId: data.draftId,
        postId,
        channelId: post.integrationId,
        provider: post.integration?.providerIdentifier,
        state: post.state,
        publishDate: post.publishDate,
        updatedAt: post.updatedAt,
        releaseURL: post.releaseURL,
      });
    }
  return results;
}
function mount({ router, db, store, wrap }) {
  router.get(
    '/api/composer',
    wrap(async (req, res) =>
      res.json(await prepare(db, store, req.org.id, req.query)),
    ),
  );
  router.post(
    '/api/composer/link',
    wrap(async (req, res) =>
      res.json(await linkDraft(db, store, req.org.id, req.body)),
    ),
  );
}
module.exports = { mount, prepare, linkDraft, linkedPosts, paragraphs, editorialCopy };
