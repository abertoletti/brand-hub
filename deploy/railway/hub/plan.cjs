const { fail } = require('./domain.cjs');
const { mediaKind } = require('./public/plan-model.js');

// The episode is the editorial idea. An edition is one actual deliverable
// for one account. Calendar state comes only from the associated posts.
const formats = {
  instagram: ['Reel', 'Storia', 'Carosello', 'Foto'],
  youtube: ['Short', 'Video'],
  facebook: ['Post', 'Storia', 'Video', 'Reel'],
  tiktok: ['Video', 'Galleria fotografica'],
  linkedin: ['Post', 'Video', 'Documento'],
  x: ['Post', 'Video', 'Discussione'],
  default: ['Post', 'Video', 'Immagine'],
};
function channelFormats(provider) {
  const key = provider.split('-')[0];
  return Object.hasOwn(formats, key) ? formats[key] : formats.default;
}
function required(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    fail('Campo obbligatorio mancante o troppo lungo.');
  return value.trim();
}
function optional(value, max) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > max)
    fail('Testo non valido o troppo lungo.');
  return value.trim();
}
function versioned(row, version) {
  if (row.version !== version)
    fail('La versione è cambiata. Ricarica prima di continuare.', 409);
}
function createPlan(db, store) {
  async function owned(tx, org, brandId, kind, id) {
    const row = await store.get(org, required(id, 200), kind, tx);
    if (row.data.brandId !== brandId)
      fail('Elemento non disponibile per questo brand.', 404);
    return row;
  }
  function write(org, brandId, fn) {
    return db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(
          'SELECT pg_advisory_xact_lock(hashtext($1))',
          org,
        );
        await store.get(org, required(brandId, 200), 'brand', tx);
        return fn(tx);
      },
      { timeout: 15000 },
    );
  }
  async function media(org, brandId, ids, tx = db) {
    required(brandId, 200);
    if (
      !Array.isArray(ids) ||
      ids.length > 30 ||
      ids.some((i) => typeof i !== 'string' || !i.length || i.length > 200) ||
      new Set(ids).size !== ids.length
    )
      fail('Selezione media non valida.');
    if (!ids.length) return [];
    const links = await store.list(org, 'media', brandId, tx);
    const known = new Set(links.map((l) => l.data.mediaId));
    if (ids.some((id) => !known.has(id)))
      fail('Scegli media del brand selezionato.');
    const files = await tx.media.findMany({
      where: { organizationId: org, deletedAt: null, id: { in: ids } },
      select: {
        id: true,
        path: true,
        type: true,
        thumbnail: true,
        originalName: true,
        alt: true,
        status: true,
        thumbnailTimestamp: true,
      },
    });
    if (files.length !== ids.length)
      fail('Un media non è più disponibile.', 409);
    return ids.map((id) => {
      const file = files.find((f) => f.id === id);
      return { ...file, kind: mediaKind(file) };
    });
  }
  async function activeChannel(org, brandId, channelId, tx = db) {
    const brand = await store.get(org, brandId, 'brand', tx);
    if (!brand.data.channelIds.includes(channelId))
      fail('Canale non associato al brand.');
    const c = await tx.integration.findFirst({
      where: {
        id: channelId,
        organizationId: org,
        deletedAt: null,
        inBetweenSteps: false,
      },
      select: {
        id: true,
        providerIdentifier: true,
        name: true,
        customName: true,
      },
    });
    if (!c) fail('Canale non disponibile.', 404);
    return c;
  }
  function episodeData(a) {
    return {
      title: required(a.title, 150),
      body: optional(a.body, 5000),
      motion: optional(a.motion, 2000),
      sources: optional(a.sources, 2000),
    };
  }
  async function isSource(org, brandId, id, tx = db) {
    return (await store.list(org, 'series', brandId, tx)).some(
      (s) => s.data.source?.id === id,
    );
  }
  function series(org, a) {
    const { brandId, id, version } = a;
    return write(org, brandId, async (tx) => {
      const old = id ? await owned(tx, org, brandId, 'series', id) : null;
      const inputs = a.episodes ?? [];
      if (
        !Array.isArray(inputs) ||
        inputs.length > 100 ||
        (id && (inputs.length || a.source))
      )
        fail(
          'Gli episodi iniziali sono disponibili solo per una nuova rubrica.',
        );
      let source;
      if (a.source) {
        const original = await owned(tx, org, brandId, 'content', a.source.id);
        versioned(original, a.source.version);
        if (original.data.seriesId || !inputs.length)
          fail('Scegli una proposta senza rubrica e indica gli episodi.');
        if (await isSource(org, brandId, original.id, tx))
          fail('Proposta già convertita. Rileggi le rubriche.', 409);
        source = {
          id: original.id,
          version: original.version,
          title: original.data.title,
          body: original.data.body,
        };
      }
      const data = {
        ...old?.data,
        brandId,
        name: required(a.name, 120),
        description: optional(a.description ?? old?.data.description, 2000),
        cadence: optional(a.cadence ?? old?.data.cadence, 120),
        paused: a.paused ?? old?.data.paused ?? false,
        ...(source ? { source } : {}),
      };
      if (typeof data.paused !== 'boolean') fail('Stato rubrica non valido.');
      const row = await store.save(org, id, 'series', data, version, tx);
      const episodes = [];
      for (const part of inputs)
        episodes.push(
          await store.save(
            org,
            null,
            'content',
            {
              ...episodeData(part),
              brandId,
              seriesId: row.id,
              position: episodes.length + 1,
              editorial: true,
              approved: false,
              variants: {},
            },
            null,
            tx,
          ),
        );
      return { ...row, episodes };
    });
  }
  function episode(org, a) {
    const { brandId, seriesId, id, version } = a;
    return write(org, brandId, async (tx) => {
      await owned(tx, org, brandId, 'series', seriesId);
      const old = id ? await owned(tx, org, brandId, 'content', id) : null;
      const siblings = await store.list(org, 'content', brandId, tx);
      if (old?.data.seriesId && old.data.seriesId !== seriesId)
        fail('La rubrica dell’episodio è cambiata.', 409);
      if (
        id &&
        !old.data.seriesId &&
        (await isSource(org, brandId, id, tx))
      )
        fail('La proposta originale è archiviata.', 409);
      const position =
        old?.data.position ||
        siblings
          .filter((c) => c.data.seriesId === seriesId)
          .reduce((max, c) => Math.max(max, c.data.position || 0), 0) + 1;
      const data = {
        variants: {},
        ...old?.data,
        ...episodeData(a),
        brandId,
        seriesId,
        position,
        editorial: true,
        approved: false,
        feedback: '',
      };
      return store.save(org, id, 'content', data, version, tx);
    });
  }
  function edition(org, a) {
    const { brandId, episodeId, id, version } = a;
    return write(org, brandId, async (tx) => {
      const idea = await owned(tx, org, brandId, 'content', episodeId);
      if (!idea.data.approved || !idea.data.seriesId)
        fail('Approva prima l’idea dell’episodio.', 409);
      const ch = await activeChannel(
        org,
        brandId,
        required(a.channelId, 200),
        tx,
      );
      const old = id ? await owned(tx, org, brandId, 'edition', id) : null;
      if (
        old &&
        (old.data.episodeId !== episodeId ||
          old.data.channelId !== ch.id ||
          old.data.format !== a.format)
      )
        fail('Per cambiare canale o formato crea un nuovo contenuto.');
      if (!channelFormats(ch.providerIdentifier).includes(a.format))
        fail('Formato non valido per questo canale.');
      const mediaIds = a.mediaIds ?? [];
      await media(org, brandId, mediaIds, tx);
      const data = {
        brandId,
        episodeId,
        channelId: ch.id,
        provider: ch.providerIdentifier,
        account: ch.customName || ch.name,
        format: a.format,
        title: optional(a.title, 150),
        text: optional(a.text, 5000),
        mediaIds,
        approved: false,
        feedback: '',
      };
      return store.save(org, id, 'edition', data, version, tx);
    });
  }
  function review(org, a) {
    const { brandId, items, kind, approved } = a;
    if (
      !['episode', 'edition'].includes(kind) ||
      typeof approved !== 'boolean' ||
      !Array.isArray(items) ||
      !items.length ||
      items.length > 200 ||
      new Set(items.map((i) => i?.id)).size !== items.length
    )
      fail('Selezione non valida.');
    const type = kind === 'episode' ? 'content' : 'edition';
    return write(org, brandId, async (tx) => {
      const rows = [];
      for (const ref of items) {
        const row = await owned(tx, org, brandId, type, ref.id);
        versioned(row, ref.version);
        if (type === 'content' && !row.data.seriesId)
          fail('Assegna prima una rubrica.');
        if (type === 'edition' && approved) {
          const parent = await owned(
            tx,
            org,
            brandId,
            'content',
            row.data.episodeId,
          );
          if (!parent.data.approved) fail('Approva prima l’idea.', 409);
          if (!row.data.text && !row.data.mediaIds.length)
            fail('Il contenuto è vuoto.');
          await activeChannel(org, brandId, row.data.channelId, tx);
          const files = await media(org, brandId, row.data.mediaIds, tx);
          if (
            files.some((f) =>
              ['processing', 'failed', 'error'].includes(f.status),
            )
          )
            fail('Controlla i media in elaborazione o con errori.');
        }
        if (approved && row.data.approved) fail('Elemento già approvato.', 409);
        const data = {
          ...row.data,
          approved,
          feedback: approved ? '' : optional(a.feedback, 1500),
          reviewedAt: new Date().toISOString(),
        };
        if (type === 'content') data.editorial = true;
        rows.push(await store.save(org, row.id, type, data, ref.version, tx));
      }
      return rows;
    });
  }
  async function ready(org, brandId, id, version) {
    const row = await owned(db, org, brandId, 'edition', id);
    if (version !== undefined) versioned(row, version);
    const parent = await owned(db, org, brandId, 'content', row.data.episodeId);
    if (!parent.data.approved || !row.data.approved)
      fail('L’idea e il contenuto devono essere approvati.', 409);
    await activeChannel(org, brandId, row.data.channelId);
    const files = await media(org, brandId, row.data.mediaIds);
    return { row, parent, files };
  }
  async function read(org, brandId) {
    const brands = brandId
      ? [await store.get(org, brandId, 'brand')]
      : await store.list(org, 'brand');
    const [series, contents, editions, linkedPosts] = await Promise.all([
      store.list(org, 'series', brandId),
      store.list(org, 'content', brandId),
      store.list(org, 'edition', brandId),
      require('./composer.cjs').linkedPosts(db, store, org, brands),
    ]);
    const ids = new Set(linkedPosts.map((p) => p.postId));
    const pending = await db.post.findMany({
      where: {
        organizationId: org,
        deletedAt: null,
        parentPostId: null,
        state: { in: ['ERROR', 'DRAFT'] },
        integrationId: { in: brands.flatMap((b) => b.data.channelIds) },
      },
      select: {
        id: true,
        integrationId: true,
        state: true,
        title: true,
        publishDate: true,
      },
    });
    const pendingPosts = pending.filter((p) => !ids.has(p.id));
    return { series, contents, editions, linkedPosts, pendingPosts, formats };
  }
  return { series, episode, edition, review, read, ready, media, isSource };
}
module.exports = { createPlan, channelFormats };
