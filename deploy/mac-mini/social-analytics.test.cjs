const assert = require('node:assert/strict');
const { test } = require('node:test');
const social =
  '/app/apps/backend/dist/libraries/nestjs-libraries/src/integrations/social/';
const { FacebookProvider } = require(social + 'facebook.provider');
const { XProvider } = require(social + 'x.provider');
const { LinkedinPageProvider } = require(social + 'linkedin.page.provider');

test('Facebook requests at most 90 complete UTC days even across a clock change', async (t) => {
  const zone = process.env.TZ;
  process.env.TZ = 'Europe/Rome';
  t.after(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  const midnight = Date.parse('2026-11-02T00:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: midnight + 1000 });
  const provider = new FacebookProvider();
  const queries = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    queries.push(new URL(url).searchParams);
    return { json: async () => ({ data: [] }) };
  });
  for (const days of [7, 30, 60, 90, 365]) {
    await provider.analytics('page', 'fixture', days);
    const query = queries.pop();
    assert.equal(query.get('period'), 'day');
    assert.equal(Number(query.get('until')), midnight / 1000 - 1);
    assert.equal(
      Number(query.get('since')),
      midnight / 1000 - Math.min(days, 90) * 86400,
    );
  }
  t.mock.timers.tick(86400000);
  await provider.analytics('page', 'fixture', 90);
  assert.equal(Number(queries.pop().get('until')), midnight / 1000 + 86399);
});

test('X returns one snapshot of counters across posts, including measured zeros', async (t) => {
  const old = { ...process.env };
  t.after(() => {
    for (const name of ['X_API_KEY', 'X_API_SECRET', 'DISABLE_X_ANALYTICS']) {
      if (old[name] === undefined) delete process.env[name];
      else process.env[name] = old[name];
    }
  });
  process.env.X_API_KEY = 'fixture';
  process.env.X_API_SECRET = 'fixture';
  delete process.env.DISABLE_X_ANALYTICS;
  const provider = new XProvider();
  const data = [1250, 250].map((impression_count, i) => ({
    id: String(i),
    public_metrics: {
      impression_count,
      bookmark_count: 0,
      like_count: 3,
      quote_count: 0,
      reply_count: 1,
      retweet_count: 0,
    },
  }));
  provider.loadAllTweets = async (client) => {
    Object.defineProperty(client, 'v2', {
      value: { tweets: async () => ({ data }) },
    });
    return data;
  };
  const rows = await provider.analytics('profile', 'fake:fixture', 30);
  const views = rows.find((row) => row.label === 'IMPRESSION');
  assert.equal(views.aggregation, 'postsInPeriod');
  assert.equal(views.percentageChange, undefined);
  assert.equal(views.data.length, 1);
  assert.equal(views.data[0].total, '1500');
  assert.deepEqual(
    rows.find((row) => row.label === 'QUOTE').data.map((d) => d.total),
    ['0'],
  );
});

test('LinkedIn sends raw engagement ratios on both profiles and individual posts', async (t) => {
  const provider = new LinkedinPageProvider();
  const stats = { engagement: 0.045, impressionCount: 200, clickCount: 9 };
  t.mock.method(globalThis, 'fetch', async (url) => ({
    ok: true,
    json: async () => ({
      elements: url.includes('/organizationalEntityShareStatistics')
        ? [{ totalShareStatistics: stats, timeRange: { start: 1720000000000 } }]
        : [],
    }),
  }));
  for (const rows of [
    await provider.analytics('profile', 'fixture', 30),
    await provider.postAnalytics('profile', 'fixture', 'id', 30),
  ]) {
    const rate = rows.find((row) => row.label === 'Engagement');
    assert.equal(rate.unit, 'ratio');
    assert.equal(rate.data[0].total, 0.045);
    assert.equal(rows.find((row) => row.label === 'Clicks').unit, undefined);
  }
  delete stats.engagement;
  const post = await provider.postAnalytics('profile', 'fixture', 'id', 30);
  assert(!post.some((row) => row.label === 'Engagement'));
});

test('YouTube keeps daily views, ignores hidden subscriptions and uses full Pacific days', async (t) => {
  const { YoutubeProvider } = require(social + 'youtube.provider');
  const { google } = require('googleapis');
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-03-10T01:00Z') });
  let query;
  t.mock.method(google, 'youtubeAnalytics', () => ({ reports: {
    query: async (params) => {
      query = params;
      return { data: { columnHeaders: [{name:'day'}, {name:'views'}],
        rows: [['2026-03-02', 0], ['2026-03-03', null], ['2026-03-04', 9]] } };
    },
  }}));
  t.mock.method(google, 'youtube', () => ({ channels: {
    list: async () => ({ data: { items: [{statistics: { viewCount:'123', hiddenSubscriberCount:true, subscriberCount:'2' }}] }}),
  }}));
  const rows = await new YoutubeProvider().analytics('fixture','fixture',7);
  assert.equal(query.startDate, '2026-03-02');
  assert.equal(query.endDate, '2026-03-08');
  assert.deepEqual(rows.map(r => [r.label, r.data.map(d => d.total)]), [
    ['Views',['0','9']], ['Channel lifetime views',['123']],
  ]);
});

test('Meta isolates optional visits and keeps a measured zero follower count', async (t) => {
  const { InstagramProvider } = require(social + 'instagram.provider');
  t.mock.method(globalThis, 'fetch', async (url) => ({
    json: async () => url.includes('?fields=followers_count') ? { followers_count:0 } :
      url.includes('metric=profile_views') ? {data:[{ total_value:{value:12} }]} :
      url.includes('metric=page_views_total') ? {error:{}} : {data:[]},
  }));
  for (const provider of [new FacebookProvider(), new InstagramProvider()]) {
    const rows = await provider.analytics('fixture','fixture',30);
    assert.equal(rows.find(r => r.label === 'Followers').data[0].total, '0');
    assert.equal(rows.find(r => r.label === 'Profile views')?.data[0].total,
      provider.identifier === 'instagram' ? '12' : undefined);
  }
});
