const { fail } = require('./domain.cjs');
const { mediaKind } = require('./public/plan-model.js');
const { record } = require('./usage.cjs');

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
// What can be deleted. Every reason that keeps a record in place has a code,
// so the dashboard, MCP and CLI explain the same decision.
const removable = {
  episode: 'content',
  draft: 'content',
  edition: 'edition',
  series: 'series',
  asset: 'asset',
  artwork: 'profile-artwork',
};
const blockers = {
  not_found: 'non disponibile per questo brand',
  already_deleted: 'già eliminato',
  wrong_kind: 'tipo di elemento diverso da quello indicato',
  version_conflict: 'versione cambiata',
  approved: 'approvato',
  converted_source: 'collegato alla conversione di una proposta originale',
  has_episodes: 'contiene episodi',
  has_editions: 'ha contenuti per canale',
  published: 'ha uscite pubblicate',
  scheduled: 'ha uscite programmate',
  pending: 'ha bozze o errori nel calendario',
  publication_history: 'ha uno storico nel calendario',
  unlinked_post: 'il calendario contiene un post con lo stesso testo e senza collegamento',
  official_logo: 'è il logo ufficiale',
  profile_history: 'è usato dai profili social',
  selected_artwork: 'è la versione scelta per un profilo',
  restorable: 'è usato da un elemento che puoi ancora ripristinare',
  referenced: 'è usato da un altro elemento',
};
const referenceCodes = {
  episode: { edition: 'has_editions', series: 'converted_source' },
  draft: { series: 'converted_source' },
  series: { content: 'has_episodes' },
  asset: {
    brand: 'official_logo',
    'profile-kit': 'profile_history',
    'profile-artwork': 'profile_history',
    'profile-plan': 'profile_history',
    'profile-write': 'profile_history',
  },
  artwork: {
    'profile-kit': 'selected_artwork',
    'profile-plan': 'profile_history',
    'profile-write': 'profile_history',
  },
};
const postCodes = { PUBLISHED: 'published', QUEUE: 'scheduled' };
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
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
// A local day with an optional time, such as 2026-03-04 or 2026-03-04T19:00.
function plannedDate(value) {
  if (value === null) return undefined;
  const [, day] =
    (typeof value === 'string' &&
      /^(\d{4}-\d{2}-\d{2})(T([01]\d|2[0-3]):[0-5]\d)?$/.exec(value)) ||
    [];
  const date = new Date(day + 'T00:00:00Z');
  if (!day || isNaN(date) || date.toISOString().slice(0, 10) !== day)
    fail('Indica un giorno valido, con orario facoltativo.');
  return value;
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
      ...(a.plannedFor !== undefined && {
        plannedFor: plannedDate(a.plannedFor),
      }),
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
      const deleted = await deletedEpisodes(org, brandId, tx);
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
          .map((c) => c.data)
          .concat(deleted)
          .filter((c) => c.seriesId === seriesId)
          .reduce((max, c) => Math.max(max, c.position || 0), 0) + 1;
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
  // The planned date is not part of the idea, so approvals and posts stay as
  // they are. Repeating a saved request changes nothing.
  function plan(org, a) {
    const { brandId, items, dryRun = false } = a;
    if (
      typeof dryRun !== 'boolean' ||
      !Array.isArray(items) ||
      !items.length ||
      items.length > 200 ||
      items.some((i) => i?.plannedFor === undefined) ||
      new Set(items.map((i) => i.id)).size !== items.length
    )
      fail('Selezione non valida.');
    return write(org, brandId, async (tx) => {
      const rows = [];
      for (const ref of items) {
        const row = await owned(tx, org, brandId, 'content', ref.id);
        if (!row.data.seriesId) fail('Assegna prima una rubrica.');
        const plannedFor = plannedDate(ref.plannedFor);
        const changed = row.data.plannedFor !== plannedFor;
        rows.push({ row, plannedFor, changed, stale: changed && row.version !== ref.version });
      }
      const stale = rows.filter((r) => r.stale);
      if (stale.length)
        fail(
          'Nessuna data salvata. Versioni attuali: ' +
            stale
              .map(({ row }) => `${row.data.title} (${row.id}) v${row.version}`)
              .join(' · '),
          409,
        );
      const result = [];
      for (const { row, plannedFor, changed } of rows) {
        const saved =
          changed && !dryRun
            ? await store.save(org, row.id, 'content', { ...row.data, plannedFor }, row.version, tx)
            : row;
        result.push({
          id: row.id,
          version: saved.version,
          title: row.data.title,
          changed,
          from: row.data.plannedFor ?? null,
          plannedFor: plannedFor ?? null,
        });
      }
      return {
        brandId,
        ...(dryRun && { dryRun }),
        changed: result.filter((r) => r.changed).length,
        items: result,
      };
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
  // The complete order of one series. Existing places are reused, so the gaps
  // of deleted episodes stay, and only the series and the place change.
  function arrange(org, a, actor) {
    const { brandId, seriesId, items, dryRun = false } = a;
    if (
      typeof dryRun !== 'boolean' ||
      !Array.isArray(items) ||
      !items.length ||
      items.length > 200 ||
      new Set(items.map((i) => i?.id)).size !== items.length
    )
      fail('Selezione non valida.');
    if (!dryRun && a.confirm !== true) fail('Conferma esplicita richiesta.');
    return write(org, brandId, async (tx) => {
      await owned(tx, org, brandId, 'series', seriesId);
      const contents = await store.list(org, 'content', brandId, tx);
      const deleted = await deletedEpisodes(org, brandId, tx);
      const rows = [];
      for (const ref of items) {
        const row = await owned(tx, org, brandId, 'content', ref.id);
        versioned(row, ref.version);
        if (!row.data.seriesId) fail('Assegna prima una rubrica.');
        rows.push(row);
      }
      const current = contents.filter((c) => c.data.seriesId === seriesId);
      if (current.some((c) => !rows.some((r) => r.id === c.id)))
        fail('Indica tutti gli episodi della rubrica. Rileggi l’elenco.', 409);
      const reserved = new Set(
        deleted.filter((d) => d.seriesId === seriesId).map((d) => d.position),
      );
      const places = [];
      for (const place of current
        .map((c) => c.data.position || 0)
        .sort((x, y) => x - y)) {
        let next = Math.max(place, (places[places.length - 1] || 0) + 1);
        while (next !== place && reserved.has(next)) next++;
        places.push(next);
      }
      while (places.length < rows.length)
        places.push(Math.max(0, ...places, ...reserved) + 1);
      const { editorialModel } = require('./public/plan-model.js');
      const numbers = (list) => {
        const brand = { id: brandId, data: { channelIds: [] } };
        const ids = [...new Set(list.map((c) => c.data.seriesId))].filter(Boolean);
        const model = editorialModel(
          {
            series: ids.map((id) => ({ id, data: { brandId } })),
            contents: list,
            editions: [],
            channels: [],
            linkedPosts: [],
            deletedEpisodes: deleted,
          },
          [brand],
        );
        return (id) => model.byEpisode.get(id)?.number;
      };
      const before = numbers(contents);
      const moved = rows.map((row, i) => ({
        ...row,
        data: { ...row.data, seriesId, position: places[i] },
      }));
      const after = numbers(
        contents.map((c) => moved.find((m) => m.id === c.id) || c),
      );
      const result = [];
      for (const [i, row] of rows.entries()) {
        const changed =
          row.data.seriesId !== seriesId || row.data.position !== places[i];
        if (changed && !dryRun)
          await store.save(org, row.id, 'content', moved[i].data, row.version, tx);
        result.push({
          id: row.id,
          version: row.version + (changed && !dryRun ? 1 : 0),
          title: row.data.title,
          changed,
          ...(row.data.seriesId !== seriesId && { fromSeriesId: row.data.seriesId }),
          fromNumber: before(row.id),
          number: after(row.id),
        });
      }
      const changed = result.filter((r) => r.changed);
      if (!dryRun && changed.length)
        await record(tx, org, actor, 'arrange', changed.map(({ id, fromSeriesId }) => ({
          kind: 'episode',
          id,
          brandId,
          details: { seriesId, ...(fromSeriesId && { fromSeriesId }) },
        })));
      return {
        brandId,
        seriesId,
        ...(dryRun && { dryRun }),
        changed: changed.length,
        items: result,
      };
    });
  }
  // A deleted episode keeps its place, so the others keep their numbers. An
  // erased one is only known from the history of the trash.
  async function deletedEpisodes(org, brandId, tx = db) {
    const erased = await tx.$queryRawUnsafe(
      `SELECT record_id AS id,brand_id AS "brandId",details->>'seriesId' AS "seriesId",(details->>'position')::int AS position,at AS "deletedAt",true AS erased FROM brand_hub.audit
       WHERE org_id=$1 AND action='purge' AND kind='episode' AND ($2::text IS NULL OR brand_id=$2)`,
      org,
      brandId || null,
    );
    return (await store.list(org, 'deletion', brandId, tx))
      .filter(({ data }) => data.kind === 'content' && data.data.seriesId)
      .map(({ id, data }) => ({
        id,
        brandId: data.brandId,
        seriesId: data.data.seriesId,
        position: data.data.position,
        deletedAt: data.deletedAt,
      }))
      .concat(erased);
  }
  // Read every reason not to delete, for all items at once. Any document that
  // mentions an ID counts, so a new kind of reference blocks by default.
  async function inspect(tx, org, brandId, kind, items) {
    const ids = items.map((i) => i.id).filter((id) => uuid.test(id));
    const [rows, mentions, brand, links] = await Promise.all([
      tx.$queryRawUnsafe(
        'SELECT id,kind,version,data FROM brand_hub.documents WHERE org_id=$1 AND id=ANY($2::text[])',
        org,
        ids,
      ),
      ids.length
        ? tx.$queryRawUnsafe(
            "SELECT DISTINCT d.id,d.kind,m[1] AS target FROM brand_hub.documents d,regexp_matches(d.data::text,$2,'g') m WHERE d.org_id=$1 AND d.id<>m[1]",
            org,
            '(' + ids.join('|') + ')',
          )
        : [],
      store.get(org, brandId, 'brand', tx),
      store.list(org, 'composition', undefined, tx),
    ]);
    const { paragraphs } = require('./composer.cjs');
    const texts = ({ body, text, variants }) =>
      [body, text, ...Object.values(variants || {}).map((v) => v.text)]
        .filter(Boolean)
        .map(paragraphs);
    const written = rows.filter((r) => ['content', 'edition'].includes(r.kind));
    const linked = new Set(links.flatMap((l) => l.data.postIds));
    const targets = new Set(ids);
    const mentioned = links.filter(({ data }) =>
      [data.draftId, data.episodeId, data.editionId].some((id) => targets.has(id)),
    );
    // A failed link leaves a post without a reference. Its text still shows it.
    const posts = await tx.post.findMany({
      where: {
        organizationId: org,
        parentPostId: null,
        OR: [
          { id: { in: mentioned.flatMap((l) => l.data.postIds) } },
          {
            deletedAt: null,
            content: { in: written.flatMap((r) => texts(r.data)) },
            integrationId: {
              in: brand.data.channelIds.concat(
                written.map((r) => r.data.channelId).filter(Boolean),
              ),
            },
          },
        ],
      },
      select: { id: true, state: true, deletedAt: true, content: true },
    });
    const byId = new Map(posts.map((p) => [p.id, p]));
    return items.map(({ id, version }) => {
      const row = rows.find((r) => r.id === id);
      const reasons = new Map();
      const block = (code, ref) => {
        if (!reasons.has(code)) reasons.set(code, new Set());
        if (ref) reasons.get(code).add(ref);
      };
      const data = row?.kind === 'deletion' ? row.data.data : row?.data;
      const known = row && row.data.brandId === brandId;
      if (!known || ![removable[kind], 'deletion'].includes(row.kind))
        block('not_found');
      else if (row.kind === 'deletion') block('already_deleted');
      else {
        if (row.kind === 'content' && Boolean(data.seriesId) !== (kind === 'episode'))
          block('wrong_kind');
        if (row.version !== version) block('version_conflict');
        if (data.approved) block('approved');
        if (data.source) block('converted_source', data.source.id);
        for (const mention of mentions.filter((m) => m.target === id)) {
          // Series and episodes are restored after their parent. An image is
          // needed by the deleted record that was made from it.
          if (mention.kind === 'deletion') {
            if (['asset', 'artwork'].includes(kind)) block('restorable', mention.id);
            continue;
          }
          const { postIds = [], detached = [] } =
            links.find((l) => l.id === mention.id)?.data || {};
          for (const old of detached)
            if (old.published) block('publication_history', old.postId);
          if (!postIds.length && !detached.length)
            block(referenceCodes[kind]?.[mention.kind] || 'referenced', mention.id);
          for (const postId of postIds) {
            const post = byId.get(postId);
            block(
              !post || post.deletedAt
                ? 'publication_history'
                : postCodes[post.state] || 'pending',
              postId,
            );
          }
        }
        for (const post of posts)
          if (!linked.has(post.id) && texts(data).includes(post.content))
            block('unlinked_post', post.id);
      }
      const visible = !reasons.has('not_found');
      return {
        id,
        version,
        ...(visible && {
          title: data.title || data.name || [data.account, data.format].filter(Boolean).join(' · '),
          ...(row.kind !== 'deletion' && { currentVersion: row.version }),
          ...(data.position && { position: data.position }),
        }),
        deletable: !reasons.size,
        blockers: [...reasons].map(([code, refs]) => ({
          code,
          message: blockers[code],
          ...(refs.size && { count: refs.size, ids: [...refs].slice(0, 20) }),
        })),
      };
    });
  }
  // Delete exact revisions, all of them or none. Nothing else is touched: the
  // row stays as a private deletion record and image files stay on disk.
  function remove(org, a, actor) {
    const { brandId, kind, items, dryRun = false } = a;
    if (
      !Object.hasOwn(removable, kind) ||
      typeof dryRun !== 'boolean' ||
      !Array.isArray(items) ||
      !items.length ||
      items.length > 200 ||
      items.some((i) => typeof i?.id !== 'string' || !Number.isInteger(i.version)) ||
      new Set(items.map((i) => i.id)).size !== items.length
    )
      fail('Selezione non valida.');
    if (!dryRun && a.confirm !== true) fail('Conferma esplicita richiesta.');
    return write(org, brandId, async (tx) => {
      const checked = await inspect(tx, org, brandId, kind, items);
      const blocked = checked.filter((i) => !i.deletable);
      if (dryRun)
        return {
          brandId,
          kind,
          dryRun,
          deletable: !blocked.length,
          total: checked.length,
          blocked: blocked.length,
          items: checked,
        };
      if (blocked.length)
        fail(
          `Nessun elemento eliminato. Bloccati ${blocked.length} su ${checked.length}: ` +
            blocked
              .slice(0, 5)
              .map((i) => `${i.title || i.id} (${i.blockers.map((b) => b.code + ', ' + b.message).join('; ')})`)
              .join(' · '),
          blocked.every((i) => i.blockers[0].code === 'not_found') ? 404 : 409,
        );
      const deletedAt = new Date().toISOString();
      for (const { id, version } of items) {
        const count = await tx.$executeRawUnsafe(
          "UPDATE brand_hub.documents SET kind='deletion',data=jsonb_build_object('brandId',$1::text,'kind',kind,'version',version,'data',data,'deletedAt',$2::text,'deletedBy',$3::text),version=version+1,updated_at=now() WHERE org_id=$4 AND id=$5 AND kind=$6 AND version=$7",
          brandId,
          deletedAt,
          actor || 'workspace',
          org,
          id,
          removable[kind],
          version,
        );
        if (!count)
          fail('La versione è cambiata. Ricarica prima di continuare.', 409);
      }
      await record(tx, org, actor, 'trash', items.map(({ id }) => ({ kind, id, brandId })));
      return {
        brandId,
        kind,
        deleted: checked.length,
        deletedAt,
        items: checked.map(({ id, version, title, position }) => ({
          id,
          version,
          title,
          position,
        })),
      };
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
    const [series, contents, editions, deleted, linkedPosts] = await Promise.all([
      store.list(org, 'series', brandId),
      store.list(org, 'content', brandId),
      store.list(org, 'edition', brandId),
      deletedEpisodes(org, brandId),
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
    // The records of an archived brand wait for it.
    const visible = (row) => brands.some((b) => b.id === row.data.brandId);
    return {
      series: series.filter(visible),
      contents: contents.filter(visible),
      editions: editions.filter(visible),
      deletedEpisodes: deleted,
      linkedPosts,
      pendingPosts,
      formats,
    };
  }
  return {
    series,
    episode,
    plan,
    edition,
    review,
    remove,
    arrange,
    deletedEpisodes,
    read,
    ready,
    media,
    isSource,
    write,
  };
}
module.exports = { createPlan, channelFormats };
