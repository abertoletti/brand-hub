const test = require('node:test');
const assert = require('node:assert/strict');
const { socialReport } = require('./social.cjs');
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
              { id: 'new', publishDate: current, updatedAt: current },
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
