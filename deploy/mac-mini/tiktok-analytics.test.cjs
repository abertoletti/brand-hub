const assert = require('node:assert/strict');
const { test } = require('node:test');
const { TiktokBusinessProvider } = require('/app/apps/backend/dist/libraries/nestjs-libraries/src/integrations/social/tiktok.business.provider');

function fixture(t, metrics, pages) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-01T00:01:00Z') });
  const provider = new TiktokBusinessProvider();
  const requests = [];
  provider.fetch = async (url, opts) => {
    const { pathname, searchParams } = new URL(url);
    requests.push(searchParams);
    assert.equal(opts.headers['Access-Token'], 'test');
    assert.equal(searchParams.get('business_id'), 'account');
    const data = pathname.endsWith('/business/get/')
      ? { followers_count: 7, following_count: 0, videos_count: 24, total_likes: 42, metrics }
      : pages[searchParams.get('cursor') ?? 'first'];
    return { json: async () => ({ code: data ? 0 : 40002, data }) };
  };
  return {
    requests,
    async read(days) {
      const result = await provider.analytics('account', 'test', days);
      return Object.fromEntries(result.map(item => [item.label, item.data]));
    },
  };
}

const video = i => ({ item_id: String(i), video_views: 10, likes: 3, comments: 1, shares: 0 });
const first = { videos: Array.from({ length: 20 }, (_, i) => video(i + 1)), has_more: true, cursor: 123 };
const week = Array.from({ length: 7 }, (_, i) => ({
  date: '2026-02-' + (28 - i), video_views: 10 + i, comments: 0,
}));

test('TikTok uses completed days for activity and all unique videos for lifetime totals', async t => {
  const { read, requests } = fixture(t, [...week, week[0], { date: '2026-03-01', video_views: 99 }], {
    first, 123: { videos: [20, 21, 22, 23, 24].map(video), has_more: false },
  });
  const data = await read(7);
  assert.equal(requests[0].get('start_date'), '2026-02-22');
  assert.equal(requests[0].get('end_date'), '2026-02-28');
  assert.equal(requests[2].get('cursor'), '123');
  assert.deepEqual(data.Views.map(d => d.total), ['16','15','14','13','12','11','10']);
  assert.equal(data.Comments.length, 7);
  assert.equal(data.Followers[0].total, '7');
  assert.equal(data.Following[0].total, '0');
  assert.equal(data['Public videos · lifetime views'][0].total, '240');
  assert.equal(data['Public videos · lifetime comments'][0].total, '24');
  assert.equal(data['Public videos · lifetime shares'][0].total, '0');
});

test('TikTok handles a single day and discloses partial coverage', async t => {
  const { read, requests } = fixture(t, [week[0]], { first });
  assert.equal((await read(1)).Views[0].date, '2026-02-28');
  assert.equal(requests[0].get('start_date'), '2026-02-28');
  const data = await read(30);
  assert.equal(requests[3].get('start_date'), '2026-01-30');
  assert.equal(data['Views (1/30 days available)'].length, 1);
  assert.equal(data['Public videos · lifetime views'], undefined);
});

test('TikTok reports the 60-day API limit and drops totals on a cursor loop', async t => {
  const rows = Array.from({ length: 60 }, (_, i) => ({
    date: new Date(Date.parse('2026-03-01T00:01:00Z') - (i + 1) * 86400000).toISOString().slice(0, 10), video_views: 0,
  }));
  const { read, requests } = fixture(t, rows, { first, 123: first });
  const data = await read(90);
  assert.equal(requests[0].get('start_date'), '2025-12-31');
  assert.equal(requests.length, 3);
  assert.equal(data['Views (last 60 days)'].length, 60);
  assert.equal(data['Public videos · lifetime views'], undefined);
});
