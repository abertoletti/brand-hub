const { fail } = require('./domain.cjs');

// One place decides what a record is used for. The dashboard, MCP, the CLI and
// the upstream media and channel services all ask here, inside the transaction
// that changes the record.
const reasons = {
  not_found: 'non disponibile per questo brand',
  not_in_trash: 'non è nel cestino',
  version_conflict: 'versione cambiata',
  processing: 'è in elaborazione',
  in_edition: 'è usato da un contenuto per canale',
  scheduled: 'è usato da uscite programmate',
  pending: 'è usato da bozze o errori nel calendario',
  published: 'è nello storico delle pubblicazioni',
  restorable: 'è usato da un elemento che puoi ancora ripristinare',
  workspace_use: 'è usato da profilo, app, set, firme o clip del workspace',
  assigned: 'è assegnato a un brand',
  has_posts: 'ha post nel calendario o nel cestino',
  automation: 'è usato da automazioni, webhook, set o ordini',
  profile_history: 'è nello storico dei profili social',
  referenced: 'è usato da un altro elemento',
};
function reasonList() {
  const found = new Map();
  return {
    add(code, ref) {
      if (!found.has(code)) found.set(code, new Set());
      if (ref) found.get(code).add(String(ref));
    },
    list: (messages = reasons) =>
      [...found]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([code, refs]) => ({
          code,
          message: messages[code] || reasons[code],
          ...(refs.size && { count: refs.size, ids: [...refs].sort().slice(0, 20) }),
        })),
  };
}
// The plan of a workspace. Limits exist only where billing is on: a private
// instance has no plan and nothing below applies to it.
async function plan(tx, org) {
  if (!process.env.STRIPE_PUBLISHABLE_KEY) return null;
  const { pricing } = require(
    '/app/apps/backend/dist/libraries/nestjs-libraries/src/database/prisma/subscriptions/pricing.js',
  );
  const row = await tx.subscription.findFirst({
    where: { organizationId: org, deletedAt: null },
    select: { subscriptionTier: true, totalChannels: true },
  });
  const tier = pricing[row?.subscriptionTier || 'FREE'];
  return { ...tier, channel: row?.totalChannels || tier.channel };
}
// Stops an addition the plan does not include, inside its transaction.
async function room(tx, org, { brands = 0, channels = 0 }) {
  const limits = await plan(tx, org);
  if (!limits) return;
  if (brands) {
    const [{ n }] = await tx.$queryRawUnsafe(
      "SELECT count(*)::int AS n FROM brand_hub.documents WHERE org_id=$1 AND kind='brand'",
      org,
    );
    if (n + brands > limits.brands)
      fail(`Il tuo piano comprende ${limits.brands === 1 ? 'un brand' : limits.brands + ' brand'}. Passa a un piano superiore per aggiungerne altri.`, 403);
  }
  if (channels) {
    const n = await tx.integration.count({
      where: { organizationId: org, deletedAt: null, refreshNeeded: false },
    });
    if (n + channels > limits.channel)
      fail(`Il tuo piano comprende ${limits.channel} canali. Passa a un piano superiore per collegarne altri.`, 403);
  }
}
const lock = (tx, org) =>
  tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', org);
const quote = (id) => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Every document that contains one of these IDs. An unknown kind of document
// counts too, so a new kind of reference blocks until it is handled.
function mentions(tx, org, ids) {
  if (!ids.length) return [];
  return tx.$queryRawUnsafe(
    "SELECT DISTINCT d.id,d.kind,d.data->>'kind' AS was,m[1] AS target FROM brand_hub.documents d,regexp_matches(d.data::text,$2,'g') m WHERE d.org_id=$1 AND d.id<>m[1]",
    org,
    '(?<![\\w-])(' + ids.map(quote).join('|') + ')(?![\\w-])',
  );
}
const postCode = (post) =>
  post.deletedAt
    ? 'restorable'
    : post.state === 'PUBLISHED' || post.releaseId || post.releaseURL
      ? 'published'
      : post.state === 'QUEUE'
        ? 'scheduled'
        : 'pending';

// `ignore` holds the IDs of the records that leave in the same operation.
async function mediaUsage(tx, org, ids, ignore = new Set()) {
  await lock(tx, org);
  const files = await tx.$queryRawUnsafe(
    'SELECT id,path,thumbnail,status FROM "Media" WHERE "organizationId"=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE',
    org,
    ids,
  );
  const found = new Map(ids.map((id) => [id, reasonList()]));
  if (!files.length) return ids.map((id) => ({ id, blockers: [] }));
  const paths = files.map((f) => f.path);
  const within = (text, file) =>
    !!text && (text.includes(file.path) || text.includes(`"${file.id}"`));
  const [posts, docs, byPath, users, agencies, apps, channels, sets, signatures, clips] =
    await Promise.all([
      tx.post.findMany({
        where: {
          organizationId: org,
          OR: files.flatMap(({ id, path }) => [
            { image: { contains: path } },
            { image: { contains: `"${id}"` } },
            { settings: { contains: path } },
            { content: { contains: path } },
          ]),
        },
        select: {
          id: true,
          parentPostId: true,
          state: true,
          deletedAt: true,
          releaseId: true,
          releaseURL: true,
          image: true,
          settings: true,
          content: true,
        },
      }),
      mentions(tx, org, files.map((f) => f.id)),
      tx.$queryRawUnsafe(
        'SELECT d.id,d.kind,d.data->>\'kind\' AS was,p AS target FROM brand_hub.documents d,unnest($2::text[]) p WHERE d.org_id=$1 AND strpos(d.data::text,p)>0',
        org,
        paths,
      ),
      tx.user.findMany({ where: { pictureId: { in: ids } }, select: { id: true, pictureId: true } }),
      tx.socialMediaAgency.findMany({ where: { logoId: { in: ids } }, select: { id: true, logoId: true } }),
      tx.oAuthApp.findMany({ where: { pictureId: { in: ids } }, select: { id: true, pictureId: true } }),
      tx.integration.findMany({ where: { organizationId: org, picture: { in: paths } }, select: { id: true, picture: true } }),
      tx.sets.findMany({ where: { organizationId: org, OR: paths.map((p) => ({ content: { contains: p } })) }, select: { id: true, content: true } }),
      tx.signatures.findMany({ where: { organizationId: org, deletedAt: null, OR: paths.map((p) => ({ content: { contains: p } })) }, select: { id: true, content: true } }),
      tx.clippingClip.findMany({ where: { clipping: { organizationId: org, deletedAt: null }, OR: [{ mediaId: { in: ids } }, { path: { in: paths } }] }, select: { id: true, mediaId: true, path: true } }),
    ]);
  for (const file of files) {
    const { add } = found.get(file.id);
    if (file.status === 'processing') add('processing');
    for (const post of posts)
      if (
        !ignore.has(post.id) &&
        (within(post.image, file) || post.settings?.includes(file.path) || post.content.includes(file.path))
      )
        add(postCode(post), post.id);
    for (const doc of docs.concat(byPath)) {
      if (doc.target !== file.id && doc.target !== file.path) continue;
      if (ignore.has(doc.id) || doc.kind === 'media') continue;
      if (doc.kind === 'edition') add('in_edition', doc.id);
      else if (doc.kind === 'deletion') add('restorable', doc.id);
      else add('referenced', doc.id);
    }
    for (const row of [
      ...users.filter((r) => r.pictureId === file.id),
      ...agencies.filter((r) => r.logoId === file.id),
      ...apps.filter((r) => r.pictureId === file.id),
      ...channels.filter((r) => r.picture === file.path),
      ...sets.concat(signatures).filter((r) => r.content.includes(file.path)),
      ...clips.filter((r) => r.mediaId === file.id || r.path === file.path),
    ])
      add('workspace_use', row.id);
  }
  return ids.map((id) => ({ id, blockers: found.get(id).list() }));
}

// What a channel is used for, besides its posts. The row lock makes a post
// that is saved right now wait, and the caller counts the posts afterwards.
async function channelUsage(tx, org, id, ignore = new Set()) {
  await lock(tx, org);
  await tx.$executeRawUnsafe(
    'SELECT id FROM "Integration" WHERE "organizationId"=$1 AND id=$2 FOR UPDATE',
    org,
    id,
  );
  const { add, list } = reasonList();
  const [docs, plugs, plugData, webhooks, orders, sets, autoposts, clippings] = await Promise.all([
    mentions(tx, org, [id]),
    tx.plugs.findMany({ where: { integrationId: id }, select: { id: true } }),
    tx.exisingPlugData.findMany({ where: { integrationId: id }, select: { id: true }, take: 20 }),
    tx.integrationsWebhooks.findMany({ where: { integrationId: id }, select: { webhookId: true } }),
    tx.orderItems.findMany({ where: { integrationId: id }, select: { id: true } }),
    tx.sets.findMany({ where: { organizationId: org, content: { contains: id } }, select: { id: true } }),
    tx.autoPost.findMany({ where: { organizationId: org, deletedAt: null, integrations: { contains: id } }, select: { id: true } }),
    tx.clipping.findMany({ where: { organizationId: org, deletedAt: null, integrations: { contains: id } }, select: { id: true } }),
  ]);
  for (const doc of docs) {
    if (ignore.has(doc.id)) continue;
    add(
      doc.kind === 'brand'
        ? 'assigned'
        : doc.kind === 'edition'
          ? 'in_edition'
          : doc.kind === 'deletion'
            ? 'restorable'
            : doc.kind.startsWith('profile-')
              ? 'profile_history'
              : 'referenced',
      doc.id,
    );
  }
  for (const row of [...plugs, ...plugData, ...orders, ...sets, ...autoposts, ...clippings])
    add('automation', row.id);
  for (const row of webhooks) add('automation', row.webhookId);
  return list();
}

async function initialize(db) {
  await db.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS brand_hub.audit(
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, org_id text NOT NULL,
    at timestamptz NOT NULL DEFAULT now(), actor text NOT NULL, action text NOT NULL,
    kind text NOT NULL, record_id text NOT NULL, brand_id text, details jsonb NOT NULL DEFAULT '{}')`);
  await db.$executeRawUnsafe(
    'CREATE INDEX IF NOT EXISTS audit_org ON brand_hub.audit(org_id,id DESC)',
  );
}
// Who did what to which record. Never titles, texts, paths or credentials.
// The history is only ever appended to, and it does not count as a reference.
function record(tx, org, actor, action, items) {
  return tx.$executeRawUnsafe(
    `INSERT INTO brand_hub.audit(org_id,actor,action,kind,record_id,brand_id,details)
     SELECT $1,$2,$3,i->>'kind',i->>'id',i->>'brandId',COALESCE(i->'details','{}'::jsonb) FROM jsonb_array_elements($4::jsonb) i`,
    org,
    actor || 'workspace',
    action,
    JSON.stringify(items.map(({ kind, id, brandId = null, details = {} }) => ({ kind, id, brandId, details }))),
  );
}
async function history(db, org, { brandId, page = 1 }) {
  const size = 100;
  const rows = await db.$queryRawUnsafe(
    `SELECT at,actor,action,kind,record_id AS id,brand_id AS "brandId",details FROM brand_hub.audit
     WHERE org_id=$1 AND ($2::text IS NULL OR brand_id=$2) ORDER BY brand_hub.audit.id DESC LIMIT $3 OFFSET $4`,
    org,
    brandId || null,
    size + 1,
    (page - 1) * size,
  );
  return { results: rows.slice(0, size), more: rows.length > size };
}

// All or none. A dry run answers with every reason, a confirmed call with the
// first ones. Nothing is written unless every record passes.
function batch(items, max = 200) {
  if (
    !Array.isArray(items) ||
    !items.length ||
    items.length > max ||
    items.some((i) => typeof i?.id !== 'string' || !i.id || !Number.isInteger(i.version)) ||
    new Set(items.map((i) => (i.kind || '') + ':' + i.id)).size !== items.length
  )
    fail('Selezione non valida.');
}
function settle(checked, { dryRun = false, confirm }, extra = {}) {
  if (typeof dryRun !== 'boolean') fail('Selezione non valida.');
  if (!dryRun && confirm !== true) fail('Conferma esplicita richiesta.');
  const blocked = checked.filter((i) => i.blockers.length);
  if (dryRun)
    return { ...extra, dryRun, ready: !blocked.length, total: checked.length, blocked: blocked.length, items: checked };
  if (blocked.length)
    fail(
      `Nessuna modifica. Bloccati ${blocked.length} su ${checked.length}: ` +
        blocked
          .slice(0, 5)
          .map((i) => `${i.title || i.id} (${i.blockers.map((b) => b.code + ', ' + b.message).join('; ')})`)
          .join(' · '),
      blocked.every((i) => i.blockers[0].code === 'not_found') ? 404 : 409,
    );
  return null;
}
// Posts, media and channels have no version column. Their last change, in
// milliseconds, identifies the revision in the same ID:VERSION form.
const revision = (row) => +new Date(row.updatedAt || row.createdAt);
// The editor saves rich text. A post without a title is named by its first
// words, on one plain line.
const entities = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' };
function plain(html, max) {
  const text = String(html || '')
    .replace(/<\/(p|div|li|blockquote|h\d)>|<br[^>]*>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name) => entities[name])
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? text.slice(0, max + 1).replace(/\s\S*$|.$/u, '') + '…' : text;
}

module.exports = {
  reasons, reasonList, plan, room, lock, mentions, postCode, mediaUsage, channelUsage,
  initialize, record, history, batch, settle, revision, plain,
};
