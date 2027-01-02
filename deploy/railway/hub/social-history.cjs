const { socialMetric } = require('./public/social-model.js');
const hour = 3600000;
const day = 24 * hour;
const milestones = [24, 168];
const utcDay = (instant) => new Date(instant).toISOString().slice(0, 10);
const audienceProviders = [
  'youtube',
  'tiktok',
  'tiktok-business',
  'facebook',
  'linkedin',
  'linkedin-page',
  'instagram',
  'instagram-standalone',
];

// The first successful sample within two hours wins. Never backfill a missed
// checkpoint using today's counters, even after a restart or a long outage.
function checkpoint(published, hours, now) {
  const lag = now - new Date(published).getTime() - hours * hour;
  return lag < 0 ? 'pending' : lag < 2 * hour ? 'due' : 'missed';
}
// A stalled provider must not stop other channels from reaching their slot.
async function boundedRead(read, timeout = 30000, fallback = []) {
  let timer;
  try {
    return await Promise.race([
      read(),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), timeout);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}
function createHistory(db, store, reader, clock = Date.now) {
  const initialize = () =>
    db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS brand_hub.social_samples (
      org_id text NOT NULL, brand_id text NOT NULL, channel_id text NOT NULL,
      post_id text NOT NULL, slot text NOT NULL, observed_at timestamptz NOT NULL,
      counters jsonb NOT NULL,
      PRIMARY KEY (org_id, brand_id, channel_id, post_id, slot)
    )`);
  async function samples(org, brand, channel, ids, since = 0) {
    if (!ids.length || !brand) return [];
    return db.$queryRawUnsafe(
      `
      SELECT post_id AS "postId", slot, observed_at AS "observedAt", counters
      FROM brand_hub.social_samples
      WHERE org_id=$1 AND brand_id=$2 AND channel_id=$3 AND post_id=ANY($4::text[])
        AND observed_at >= $5 ORDER BY observed_at`,
      org,
      brand,
      channel,
      ids,
      new Date(since),
    );
  }
  async function save(org, brand, channel, post, slot, at, counters) {
    if (!Object.keys(counters).length) return;
    await db.$executeRawUnsafe(
      `
      INSERT INTO brand_hub.social_samples
        (org_id,brand_id,channel_id,post_id,slot,observed_at,counters)
      VALUES($1,$2,$3,$4,$5,$6,$7::jsonb) ON CONFLICT DO NOTHING`,
      org,
      brand,
      channel,
      post,
      String(slot),
      new Date(at),
      JSON.stringify(counters),
    );
  }
  async function collect(org, brand, channel) {
    const { id, providerIdentifier: provider } = channel;
    const now = clock();
    const due = await db.post.findMany({
      where: {
        organizationId: org,
        integrationId: id,
        deletedAt: null,
        parentPostId: null,
        state: 'PUBLISHED',
        OR: milestones.map((h) => ({
          publishDate: {
            gt: new Date(now - (h + 2) * hour),
            lte: new Date(now - h * hour),
          },
        })),
      },
      select: { id: true, publishDate: true },
    });
    const recorded = await samples(
      org,
      brand,
      id,
      ['', ...due.map((p) => p.id)],
      now - day,
    );
    for (const post of due) {
      const h = milestones.find(
        (h) => checkpoint(post.publishDate, h, clock()) === 'due',
      );
      if (
        !h ||
        recorded.some((s) => s.postId === post.id && s.slot === String(h))
      )
        continue;
      const rows = await boundedRead(() => reader.post(org, post.id));
      const at = clock();
      if (!Array.isArray(rows) || checkpoint(post.publishDate, h, at) !== 'due')
        continue;
      const counters = {};
      for (const row of rows) {
        const metric = socialMetric(row, provider);
        if (metric && metric.data.length === 1)
          counters[row.label] = metric.value;
      }
      await save(org, brand, id, post.id, h, at, counters);
    }
    if (
      !audienceProviders.includes(provider) ||
      recorded.some((s) => !s.postId && s.slot === utcDay(now))
    )
      return;
    const rows = await boundedRead(() => reader.channel(org, id, 30));
    const audience = rows?.find((r) =>
      ['Followers', 'Subscribers'].includes(r.label),
    );
    const metric = socialMetric(audience, provider, 30);
    const at = audience?.observedAt || clock();
    if (metric && utcDay(at) === utcDay(clock()))
      await save(org, brand, id, '', utcDay(at), at, {
        [audience.label]: metric.value,
      });
  }
  let busy = false;
  async function refresh() {
    if (busy) return;
    busy = true;
    try {
      await db.$executeRawUnsafe(`
        DELETE FROM brand_hub.social_samples s WHERE observed_at < now() - interval '365 days'
        OR NOT EXISTS (
          SELECT 1 FROM brand_hub.documents b JOIN "Integration" i
            ON i."organizationId"=b.org_id AND i.id=s.channel_id
          WHERE b.kind='brand' AND b.org_id=s.org_id AND b.id=s.brand_id
            AND b.data->'channelIds' ? s.channel_id AND i."deletedAt" IS NULL
            AND NOT i."refreshNeeded"
        ) OR (post_id <> '' AND NOT EXISTS (
          SELECT 1 FROM "Post" p WHERE p.id=s.post_id AND p."organizationId"=s.org_id
          AND p."integrationId"=s.channel_id AND p."deletedAt" IS NULL AND p.state='PUBLISHED'
        ))`);
      const brands = await db.$queryRawUnsafe(
        "SELECT org_id, id, data->'channelIds' AS channels FROM brand_hub.documents WHERE kind='brand'",
      );
      const workspaces = new Map();
      for (const { org_id: org, id, channels } of brands) {
        if (!workspaces.has(org))
          workspaces.set(org, await store.channels(org));
        for (const c of workspaces.get(org)) {
          if (c.disabled || c.refreshNeeded || !channels?.includes(c.id))
            continue;
          try {
            await collect(org, id, c);
          } catch {
            console.error('[Brand Folio] Social sample unavailable');
          }
        }
      }
    } finally {
      busy = false;
    }
  }
  return { initialize, refresh, samples };
}
async function startHistory({ db, store }, reader) {
  const history = createHistory(db, store, reader);
  await history.initialize();
  if (process.env.BRAND_HUB_TEST_DB === 'disposable') return;
  const tick = () =>
    history
      .refresh()
      .catch(() => console.error('[Brand Folio] Social collection failed'));
  setTimeout(tick, 30000).unref();
  setInterval(tick, hour / 4).unref();
}
module.exports = {
  createHistory,
  boundedRead,
  startHistory,
  checkpoint,
  milestones,
  day,
  utcDay,
};
