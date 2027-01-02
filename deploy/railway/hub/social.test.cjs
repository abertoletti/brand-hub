const test = require('node:test');
const assert = require('node:assert/strict');
const { socialReader, socialReport, episodeResults } = require('./social.cjs');
const { socialMetric } = require('./public/social-model.js');
const { checkpoint, day } = require('./social-history.cjs');

const points = (label, values) => ({
  label,
  data: values.map((total, i) => ({ total, date: '2026-03-0' + (i + 1) })),
});
for (const provider of [
  'youtube',
  'tiktok-business',
  'instagram',
  'facebook',
]) {
  test(
    provider +
      ' counts activity on older posts separately and preserves zero and unknown',
    async () => {
      const now = Date.parse('2026-03-05T10:00Z');
      const old = new Date(now - 10 * day);
      const current = new Date(now - day);
      const db = {
        $queryRawUnsafe: async () => [],
        post: {
          findMany: async ({ where }) => {
            assert.equal(where.organizationId, 'org');
            assert.equal(where.integrationId, 'channel');
            assert.equal(where.state, 'PUBLISHED');
            const posts = [
              { id: 'old', publishDate: old },
              {
                id: 'new',
                publishDate: current,
                updatedAt: current,
                content:
                  '<p>A &amp; <strong>B</strong>!</p><p></p><p>1 &lt; 2 ' +
                  'parola '.repeat(30) +
                  '</p>',
              },
            ];
            return posts.filter((p) =>
              where.publishDate
                ? p.publishDate > where.publishDate.gt
                : where.id.in.includes(p.id),
            );
          },
        },
      };
      const reader = {
        channel: async () => [
          points(
            provider === 'facebook' ? 'Media views' : 'Views',
            provider === 'instagram' ? [18] : [15, 0, null, 3],
          ),
          points('Followers', [0]),
          points('Profile views', [null]),
          ...(provider === 'tiktok-business'
            ? [points('Public videos · lifetime views', [105])]
            : []),
        ],
        post: async (org, id) => {
          assert.equal(id, 'new');
          return [points('Views', [3])];
        },
      };
      const run = (view) =>
        socialReport({
          db,
          store: { list: async () => [] },
          reader,
          org: 'org',
          channel: { id: 'channel', providerIdentifier: provider },
          input: { brandId: 'brand', channelId: 'channel', days: 7, view },
          now,
        });
      const report = await run('overview');
      assert.equal(report.metrics[0].value, 18);
      assert.equal(report.metrics[1].value, 0);
      assert(!report.metrics.some((m) => m.label === 'Profile views'));
      if (provider === 'tiktok-business')
        assert.equal(report.metrics[2].aggregation, 'lifetime');
      const recent = await run('recent');
      assert.equal(recent.total, 1);
      assert.equal(recent.publications[0].metrics[0].value, 3);
      // The text of the editor is a title without tags, cut at a word.
      assert.equal(
        recent.publications[0].title,
        'A & B! 1 < 2 ' + 'parola '.repeat(15).trim() + '…',
      );
    },
  );
}
test('daily averages and reach are never added. Missed milestones are not reconstructed', () => {
  assert.equal(
    socialMetric(points('Average View Duration', [12, 14]), 'youtube', 7).value,
    14,
  );
  assert.equal(socialMetric(points('Reach', [20, 9]), 'instagram', 7).value, 9);
  assert.equal(checkpoint(0, 24, day - 1), 'pending');
  assert.equal(checkpoint(0, 24, day), 'due');
  assert.equal(checkpoint(0, 24, day + 7200000), 'missed');
});

test('a provider timeout is unavailable and daily audience change requires the correct baseline', async () => {
  const { boundedRead } = require('./social-history.cjs');
  assert.deepEqual(await boundedRead(() => new Promise(() => {}), 10), []);
  const baseline = {
    slot: '2026-03-01',
    observedAt: new Date('2026-03-01T04:30Z'),
    counters: { Subscribers: 9 },
  };
  const run = (audience) =>
    socialReport({
      db: { $queryRawUnsafe: async () => audience },
      org: 'o',
      channel: { id: 'c', providerIdentifier: 'youtube' },
      reader: { channel: async () => [points('Subscribers', [10])] },
      input: { brandId: 'b', channelId: 'c', days: 7, view: 'overview' },
      now: Date.parse('2026-03-08T12:00Z'),
    });
  assert.equal((await run([baseline])).audienceChange, 1);
  assert.equal(
    (await run([{ ...baseline, slot: '2026-03-02' }])).audienceChange,
    null,
  );
});

const hour = 3600000;
const readAt = Date.parse('2026-03-20T12:00Z');
function episodeFixture() {
  const channel = (id, providerIdentifier, extra) => ({
    id,
    providerIdentifier,
    name: 'Account ' + id,
    version: 4,
    ...extra,
  });
  const channels = [
    channel('ig', 'instagram'),
    channel('yt', 'youtube'),
    channel('x', 'x'),
    channel('li', 'linkedin-page'),
    channel('old', 'facebook', { refreshNeeded: true }),
  ];
  const brand = {
    id: 'brand',
    data: { channelIds: channels.map((c) => c.id) },
  };
  const edition = (id, channelId, format) => ({
    id,
    version: 2,
    data: {
      brandId: 'brand',
      episodeId: 'ep',
      channelId,
      format,
      provider: channels.find((c) => c.id === channelId).providerIdentifier,
      mediaIds: [],
      approved: true,
    },
  });
  const post = (postId, editionId, channelId, age, state = 'PUBLISHED') => ({
    brandId: 'brand',
    episodeId: 'ep',
    editionId,
    channelId,
    postId,
    state,
    version: 2,
    publishDate: new Date(readAt - age * hour),
    updatedAt: new Date(readAt - age * hour),
  });
  const plan = {
    series: [{ id: 's', data: { brandId: 'brand', name: 'Serie' } }],
    contents: [
      {
        id: 'ep',
        version: 6,
        data: { brandId: 'brand', seriesId: 's', approved: true },
      },
    ],
    editions: [
      edition('reel', 'ig', 'Reel'),
      edition('reel-b', 'ig', 'Reel'),
      edition('short', 'yt', 'Short'),
      edition('tweet', 'x', 'Post'),
      edition('page', 'li', 'Post'),
      edition('fb', 'old', 'Reel'),
      edition('story', 'ig', 'Storia'),
    ],
    linkedPosts: [
      post('first', 'reel', 'ig', 400),
      post('again', 'reel', 'ig', 300),
      post('other', 'reel-b', 'ig', 200),
      post('fresh', 'short', 'yt', 6),
      post('due', 'short', 'yt', 25),
      post('tweet', 'tweet', 'x', 100),
      post('page', 'page', 'li', 100),
      post('fb', 'fb', 'old', 100),
      post('next', 'short', 'yt', -24, 'QUEUE'),
      post('later', 'short', 'yt', -48, 'QUEUE'),
      post('broken', 'page', 'li', -5, 'ERROR'),
    ],
  };
  const sample = (postId, slot, counters) => ({
    postId,
    slot,
    counters,
    observedAt: new Date('2026-03-10T08:00Z'),
  });
  const samples = [
    sample('first', '24', { Views: 100, Likes: 0 }),
    sample('again', '24', { Views: 0, Likes: 4 }),
    sample('other', '24', { Views: 300 }),
    sample('page', '24', { Impressions: 900, Reactions: 12 }),
    sample('first', '168', { Views: 500 }),
  ];
  const reads = [];
  let active = 0,
    peak = 0;
  const options = {
    db: {
      $queryRawUnsafe: async (_, org, brandId, channelId, ids) => {
        assert.deepEqual([org, brandId], ['org', 'brand']);
        return samples.filter((s) => ids.includes(s.postId));
      },
    },
    store: {
      get: async (org, id) => {
        if (org !== 'org' || id !== 'brand')
          throw Object.assign(Error('Non trovato'), { status: 404 });
        return brand;
      },
      plan: { read: async () => plan },
      channels: async () => channels,
    },
    reader: {
      post: async (org, id) => {
        reads.push(id);
        peak = Math.max(peak, ++active);
        await new Promise((resolve) => setImmediate(resolve));
        active--;
        if (id === 'fresh') throw Error('offline');
        if (id === 'due') return [];
        if (id === 'page') return [points('Impressions', [40])];
        return [points('Views', [id === 'again' ? 0 : 70])];
      },
    },
    org: 'org',
    now: readAt,
  };
  return {
    plan,
    post,
    reads,
    peak: () => peak,
    run: (input, extra) =>
      episodeResults({
        ...options,
        ...extra,
        input: { brandId: 'brand', episodeId: 'ep', ...input },
      }),
  };
}
test('episode results compare saved samples at one age, without provider reads or rebuilt history', async () => {
  const { run, reads } = episodeFixture();
  const report = await run({}, { unpublished: true });
  const row = (id) => report.publications.find((p) => p.postId === id);
  assert.equal(report.window, '24h');
  assert.equal(report.episodeVersion, 6);
  assert.deepEqual(reads, []);
  assert.equal(row('first').views.value, 100);
  assert.equal(row('first').likes.value, 0);
  assert.equal(row('again').state, 'measured');
  assert.equal(row('again').views.value, 0);
  assert.equal(row('other').likes, null);
  assert.equal(row('fresh').state, 'pending');
  assert.equal(row('due').state, 'due');
  assert.equal(row('tweet').state, 'missed');
  // Impressions and reactions keep their own names.
  assert.equal(row('page').views, null);
  assert.equal(row('page').likes, null);
  assert.deepEqual(
    row('page').metrics.map((m) => m.title),
    ['Impressioni', 'Reazioni'],
  );
  assert.deepEqual(
    ['first', 'again', 'other'].map((id) => [
      row(id).occurrence,
      row(id).occurrences,
      row(id).republication,
    ]),
    [
      [1, 3, false],
      [2, 3, true],
      [3, 3, false],
    ],
  );
  assert.deepEqual(
    report.comparable.map((g) => [g.metric, g.format, g.count, g.median]),
    [
      ['views', 'Reel', 3, 100],
      ['likes', 'Reel', 2, 2],
    ],
  );
  assert.deepEqual(
    report.unpublished.map((p) => [p.state, p.format, p.count]),
    [
      ['error', 'Post', 1],
      ['scheduled', 'Short', 2],
      ['notPublished', 'Storia', undefined],
    ],
  );
  const week = await run({ window: '7d' });
  assert.equal(week.unpublished, undefined);
  assert.equal(
    week.publications.find((p) => p.postId === 'first').views.value,
    500,
  );
  assert.equal(
    week.publications.find((p) => p.postId === 'again').state,
    'missed',
  );
  assert.deepEqual(week.comparable, []);
});
test('current episode results isolate failures, never contact a paid provider and keep reads bounded', async () => {
  const { run, reads, peak, plan, post } = episodeFixture();
  const report = await run({ window: 'now' });
  const state = (id) => report.publications.find((p) => p.postId === id).state;
  assert.equal(state('fresh'), 'failed');
  assert.equal(state('due'), 'unavailable');
  assert.equal(state('tweet'), 'onRequest');
  assert.equal(state('fb'), 'reconnect');
  assert.equal(state('again'), 'measured');
  assert(!reads.includes('tweet') && !reads.includes('fb'));
  assert.deepEqual(report.comparable, []);
  for (let i = 0; i < 9; i++)
    plan.linkedPosts.push(post('extra-' + i, 'reel', 'ig', 500 + i));
  reads.length = 0;
  const first = await run({ window: 'now', channelIds: ['ig'] });
  assert.equal(first.total, 12);
  assert.equal(first.nextPage, 2);
  assert.equal(reads.length, 10);
  assert(peak() <= 5);
  const last = await run({ window: 'now', channelIds: ['ig'], page: 2 });
  assert.equal(last.publications.length, 2);
  assert.equal(last.nextPage, null);
});
test('episode results reject another brand, a stale revision and an unknown window', async () => {
  const { run } = episodeFixture();
  await assert.rejects(run({ brandId: 'foreign' }), { status: 404 });
  await assert.rejects(run({ episodeId: 'foreign' }), { status: 404 });
  await assert.rejects(run({ episodeVersion: 5 }), { status: 409 });
  await assert.rejects(run({ window: '48h' }), /Finestra/);
});
test('channel metrics expose the dates they really cover', () => {
  const daily = socialMetric(points('Views', [15, null, 3]), 'youtube', 30);
  assert.deepEqual(daily.window, { from: '2026-03-01', to: '2026-03-03' });
  assert.equal(daily.coverage.reportedDays, 2);
  assert.match(daily.definition, /non contano come zero/);
  assert.deepEqual(socialMetric(points('Views', [18]), 'instagram', 7).window, {
    from: '2026-02-22',
    to: '2026-02-28',
    requested: true,
  });
  assert.deepEqual(
    socialMetric(points('Channel lifetime views', [9]), 'youtube', 7).window,
    { from: null, to: '2026-03-01' },
  );
  assert.equal(socialMetric(points('Views', [3]), 'youtube').window, null);
});

test('A post without its real id is resolved once before reading the results', async (t) => {
  const fs = require('node:fs');
  const path = require('node:path');
  const base = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'reader-'));
  t.after(() => fs.rmSync(base, { recursive: true }));
  const folder = path.join(base, 'libraries/nestjs-libraries/src/database/prisma/posts');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'posts.service.js'), 'exports.PostsService = class {};');
  for (const [answers, calls, result] of [
    [[['views']], ['read'], ['views']],
    [[{ missing: true }, ['views']], ['read', 'resolve', 'read'], ['views']],
    [[{ missing: true }, { missing: true }], ['read', 'resolve', 'read'], { missing: true }],
  ]) {
    const seen = [];
    const app = {
      get: () => ({
        checkPostAnalytics: async () => (seen.push('read'), answers.shift()),
        getReleaseURL: async () => void seen.push('resolve'),
      }),
    };
    assert.deepEqual(await socialReader(app, base).post('org', 'post'), result);
    assert.deepEqual(seen, calls);
  }
});
