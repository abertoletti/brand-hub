const { createHash, createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { fail } = require('./domain.cjs');
const usage = require('./usage.cjs');

// One trash for the workspace. Hub records keep their row and become a
// `deletion` document, media, posts and channels keep the deletedAt of the
// calendar. Nothing leaves the trash on its own: a restore brings back exact
// records, a purge erases exact records, and both start from a preview.
const documents = {
  brand: 'brand',
  series: 'series',
  episode: 'content',
  draft: 'content',
  edition: 'edition',
  asset: 'asset',
  artwork: 'profile-artwork',
};
const kinds = [...Object.keys(documents), 'post', 'media', 'channel', 'file'];
// Records without a brand need access to the whole workspace.
const workspaceKinds = ['brand', 'channel', 'file'];
const messages = {
  plan_limit: 'il tuo piano non comprende altri brand',
  brand_archived: 'il brand è archiviato, ripristina prima il brand',
  parent_in_trash: 'l’elemento che lo contiene è nel cestino, ripristinali insieme',
  parent_missing: 'l’elemento che lo contiene non esiste più',
  media_in_trash: 'usa un media nel cestino, ripristinali insieme',
  media_missing: 'usa un media eliminato definitivamente',
  file_missing: 'il file non è più disponibile',
  channel_in_trash: 'il canale è nel cestino, ripristinali insieme',
  channel_missing: 'il canale non esiste più',
  not_restorable: 'è un file senza elemento, puoi solo eliminarlo',
  linked: 'è collegato a un contenuto, scollega prima il post',
  comments: 'ha commenti del team',
  orders: 'fa parte di un ordine',
  active_thread: 'fa parte di una discussione ancora attiva',
  has_records: 'contiene ancora elementi, anche nel cestino',
  publication_history: 'ha uno storico di pubblicazioni',
  referenced: 'è usato da un altro elemento',
};
const ttl = 15 * 60 * 1000;
const pageSize = 50;
const orphanAge = 24 * 60 * 60 * 1000;
const orphanName = /^(?:asset\/[0-9a-f-]{36}\.png|artwork\/[0-9a-f-]{36}|observed\/[0-9a-f]{64})$/;
const labelOf = (data) =>
  data.kind === 'content'
    ? data.data.seriesId ? 'episode' : 'draft'
    : Object.keys(documents).find((k) => documents[k] === data.kind) || data.kind;
const titleOf = (data) =>
  data.title || data.name || [data.account, data.format].filter(Boolean).join(' · ');
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function createTrash({ db, store, storage }) {
  const root = store.uploadDir;
  const files = () =>
    storage?.() ||
    require('/app/apps/backend/dist/libraries/nestjs-libraries/src/upload/upload.factory.js')
      .UploadFactory.createStorage();
  const work = (fn) => db.$transaction(fn, { timeout: 30000, maxWait: 10000 });

  // Private files. The names come from the database or from the folder listing
  // and are checked again, so a job can never point outside the library.
  function privatePath(name) {
    if (!orphanName.test(name)) fail('File non valido.');
    const [area, file] = name.split('/');
    return area === 'asset' ? path.join(root, file)
      : area === 'artwork' ? path.join(root, 'profiles', file)
        : path.join(root, 'profiles', 'observed', file);
  }
  async function measure(target) {
    const stat = await fs.stat(target).catch((error) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!stat) return null;
    let bytes = stat.isDirectory() ? 0 : stat.size;
    if (stat.isDirectory())
      for (const name of await fs.readdir(target)) bytes += (await fs.stat(path.join(target, name))).size;
    return { bytes, version: Math.floor(stat.mtimeMs) };
  }
  // A publishing file of this installation: where it is and how large it is.
  function publicFile(url) {
    const local = process.env.FRONTEND_URL + '/uploads/';
    const base = path.resolve(process.env.UPLOAD_DIRECTORY || '/uploads');
    const bucket = process.env.CLOUDFLARE_BUCKET_URL;
    if (process.env.STORAGE_PROVIDER === 'cloudflare') {
      // Uploads have no folders, and the storage erases by file name alone.
      const base = bucket?.replace(/\/$/, '') + '/';
      return bucket && url.startsWith(base) && /^[^/?#]+$/.test(url.slice(base.length)) ? { cloud: true } : null;
    }
    const target = path.resolve(url.startsWith(local) ? path.join(base, url.slice(local.length)) : url);
    if (!target.startsWith(base + path.sep) || target.startsWith(path.resolve(root))) return null;
    // Another spelling of the same path would hide who else uses the file.
    const names = [local + path.relative(base, target), target];
    return names.includes(url) ? { target, names } : null;
  }
  async function mediaBytes(url, size) {
    const file = publicFile(url);
    if (!file) return { managed: false, bytes: 0, exists: true };
    if (file.cloud) return { managed: true, bytes: size || null, exists: true };
    const found = await measure(file.target);
    return { managed: true, bytes: found?.bytes || 0, exists: !!found };
  }
  // The same stored file can serve several rows, also of another workspace.
  async function sharedFile(tx, url, ignore = []) {
    const id = { notIn: ignore };
    const names = publicFile(url)?.names || [url];
    const exact = { in: names };
    const within = (field) => names.map((name) => ({ [field]: { contains: name } }));
    const uses = await Promise.all([
      tx.media.findFirst({ where: { id, OR: [{ path: exact }, { thumbnail: exact }] }, select: { id: true } }),
      tx.post.findFirst({ where: { id, OR: ['image', 'settings', 'content'].flatMap(within) }, select: { id: true } }),
      tx.integration.findFirst({ where: { id, picture: exact }, select: { id: true } }),
      tx.sets.findFirst({ where: { OR: within('content') }, select: { id: true } }),
      tx.signatures.findFirst({ where: { OR: within('content') }, select: { id: true } }),
      tx.clippingClip.findFirst({ where: { OR: [{ path: exact }, { thumbnail: exact }] }, select: { id: true } }),
      tx.$queryRawUnsafe('SELECT id FROM brand_hub.documents WHERE EXISTS (SELECT 1 FROM unnest($1::text[]) name WHERE strpos(data::text,name)>0) AND id<>ALL($2::text[]) LIMIT 1', names, ignore),
    ]);
    return uses.some((u) => (Array.isArray(u) ? u.length : u));
  }

  // Files of old profile images and uploads that no record mentions anymore, in
  // any workspace. A recent file may belong to a request that is still running.
  async function orphans() {
    // Nobody knows whose they were, so strangers never see or erase them.
    if (process.env.PUBLIC_INSTANCE === 'true') return [];
    const entries = async (folder) =>
      fs.readdir(folder, { withFileTypes: true }).catch((error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
    const names = [
      ...(await entries(root)).filter((e) => e.isFile()).map((e) => 'asset/' + e.name),
      ...(await entries(path.join(root, 'profiles'))).filter((e) => e.isDirectory()).map((e) => 'artwork/' + e.name),
      ...(await entries(path.join(root, 'profiles', 'observed'))).filter((e) => e.isFile()).map((e) => 'observed/' + e.name),
    ].filter((name) => orphanName.test(name));
    if (!names.length) return [];
    const used = new Set(
      (await db.$queryRawUnsafe(
        "SELECT DISTINCT m[1] AS name FROM brand_hub.documents,regexp_matches(data::text,'([0-9a-f]{64}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})','g') m UNION SELECT id FROM brand_hub.documents",
      )).map((r) => r.name),
    );
    const found = [];
    for (const name of names) {
      if (used.has(name.split('/')[1].replace(/\.png$/, ''))) continue;
      const file = await measure(privatePath(name));
      if (file && Date.now() - file.version > orphanAge) found.push({ id: name, ...file });
    }
    return found;
  }
  // The private files behind these ids and hashes that are still on disk.
  async function privateFiles(keys) {
    const names = keys
      .flatMap((key) => ['asset/' + key + '.png', 'artwork/' + key, 'observed/' + key])
      .filter((name) => orphanName.test(name));
    const found = await Promise.all(names.map((name) => measure(privatePath(name))));
    return names.filter((name, i) => found[i]);
  }
  const jobs = (tx, org, ids) =>
    tx.$queryRawUnsafe(
      `SELECT id::text,area,name,record_id AS record,brand_id AS "brandId",attempts,last_error AS error,created_at AS "createdAt" FROM brand_hub.reclaim WHERE org_id=$1 ${ids ? 'AND id::text=ANY($2::text[])' : ''} ORDER BY created_at DESC`,
      ...[org, ids].filter(Boolean),
    );

  // Inventory: names, revisions and dates. Texts stay in the trash.
  async function list(org, { brandId, kinds: only, search, page = 1 }) {
    const wanted = new Set(only?.length ? only : kinds);
    const take = page * pageSize + 1;
    const like = search ? '%' + search.replace(/[\\%_]/g, '\\$&') + '%' : null;
    const brands = await store.list(org, 'brand');
    const scope = brandId ? brands.find((b) => b.id === brandId) : null;
    const owner = (channelId) => brands.find((b) => b.data.channelIds.includes(channelId))?.id || null;
    const links = new Map((await store.list(org, 'media', brandId)).map((l) => [l.data.mediaId, l.data.brandId]));
    const rows = [], counts = {};
    const label = `CASE WHEN data->>'kind'='content' THEN CASE WHEN COALESCE(data#>>'{data,seriesId}','')<>'' THEN 'episode' ELSE 'draft' END WHEN data->>'kind'='profile-artwork' THEN 'artwork' ELSE data->>'kind' END`;
    const title = `COALESCE(NULLIF(data#>>'{data,title}',''),NULLIF(data#>>'{data,name}',''),concat_ws(' · ',data#>>'{data,account}',data#>>'{data,format}'))`;
    const docKinds = Object.keys(documents).filter((k) => wanted.has(k));
    if (docKinds.length) {
      const where = `org_id=$1 AND kind='deletion' AND ($2::text IS NULL OR data->>'brandId'=$2) AND ${label}=ANY($3::text[]) AND ($4::text IS NULL OR ${title} ILIKE $4)`;
      const args = [org, brandId || null, docKinds, like];
      const [found, totals] = await Promise.all([
        db.$queryRawUnsafe(
          `SELECT id,version,${label} AS kind,${title} AS title,data->>'brandId' AS "brandId",data->>'deletedAt' AS "deletedAt",data->>'deletedBy' AS "deletedBy",data#>>'{data,seriesId}' AS "seriesId",data#>>'{data,episodeId}' AS "episodeId",data#>'{data,position}' AS position,COALESCE(data#>>'{data,feedback}','')<>'' AS feedback FROM brand_hub.documents WHERE ${where} ORDER BY data->>'deletedAt' DESC,id LIMIT $5`,
          ...args, take),
        db.$queryRawUnsafe(`SELECT ${label} AS kind,count(*)::int AS n FROM brand_hub.documents WHERE ${where} GROUP BY 1`, ...args),
      ]);
      for (const { kind, n } of totals) counts[kind] = n;
      for (const { seriesId, episodeId, position, feedback, ...row } of found)
        rows.push({ ...row, ...(seriesId && { seriesId }), ...(episodeId && { episodeId }), ...(position && { position }), ...(feedback && { feedback }) });
    }
    if (wanted.has('media')) {
      const where = {
        organizationId: org, deletedAt: { not: null },
        ...(brandId && { id: { in: [...links.keys()] } }),
        ...(search && { originalName: { contains: search, mode: 'insensitive' } }),
      };
      counts.media = await db.media.count({ where });
      for (const m of await db.media.findMany({ where, take, orderBy: [{ deletedAt: 'desc' }, { id: 'asc' }], select: { id: true, name: true, originalName: true, updatedAt: true, deletedAt: true } }))
        rows.push({ kind: 'media', id: m.id, version: usage.revision(m), title: m.originalName || m.name, brandId: links.get(m.id) || null, deletedAt: m.deletedAt.toISOString() });
    }
    if (wanted.has('post')) {
      const where = {
        organizationId: org, deletedAt: { not: null }, parentPostId: null,
        ...(brandId && { integrationId: { in: scope?.data.channelIds || [] } }),
        ...(search && { content: { contains: search, mode: 'insensitive' } }),
      };
      counts.post = await db.post.count({ where });
      for (const p of await db.post.findMany({ where, take, orderBy: [{ deletedAt: 'desc' }, { id: 'asc' }], select: { id: true, title: true, content: true, state: true, publishDate: true, integrationId: true, releaseId: true, updatedAt: true, deletedAt: true } }))
        rows.push({ kind: 'post', id: p.id, version: usage.revision(p), title: p.title || usage.plain(p.content, 80), brandId: owner(p.integrationId), channelId: p.integrationId, state: p.releaseId ? 'PUBLISHED' : p.state, publishDate: p.publishDate, deletedAt: p.deletedAt.toISOString() });
    }
    if (!brandId && wanted.has('channel')) {
      const where = {
        organizationId: org, deletedAt: { not: null },
        ...(search && { OR: ['name', 'customName'].map((key) => ({ [key]: { contains: search, mode: 'insensitive' } })) }),
      };
      counts.channel = await db.integration.count({ where });
      const secret = new Set((await db.integration.findMany({ where: { ...where, NOT: { token: '' } }, select: { id: true } })).map((c) => c.id));
      for (const c of await db.integration.findMany({ where, take, orderBy: [{ deletedAt: 'desc' }, { id: 'asc' }], select: { id: true, name: true, customName: true, providerIdentifier: true, createdAt: true, updatedAt: true, deletedAt: true } }))
        rows.push({ kind: 'channel', id: c.id, version: usage.revision(c), title: c.customName || c.name, provider: c.providerIdentifier, brandId: null, ...(secret.has(c.id) && { credentials: true }), deletedAt: c.deletedAt.toISOString() });
    }
    if (!brandId && wanted.has('file')) {
      const found = [
        ...(await jobs(db, org)).map((j) => ({ kind: 'file', id: 'reclaim/' + j.id, version: j.attempts + 1, title: path.basename(j.name), brandId: j.brandId, error: j.error || 'interrupted', deletedAt: j.createdAt.toISOString() })),
        ...(await orphans()).map((f) => ({ kind: 'file', id: f.id, version: f.version, title: f.id, brandId: null, bytes: f.bytes, deletedAt: new Date(f.version).toISOString() })),
      ].filter((f) => !search || f.title.toLowerCase().includes(search.toLowerCase()));
      counts.file = found.length;
      rows.push(...found);
    }
    rows.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : a.deletedAt > b.deletedAt ? -1 : a.id < b.id ? -1 : 1));
    const start = (page - 1) * pageSize;
    return {
      brandId: brandId || null, page, counts,
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      more: rows.length > start + pageSize,
      results: rows.slice(start, start + pageSize),
    };
  }

  // Read the exact records again, inside the transaction that will change them.
  async function load(tx, org, brandId, items) {
    const of = (...names) => items.filter((i) => names.includes(i.kind)).map((i) => i.id);
    const [docs, links, brands] = await Promise.all([
      tx.$queryRawUnsafe('SELECT id,kind,version,data FROM brand_hub.documents WHERE org_id=$1 AND id=ANY($2::text[]) FOR UPDATE', org, of(...Object.keys(documents))),
      store.list(org, 'media', undefined, tx),
      store.list(org, 'brand', undefined, tx),
    ]);
    const mediaIds = of('media'), postIds = of('post'), channelIds = of('channel');
    // Hold the rows, so a post that is saved right now waits for this decision.
    for (const [table, ids] of [['Media', mediaIds], ['Integration', channelIds], ['Post', postIds]])
      if (ids.length)
        await tx.$executeRawUnsafe(`SELECT id FROM "${table}" WHERE "organizationId"=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE`, org, ids);
    const where = (ids) => ({ organizationId: org, id: { in: ids } });
    const media = mediaIds.length ? await tx.media.findMany({ where: where(mediaIds), select: { id: true, name: true, originalName: true, path: true, thumbnail: true, fileSize: true, updatedAt: true, deletedAt: true } }) : [];
    const posts = postIds.length ? await tx.post.findMany({ where: { ...where(postIds), parentPostId: null }, select: { id: true, title: true, content: true, group: true, state: true, integrationId: true, intervalInDays: true, releaseId: true, releaseURL: true, image: true, updatedAt: true, deletedAt: true } }) : [];
    const channels = channelIds.length ? await tx.integration.findMany({ where: where(channelIds), select: { id: true, name: true, customName: true, picture: true, createdAt: true, updatedAt: true, deletedAt: true } }) : [];
    const pending = await jobs(tx, org, of('file').filter((id) => id.startsWith('reclaim/')).map((id) => id.slice(8)));
    const entries = [];
    for (const { kind, id, version } of items) {
      const entry = { kind, id, version, trashed: true, brandId: null };
      if (Object.hasOwn(documents, kind)) {
        const row = docs.find((d) => d.id === id);
        const data = row?.kind === 'deletion' ? row.data : row && { kind: row.kind, data: row.data, brandId: row.kind === 'brand' ? row.id : row.data.brandId };
        if (row && (data.kind === documents[kind]) && labelOf(data) === kind)
          Object.assign(entry, { row, data: data.data, brandId: data.brandId, current: row.version, trashed: row.kind === 'deletion', title: titleOf(data.data) });
      } else if (kind === 'media') {
        const row = media.find((m) => m.id === id), link = links.find((l) => l.data.mediaId === id);
        if (row) Object.assign(entry, { row, link, brandId: link?.data.brandId || null, current: usage.revision(row), trashed: !!row.deletedAt, title: row.originalName || row.name });
      } else if (kind === 'post') {
        const row = posts.find((p) => p.id === id);
        if (row) Object.assign(entry, { row, brandId: brands.find((b) => b.data.channelIds.includes(row.integrationId))?.id || null, current: usage.revision(row), trashed: !!row.deletedAt, title: row.title || usage.plain(row.content, 80) });
      } else if (kind === 'channel') {
        const row = channels.find((c) => c.id === id);
        if (row) Object.assign(entry, { row, current: usage.revision(row), trashed: !!row.deletedAt, title: row.customName || row.name });
      } else if (id.startsWith('reclaim/')) {
        const job = pending.find((j) => 'reclaim/' + j.id === id);
        if (job) Object.assign(entry, { row: job, job, current: job.attempts + 1, title: path.basename(job.name) });
      } else if (orphanName.test(id) && process.env.PUBLIC_INSTANCE !== 'true') {
        const file = await measure(privatePath(id));
        if (file) Object.assign(entry, { row: file, current: file.version, title: id });
      }
      // A scoped request learns nothing about records of another brand.
      if (entry.row && brandId && entry.brandId !== brandId) {
        delete entry.row;
        delete entry.title;
      }
      entries.push(entry);
    }
    return { entries, brands, links };
  }
  // The rows of one deletion: the post and its comments, in their order.
  async function thread(tx, org, root) {
    const rows = await tx.post.findMany({
      where: { organizationId: org, group: root.group, deletedAt: root.deletedAt },
      select: { id: true, parentPostId: true },
    });
    const ids = [root.id];
    for (let i = 0; i < ids.length; i++)
      ids.push(...rows.filter((r) => r.parentPostId === ids[i]).map((r) => r.id));
    return ids;
  }
  const imagePaths = (image) => {
    try {
      return (JSON.parse(image || '[]') || []).map((i) => (typeof i === 'string' ? i : i.path)).filter(Boolean);
    } catch {
      return [];
    }
  };

  async function judgeRestore(tx, org, { entries, brands }) {
    const chosen = new Set(entries.filter((e) => e.row).map((e) => e.id));
    const contents = await store.list(org, 'content', undefined, tx);
    const series = await store.list(org, 'series', undefined, tx);
    const parents = [...new Set(entries.flatMap((e) => [e.data?.seriesId, e.data?.episodeId]).filter(Boolean))];
    const trashedParents = new Set((await tx.$queryRawUnsafe("SELECT id FROM brand_hub.documents WHERE org_id=$1 AND kind='deletion' AND id=ANY($2::text[])", org, parents)).map((r) => r.id));
    const positions = new Map();
    const taken = (seriesId) => {
      if (!positions.has(seriesId)) positions.set(seriesId, new Set(contents.filter((c) => c.data.seriesId === seriesId).map((c) => c.data.position)));
      return positions.get(seriesId);
    };
    const reserved = await store.plan.deletedEpisodes(org, undefined, tx);
    const plan = await usage.plan(tx, org);
    let brandsLeft = plan ? plan.brands - brands.length : Infinity;
    for (const entry of entries.filter((e) => e.row)) {
      const { kind, data, row, block, effects } = entry;
      const parent = (id, active) => {
        if (!id || active || chosen.has(id)) return;
        block(trashedParents.has(id) ? 'parent_in_trash' : 'parent_missing', id);
      };
      if (Object.hasOwn(documents, kind)) {
        if (kind !== 'brand' && !brands.some((b) => b.id === entry.brandId) && !chosen.has(entry.brandId)) block('brand_archived', entry.brandId);
        if (kind === 'brand' && --brandsLeft < 0) block('plan_limit');
        if (kind === 'brand' && brands.some((b) => b.data.name.toLowerCase() === data.name.toLowerCase())) effects.push('same_name_as_active_brand');
        if (kind === 'episode') {
          parent(data.seriesId, series.some((s) => s.id === data.seriesId));
          const used = taken(data.seriesId);
          let position = data.position;
          if (!position || used.has(position)) {
            position = Math.max(0, ...used, ...reserved.filter((r) => r.seriesId === data.seriesId).map((r) => r.position || 0)) + 1;
            effects.push('moved_to_end:' + position);
          } else effects.push('position:' + position);
          used.add(position);
          entry.patch = { position };
        }
        if (kind === 'edition') {
          parent(data.episodeId, contents.some((c) => c.id === data.episodeId));
          if (!(await tx.integration.count({ where: { organizationId: org, id: data.channelId } }))) block('channel_missing', data.channelId);
          const found = await tx.media.findMany({ where: { organizationId: org, id: { in: data.mediaIds } }, select: { id: true, deletedAt: true } });
          for (const id of data.mediaIds) {
            const file = found.find((m) => m.id === id);
            if (!file) block('media_missing', id);
            else if (file.deletedAt && !chosen.has(id)) block('media_in_trash', id);
          }
        }
        if (kind === 'asset' && !(await measure(privatePath(`asset/${entry.id}.png`)))) block('file_missing');
        if (kind === 'artwork' && !(await measure(privatePath('artwork/' + data.folder)))) block('file_missing');
      } else if (kind === 'media') {
        if (entry.brandId && !brands.some((b) => b.id === entry.brandId) && !chosen.has(entry.brandId)) block('brand_archived', entry.brandId);
        if (!(await mediaBytes(row.path, row.fileSize)).exists) block('file_missing');
        effects.push(entry.brandId ? 'kept_brand' : 'unassigned');
      } else if (kind === 'post') {
        const channel = await tx.integration.findFirst({ where: { organizationId: org, id: row.integrationId }, select: { deletedAt: true } });
        if (channel?.deletedAt && !chosen.has(row.integrationId)) block('channel_in_trash', row.integrationId);
        const paths = imagePaths(row.image);
        const found = paths.length ? await tx.media.findMany({ where: { organizationId: org, path: { in: paths } }, select: { id: true, path: true, deletedAt: true } }) : [];
        for (const file of found)
          if (file.deletedAt && !chosen.has(file.id) && !found.some((m) => m.path === file.path && !m.deletedAt)) block('media_in_trash', file.id);
        entry.thread = await thread(tx, org, row);
        entry.published = row.state === 'PUBLISHED' || !!row.releaseId || !!row.releaseURL;
        entry.regroup = !!(await tx.post.count({ where: { organizationId: org, group: row.group, deletedAt: null } }));
        effects.push(entry.published ? 'published_history' : 'draft_never_scheduled', 'messages:' + entry.thread.length);
        if (row.intervalInDays) effects.push('repetition_stopped');
        if (entry.regroup) effects.push('separate_post');
      } else if (kind === 'channel') effects.push('disconnected_needs_new_login', 'credentials_erased');
      else block('not_restorable');
    }
  }

  async function judgePurge(tx, org, { entries, links }) {
    const chosen = new Set(entries.filter((e) => e.row).map((e) => e.id));
    for (const entry of entries.filter((e) => e.row && e.kind === 'post')) {
      entry.thread = await thread(tx, org, entry.row);
      for (const id of entry.thread) chosen.add(id);
    }
    const ids = entries.filter((e) => e.row && e.kind !== 'file' && e.kind !== 'media').map((e) => e.id);
    const found = await usage.mentions(tx, org, ids);
    const compositions = await store.list(org, 'composition', undefined, tx);
    const media = entries.filter((e) => e.row && e.kind === 'media');
    const uses = media.length ? await usage.mediaUsage(tx, org, media.map((e) => e.id), chosen) : [];
    // Files leave only after their record, and never while another row has them.
    entries.jobs = [];
    const erase = (entry, area, name, bytes) => {
      entries.jobs.push({ id: randomUUID(), area, name, record: entry.id, brandId: entry.brandId });
      entry.bytes = entry.bytes === null || bytes === null ? null : (entry.bytes || 0) + bytes;
    };
    const erasePublic = async (entry, url, size) => {
      const file = await mediaBytes(url, size);
      if (!file.managed) entry.effects.push('external_file_kept');
      else if (await sharedFile(tx, url, [...chosen])) entry.effects.push('shared_file_kept');
      else if (!entries.jobs.some((j) => j.name === url)) erase(entry, 'public', url, file.bytes);
    };
    for (const entry of entries.filter((e) => e.row)) {
      const { kind, row, data, block, effects } = entry;
      const mentioned = found.filter((m) => m.target === entry.id && !chosen.has(m.id));
      if (Object.hasOwn(documents, kind)) {
        for (const m of mentioned) {
          const link = m.kind === 'composition' && compositions.find((c) => c.id === m.id)?.data;
          if (link && !link.postIds.length && link.detached?.length) {
            if (link.detached.some((d) => d.published)) block('publication_history', m.id);
          } else if (kind === 'brand') {
            if (['web-site', 'ga-site', 'bing-site', 'bing-snapshot', 'bing-oauth', 'bing-import', 'web-report', 'web-history', 'web-oauth', 'profile-denial', 'store-report', 'store-project'].includes(m.kind)) {
              const [site] = ['web-site', 'ga-site', 'bing-site'].includes(m.kind) ? await tx.$queryRawUnsafe('SELECT data FROM brand_hub.documents WHERE org_id=$1 AND id=$2', org, m.id) : [];
              if (site?.data.active) block('referenced', m.id);
              else (entry.derived ||= []).push(m.id);
            } else block('has_records', m.id);
          } else if (m.kind === 'deletion') block('restorable', m.id);
          else if (m.kind.startsWith('profile-')) block('profile_history', m.id);
          else block('referenced', m.id);
        }
        if (entry.derived) {
          const stores = mentioned.filter((m) => ['store-project', 'store-report'].includes(m.kind)).length;
          if (stores) effects.push('store_reports_erased:' + stores);
          if (entry.derived.length > stores) effects.push('web_reports_erased:' + (entry.derived.length - stores));
        }
        if (kind === 'episode') effects.push('other_numbers_kept');
        const name = kind === 'asset' ? `asset/${entry.id}.png` : kind === 'artwork' ? 'artwork/' + data.folder : null;
        if (name) erase(entry, 'private', name, (await measure(privatePath(name)))?.bytes || 0);
      } else if (kind === 'media') {
        for (const b of uses.find((u) => u.id === entry.id).blockers) for (const ref of b.ids || [undefined]) block(b.code, ref);
        for (const url of new Set([row.path, row.thumbnail].filter(Boolean)))
          await erasePublic(entry, url, url === row.path ? row.fileSize : 0);
      } else if (kind === 'post') {
        const all = await tx.post.findMany({ where: { id: { in: entry.thread } }, select: { state: true, releaseId: true, releaseURL: true, submittedForOrderId: true } });
        if (all.some((p) => p.state === 'PUBLISHED' || p.releaseId || p.releaseURL)) block('published');
        if (compositions.some((c) => c.data.postIds.some((id) => entry.thread.includes(id)))) block('linked');
        if (await tx.comments.count({ where: { postId: { in: entry.thread } } })) block('comments');
        if (all.some((p) => p.submittedForOrderId) || (await tx.payoutProblems.count({ where: { postId: { in: entry.thread } } }))) block('orders');
        if (await tx.post.count({ where: { parentPostId: { in: entry.thread }, id: { notIn: entry.thread } } })) block('active_thread');
        effects.push('messages:' + entry.thread.length);
      } else if (kind === 'channel') {
        for (const b of await usage.channelUsage(tx, org, entry.id, chosen)) for (const ref of b.ids || [undefined]) block(b.code, ref);
        if (await tx.post.count({ where: { integrationId: entry.id, id: { notIn: [...chosen] } } })) block('has_posts');
        effects.push('credentials_erased');
        if (row.picture) await erasePublic(entry, row.picture);
      } else {
        if (entry.job) {
          entries.jobs.push({ ...entry.job, retry: true });
          effects.push('retry:' + (entry.job.error || 'interrupted'));
        } else if (Date.now() - entry.current < orphanAge || (await privateUse(tx, entry.id))) block('referenced');
        else erase(entry, 'private', entry.id, row.bytes);
      }
      if (entry.derived) for (const id of entry.derived) chosen.add(id);
    }
  }
  // In use by any workspace: a stored image has no owner in its name.
  async function privateUse(tx, name) {
    const key = name.split('/')[1].replace(/\.png$/, '');
    const [row] = await tx.$queryRawUnsafe('SELECT id FROM brand_hub.documents WHERE id=$1 OR strpos(data::text,$1)>0 LIMIT 1', key);
    return !!row;
  }

  async function judge(tx, org, { brandId, action, items }) {
    if (!['restore', 'purge'].includes(action)) fail('Azione non valida.');
    usage.batch(items);
    if (items.some((i) => !kinds.includes(i.kind) || (brandId && workspaceKinds.includes(i.kind) && !(i.kind === 'brand' && i.id === brandId))))
      fail('Selezione non valida.');
    await usage.lock(tx, org);
    // Posts first: a channel can leave together with its own unpublished posts.
    const order = [...items].sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || (a.id < b.id ? -1 : 1));
    const loaded = await load(tx, org, brandId, order);
    for (const entry of loaded.entries) {
      const { add, list: blockers } = usage.reasonList();
      Object.assign(entry, { block: add, blockers: () => blockers(messages), effects: [] });
      if (!entry.row) add('not_found');
      else if (!entry.trashed) add('not_in_trash');
      else if (entry.current !== entry.version) add('version_conflict');
    }
    await (action === 'restore' ? judgeRestore : judgePurge)(tx, org, loaded);
    const result = loaded.entries.map((e) => ({
      kind: e.kind, id: e.id, version: e.version, ...(e.row && { title: e.title, currentVersion: e.current }),
      blockers: e.blockers(), effects: e.effects,
      ...(action === 'purge' && e.bytes !== undefined && { bytes: e.bytes }),
    }));
    return { ...loaded, result, blocked: result.filter((r) => r.blockers.length).length };
  }

  // The token ties one preview to its exact selection, person and state of the
  // workspace. A confirmed call computes everything again and compares.
  const phrase = (items) => 'PURGE ' + items.length;
  function sign(org, actor, { brandId = null, action, items }, result, expires) {
    const selection = items.map(({ kind, id, version }) => [kind, id, version]).sort();
    return expires + '.' + createHmac('sha256', process.env.JWT_SECRET)
      .update('brand-hub-trash:' + hash([org, actor, brandId, action, selection, result, expires]))
      .digest('hex');
  }
  function verify(org, actor, input, result) {
    const [expires] = String(input.preview || '').split('.');
    if (!(Number(expires) > Date.now())) fail('Anteprima scaduta o mancante. Ripeti l’anteprima.', 409);
    const expected = Buffer.from(sign(org, actor, input, result, Number(expires)));
    const given = Buffer.from(String(input.preview));
    if (expected.length !== given.length || !timingSafeEqual(expected, given))
      fail('Selezione o elementi cambiati dopo l’anteprima. Ripeti l’anteprima.', 409);
  }
  async function preview(org, input, actor) {
    const { result, blocked } = await work((tx) => judge(tx, org, input));
    const expires = Date.now() + ttl;
    return {
      action: input.action, brandId: input.brandId || null, ready: !blocked, total: result.length, blocked, items: result,
      ...(input.action === 'purge' && {
        bytes: result.reduce((n, i) => n + (i.bytes || 0), 0),
        unknownBytes: result.filter((i) => i.bytes === null).length,
      }),
      ...(!blocked && {
        preview: sign(org, actor, input, result, expires), expiresAt: new Date(expires).toISOString(),
        ...(input.action === 'purge' && { phrase: phrase(input.items) }),
      }),
    };
  }
  async function decided(tx, org, input, actor) {
    const state = await judge(tx, org, input);
    usage.settle(state.result, { confirm: true });
    verify(org, actor, input, state.result);
    return state;
  }
  const once = (count) => {
    if (count !== 1) fail('La versione è cambiata. Ripeti l’anteprima.', 409);
  };

  async function restore(org, a, actor) {
    const input = { ...a, action: 'restore' };
    if (a.confirm !== true) fail('Conferma esplicita richiesta.');
    return work(async (tx) => {
      const { entries, result } = await decided(tx, org, input, actor);
      for (const e of entries) {
        const at = { id: e.id, organizationId: org, deletedAt: { not: null }, ...(e.row.updatedAt && { updatedAt: e.row.updatedAt }) };
        if (Object.hasOwn(documents, e.kind))
          once(await tx.$executeRawUnsafe(
            "UPDATE brand_hub.documents SET kind=data->>'kind',data=(data->'data')||$1::jsonb,version=version+1,updated_at=now() WHERE org_id=$2 AND id=$3 AND kind='deletion' AND version=$4",
            JSON.stringify(e.patch || {}), org, e.id, e.version,
          ));
        else if (e.kind === 'media') once((await tx.media.updateMany({ where: at, data: { deletedAt: null } })).count);
        else if (e.kind === 'channel')
          // Back as a disconnected channel: its posts and results are readable,
          // and publishing needs a new login to the same account.
          once((await tx.integration.updateMany({ where: at, data: { deletedAt: null, token: '', refreshToken: '', customInstanceDetails: null, refreshNeeded: true } })).count);
        else {
          const group = e.regroup ? randomUUID() : undefined;
          once((await tx.post.updateMany({ where: at, data: { deletedAt: null, intervalInDays: null, group, ...(e.published ? {} : { state: 'DRAFT' }) } })).count);
          await tx.post.updateMany({
            where: { organizationId: org, id: { in: e.thread.slice(1) }, deletedAt: { not: null } },
            data: { deletedAt: null, intervalInDays: null, group },
          });
          if (!e.published) await tx.post.updateMany({ where: { organizationId: org, id: { in: e.thread }, state: 'QUEUE' }, data: { state: 'DRAFT' } });
        }
      }
      await usage.record(tx, org, actor, 'restore', entries.map((e) => ({ kind: e.kind, id: e.id, brandId: e.brandId, details: { version: e.version } })));
      return { action: 'restore', restored: result.length, items: result.map(({ kind, id, title, effects }) => ({ kind, id, title, effects })) };
    });
  }

  async function purge(org, a, actor) {
    const input = { ...a, action: 'purge' };
    if (a.confirm !== true) fail('Conferma esplicita richiesta.');
    usage.batch(a.items);
    if (a.phrase !== phrase(a.items)) fail('Per eliminare definitivamente scrivi la frase mostrata nell’anteprima.');
    const { result, pending } = await work(async (tx) => {
      const { entries, result } = await decided(tx, org, input, actor);
      const rank = { post: 0, channel: 1 };
      for (const e of [...entries].sort((x, y) => (rank[x.kind] ?? 2) - (rank[y.kind] ?? 2))) {
        const at = { id: e.id, organizationId: org, deletedAt: { not: null }, ...(e.row.updatedAt && { updatedAt: e.row.updatedAt }) };
        if (Object.hasOwn(documents, e.kind)) {
          once(await tx.$executeRawUnsafe("DELETE FROM brand_hub.documents WHERE org_id=$1 AND id=$2 AND kind='deletion' AND version=$3", org, e.id, e.version));
          if (e.derived) await tx.$executeRawUnsafe('DELETE FROM brand_hub.documents WHERE org_id=$1 AND id=ANY($2::text[])', org, e.derived);
        } else if (e.kind === 'media') {
          once((await tx.media.deleteMany({ where: at })).count);
          await tx.$executeRawUnsafe("DELETE FROM brand_hub.documents WHERE org_id=$1 AND kind='media' AND data->>'mediaId'=$2", org, e.id);
        } else if (e.kind === 'post') {
          const postId = { in: e.thread };
          await tx.tagsPosts.deleteMany({ where: { postId } });
          await tx.errors.deleteMany({ where: { postId } });
          await tx.post.updateMany({ where: { id: { in: e.thread.slice(1) } }, data: { parentPostId: null } });
          await tx.post.deleteMany({ where: { organizationId: org, id: { in: e.thread.slice(1) } } });
          once((await tx.post.deleteMany({ where: at })).count);
        } else if (e.kind === 'channel') once((await tx.integration.deleteMany({ where: at })).count);
      }
      for (const job of entries.jobs.filter((j) => !j.retry))
        await tx.$executeRawUnsafe(
          'INSERT INTO brand_hub.reclaim(id,org_id,area,name,record_id,brand_id) VALUES($1::uuid,$2,$3,$4,$5,$6)',
          job.id, org, job.area, job.name, job.record, job.brandId,
        );
      // An erased episode or artwork version keeps its number for the others.
      await usage.record(tx, org, actor, 'purge', entries.map((e) => ({
        kind: e.kind, id: e.id, brandId: e.brandId,
        details: { version: e.version, ...(e.kind === 'episode' && { seriesId: e.data.seriesId, position: e.data.position }), ...(e.kind === 'artwork' && { channelId: e.data.channelId, slot: e.data.slot, createdAt: e.data.createdAt }) },
      })));
      return { result, pending: entries.jobs };
    });
    // The records are gone. Their files follow one by one, and a failure stays
    // in the trash as a file that can be tried again.
    const freed = { files: 0, bytes: 0, kept: 0, failed: [] };
    for (const job of pending) await reclaim(org, job, actor, freed);
    return {
      action: 'purge', purged: result.length, items: result.map(({ kind, id, title }) => ({ kind, id, title })),
      files: freed.files, reclaimedBytes: freed.bytes, keptFiles: freed.kept, failedFiles: freed.failed,
    };
  }
  async function reclaim(org, job, actor, freed) {
    let bytes = null;
    const outcome = await work(async (tx) => {
      await usage.lock(tx, org);
      const [row] = await jobs(tx, org, [job.id]);
      if (!row) return null;
      const url = job.area === 'public';
      if (url ? await sharedFile(tx, job.name) : await privateUse(tx, job.name)) return 'kept';
      // Reading a profile writes the same image again before it records it.
      if (job.name.startsWith('observed/')) {
        const file = await measure(privatePath(job.name));
        if (file && Date.now() - file.version < orphanAge) return 'kept';
      }
      if (url) {
        const file = publicFile(job.name);
        if (!file) return 'kept';
        if (file.target) bytes = (await measure(file.target))?.bytes ?? 0;
        await files().removeFile(job.name);
      } else {
        const target = privatePath(job.name);
        bytes = (await measure(target))?.bytes ?? 0;
        await fs.rm(target, { recursive: job.name.startsWith('artwork/') });
      }
      return 'removed';
    }).catch((error) => (error.code === 'ENOENT' ? 'removed' : { error: String(error.code || error.name || 'error').slice(0, 60) }));
    if (!outcome) return;
    if (outcome.error) {
      await db.$executeRawUnsafe('UPDATE brand_hub.reclaim SET attempts=attempts+1,last_error=$1 WHERE org_id=$2 AND id=$3::uuid', outcome.error, org, job.id);
      freed.failed.push({ kind: 'file', id: 'reclaim/' + job.id, error: outcome.error });
      return;
    }
    await db.$executeRawUnsafe('DELETE FROM brand_hub.reclaim WHERE org_id=$1 AND id=$2::uuid', org, job.id);
    await usage.record(db, org, actor, outcome === 'kept' ? 'keep-file' : 'erase-file', [{ kind: 'file', id: job.record, brandId: job.brandId, details: bytes === null ? {} : { bytes } }]);
    if (outcome === 'kept') freed.kept++;
    else {
      freed.files++;
      freed.bytes += bytes || 0;
    }
  }
  return { list, preview, restore, purge, orphans, jobs, reclaim, imagePaths, privateFiles, history: (org, a) => usage.history(db, org, a) };
}

async function initialize(db) {
  await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS brand_hub.reclaim(
    id uuid PRIMARY KEY, org_id text NOT NULL, area text NOT NULL, name text NOT NULL,
    record_id text NOT NULL, brand_id text, attempts integer NOT NULL DEFAULT 0, last_error text,
    created_at timestamptz NOT NULL DEFAULT now())`);
}
module.exports = { createTrash, initialize, kinds, workspaceKinds };
