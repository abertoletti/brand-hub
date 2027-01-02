const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const dep = require('./test-dependencies.cjs');
const { JSDOM } = dep('jsdom');
const read = (file) => fs.readFileSync(__dirname + '/public/' + file, 'utf8');
const settle = () => new Promise((resolve) => setImmediate(resolve));
const state = {
  user: { id: 'owner', email: 'fixture@example.org' },
  workspace: 'fixture',
  brands: [
    {
      id: 'one',
      data: {
        name: 'First',
        website: 'https://example.org',
        channelIds: ['a', 'b'],
      },
    },
    {
      id: 'two',
      data: {
        name: 'Second',
        website: 'https://example.net',
        channelIds: ['c'],
      },
    },
  ],
  channels: [
    { id: 'a', providerIdentifier: 'tiktok-business', name: 'A' },
    { id: 'b', providerIdentifier: 'youtube', name: 'B' },
    {
      id: 'c',
      providerIdentifier: 'instagram',
      internalId: 'internal-c',
      name: 'C',
      refreshNeeded: true,
    },
    { id: 'd', providerIdentifier: 'facebook', name: 'D' },
  ],
  linkedPosts: [],
  series: [],
  contents: [],
  editions: [],
};
async function workspace(
  t,
  route,
  respond,
  canManageTeam = false,
  fixtures = {},
) {
  const dom = new JSDOM(read('index.html'), {
    url: 'https://hub.example.org/hub/' + route,
    runScripts: 'outside-only',
  });
  const w = dom.window;
  t.after(() => w.close());
  const $ = (s) => w.document.querySelector(s);
  const all = (s) => [...w.document.querySelectorAll(s)];
  const calls = [];
  w.scrollTo = () => {};
  w.fetch = async (path, opts) => {
    const url = new URL(path, w.location);
    const input = opts.body instanceof w.FormData
      ? Object.fromEntries(opts.body)
      : opts.body
        ? JSON.parse(opts.body)
        : Object.fromEntries(url.searchParams);
    const name = url.pathname.split('/').at(-1);
    if (name === 'state')
      return {
        ok: true,
        json: () => ({ ...state, canManageTeam, ...fixtures }),
      };
    calls.push([name, input]);
    return { ok: true, json: () => respond(name, input) };
  };
  w.eval(
    all('script[src]')
      .map((el) => read(el.src.split('/').at(-1)))
      .join('\n;\n'),
  );
  await settle();
  async function go(selector) {
    const changed = new Promise((resolve) =>
      w.addEventListener('hashchange', resolve, { once: true }),
    );
    $(selector).click();
    await changed;
    await settle();
  }
  return { w, $, all, calls, go };
}

test('calendar and archive summaries show plain text without clipping words or executing markup', async (t) => {
  const post = {
    id: 'one',
    integrationId: 'a',
    state: 'PUBLISHED',
    publishDate: new Date().toISOString(),
    content:
      '<p>A &amp; B<br>Due</p><p>Tre &lt;img&gt;</p><img src=x><script>window.bad = 1</script>',
  };
  const { w, $ } = await workspace(t, '#calendar', () => ({
    results: [post],
    more: false,
  }));
  assert.equal($('.entry h3').textContent, 'A & B Due Tre <img>');
  assert.equal($('.post-variant p').textContent, 'A & B\nDue\nTre <img>');
  assert.equal($('.post-variant p img, .post-variant script'), null);
  const title = w.postTitle({ content: 'Titolo '.repeat(22) });
  assert.match(title, /Titolo…$/);
  assert(title.length <= 111);
  assert.equal(w.postTitle({ content: '<p><br></p>' }), 'Post multimediale');
  assert.equal(w.postTitle({ title: 'Titolo', content: 'Testo' }), 'Titolo');
});

test('Media restores search and page on Safari Back from an episode, scoped by brand', async (t) => {
  const media = {
    id: 'image',
    originalName: 'notizie.png',
    path: '/image.png',
    type: 'image',
  };
  const { w, $, calls, go } = await workspace(
    t,
    '#media',
    (name) => {
      if (name === 'mediaSelection') return [media];
      return { results: [{ ...media, brandId: 'one', version: 5 }], pages: 2 };
    },
    false,
    {
      series: [{ id: 'series', data: { name: 'Brina', brandId: 'one' } }],
      contents: [
        {
          id: 'episode',
          data: { brandId: 'one', title: 'Notizie', seriesId: 'series' },
        },
      ],
      editions: [
        {
          id: 'edition',
          data: {
            brandId: 'one',
            episodeId: 'episode',
            channelId: 'a',
            provider: 'tiktok-business',
            format: 'Video',
            mediaIds: ['image'],
          },
        },
      ],
    },
  );
  const input = $('#find-file');
  input.value = 'notizie';
  input.dispatchEvent(new w.Event('input'));
  await new Promise((resolve) => w.setTimeout(resolve, 270));
  $('#next-page').click();
  await settle();
  assert.equal(calls.at(-1)[1].page, '2');
  await go('.file-card a[href*="/episode/"]');
  assert($('#episode-files .file-card'));
  assert.equal($('brand-navigation').getAttribute('current'), 'contents');
  assert.equal(
    $('#episode-files [data-delete-file], #episode-files [data-unassign-file]'),
    null,
  );
  await new Promise((resolve) => {
    w.addEventListener('hashchange', resolve, { once: true });
    w.history.back();
  });
  await settle();
  assert.equal($('brand-navigation').getAttribute('current'), 'media');
  assert.equal($('#find-file').value, 'notizie');
  assert.equal(calls.at(-1)[1].page, '2');
  assert.equal(calls.at(-1)[1].search, 'notizie');
  assert.equal(typeof $('[data-delete-file]').onclick, 'function');
  assert.equal(typeof $('[data-unassign-file]').onclick, 'function');
  w.setSelection(['two']);
  w.render();
  await settle();
  assert.equal($('#find-file').value, '');
  assert.equal(calls.at(-1)[1].page, '1');
  assert.equal(calls.at(-1)[1].brands, 'two');
});

test('month uses local boundaries, groups across pages and keeps the selected day through week and composer', async (t) => {
  const tz = process.env.TZ;
  process.env.TZ = 'Europe/Rome';
  t.after(() => {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  });
  const first = {
    id: 'p',
    integrationId: 'a',
    batchId: 'batch',
    publishDate: '2026-03-28T23:15:00Z',
    state: 'QUEUE',
    content: '<p>First</p>',
  };
  const { $, all, calls, w } = await workspace(
    t,
    '?month=2026-03&selected=28#calendar',
    (_, q) =>
      q.page === '1'
        ? { results: [first], more: true }
        : {
            results: [
              { ...first, id: 'q', integrationId: 'b' },
              { ...first, id: 'r', publishDate: '2026-03-31T21:59:59Z' },
            ],
            more: false,
          },
  );
  assert.equal(w.location.search, '');
  assert.deepEqual(
    calls.map(([, q]) => q.page),
    ['1', '2'],
  );
  assert.deepEqual(calls[0][1], {
    from: '2026-02-28T23:00:00.000Z',
    to: '2026-03-31T22:00:00.000Z',
    page: '1',
  });
  assert.equal(all('[data-day]').length, 31);
  assert.equal($('[data-day="0"]').style.gridColumnStart, '7');
  assert.equal($('[data-day="28"] .month-count').textContent, '1 uscita');
  assert.equal(all('#posts .agenda-row').length, 1);
  assert.equal(all('#posts .post-variant').length, 2);
  assert.match(
    $('#posts a[href^="/compose"]').href,
    /month=2026-03&selected=28&post=p/,
  );
  const query = () =>
    new URL(w.composerUrl(state.brands[0]), w.location).searchParams;
  assert.equal(query().get('day'), '2026-03-29');
  $('[data-switch="week"]').click();
  assert.equal(all('[data-day]').length, 7);
  assert.equal(query().get('selected'), '6');
  assert.equal(query().get('day'), '2026-03-29');
  $('[data-switch="month"]').click();
  await settle();
  assert.equal(query().get('day'), '2026-03-29');
  $('#all-days').click();
  assert.equal(all('#posts .agenda-row').length, 2);
  assert.equal(query().has('selected'), false);
  $('#prev').click();
  assert.equal(all('[data-day]').length, 28);
  assert.equal(query().get('month'), '2026-02');
  $('#next').click();
  assert.equal(query().get('month'), '2026-03');
  $('#today').click();
  assert($('[data-day][aria-current="date"]'));
  await settle();
});

test('month navigation handles leap years and year boundaries, week remains the initial default', async (t) => {
  const { $, all, w } = await workspace(t, '#calendar', () => ({
    results: [],
  }));
  assert.equal(all('[data-day]').length, 7);
  w.history.replaceState(null, '', '?month=2024-02&selected=29#calendar');
  w.restoreComposerView();
  w.calendar();
  assert.equal(all('[data-day]').length, 29);
  assert.equal($('[data-day][aria-pressed=true]'), null);
  $('[data-day="28"]').click();
  assert.equal(
    new URL(w.composerUrl(state.brands[0]), w.location).searchParams.get('day'),
    '2024-02-29',
  );
  $('#prev').click();
  $('#prev').click();
  assert.match($('.month').textContent, /dicembre 2023/);
  $('#next').click();
  assert.match($('.month').textContent, /gennaio 2024/);
  $('[data-switch="week"]').click();
  $('#next').click();
  $('#next').click();
  const before = $('[data-day="0"]').getAttribute('aria-label');
  $('[data-switch="month"]').click();
  $('[data-switch="week"]').click();
  assert.equal($('[data-day="0"]').getAttribute('aria-label'), before);
  await settle();
});

test('overview reads only local sources. Opening a report keeps its brand, period and results inside the Hub', async (t) => {
  const { $, go, calls, all } = await workspace(
    t,
    '#analytics',
    (name, input) => {
      if (name === 'brandStoreApps') return { apps: [] };
      if (name === 'brandBingStatus') return { state: 'disconnected' };
      if (name === 'brandAnalyticsStatus')
        return { state: 'connected', environment: 'test', propertyId: '42' };
      if (name === 'brandSeoGoalsList')
        return { state: 'connected', goals: [] };
      if (name === 'a')
        return [
          {
            label: 'Views (2/30 days available)',
            data: [
              { date: '2026-03-03', total: 7 },
              { date: '2026-03-02', total: null },
              { date: '2026-03-01', total: 0 },
            ],
          },
          {
            label: 'Public videos · lifetime views',
            data: [{ date: '2026-03-04', total: 95 }],
          },
          { label: '<img src=x>', data: [{ date: '<img src=x>', total: 0 }] },
          {
            label: 'Likes',
            data: [
              { date: '2026-03-01', total: 3 },
              { date: '2026-03-02', total: 5 },
            ],
          },
          { label: 'Missing', data: [null, { total: false }, { total: '' }] },
        ];
      if (name === 'b' || name === 'd') return [];
    },
  );
  assert.equal(calls.length, 6);
  assert(
    calls.every(
      ([name, input]) =>
        name === 'brandSeoGoalsList' ||
        (['brandBingStatus','brandAnalyticsStatus'].includes(name) && input.localOnly),
    ),
  );
  assert.equal($('a[href^="/analytics"]'), null);
  assert($('a[href="#analytics/social/unassigned"]'));
  await go('a[href="#analytics/social/two"]');
  assert.match($('.report-brand[open]').textContent, /Ricollega/);
  assert.equal(calls.length, 6);
  await go('[data-section="overview"]');
  await go('a[href="#analytics/social/one"]');
  assert.deepEqual(calls.at(-1), [
    'a',
    { days: '30', brandId: 'one', view: 'overview' },
  ]);
  assert.equal($('.report-brand[open]').dataset.reportBrand, 'one');
  assert.equal(all('.social-chart rect').length, 2);
  assert.match($('.social-chart rect title').textContent, /01\/03\/2026 · 0/);
  assert.match($('.social-report').textContent, /2 giorni su 30/);
  assert.match(
    $('.social-report').textContent,
    /95Video pubblici · dall’inizio/,
  );
  assert.equal($('.social-report .metric-grid img'), null);
  assert.doesNotMatch($('.social-report').textContent, /Missing/);
  all('button.metric-item')[1].click();
  $('[data-switch="7"]').click();
  await settle();
  assert.match($('.social-chart figcaption').textContent, /Mi piace/);
  const n = calls.length;
  await go('[data-section="stores"]');
  assert.match($('#analytics-head').textContent, /Google Play Console/);
  assert.equal($('#reports').hidden, false);
  assert.match($('.store-list').textContent, /Da collegare/);
  assert.deepEqual(calls.at(-1), ['brandStoreApps', { brandId: 'one' }]);
  await go('[data-section="social"]');
  assert.equal(calls.length, n + 1);
  assert.equal($('[data-switch="7"]').getAttribute('aria-pressed'), 'true');
  assert.equal($('.social-tools select'), null);
  assert.equal(
    all('.report-brand[open] .social-channels button img').length,
    2,
  );
  $('.social-channels [data-channel="1"]').click();
  assert.equal($('.social-channels [aria-pressed=true] img').alt, 'YouTube');
  await settle();
  $('[data-switch="90"]').click();
  await settle();
  assert.deepEqual(calls.at(-1), [
    'b',
    { days: '90', brandId: 'one', view: 'overview' },
  ]);
  assert.match($('.social-report').textContent, /Nessuna metrica/);
  assert.equal($('.social-chart'), null);
  await go('[data-section="overview"]');
  await go('a[href="#analytics/social/unassigned"]');
  assert.deepEqual(calls.at(-1), [
    'd',
    { days: '30', brandId: 'unassigned', view: 'overview' },
  ]);
});

test('old social links respect brand scope and reject unavailable brands without widening the filter', async (t) => {
  const valid = await workspace(t, '?brands=one#analytics/social', () => []);
  assert.equal(valid.all('.report-brand').length, 1);
  assert.equal(valid.w.location.search, '');
  const bad = await workspace(
    t,
    '?brands=one,unknown#analytics/social',
    () => [],
  );
  assert.match(bad.$('#app').textContent, /Selezione non disponibile/);
  assert.equal(bad.calls.length, 0);
  assert.equal(bad.w.location.search, '');
});
test('Search Console and GA4 keep independent filters and share dates only within a brand', async (t) => {
  const { report } = require('./search-report.cjs');
  const { w, $, calls, go } = await workspace(
    t,
    '#analytics/search/one',
    async (name, input) => {
      if (name === 'brandStoreApps') return { apps: [] };
      if (name === 'brandSearchAnalytics') {
        const data = await report(
          async (q) =>
            q.dataState === 'all'
              ? { metadata: { first_incomplete_date: '2026-03-01' } }
              : {
                  rows: [
                    {
                      keys: q.dimensions?.map((k) =>
                        k === 'date' ? q.startDate : 'test',
                      ),
                      impressions: 10,
                      clicks: 1,
                      position: 4,
                    },
                  ],
                },
          input,
          new Date('2026-03-03T19:00:00Z'),
        );
        return {
          ...data,
          offset: 0,
          nextCursor: input.cursor ? null : 'next',
          rowCount: data.rows.length,
          fetchedAt: '2026-03-03T19:00:00Z',
        };
      }
      if (name === 'brandAnalyticsReport') {
        const period = { startDate: '2026-02-01', endDate: '2026-02-28' };
        return {
          group: 'events',
          dates: { current: period, previous: period },
          timeZone: 'Europe/Rome',
          totals: {},
          rows: [],
          nextOffset: input.offset ? null : 100,
          coverage: { current: {}, previous: {} },
        };
      }
      return {
        state: 'connected',
        goals: [],
        version: 4,
        keyEvents: [],
        property: 'sc-domain:example.org',
        scope: 'domain',
      };
    },
  );
  assert.equal(calls.length, 2);
  assert($('[data-measure="clicks"]'));
  const query = $('[data-area="search"] [name="query"]');
  query.value = 'idea';
  await go('a[href="#analytics/goals/one"]');
  assert($('[data-create]'));
  await go('a[href="#analytics/index/one"]');
  assert($('[data-check]'));
  await go('[data-section="ga4"]');
  assert.equal(calls.at(-1)[0], 'brandAnalyticsReport');
  const match = $('[data-report-brand="one"] [data-match-dates]');
  assert(!match.hidden);
  match.click();
  await settle();
  assert.equal(calls.at(-1)[1].startDate, '2026-02-01');
  assert.equal(calls.at(-1)[1].endDate, '2026-02-28');
  assert.equal(calls.at(-1)[1].query, undefined);
  $('[data-area="ga4"] [data-more]').click();
  const country = $('[name="countryId"]');
  country.value = 'IT';
  country.form.requestSubmit();
  await settle();
  const loaded = calls.length;
  $('[data-section="ga4"]').click();
  await settle();
  assert.equal(calls.length, loaded);
  assert.equal($('[name="countryId"]').value, 'IT');
  assert.equal($('[data-area="ga4"] [name="startDate"]').value, '2026-02-01');
  const second = $('[data-report-brand="two"]');
  const expanded = new Promise((resolve) =>
    second.addEventListener('toggle', resolve, { once: true }),
  );
  second.querySelector('summary').click();
  await expanded;
  await settle();
  assert.equal(calls.at(-1)[1].brandId, 'two');
  assert($('[data-report-brand="two"] [data-match-dates]').hidden);
  assert.equal(calls.at(-1)[1].startDate, undefined);
  assert.equal(w.location.hash, '#analytics/ga4/two');
  await go('[data-section="search"]');
  assert.equal(calls.at(-1)[1].brandId, 'two');
  assert.equal($('.report-brand[open]').dataset.reportBrand, 'two');
  assert.equal($('.report-brand[open] [name="query"]').value, '');
  const count = calls.length;
  $('.report-tabs [aria-current]').click();
  await settle();
  assert.equal(calls.length, count);
  assert.equal($('[data-page="goals"]').hash, '#analytics/goals/two');
  await go('[data-section="stores"]');
  assert.deepEqual(calls.at(-1), ['brandStoreApps', { brandId: 'two' }]);
  await go('[data-section="ga4"]');
  assert.equal(w.location.hash, '#analytics/ga4/two');
  assert.equal(calls.length, count + 1);
  $('[data-report-brand="one"] summary').click();
  await go('[data-section="search"]');
  assert.equal(calls.length, count + 1);
  assert.equal($('.report-brand[open] [name="query"]').value, 'idea');
  await go('[data-page="goals"]');
  $('[data-section="search"]').click();
  assert.equal(w.location.hash, '#analytics/goals/one');
  assert.equal(calls.length, count + 1);

  // Both "next" buttons replace their result area while the click bubbles.
  for (const page of ['search', 'ga4']) {
    await go(
      page === 'search' ? '[data-page="search"]' : '[data-section="ga4"]',
    );
    second.querySelector('summary').click();
    assert.equal(w.location.hash, '#analytics/' + page + '/two');
    const area = $(`[data-report-brand="one"] [data-area="${page}"]`);
    if (page === 'search') area.querySelector('.web-detail').open = true;
    area.querySelector('[data-next]').click();
    await settle();
    assert.equal(w.location.hash, '#analytics/' + page + '/one');
    assert.equal(calls.at(-1)[1].brandId, 'one');
    assert.equal($('[data-section="social"]').hash, '#analytics/social/one');
  }
});

test('X post counters are snapshots, including cached responses with a synthetic baseline', async (t) => {
  const { w, $, all } = await workspace(t, '#analytics/social/one', () => []);
  const target = $('[data-social-body]').parentElement;
  const snapshot = { date: '2026-12-22', total: '1500' };
  w.api = async () => [
    {
      label: 'IMPRESSION',
      data: [{ date: '2026-11-22', total: '0' }, snapshot],
    },
    {
      label: 'QUOTE',
      aggregation: 'postsInPeriod',
      data: [{ ...snapshot, total: '0' }],
    },
  ];
  w.socialPanel(target, {
    b: state.brands[0],
    channels: [{ id: 'profile', name: 'X', providerIdentifier: 'x' }],
  });
  await settle();
  assert.equal($('.social-chart'), null);
  const items = all('.social-report .metric-item');
  assert.equal(items.length, 2);
  assert.match(
    items[0].textContent,
    /Impressioni.*Post usciti · 22 nov.*22 dic 2026/,
  );
  assert.equal(
    items[0].querySelector('strong').textContent,
    Number(1500).toLocaleString('it-IT'),
  );
  assert.doesNotMatch(items[0].textContent, /22\/11\/2026/);
  assert.equal(items[1].querySelector('strong').textContent, '0');
});

test('LinkedIn ratios use percentages throughout profile and post reports, Pinterest uses counts', async (t) => {
  const { w, $, all } = await workspace(t, '#analytics/social/one', () => []);
  const target = $('[data-social-body]').parentElement;
  const metric = {
    label: 'Engagement',
    data: [
      { date: '2026-03-01', total: 0 },
      { date: '2026-03-02', total: 0.045 },
    ],
  };
  w.api = async () => [metric];
  w.socialPanel(target, {
    b: state.brands[0],
    channels: [
      { id: 'profile', name: 'Company', providerIdentifier: 'linkedin-page' },
    ],
  });
  await settle();
  assert.match($('.metric-item').textContent, /Tasso di interazione4,5%/);
  assert.match($('.social-chart').textContent, /4,5%/);
  assert.match(all('rect title').at(-1).textContent, /4,5%/);
  assert.deepEqual(
    all('.social-values b').map((b) => b.textContent),
    ['0%', '4,5%'],
  );
  assert.match(w.publicationMetric(metric, 'linkedin-page'), /4,5%/);
  assert.match(
    w.publicationMetric({ ...metric, unit: 'ratio' }),
    /Tasso di interazione/,
  );
  const pin = w.publicationMetric(
    { label: 'Engagement', data: [{ date: '2026-03-02', total: 45 }] },
    'pinterest',
  );
  assert.match(pin, /Interazioni.*45/);
  assert.doesNotMatch(pin, /%/);
});

test('switching reports after opening unassigned channels never sends their ID to Google', async (t) => {
  const { w, $, calls, go } = await workspace(
    t,
    '#analytics/social/one',
    (name) =>
      name === 'brandAnalyticsStatus' ? { state: 'disconnected' } : [],
  );
  $('[data-report-brand="unassigned"] summary').click();
  assert.equal(w.location.hash, '#analytics/social/unassigned');
  assert.equal($('[data-section="ga4"]').hash, '#analytics/ga4');
  await go('[data-section="ga4"]');
  assert.equal(calls.at(-1)[1].brandId, 'one');
  assert($('[data-report-brand="unassigned"]').hidden);
});

test('changing the period in a previously open panel focuses that brand before switching reports', async (t) => {
  const { w, $, go, calls } = await workspace(
    t,
    '#analytics/social/one',
    (name) =>
      name === 'brandAnalyticsStatus' ? { state: 'disconnected' } : [],
  );
  $('[data-report-brand="two"] summary').click();
  assert.equal(w.location.hash, '#analytics/social/two');
  $('[data-report-brand="one"] [data-switch="7"]').click();
  await settle();
  assert.equal(w.location.hash, '#analytics/social/one');
  await go('[data-section="ga4"]');
  assert.equal(calls.at(-1)[1].brandId, 'one');
  assert.equal($('.report-brand[open]').dataset.reportBrand, 'one');
});

test('Growth opens the exact social account clicked even with two accounts on the same platform', async (t) => {
  const channels = ['a', 'b'].map((id) => ({
    id,
    providerIdentifier: 'youtube',
    name: 'Studio ' + id,
  }));
  const { $, go, calls } = await workspace(
    t,
    '#analytics/overview/one',
    (name, args) => {
      if (name === 'brandStoreApps') return { apps: [] };
      if (name === 'brandWebsiteList' || name === 'brandAnalyticsStatus')
        return { state: 'disconnected' };
      if (args.view === 'recent') return { formats: [], publications: [] };
      return [];
    },
    false,
    { channels },
  );
  $('.growth-report [data-days-choice="7"]').click();
  await settle();
  const count = calls.length;
  await go('[data-channel-id="b"] a');
  assert.equal($('.social-channels [aria-pressed=true]').dataset.channel, '1');
  assert.deepEqual(
    calls.slice(count).map(([id, a]) => [id, a.view, a.brandId, a.days]),
    [
      ['b', 'recent', 'one', '7'],
      ['b', 'overview', 'one', '7'],
    ],
  );
});

test('Growth store cards open the clicked project with the same markets and shared end date', async (t) => {
  const sources = ['play', 'apple'].map((store, i) => ({
    store,
    sourceId: store,
    version: 3,
    state: 'ready',
    lastSuccess: '2026-03-16T12:00:00Z',
    completeThrough: i ? '2026-03-10' : '2026-03-09',
    filters: { groups: ['day'], markets: ['IT'] },
    timeZone: 'UTC',
  }));
  const { $, go, calls, w } = await workspace(
    t,
    '#analytics/overview/one',
    (name, args) => {
      if (name === 'brandStoreApps')
        return {
          apps: [
            { appId: 'first', name: 'A', sources: [], market: 'FR' },
            { appId: 'second', name: 'B', sources, market: 'IT' },
          ],
        };
      if (name === 'brandStoreReport')
        return {
          store: args.sourceId,
          dates: {
            current: { startDate: '2026-02-10', endDate: args.endDate },
          },
          applied: args,
          rows: [],
          totalRows: 28,
          metrics: [
            {
              key: args.sourceId === 'play' ? 'acquisitions' : 'firstDownloads',
              label: 'Downloads',
              current: args.market ? null : 0,
              previous: null,
              measured: [args.market ? 0 : 28, 0],
              delta: null,
              state: 'partial',
            },
          ],
        };
      if (name === 'brandWebsiteList' || name === 'brandAnalyticsStatus')
        return { state: 'disconnected' };
      return [];
    },
  );
  assert.match($('[data-source-box=stores]').textContent, /Tutti i mercati/);
  await go('[data-store-app="second"] a');
  assert.equal($('[data-app]').value, 'second');
  assert.equal($('[data-market]').value, '');
  const reports = calls.filter(([n]) => n === 'brandStoreReport');
  assert.equal(reports.length, 4);
  for (const [, args] of reports) {
    assert.equal(args.market, undefined);
    assert.equal(args.endDate, '2026-03-09');
    assert.equal(args.days, 28);
  }
  assert.equal($('.store-heading .badge').textContent, 'Dati disponibili');
  const market = $('[data-market]');
  market.value = 'IT';
  market.dispatchEvent(new w.Event('change'));
  await settle();
  assert.match(
    $('.store-heading .badge').textContent,
    /Nessun dato con questi filtri/,
  );
});

test('store overview uses one brand, the earlier complete date and separate native rates, retains filters and paginates locally', async (t) => {
  const { describe, buildReport, shift } = require('./store-data.cjs');
  const now = new Date('2026-03-16T18:00:00Z');
  const fixtures = new Map();
  const sources = ['apple', 'play'].map((store) => {
    const timeZone = store === 'apple' ? 'UTC' : 'America/Los_Angeles';
    const data = { days: {}, lastSuccess: now.toISOString() };
    for (let i = 0; i < 60; i++) {
      const d = shift(store === 'play' ? '2026-03-09' : '2026-03-13', -i);
      for (const type of store === 'apple'
        ? ['discovery', 'downloads']
        : ['country', 'traffic']) {
        (data.days[type] ??= {})[d] = {
          rows: [
            {
              market: 'IT',
              source: '<img src=x>',
              ...(type === 'discovery'
                ? { impressions: 150, views: 20 }
                : type === 'downloads'
                  ? { firstDownloads: 5, redownloads: 1 }
                  : { visitors: 100, acquisitions: 4 }),
            },
          ],
        };
      }
    }
    fixtures.set(store, data);
    return describe(
      {
        brandId: 'one',
        sourceId: store,
        store,
        timeZone,
        nativeId: store,
        version: 4,
      },
      data,
      now,
    );
  });
  const { w, $, all, calls, go } = await workspace(
    t,
    '#analytics/stores/one',
    (name, args) => {
      if (name === 'brandStoreApps')
        return {
          apps:
            args.brandId === 'one'
              ? [
                  {
                    appId: 'org.example',
                    name: 'Sample',
                    market: 'IT',
                    sources,
                  },
                ]
              : [],
        };
      if (name === 'brandStoreReport')
        return buildReport(
          sources.find((s) => s.store === args.sourceId),
          fixtures.get(args.sourceId),
          args,
        );
      return [];
    },
  );
  assert.equal(all('.store-report').length, 2);
  assert.equal($('.store-manage'), null);
  assert.match($('.store-list').textContent, /4%/);
  assert.equal($('[data-market]').closest('[hidden]'), null);
  assert.equal($('[data-market]').value, '');
  assert(
    calls
      .slice(1)
      .every(
        ([, a]) =>
          a.brandId === 'one' &&
          a.endDate === '2026-03-09' &&
          !a.market,
      ),
  );
  $('[data-store="play"]').click();
  assert.equal(all('[data-skeleton=store] .store-kpis > div').length, 3);
  assert($('[data-skeleton=store] .sk-table'));
  await settle();
  assert.equal($('[data-skeleton]'), null);
  assert($('[data-group] option[value="source"]'));
  $('[data-next]').click();
  await settle();
  assert.equal(calls.at(-1)[1].offset, 14);
  const market = $('[data-market]');
  market.value = 'IT';
  market.dispatchEvent(new w.Event('change', { bubbles: true }));
  await settle();
  assert.equal(calls.at(-1)[1].market, 'IT');
  assert.equal($('[data-group] option[value="source"]'), null);
  [...all('[data-period] button')]
    .find((b) => b.textContent === 'Vedi tutti i mercati')
    .click();
  await settle();
  assert.equal(market.value, '');
  assert(!calls.at(-1)[1].market);
  const group = $('[data-group]');
  group.value = 'source';
  group.dispatchEvent(new w.Event('change', { bubbles: true }));
  await settle();
  assert.match($('.store-scroll').textContent, /<img src=x>/);
  assert.equal($('.store-scroll img'), null);
  await go('[data-section="social"]');
  await go('[data-section="stores"]');
  assert.equal($('[data-group]').value, 'source');
  $('[data-report-brand="two"] summary').click();
  await new Promise((resolve) => w.setTimeout(resolve, 10));
  assert.equal(w.location.hash, '#analytics/stores/two');
  assert.match($('[data-report-brand="two"]').textContent, /Da collegare/);
});

test('administrators register a project, detach with its version and link a detached project', async (t) => {
  const projects = [];
  const { w, $, calls } = await workspace(
    t,
    '#analytics/stores/one',
    (name, args) => {
      if (name === 'brandStoreApps') return { apps: [] };
      if (name === 'brandStoreProjects')
        return { configured: { apple: true, play: true }, projects };
      if (name === 'brandStoreAssign') {
        projects[0] = {
          appId: 'example',
          project: args.project || projects[0].project,
          brandId: args.action === 'unlink' ? null : 'one',
          version: args.version + 1,
        };
        return projects[0];
      }
      throw Error(name);
    },
    true,
  );
  w.confirm = () => true;
  async function open() {
    $('.store-manage summary').click();
    await new Promise((resolve) => w.setTimeout(resolve, 12));
    assert($('[data-new-project]'));
  }
  await open();
  $('[data-new-project]').click();
  const fill = (key, value) =>
    ($('.store-editor [name="' + key + '"]').value = value);
  fill('name', 'Sample <i>');
  fill('appleId', '123456789');
  fill('playId', 'org.example.app');
  fill('requests', 'ongoing, history');
  $('.store-editor [type=submit]').click();
  await settle();
  const last = () =>
    calls.filter(([name]) => name === 'brandStoreAssign').at(-1)[1];
  assert.deepEqual(last(), {
    action: 'create',
    version: 0,
    brandId: 'one',
    confirm: true,
    project: {
      name: 'Sample <i>',
      appleId: '123456789',
      playId: 'org.example.app',
      appleRequests: ['ongoing', 'history'],
    },
  });
  projects[0].project.market = 'IT';
  await open();
  assert.equal($('.store-assignment i'), null);
  $('[data-edit]').click();
  fill('name', 'Renamed');
  $('.store-editor [type=submit]').click();
  await settle();
  assert.equal(last().action, 'edit');
  assert.equal(last().project.name, 'Renamed');
  assert.equal(last().project.market, 'IT');
  await open();
  $('[data-unlink]').click();
  await settle();
  assert.deepEqual(last(), {
    action: 'unlink',
    appId: 'example',
    version: 2,
    brandId: 'one',
    confirm: true,
  });
  await open();
  $('[data-link]').click();
  await settle();
  assert.deepEqual(last(), {
    action: 'link',
    appId: 'example',
    version: 3,
    brandId: 'one',
    confirm: true,
  });
});

test('store cards explain a partial prior period and sync supports non-JSON upstream failures', async (t) => {
  const source = {
    store: 'play',
    sourceId: 'one',
    version: 3,
    state: 'ready',
    lastSuccess: '2026-03-16T12:00:00Z',
    completeThrough: '2026-03-09',
    nativeId: 'org.example',
    timeZone: 'UTC',
    filters: { groups: ['day'], markets: ['IT'] },
  };
  const { w, $ } = await workspace(
    t,
    '#analytics/stores/one',
    (name) => {
      if (name === 'brandStoreApps')
        return { apps: [{ appId: 'one', name: 'Sample', sources: [source] }] };
      const range = { startDate: '2026-02-10', endDate: '2026-03-09' };
      return {
        ...source,
        applied: { days: 28, group: 'day' },
        dates: { current: range, previous: range },
        metrics: [
          {
            key: 'acquisitions',
            label: 'Acquisizioni',
            current: 100,
            delta: null,
            state: 'partial',
            measured: [28, 10],
          },
        ],
        rows: [],
        totalRows: 28,
        offset: 0,
        nextOffset: null,
      };
    },
    true,
  );
  $('[data-store="play"]').click();
  await settle();
  assert.match($('.store-kpis').textContent, /28\/28 giorni · prima 10\/28/);
  w.fetch = async () => ({
    ok: false,
    status: 504,
    json: () => {
      throw new SyntaxError('unexpected HTML');
    },
  });
  $('[data-sync]').click();
  await settle();
  assert.match($('[data-body]').textContent, /Aggiorna lo stato/);
});

test('agent keys use the server catalog, edit in place and never retain hidden global grants', async (t) => {
  const { catalog, presets } = require('./permissions.cjs');
  const key = {
    id: 'existing',
    name: 'Example',
    permissions: presets.admin.permissions,
    revision: 3,
    legacy: true,
    brandIds: null,
  };
  const { w, $, calls } = await workspace(
    t,
    '#agents/access',
    (name, body) => {
      if (name === 'existing') return { id: name, revision: body.revision + 1 };
      if (body.name) return { key: 'synthetic-only' };
      return { manage: true, keys: [key], catalog, presets };
    },
    true,
  );
  const modal = $('#dialog');
  modal.showModal = () => {
    modal.open = true;
  };
  modal.close = () => {
    modal.open = false;
    modal.dispatchEvent(new w.Event('close'));
  };
  const change = (el, value) => {
    el.value = value;
    el.dispatchEvent(new w.Event('change', { bubbles: true }));
  };
  $('#edit-existing').click();
  assert.equal($('#agent-preset').value, 'admin');
  $('input[name=all]').click();
  assert.equal($('select[name=storeSync]').value, '');
  assert.equal($('select[name=storeProjects]').disabled, true);
  assert.equal($('select[name=channels]').value, 'read');
  assert.equal($('#agent-preset').value, 'custom');
  change($('#agent-preset'), 'growth');
  $('input[value=one]').click();
  $('#key-form button[type=submit]').click();
  await settle();
  assert.deepEqual(calls.find(([name]) => name === 'existing')[1], {
    name: 'Example',
    brandIds: ['one'],
    permissions: presets.growth.permissions,
    revision: 3,
  });
  assert.equal($('#new-token'), null);
  $('#new-agent').click();
  assert.equal($('#agent-preset').value, 'reader');
  $('#key-form input[name=name]').value = 'Test';
  $('input[name=all]').click();
  change($('#agent-preset'), 'social');
  assert.equal($('select[name=publish]').value, '');
  change($('select[name=publish]'), 'write');
  assert.equal($('#agent-preset').value, 'custom');
  $('#key-form button[type=submit]').click();
  await settle();
  assert.deepEqual(calls.find(([, data]) => data.name === 'Test')[1], {
    name: 'Test',
    brandIds: null,
    permissions: { ...presets.social.permissions, publish: 'write' },
  });
  assert.equal($('#new-token').textContent, 'synthetic-only');
  modal.close();
  assert.ok(!w.document.body.textContent.includes('synthetic-only'));
});

test('Social keeps recent counters separate from closed days, even when a slower tab finishes', async (t) => {
  let finish;
  const { w, $, all, calls } = await workspace(
    t,
    '#analytics/social/one',
    (id, q) => {
      if (q.view === 'recent' && id === 'a')
        return new Promise((resolve) => {
          finish = resolve;
        });
      if (q.view === 'recent')
        return {
          formats: ['Short', 'Video'],
          metricWindow: 'sincePublication',
          publications: [
            {
              format: 'Short',
              title: 'Episode <script>',
              url: 'javascript:alert(1)',
              publishedAt: '2026-03-02T10:00Z',
              readAt: '2026-03-03T11:00Z',
              state: 'available',
              metrics: [
                { label: 'Views', title: 'Visualizzazioni', value: 42 },
              ],
              history: [
                {
                  hours: 24,
                  state: 'measured',
                  observedAt: '2026-03-03T10:07Z',
                  counters: { Views: 0 },
                },
                { hours: 168, state: 'pending' },
              ],
            },
          ],
        };
      return [{ label: 'Views', data: [{ date: '2026-03-01', total: 0 }] }];
    },
  );
  assert($('[data-recent] [data-skeleton=recent] .sk-post'));
  assert.equal($('[data-overview] [data-skeleton]'), null);
  $('[data-channel="1"]').click();
  await settle();
  finish({ publications: [], formats: [] });
  await settle();
  assert.equal($('.social-count strong').textContent, '42');
  assert.equal($('.social-post a'), null);
  assert.equal($('.social-post script'), null);
  assert.match($('[data-overview]').textContent, /01\/03\/2026/);
  $('.social-filters [data-switch="h24"]').click();
  assert.equal($('.social-count strong').textContent, '0');
  $('.social-filters [data-switch="h168"]').click();
  assert.match($('.social-post').textContent, /In attesa/);
  const filter = $('.social-filters select');
  filter.value = 'Short';
  filter.dispatchEvent(new w.Event('change'));
  assert.equal(calls.at(-1)[1].format, 'Short');
  assert.equal(all('.social-tools select').length, 0);
});

const productSite = {
  version: 3,
  state: 'connected',
  environment: 'production',
  timeZone: 'Europe/Rome',
  streamId: '11',
  host: 'www.example.org',
  propertyName: 'Example',
  realtimeWeb: true,
  appStreams: [
    {
      streamId: '12',
      streamName: 'Example iOS',
      appId: 'org.example.mobile',
      platform: 'ios',
    },
    {
      streamId: '13',
      streamName: 'Example Android',
      appId: 'org.example.mobile',
      platform: 'android',
    },
  ],
};
function sampleProduct(a) {
  const values = {
    activeUsers: 17,
    sessions: 30,
    newUsers: 5,
    totalUsers: 18,
    eventCount: 74,
  };
  const dates = {
    current: { startDate: '2026-03-01', endDate: '2026-03-03' },
    previous:
      a.compare === false
        ? null
        : { startDate: '2026-02-26', endDate: '2026-02-28' },
  };
  const days = [
    { keys: { date: '2026-03-01' }, values },
    { keys: { date: '2026-03-03' }, values: { ...values, activeUsers: 0 } },
  ];
  const streams = [{ platform: 'web' }, ...productSite.appStreams].filter(
    (s) => !a.platform || a.platform === 'all' || a.platform === s.platform,
  );
  return {
    ...productSite,
    selectedStreams: streams,
    filters: a,
    group: a.group,
    dates,
    coverage: { current: {}, previous: {} },
    fetchedAt: '2026-03-04T10:00:00Z',
    totals: { current: values, previous: dates.previous ? values : null },
    trend: { current: days, previous: [] },
    breakdown: streams.flatMap((s) =>
      days.map((r) => ({ ...r, keys: { ...r.keys, platform: s.platform } })),
    ),
    rows:
      a.group === 'features'
        ? ['session_start', 'test_action', '<img src=x>']
            .filter(
              (name) => a.eventKind !== 'actions' || name !== 'session_start',
            )
            .map((eventName) => ({
              keys: { eventName },
              current: { ...values, activeShare: 0.5 },
            }))
        : streams.map(({ platform }) => ({
            keys: { platform },
            current: values,
            previous: values,
          })),
  };
}
test('Usage keeps compatible filters by brand, ignores old responses and drills into feature days', async (t) => {
  let slow;
  const { w, $, go, calls } = await workspace(
    t,
    '#analytics/usage/one',
    (name, input) => {
      if (name === 'brandAnalyticsStatus') return productSite;
      if (input.days === 7)
        return new Promise((resolve) => {
          slow = () => resolve(sampleProduct(input));
        });
      return sampleProduct(input);
    },
  );
  const find = (sel) => $('[data-area="usage"] ' + sel);
  assert.equal(
    find('[data-platform=all]').getAttribute('aria-pressed'),
    'true',
  );
  assert(find('[data-advanced]').hidden);
  find('[data-days-choice="7"]').click();
  await settle();
  assert(find('[data-skeleton="usage"] .sk-plot'));
  assert.equal(find('[data-stat]'), null);
  assert.equal(find('[data-platform=ios]').disabled, false);
  find('[data-days-choice="90"]').click();
  await settle();
  find('[data-platform=ios]').click();
  await settle();
  slow();
  await settle();
  assert.equal(find('[data-skeleton]'), null);
  assert.equal(
    find('[data-platform=ios]').getAttribute('aria-pressed'),
    'true',
  );
  assert.equal(find('[data-mode-chart]'), null);
  find('[data-more]').click();
  find('[name=countryId]').value = 'IT';
  find('form').requestSubmit();
  await settle();
  find('[data-compare]').click();
  await settle();
  assert.equal(calls.at(-1)[1].compare, false);
  await go('[data-section=features]');
  const params = calls.at(-1)[1];
  assert.equal(params.platform, 'ios');
  assert.equal(params.countryId, 'IT');
  assert.equal(params.days, 90);
  assert(
    $('[data-area=features] [data-ranking]').textContent.includes(
      'test_action',
    ),
  );
  assert(
    !$('[data-area=features] [data-ranking]').textContent.includes(
      'session_start',
    ),
  );
  assert(!$('[data-ranking] img'));
  $('[data-event]').click();
  await settle();
  assert.equal(calls.at(-1)[1].eventName, 'test_action');
  assert($('[data-drill] svg'));
  await go('[data-section=usage]');
  const slider = find('.trend-hit');
  slider.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'End' }));
  assert.match(slider.getAttribute('aria-valuetext'), /03\/03\/2026.*0/);
  slider.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowLeft' }));
  assert.match(slider.getAttribute('aria-valuetext'), /02\/03\/2026.*—/);
  $('[data-report-brand=two] summary').click();
  await new Promise((r) => w.setTimeout(r, 15));
  await settle();
  assert.equal(calls.at(-1)[1].brandId, 'two');
  assert.equal(calls.at(-1)[1].days, 28);
  assert.equal(calls.at(-1)[1].countryId, undefined);
});
test('Growth keeps the other indicators readable if search fails, with no brand leakage', async (t) => {
  const { $, calls, go } = await workspace(
    t,
    '#analytics/overview/one',
    (name, input) => {
      if (name === 'brandWebsiteList')
        throw Error('Search temporarily offline');
      if (name === 'brandAnalyticsStatus') return productSite;
      if (name === 'brandStoreApps') return { apps: [] };
      if (name === 'brandAnalyticsReport') return sampleProduct(input);
      return { metrics: [] };
    },
  );
  await settle();
  assert.match($('[data-source-box=seo]').textContent, /offline/);
  assert.match($('[data-source-box=ga]').textContent, /Utenti attivi/);
  assert(calls.every(([, input]) => input.brandId === 'one'));
  assert.equal($('[data-mode=usage]').hash, '#analytics/usage/one');
  $('.growth-report [data-days-choice="90"]').click();
  await settle();
  await go('[data-source-box=ga] a[href="#analytics/usage/one"]');
  assert.equal(calls.at(-1)[1].days, 90);
  assert.equal(calls.at(-1)[1].group, 'usage');
  assert.equal(
    $('[data-area=usage] [data-days-choice="90"]').getAttribute('aria-pressed'),
    'true',
  );
});
test('Realtime has its own windows and no past-period filters', async (t) => {
  const { $, calls } = await workspace(
    t,
    '#analytics/realtime/one',
    (name, input) => {
      if (name === 'brandAnalyticsStatus') return productSite;
      return {
        ...productSite,
        minutes: input.minutes,
        totals: { activeUsers: 0 },
        trend: [],
        events: [],
        platforms: [],
        countries: [],
        coverage: { failed: ['country'] },
        fetchedAt: '2026-03-01T10:00:00Z',
      };
    },
  );
  assert.equal($('[data-compare]'), null);
  assert.equal(calls.at(-1)[1].minutes, 5);
  $('[data-min="30"]').click();
  await settle();
  assert.equal(calls.at(-1)[1].minutes, 30);
  assert.equal(calls.at(-1)[1].days, undefined);
  assert.match($('[data-output]').textContent, /paesi/);
  assert.equal($('[data-output] strong').textContent, '0');
});
test('Period, comparison and active windows stay on demand without changing the selected metric', async (t) => {
  const { w, $, all, calls } = await workspace(
    t,
    '#analytics/usage/one',
    (name, a) => {
      if (name === 'brandAnalyticsStatus') return productSite;
      return {
        ...sampleProduct(a),
        activeWindows: {
          endDate: '2026-03-03',
          active1DayUsers: 0,
          active7DayUsers: 9,
          active28DayUsers: null,
        },
      };
    },
  );
  const picker = $('.range-picker');
  const trigger = picker.querySelector('summary');
  const escape = () =>
    w.document.dispatchEvent(
      new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
  assert.deepEqual(
    all('[data-days-choice]').map((x) => Number(x.dataset.daysChoice)),
    [7, 28, 90],
  );
  assert.equal(picker.open, false);
  assert.equal($('[data-compare]').closest('.range-picker'), picker);
  assert.match($('[data-date-label]').textContent, /mar 2026/);
  assert.equal($('.report-breakdown').open, false);
  assert.equal($('.report-info').open, false);
  const loads = calls.length;
  const stat = $('[data-stat=activeUsers]');
  const card = stat.parentElement;
  const button = card.querySelector('.info-trigger');
  const tip = card.querySelector('[role=tooltip]');
  assert.equal(button.getAttribute('aria-describedby'), tip.id);
  assert(tip.hidden);
  assert(!stat.contains(button));
  assert.equal(stat.querySelector('small').textContent, '0%');
  assert(!stat.textContent.includes('Attivi al'));
  assert.deepEqual(
    all('.active-windows b').map((el) => el.textContent),
    ['0', '9', '—'],
  );
  assert.match(tip.textContent, /Attivi al 03\/03\/2026/);
  assert.match(tip.textContent, /26\/02\/2026/);
  $('[data-stat=sessions]').click();
  button.dispatchEvent(new w.MouseEvent('pointerover', { bubbles: true }));
  assert(!tip.hidden);
  escape();
  assert(tip.hidden);
  button.focus();
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  escape();
  assert(tip.hidden);
  button.click();
  assert(!tip.hidden);
  button.click();
  assert(tip.hidden);
  button.click();
  w.document.body.dispatchEvent(
    new w.MouseEvent('pointerdown', { bubbles: true }),
  );
  assert(tip.hidden);
  assert.equal($('[data-stat=sessions]').getAttribute('aria-pressed'), 'true');
  assert.equal(calls.length, loads);
  trigger.click();
  assert(picker.open);
  $('[data-custom]').click();
  assert(!$('[data-dates]').hidden);
  escape();
  assert(!picker.open);
  assert.equal(w.document.activeElement, trigger);
  trigger.click();
  $('[data-compare]').click();
  await settle();
  assert.equal(picker.open, false);
  assert.equal(calls.at(-1)[1].compare, false);
  assert.equal($('[data-stat=activeUsers] small'), null);
  assert($('.active-windows'));
});
test('Opening an action definition preserves the list and avoids fetching a drilldown', async (t) => {
  const { $, calls } = await workspace(
    t,
    '#analytics/features/one',
    (name, a) =>
      name === 'brandAnalyticsStatus' ? productSite : sampleProduct(a),
  );
  const callsBefore = calls.length;
  const b = $('[data-ranking] .info-trigger');
  b.click();
  const tip = $('[data-ranking] [role=tooltip]');
  assert(!tip.hidden);
  assert.match(tip.textContent, /test_action/);
  assert(!$('.product-table img'));
  assert.equal($('[data-drill]').childElementCount, 0);
  assert.equal(calls.length, callsBefore);
});

test('Analytics placeholders cover connection checks, shapes, retry and real results', async (t) => {
  let check, finish;
  const { $, all } = await workspace(
    t,
    '#analytics/usage/one',
    (name, params) => {
      if (name === 'brandAnalyticsStatus')
        return new Promise((resolve) => {
          check = () => resolve(productSite);
        });
      return new Promise((resolve, reject) => {
        finish = (ok) =>
          ok
            ? resolve(sampleProduct(params))
            : reject(Error('Temporarily offline'));
      });
    },
  );
  assert($('[data-skeleton="usage"] .sk-tools'));
  assert.match($('.sk-status').textContent, /Caricamento utenti attivi/);
  assert.equal(all('[data-skeleton] .sk-card').length, 4);
  assert($('[data-skeleton] [aria-busy=true] [aria-hidden=true] .sk-plot'));
  assert.equal(
    $('[data-skeleton] :is(button,input,select,strong,a,table)'),
    null,
  );
  check();
  await settle();
  assert.equal($('[data-skeleton] .sk-tools'), null);
  assert($('[data-skeleton] [role="status"]'));
  finish(false);
  await settle();
  assert.equal($('[data-skeleton]'), null);
  assert.match($('.problem').textContent, /offline/);
  $('.problem button').click();
  assert($('[data-skeleton]'));
  await settle();
  check();
  await settle();
  finish(true);
  await settle();
  assert.equal($('[aria-busy=true]'), null);
  assert.equal($('[data-stat=activeUsers] strong').textContent, '17');
});

test('Slow sources and failed secondary requests do not block other Growth cards', async (t) => {
  let finish,
    retry = false;
  const { $, all, calls } = await workspace(
    t,
    '#analytics/overview/one',
    (name, params) => {
      if (name === 'brandWebsiteList')
        return { state: 'connected', version: 4 };
      if (name === 'brandSearchAnalytics')
        return new Promise((_, reject) => {
          finish = reject;
        });
      if (name === 'brandAnalyticsStatus') return productSite;
      if (name === 'brandAnalyticsReport') {
        if (params.group === 'features' && !retry)
          throw Error('Events offline');
        return sampleProduct(params);
      }
      if (name === 'brandStoreApps') return { apps: [] };
      return { metrics: [] };
    },
  );
  await settle();
  assert.equal(all('[data-source-box=seo] .sk-card').length, 2);
  assert.equal(all('[data-source-box=ga] .stat-tile').length, 3);
  assert.match($('[data-source-box=ga]').textContent, /Utenti attivi/);
  assert.match($('[data-source-box=stores]').textContent, /Nessuna app/);
  retry = true;
  const old = calls.length;
  $('[data-feature-card] .problem button').click();
  await settle();
  assert.equal(calls.length, old + 1);
  assert.equal(calls.at(-1)[1].group, 'features');
  assert.equal(all('[data-source-box=ga] .stat-tile').length, 4);
  finish(Error('Search offline'));
  await settle();
  assert.equal($('[data-skeleton]'), null);
  assert.match($('[data-source-box=seo]').textContent, /Search offline/);
});

test('Realtime keeps a measured zero and timestamp on failed refresh but clears them on a new scope', async (t) => {
  let next;
  const { $ } = await workspace(
    t,
    '#analytics/realtime/one',
    (name, params) => {
      if (name === 'brandAnalyticsStatus') return productSite;
      if (next) return next;
      return {
        ...productSite,
        minutes: params.minutes,
        totals: { activeUsers: 0, eventCount: null },
        platforms: [],
        events: [],
        countries: [],
        trend: [],
        coverage: { failed: [] },
        fetchedAt: '2026-03-01T10:00:00Z',
      };
    },
  );
  const stamp = $('.live-status span').textContent;
  let fail;
  next = new Promise((_, reject) => {
    fail = reject;
  });
  $('[data-refresh]').click();
  assert.match($('.report-refresh').textContent, /Aggiornamento in corso/);
  assert.equal($('[data-skeleton]'), null);
  assert.equal($('[data-main] strong').textContent, '0');
  fail(Error('Temporary error'));
  await settle();
  assert.equal($('.live-status span').textContent, stamp);
  assert.equal($('[data-refresh]').textContent, 'Riprova');
  assert.equal($('[data-main] strong').textContent, '0');
  assert.match($('[data-main]').textContent, /—/);
  next = null;
  $('[data-refresh]').click();
  await settle();
  assert.equal($('.report-refresh'), null);
  let stop;
  next = new Promise((_, reject) => {
    stop = reject;
  });
  $('[data-min="30"]').click();
  assert($('[data-skeleton=realtime]'));
  assert.equal($('[data-main] strong'), null);
  stop(Error('Unavailable'));
  await settle();
  assert.equal($('[data-skeleton]'), null);
  assert($('.problem'));
});

test('A stalled read is aborted and offers a retry without timing out writes', async (t) => {
  const { w, $ } = await workspace(t, '#analytics/usage/one', (name, params) =>
    name === 'brandAnalyticsStatus' ? productSite : sampleProduct(params),
  );
  const later = w.setTimeout;
  let expire,
    aborted = false;
  w.setTimeout = (fn, ms, ...args) =>
    ms === 90000 ? ((expire = fn), 0) : later(fn, ms, ...args);
  const api = w.api;
  w.api = (_, { signal }) =>
    new Promise((_, reject) =>
      signal.addEventListener('abort', () => {
        aborted = true;
        reject(Error('Aborted'));
      }),
    );
  $('[data-platform=android]').click();
  assert($('[data-skeleton=usage]'));
  expire();
  await settle();
  assert(aborted);
  w.api = (_, { signal }) => {
    assert.equal(signal, undefined);
    return {};
  };
  await w.webCall('brandAnalyticsConnect', {});
  await w.storeCall('brandStoreSync', {});
  assert.match($('.problem').textContent, /non ha risposto in tempo/);
  w.api = api;
  w.setTimeout = later;
  $('.problem button').click();
  await settle();
  assert.equal($('[data-skeleton]'), null);
  assert($('[data-stat=activeUsers]'));
});

const episodePlan = {
  series: [
    { id: 'series', version: 1, data: { name: 'Brina', brandId: 'one' } },
  ],
  contents: [
    {
      id: 'episode-one',
      version: 4,
      data: {
        brandId: 'one',
        title: 'Episodio 12 · Neve <b>',
        seriesId: 'series',
        approved: true,
        position: 1,
      },
    },
    {
      id: 'episode-two',
      version: 2,
      data: {
        brandId: 'one',
        title: 'Episodio 12 · Neve <b>',
        seriesId: 'series',
        position: 2,
      },
    },
  ],
  editions: [
    ['reel', 'episode-one', 'a', 'tiktok-business', 'Video'],
    ['short', 'episode-one', 'b', 'youtube', 'Short'],
    ['short-two', 'episode-two', 'b', 'youtube', 'Short'],
  ].map(([id, episodeId, channelId, provider, format]) => ({
    id,
    version: 2,
    data: {
      brandId: 'one',
      episodeId,
      channelId,
      provider,
      format,
      account: 'Account ' + channelId,
      mediaIds: ['clip'],
    },
  })),
  linkedPosts: [
    {
      brandId: 'one',
      episodeId: 'episode-one',
      editionId: 'short',
      channelId: 'b',
      postId: 'live',
      state: 'PUBLISHED',
      version: 2,
      publishDate: '2026-03-08T10:00:00Z',
    },
  ],
};
const episodeRow = (postId, extra) => ({
  postId,
  provider: 'youtube',
  account: 'B',
  format: 'Short',
  publishedAt: '2026-03-08T10:00:00Z',
  occurrence: 1,
  occurrences: 1,
  metricWindow: 'sincePublication',
  observedAt: '2026-03-09T10:10:00Z',
  ...extra,
});
const count = (original, title, value) => ({ original, title, value });
const episodeReport = (publications, extra) => ({
  window: '24h',
  readAt: '2026-03-08T20:00:00Z',
  nextPage: null,
  total: publications.length,
  comparable: [],
  unpublished: [],
  publications,
  ...extra,
});

test('episode results open on saved 24h samples and keep zero, missing and foreign measures apart', async (t) => {
  const { $, all, calls } = await workspace(
    t,
    '#contents/episode/episode-one/publications',
    () =>
      episodeReport(
        [
          episodeRow('zero', {
            state: 'measured',
            views: count('Views', 'Visualizzazioni', 0),
            likes: null,
            metrics: [],
          }),
          episodeRow('wait', { state: 'pending' }),
          episodeRow('other', {
            state: 'measured',
            views: null,
            likes: null,
            metrics: [
              count('Impressions', 'Impressioni', 900),
              count('Reactions', 'Reazioni', 12),
            ],
          }),
          episodeRow('top', {
            state: 'measured',
            views: count('Views', 'Visualizzazioni', 1280),
            likes: count('Likes', 'Mi piace', 72),
            metrics: [],
            occurrence: 2,
            occurrences: 2,
            republication: true,
          }),
        ],
        {
          unpublished: [
            {
              state: 'notPublished',
              provider: 'tiktok-business',
              format: 'Video',
            },
          ],
          comparable: [
            {
              provider: 'youtube',
              format: 'Short',
              metric: 'views',
              title: 'Visualizzazioni',
              count: 3,
              median: 640,
            },
          ],
        },
      ),
    false,
    episodePlan,
  );
  assert.deepEqual(calls, [
    [
      'results',
      {
        brandId: 'one',
        episodeVersion: '4',
        window: '24h',
        page: '1',
      },
    ],
  ]);
  const rows = all('.plan-results-table tbody tr');
  const cells = (i) =>
    [...rows[i].querySelectorAll('td')].map((c) => c.textContent);
  assert.match(rows[0].textContent, /Ripubblicazione · uscita 2 di 2/);
  assert.deepEqual(cells(0), [Number(1280).toLocaleString('it-IT'), '72']);
  assert.deepEqual(cells(1), ['0', '—']);
  // The device clock is far from March. The age follows the server's reading.
  assert.deepEqual(cells(2), ['In attesa · uscito da 10 ore']);
  assert.deepEqual(cells(3), ['—', '—']);
  assert.match(
    rows[3].querySelector('th').textContent,
    /Impressioni 900 · Reazioni 12/,
  );
  assert.deepEqual(cells(4), ['Non pubblicato']);
  assert.match(
    $('.social-values').textContent,
    /Short · Visualizzazioni · 3 pubblicazioni 640/,
  );
  // Stacked cells keep their label and the table roles on narrow screens.
  const table = $('.plan-results-table');
  assert.equal(table.getAttribute('role'), 'table');
  assert.deepEqual(
    [...table.querySelectorAll('[role="columnheader"]')].map(
      (c) => c.textContent,
    ),
    ['Pubblicazione', 'Visualizzazioni', 'Mi piace'],
  );
  for (const row of rows) {
    assert.equal(row.getAttribute('role'), 'row');
    assert(row.querySelector('th[scope="row"][role="rowheader"]'));
    const values = [...row.querySelectorAll('td[role="cell"]')];
    assert.deepEqual(
      values.map((c) => c.dataset.label || c.colSpan),
      values.length === 1 ? [2] : ['Visualizzazioni', 'Mi piace'],
    );
  }
  assert($('.plan-event [data-plan]'), 'history keeps its actions');
});

test('episode results discard a late window and offer to reload a stale episode', async (t) => {
  let slow;
  const { w, $, calls } = await workspace(
    t,
    '#contents/episode/episode-one/publications',
    (_, { window }) => {
      const report = episodeReport([
        episodeRow('p', {
          state: 'measured',
          views: count('Views', 'Visualizzazioni', window === '7d' ? 7 : 24),
          likes: null,
          metrics: [],
        }),
      ]);
      return window === '7d'
        ? new Promise((resolve) => (slow = () => resolve(report)))
        : report;
    },
    false,
    episodePlan,
  );
  const tab = (key) => $(`#episode-results [data-switch="${key}"]`);
  tab('7d').click();
  await settle();
  tab('24h').click();
  await settle();
  slow();
  await settle();
  assert.equal($('.plan-results-table td').textContent, '24');
  assert.equal(tab('24h').getAttribute('aria-pressed'), 'true');
  const answer = w.fetch;
  w.fetch = async (path, opts) =>
    path.includes('/results')
      ? {
          ok: false,
          status: 409,
          json: () => ({ error: 'Episodio cambiato.' }),
        }
      : answer(path, opts);
  tab('now').click();
  await settle();
  assert.match($('#episode-results .problem').textContent, /Episodio cambiato/);
  w.fetch = answer;
  $('#episode-results .problem button').click();
  await settle();
  await settle();
  assert.equal(calls.at(-1)[1].window, 'now');
  assert($('.plan-results-table'));
});

test('episode results start from current values until a first reading is saved', async (t) => {
  const { $, calls } = await workspace(
    t,
    '#contents/episode/episode-one/publications',
    (_, { window }) =>
      episodeReport([
        episodeRow(
          'p',
          window === 'now'
            ? {
                state: 'measured',
                views: count('Views', 'Visualizzazioni', 31),
                likes: null,
                metrics: [],
              }
            : { state: 'pending' },
        ),
      ]),
    false,
    episodePlan,
  );
  await settle();
  const tab = (key) => $(`#episode-results [data-switch="${key}"]`);
  const windows = () => calls.map(([, input]) => input.window);
  assert.deepEqual(windows(), ['24h', 'now']);
  assert.equal(tab('now').getAttribute('aria-pressed'), 'true');
  assert.equal($('.plan-results-table td').textContent, '31');
  tab('24h').click();
  await settle();
  assert.deepEqual(windows(), ['24h', 'now', '24h']);
  assert.equal(tab('24h').getAttribute('aria-pressed'), 'true');
  assert.match($('.plan-results-table td').textContent, /In attesa/);
});

test('episode lists lead with title, date and written status. The stable number stays in the details', async (t) => {
  const { $, all } = await workspace(
    t,
    '#contents/episodes',
    () => [],
    false,
    episodePlan,
  );
  const [first, second] = all('.plan-line');
  assert.match(
    first.querySelector('.plan-grow').textContent.trim(),
    /^Episodio 12 · Neve <b>\s+Ultima uscita 8 mar 2026/,
  );
  assert.equal(first.querySelector('.plan-state').textContent, 'Pubblicato');
  assert.match(second.textContent, /Nessuna uscita in calendario/);
  assert.equal(second.querySelector('.plan-state').textContent, 'Bozza');
  assert.match(
    $('.plan-dots a').getAttribute('aria-label'),
    /^Episodio 12 · Neve <b> · Pubblicato · Ultima uscita/,
  );
  const detail = await workspace(
    t,
    '#contents/episode/episode-two/idea',
    () => [],
    false,
    episodePlan,
  );
  assert.equal(
    detail.$('.plan-head').firstElementChild.textContent,
    'Episodio 12 · Neve <b>',
  );
  assert.match(
    detail.$('.plan-head details').textContent,
    /Numero stabile nella rubrica · 2.*episode-two/,
  );
});

test('Media groups links by episode ID, isolates Elimina and loads one private video frame', async (t) => {
  const file = {
    id: 'clip',
    originalName: 'clip.mp4',
    path: '/uploads/clip.mp4',
    brandId: 'one',
    version: 1,
  };
  const { w, $, all } = await workspace(
    t,
    '#media',
    () => ({ results: [file], pages: 1 }),
    false,
    episodePlan,
  );
  await settle();
  const groups = all('.file-episode');
  assert.equal(groups.length, 2, 'same title, two episodes');
  assert.deepEqual(
    groups.map((g) => g.querySelectorAll('.inline a').length),
    [2, 1],
  );
  assert.match(
    groups[0].querySelectorAll('.inline a')[1].getAttribute('aria-label'),
    /^YouTube · Short · Account b · Episodio 12/,
  );
  assert(
    [...groups[1].querySelectorAll('a')].every((a) =>
      a.hash.includes('/episode/episode-two/'),
    ),
  );
  const menu = $('.file-menu');
  assert.equal(menu.open, false);
  assert(menu.contains($('[data-delete-file]')));
  assert(!menu.contains($('[data-unassign-file]')));
  assert.match(
    menu.querySelector('summary').getAttribute('aria-label'),
    /clip\.mp4/,
  );
  menu.open = true;
  w.document.body.click();
  assert.equal(menu.open, false);
  const video = $('.file-card video');
  assert.equal(video.preload, 'metadata');
  assert.equal(video.autoplay, false);
  assert.equal(video.src, 'https://hub.example.org/uploads/clip.mp4#t=0.1');
  video.dispatchEvent(new w.Event('error'));
  assert.match($('.no-frame').textContent, /Anteprima non disponibile/);
  assert.equal(
    $('.no-frame').getAttribute('href'),
    'https://hub.example.org/uploads/clip.mp4',
  );
});

test('video frames wait until the card is visible and prefer the saved thumbnail', async (t) => {
  const { w } = await workspace(
    t,
    '#media',
    () => ({ results: [], pages: 1 }),
    false,
    { editions: [] },
  );
  let notify;
  w.IntersectionObserver = class {
    constructor(fn) {
      notify = fn;
    }
    observe() {}
    unobserve() {}
  };
  const images = [];
  w.Image = class {
    constructor() {
      images.push(this);
    }
  };
  const box = w.document.createElement('div');
  box.innerHTML = ['/thumb.jpg', '/broken.jpg']
    .map((thumbnail, i) =>
      w.fileCard({ id: String(i), path: '/v.mp4', thumbnail }),
    )
    .join('');
  w.loadFrames(box);
  const [first, second] = box.querySelectorAll('video');
  assert.equal(first.getAttribute('src'), null);
  assert.equal(first.preload, 'none');
  notify([{ isIntersecting: false, target: first }]);
  assert.equal(images.length, 0);
  notify([first, second].map((target) => ({ isIntersecting: true, target })));
  images[0].onload();
  assert.equal(first.poster, 'https://hub.example.org/thumb.jpg');
  assert.equal(first.preload, 'none');
  images[1].onerror();
  assert.equal(second.getAttribute('poster'), null);
  assert.equal(second.preload, 'metadata');
});

test('Features keeps the open event across platforms, explains a gap and never mixes brands', async (t) => {
  let slow;
  const { $, all, calls } = await workspace(
    t,
    '#analytics/features/one',
    (name, input) => {
      if (name === 'brandAnalyticsStatus') return productSite;
      const report = sampleProduct(input);
      if (input.eventName && input.platform === 'android')
        return {
          ...report,
          totals: { current: null, previous: null },
          rows: [],
        };
      if (input.eventName && input.platform === 'web')
        return new Promise((resolve) => (slow = () => resolve(report)));
      if (input.eventName && input.platform === 'all')
        report.rows = report.rows.filter((r) => r.keys.platform !== 'web');
      return report;
    },
  );
  const find = (sel) =>
    $('[data-report-brand=one] [data-area=features] ' + sel);
  find('[data-event]').click();
  await settle();
  assert.match(
    find('[data-drill]').textContent,
    /Nessuna misurazione dell’evento su Web/,
  );
  assert.match(
    find('[data-drill]').textContent,
    /Utenti distinti.*Eventi.*Quota sugli attivi/s,
  );
  find('[data-platform=android]').click();
  await settle();
  await settle();
  assert.equal(calls.at(-1)[1].eventName, 'test_action');
  assert.equal(calls.at(-1)[1].platform, 'android');
  assert.match(
    find('[data-drill]').textContent,
    /Nessuna misurazione di «test action» su Android.*Non equivale a zero/,
  );
  assert.equal(find('[data-drill] .metric-item'), null);
  find('[data-platform=web]').click();
  await settle();
  find('[data-platform=ios]').click();
  await settle();
  await settle();
  slow();
  await settle();
  assert.equal(calls.at(-1)[1].platform, 'ios');
  assert.doesNotMatch(
    find('[data-drill]').textContent,
    /Dati per piattaforma.*Web/s,
  );
  assert.equal(find('[data-event]').getAttribute('aria-pressed'), 'true');
  const before = calls.length;
  $('[data-report-brand=two] summary').click();
  await new Promise((r) => setTimeout(r, 15));
  await settle();
  assert(
    calls.slice(before).every(([, q]) => q.brandId === 'two' && !q.eventName),
  );
  find('[data-close-event]').click();
  assert.equal(find('[data-drill]').textContent, '');
  find('[data-platform=all]').click();
  await settle();
  await settle();
  assert.equal(calls.at(-1)[1].eventName, undefined);
});

test('Social shows the covered dates beside each value and explains the source in the info', async (t) => {
  const { $, all } = await workspace(t, '#analytics/social/one', (_, q) =>
    q.view === 'recent'
      ? {
          formats: ['Video'],
          metricWindow: 'sincePublication',
          publications: [
            {
              postId: 'p',
              format: 'Video',
              publishedAt: '2026-03-08T10:00:00Z',
              readAt: '2026-03-08T12:00:00Z',
              state: 'available',
              metrics: [],
              history: [{ hours: 24, state: 'pending' }],
            },
          ],
        }
      : [
          {
            label: 'Views',
            observedAt: '2026-03-08T09:00:00Z',
            data: [
              { date: '2026-03-01', total: 400 },
              { date: '2026-03-07', total: 420 },
            ],
          },
        ],
  );
  const tile = $('[data-group=visibility] .stat-tile');
  assert.match(
    tile.querySelector('.metric-item small').textContent,
    /^01.07 mar 2026 · 2 giorni su 30$/,
  );
  const info = tile.querySelector('.info-trigger');
  assert.equal(info.closest('.metric-item'), null);
  assert.match(
    tile.querySelector('.info-pop').textContent,
    /Somma dei valori giornalieri.*Letto il/s,
  );
  assert.match(
    $('.social-recent .social-note').textContent,
    /Dall’uscita a oggi · dato cumulativo/,
  );
  all('.social-recent [data-switch]')
    .find((b) => b.dataset.switch === 'h24')
    .click();
  assert.match(
    $('.social-recent .social-note').textContent,
    /Rilevazione a 24 ore dall’uscita/,
  );
});

test('the calendar offers a channel only for one selected brand without channels', async (t) => {
  const fixtures = {
    brands: [
      ...state.brands,
      { id: 'new', version: 1, data: { name: 'Nuovo', channelIds: [] } },
    ],
  };
  const open = async (admin) => {
    const app = await workspace(
      t,
      '#calendar',
      () => ({ results: [], more: false }),
      admin,
      fixtures,
    );
    return {
      ...app,
      async select(ids) {
        app.w.setSelection(ids);
        app.w.render();
        await settle();
      },
    };
  };
  const { $, select } = await open(true);
  assert($('#open-editor'), 'all brands');
  assert.equal($('#connect-channel'), null);
  await select(['one', 'new']);
  assert($('#open-editor'));
  await select(['one']);
  assert($('#open-editor'));
  await select(['new']);
  assert.equal($('#open-editor'), null);
  const modal = $('#dialog');
  modal.showModal = () => modal.setAttribute('open', '');
  $('#connect-channel').click();
  await settle();
  assert($('#dialog a[href="/connect"]'));
  $('#associate-existing').click();
  await settle();
  assert.match($('#dialog').textContent, /Associazioni di Nuovo/);
  const limited = await open(false);
  await limited.select(['new']);
  assert.equal(limited.$('#connect-channel'), null);
  assert.equal(limited.$('#open-editor'), null);
  assert.match(limited.$('#posts').textContent, /chi amministra il workspace/);
});

function historyMove(w, direction = 'back') {
  const changed = new Promise((resolve) =>
    w.addEventListener('hashchange', resolve, { once: true }),
  );
  w.history[direction]();
  return changed.then(settle);
}
function dialogStub($) {
  const modal = $('#dialog');
  modal.showModal = () => modal.setAttribute('open', '');
  modal.close = () => modal.removeAttribute('open');
  return modal;
}
const editorialFixtures = {
  series: [{ id: 'series', data: { name: 'Rubrica', brandId: 'one' } }],
  contents: [
    {
      id: 'episode',
      version: 1,
      data: { brandId: 'one', title: 'Primo episodio', seriesId: 'series' },
    },
  ],
  editions: [
    {
      id: 'story',
      data: {
        brandId: 'one',
        episodeId: 'episode',
        channelId: 'a',
        format: 'Storia',
        mediaIds: ['image'],
      },
    },
    {
      id: 'short',
      data: {
        brandId: 'one',
        episodeId: 'episode',
        channelId: 'b',
        format: 'Short',
        mediaIds: ['gone'],
      },
    },
  ],
};

test('Safari Back asks before it drops brand edits and restores the page when they are kept', async (t) => {
  const { w, $, go } = await workspace(
    t,
    '#brands',
    () => ({ state: 'disconnected' }),
    false,
    { assets: [] },
  );
  await go('a[href="#one/overview"]');
  $('#identity-form [name=tagline]').value = 'Da non perdere';
  $('#identity-form').oninput();
  const asked = [];
  let answer = false;
  w.confirm = (text) => asked.push(text) && answer;
  await historyMove(w);
  assert.equal(asked.length, 1);
  assert.equal(w.location.hash, '#one/overview');
  assert.equal($('#identity-form [name=tagline]').value, 'Da non perdere');
  answer = true;
  await historyMove(w);
  assert.equal(asked.length, 2);
  assert.equal(w.location.hash, '#brands');
  assert.equal($('#identity-form'), null);
});

test('closing a dialog asks only after typing, with Escape, the button and Forward', async (t) => {
  const { w, $, all, go } = await workspace(
    t,
    '#contents/series/series',
    () => ({ results: [] }),
    false,
    editorialFixtures,
  );
  const modal = dialogStub($);
  const asked = [];
  let answer = false;
  w.confirm = (text) => asked.push(text) && answer;
  const escape = () => {
    modal.dispatchEvent(
      new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    return !modal.open;
  };
  const open = async () => {
    all('button')
      .find((el) => el.textContent.trim() === 'Nuovo episodio')
      .click();
    await settle();
  };
  await open();
  assert.equal(escape(), true, 'untouched');
  assert.equal(asked.length, 0);
  await open();
  const type = () => {
    $('#episode-form [name=body]').value = 'Idea lunga';
    $('#episode-form [name=body]').dispatchEvent(
      new w.Event('input', { bubbles: true }),
    );
  };
  type();
  assert.equal(escape(), false);
  $('#close-dialog').click();
  await settle();
  assert.equal(asked.length, 2);
  assert(modal.open);
  answer = true;
  $('#close-dialog').click();
  await settle();
  assert.equal(modal.open, false);
  await open();
  assert.equal(escape(), true, 'a new dialog starts clean');
  await go('a[href="#contents/series"]');
  await historyMove(w);
  await open();
  type();
  answer = false;
  await historyMove(w, 'forward');
  assert.equal(w.location.hash, '#contents/series/series');
  assert.equal($('#episode-form [name=body]').value, 'Idea lunga');
});

test('the calendar reopens its dates from the history entry and follows today without a chosen date', async (t) => {
  const { w, $, all } = await workspace(
    t,
    '?month=2024-02&selected=28#calendar',
    () => ({ results: [], more: false }),
  );
  assert.deepEqual(
    { ...w.history.state.calendar },
    { mode: 'month', selected: 28, date: '2024-02-01' },
  );
  // A reload of the same entry starts from the default values.
  w.eval("calendarMode = 'week'; calendarAnchor = new Date(); selectedDay = null; render()");
  assert.equal(all('[data-day]').length, 29);
  assert.equal($('[data-day="28"]').getAttribute('aria-pressed'), 'true');
  $('#today').click();
  assert.equal(w.history.state.calendar.date, null);
  await settle();
});

test('calendar groups the outings of an episode by day with their own time, format and status', async (t) => {
  const at = (hour) => {
    const d = new Date();
    d.setHours(hour, 0, 0, 0);
    return d.toISOString();
  };
  const post = (id, integrationId, hour, state, content = '') => ({
    id,
    integrationId,
    publishDate: at(hour),
    state,
    content,
  });
  const { w, $, all, calls } = await workspace(
    t,
    '#calendar',
    (name, input) => {
      if (name === 'mediaSelection') {
        if (input.mediaIds.includes('gone'))
          throw Error('Un media non è più disponibile.');
        return [{ id: 'image', path: '/story.png', originalName: 'story.png' }];
      }
      return {
        results: [
          post('p1', 'a', 8, 'PUBLISHED'),
          post('p2', 'b', 12, 'QUEUE', '<p>Testo short</p>'),
          post('p3', 'b', 13, 'QUEUE', '<p>Fuori rubrica</p>'),
        ],
        more: false,
      };
    },
    false,
    {
      ...editorialFixtures,
      linkedPosts: [
        { postId: 'p1', brandId: 'one', episodeId: 'episode', editionId: 'story' },
        { postId: 'p2', brandId: 'one', episodeId: 'episode', editionId: 'short' },
      ],
    },
  );
  await settle();
  assert.deepEqual(
    all('#posts .entry h3').map((el) => el.textContent),
    ['Primo episodio', 'Fuori rubrica'],
  );
  const card = $('#posts .agenda-row');
  assert.match(card.querySelector('time').textContent, /^oggi \d.*08:00–12:00/);
  assert.equal($('.today span').textContent, 'oggi');
  for (const [n, name] of [[-1, 'ieri'], [1, 'domani']]) {
    const d = new Date();
    d.setDate(d.getDate() + n);
    const near = { ...post('near', 'a', 8, 'QUEUE'), publishDate: d.toISOString() };
    assert.match(w.postCard([[near]]), new RegExp('>' + name + ' ' + d.getDate() + ' '));
  }
  assert.equal($('[data-day][aria-pressed="true"]'), null);
  assert.match(card.querySelector('summary').textContent, /2 uscite/);
  assert.match(
    card.querySelector('.entry-states').textContent,
    /Pubblicato · 1.*Programmato · 1/s,
  );
  const variants = [...card.querySelectorAll('.post-variant')];
  assert.match(variants[0].textContent, /08:00 · Storia/);
  assert.match(variants[1].textContent, /12:00 · Short/);
  assert.deepEqual(
    [...card.querySelectorAll('a[href*="post="]')].map((a) =>
      new URL(a.href).searchParams.get('post'),
    ),
    ['p1', 'p2'],
  );
  assert.equal(
    card.querySelector('.entry-media img').getAttribute('src'),
    'https://hub.example.org/story.png',
  );
  const reads = calls.filter(([name]) => name === 'mediaSelection').length;
  $('[data-day].today').click();
  await settle();
  assert.equal(all('#posts .agenda-row').length, 2);
  assert(
    calls.filter(([name]) => name === 'mediaSelection').length <= reads,
    'the loaded preview is reused',
  );
  $('[data-switch="month"]').click();
  assert.match($('.today b').textContent, /^\d+ oggi$/);
  await settle();
});

test('calendar shows planned episodes as work to do, apart from scheduled posts', async (t) => {
  const day = (n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
  };
  const episode = (id, more) => ({
    id,
    version: 3,
    data: { brandId: 'one', title: id, seriesId: 'series', ...more },
  });
  const fixtures = {
    ...editorialFixtures,
    contents: [
      episode('episode', { approved: true, plannedFor: day(0) }),
      episode('<b>idea</b>', { plannedFor: day(0) }),
      episode('ready', { approved: true, plannedFor: day(0) + 'T23:15' }),
      episode('undated', {}),
    ],
    linkedPosts: [
      { postId: 'p1', brandId: 'one', episodeId: 'episode', editionId: 'story', channelId: 'a' },
    ],
  };
  const { w, $, all, calls } = await workspace(
    t,
    '#calendar',
    (name) =>
      name === 'posts'
        ? {
            results: [
              {
                id: 'p1',
                integrationId: 'a',
                publishDate: new Date(day(0) + 'T12:00').toISOString(),
                state: 'QUEUE',
                content: '',
              },
            ],
            more: false,
          }
        : [],
    false,
    fixtures,
  );
  dialogStub($);
  await settle();
  assert.deepEqual(
    all('#posts .entry h3').map((el) => el.textContent),
    ['<b>idea</b>', 'episode', 'ready'],
  );
  const [idea, scheduled, ready] = all('#posts .agenda-row');
  assert.match(idea.querySelector('time').textContent, /orario da definire/);
  assert.match(idea.querySelector('.entry-states').textContent, /Da fare · Idea da approvare/);
  assert.match(ready.querySelector('time').textContent, /23:15/);
  assert.match(ready.querySelector('.entry-states').textContent, /Contenuti da preparare/);
  // One card: the scheduled post and what is left for the other channel.
  assert.equal(scheduled.querySelector('.planned'), null);
  assert.match(
    scheduled.querySelector('.entry-states').textContent,
    /Programmato.*Da fare · Contenuti da (approvare|completare)/s,
  );
  assert.match($('.today').getAttribute('aria-label'), /1 uscita, 3 da fare$/);
  assert.equal(all('.today .indicators .todo').length, 1);
  assert.match(w.plannedBadge({ plannedFor: day(-1), step: 'ideas' }), /In ritardo/);
  assert.doesNotMatch(w.plannedBadge({ plannedFor: day(0), step: 'ideas' }), /In ritardo/);

  idea.querySelector('[data-planned]').click();
  $('#planned-form [name=plannedDay]').value = day(1);
  $('#planned-form [name=plannedTime]').value = '19:00';
  $('#planned-form').onsubmit({ preventDefault() {}, submitter: null });
  await settle();
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(([name]) => name === 'plan')[1])), {
    brandId: 'one',
    items: [{ id: '<b>idea</b>', version: 3, plannedFor: day(1) + 'T19:00' }],
  });
  await settle();
  $('[data-switch="month"]').click();
  await settle();
  assert.match($('.today').textContent, /3 da fare.*1 uscita/s);
  const planned = new URL(
    w.composerUrl({ id: 'one' }, { draft: 'short', plannedFor: day(1) + 'T19:00' }),
    w.location,
  ).searchParams;
  assert.equal(planned.get('day'), day(1));
  assert.equal(planned.get('at'), new Date(day(1) + 'T19:00').toISOString());
});

test('choosing another brand inside an episode opens the list of that brand', async (t) => {
  const { w, $ } = await workspace(
    t,
    '#contents/episode/episode',
    () => [],
    false,
    editorialFixtures,
  );
  $('#scope').click();
  $('[data-only="two"]').click();
  $('#apply-scope').click();
  await settle();
  assert.equal(w.location.hash, '#contents/series');
  assert.doesNotMatch($('#app').textContent, /non disponibile/);
});

test('Accessi social lists every network and explains an expired login', async (t) => {
  const { w, $ } = await workspace(t, '#connections', () => ({
    configured: { meta: true, google: true },
    credentials: [
      {
        id: 'google',
        provider: 'google',
        name: 'owner@example.org',
        identityId: 'g',
        refreshedAt: null,
        status: 'error',
        warnings: ['Accesso scaduto o revocato.'],
        resources: [
          {
            platform: 'youtube',
            externalId: 'yt',
            integrationId: 'b',
            name: 'B',
            canConnect: true,
          },
          {
            platform: 'youtube',
            externalId: 'expired',
            integrationId: 'expired',
            name: 'Expired',
            refreshNeeded: true,
          },
        ],
      },
    ],
  }));
  assert.match($('#credential-google').textContent, /Accesso scaduto o revocato/);
  assert.equal($('.credential-channel-status .warning').textContent, 'Accesso da rinnovare');
  assert.equal($('#reconnect-google-youtube-expired').className, 'btn');
  assert.equal(
    $('.credential-channel-status').textContent,
    'Da verificareRicollega',
  );
  const other = $('[aria-label="Altri canali"]');
  assert.deepEqual(
    [...other.querySelectorAll('.channel-name strong')].map((c) => c.textContent),
    ['A', 'C', 'D'],
  );
  assert.equal($('#reconnect-a').textContent, 'Rinnova accesso');
  assert.equal($('#reconnect-c').textContent, 'Ricollega');
  assert.equal($('#reconnect-c').className, 'btn');
  const asked = [];
  w.fetch = async (path) => {
    asked.push(path);
    return { json: async () => ({}) };
  };
  $('#reconnect-c').click();
  await settle();
  assert.match($('#toast').textContent, /collegalo di nuovo/);
  $('#reconnect-google-youtube-yt').click();
  await settle();
  assert.deepEqual(asked, [
    '/api/integrations/social/instagram?refresh=internal-c',
    '/api/integrations/social/youtube?refresh=yt',
  ]);
});

test('Accessi social names the buttons that clear a notice on working channels', async (t) => {
  const { $ } = await workspace(t, '#connections', () => ({
    configured: { meta: true, google: true },
    credentials: ['google', 'meta', 'orphaned'].map((id) => ({
      id,
      provider: id === 'meta' ? 'meta' : 'google',
      orphaned: id === 'orphaned',
      name: 'owner@example.org',
      identityId: id,
      refreshedAt: '2026-03-08T10:00:00Z',
      status: 'partial',
      warnings: ['Accesso scaduto o revocato.'],
      resources: [
        {
          platform: id === 'meta' ? 'instagram' : 'youtube',
          externalId: 'x',
          integrationId: 'b',
          name: 'B',
          canConnect: true,
        },
      ],
    })),
  }));
  for (const [id, label] of [
    ['google', 'Autorizza un altro canale'],
    ['meta', 'Modifica canali autorizzati'],
  ]) {
    assert.equal($('#credential-' + id + ' .credential-channel-status').textContent, 'Collegato');
    assert.equal($('#authorize-' + id).textContent, label);
    assert.match(
      $('#credential-' + id + ' .credential-message').textContent,
      new RegExp('Premi Aggiorna canali. Se l’avviso resta, usa ' + label),
    );
  }
  // Its login is gone, so its channels cannot be read again.
  assert.match(
    $('#credential-orphaned .credential-message').textContent,
    /conservati. Usa Autorizza un altro canale/,
  );
});

test('the trash names the network of each channel', async (t) => {
  const { $ } = await workspace(t, '#trash', () => ({
    total: 1,
    more: false,
    results: [
      {
        kind: 'channel',
        id: 'c',
        version: 1,
        title: 'Profilo',
        provider: 'instagram',
        brandId: null,
        deletedAt: '2026-03-08T10:00:00Z',
      },
    ],
  }));
  assert.match($('.trash-item small').textContent, /^Canale Instagram · 8 mar/);
});

test('The calendar moves, copies, filters and reads the results of its posts', async (t) => {
  const at = new Date();
  at.setHours(23, 58, 0, 0);
  const post = (id, integrationId, status, more) => ({
    id,
    integrationId,
    state: status,
    publishDate: at.toISOString(),
    updatedAt: '2026-01-01T00:00:00.000Z',
    content: id,
    ...more,
  });
  const rows = [
    post('p-queue', 'a', 'QUEUE', { batchId: 'x' }),
    post('p-twin', 'b', 'QUEUE', { batchId: 'x' }),
    post('p-out', 'b', 'PUBLISHED'),
    post('p-late', 'c', 'QUEUE', { publishDate: new Date(Date.now() - 1000).toISOString() }),
    post('p-error', 'c', 'ERROR'),
  ];
  const { w, $, all, calls } = await workspace(t, '#calendar', (name) =>
    name === 'posts'
      ? { results: rows, more: false }
      : name === 'analytics'
        ? [{ label: 'Views', data: [{ total: 7, date: '2026-01-01' }] }]
        : { moved: 2 },
  );
  $('#dialog').showModal = () => $('#dialog').setAttribute('open', '');
  $('#dialog').close = () => $('#dialog').removeAttribute('open');
  assert.deepEqual(all('[data-move]').map((b) => b.dataset.move), ['p-queue']);
  assert.deepEqual(all('[data-results]').map((b) => b.dataset.results), ['p-out']);
  const copy = new URL(
    all('.post-actions a').find((a) => a.textContent === 'Duplica' && /p-out/.test(a.href)).href,
  );
  assert.deepEqual(
    ['copy', 'post', 'day', 'brand'].map((key) => copy.searchParams.get(key)),
    ['p-out', null, null, 'one'],
  );
  $('[data-results]').click();
  await settle();
  assert.match($('.plan-results').textContent, /7/);
  $('[data-results]').click();
  assert.equal($('.plan-results').hidden, true);

  $('[data-move]').click();
  assert.match($('#dialog').textContent, /Resta programmato/);
  assert.equal($('#moveTime').value, '23:58');
  $('#moveDay').value = '2031-05-04';
  $('#moveTime').value = '08:15';
  $('#move-form').dispatchEvent(new w.Event('submit', { cancelable: true }));
  await settle();
  await settle();
  const [, sent] = calls.find(([name]) => name === 'move');
  assert.deepEqual(sent.items.map((i) => i.id), ['p-queue', 'p-twin']);
  assert.equal(sent.date, new Date('2031-05-04T08:15').toISOString());

  async function filter(id, value) {
    $(id).value = value;
    $(id).dispatchEvent(new w.Event('change'));
    await settle();
  }
  assert.equal(all('.entry').length, 4);
  await filter('#filter-status', 'ERROR');
  assert.deepEqual(all('.entry h3').map((el) => el.textContent), ['p-error']);
  await filter('#filter-channel', 'a');
  assert.match($('#posts').textContent, /Nessuna uscita con questi filtri/);
  await filter('#filter-status', '');
  assert.deepEqual(all('.entry h3').map((el) => el.textContent), ['p-queue']);
  // The other channel of the same post stays with it, so a move cannot split them.
  $('[data-move]').click();
  assert.equal(all('#move-form .inline > *').length, 2);
  $('#dialog').close();
  $('#clear-filters').click();
  await settle();
  assert.equal(all('.entry').length, 4);
  assert.equal($('#clear-filters'), null);
});

test('A published post is changed and deleted on its social network', async (t) => {
  const rows = ['p-out', 'p-fixed'].map((id) => ({
    id,
    integrationId: 'b',
    state: 'PUBLISHED',
    publishDate: new Date().toISOString(),
    content: '<p>' + id + '</p>',
    ...(id === 'p-out' && { editable: true, intervalInDays: 7 }),
  }));
  const answer = () => ({ results: rows, more: false });
  const buttons = (all) =>
    all('[data-release]').map((b) => b.dataset.release + ' ' + b.textContent);
  // Only where the platform allows it, and only an administrator deletes.
  const member = await workspace(t, '#calendar', answer);
  assert.deepEqual(buttons(member.all), ['p-out Modifica su YouTube']);
  const { w, $, all } = await workspace(t, '#calendar', answer, true);
  assert.deepEqual(buttons(all), [
    'p-out Modifica su YouTube',
    'p-out Elimina da YouTube',
  ]);
  $('#dialog').showModal = () => $('#dialog').setAttribute('open', '');
  $('#dialog').close = () => $('#dialog').removeAttribute('open');
  w.HTMLElement.prototype.scrollIntoView = () => {};
  const usual = w.fetch;
  const sent = [];
  let status = 200;
  w.fetch = async (path, opts) => {
    if (!path.startsWith('/api/posts/')) return usual(path, opts);
    sent.push([opts.method, path, opts.body && JSON.parse(opts.body)]);
    return {
      ok: status === 200,
      status,
      json: async () => ({ text: 'Sul social\nA & <b>' }),
    };
  };
  async function submit(form) {
    $(form).dispatchEvent(new w.Event('submit', { cancelable: true }));
    await settle();
    await settle();
  }
  $('[data-action=edit]').click();
  await settle();
  await settle();
  assert.equal($('#releaseText').value, 'Sul social\nA & <b>');
  assert.match($('#dialog').textContent, /prossime ripetizioni escono con questo testo/);
  $('#releaseText').value = ' \n ';
  await submit('#release-form');
  assert.match($('#dialog [role=alert]').textContent, /Scrivi il testo/);
  $('#releaseText').value = 'Nuovo <i>\n\nB & C\n';
  await submit('#release-form');
  assert.equal($('#dialog').hasAttribute('open'), false);
  assert.match($('#toast').textContent, /aggiornato su YouTube/);

  status = 400;
  $('[data-action=edit]').click();
  await settle();
  await settle();
  assert.equal($('#dialog').hasAttribute('open'), false);
  assert.match($('#toast').textContent, /YouTube non ha accettato/);
  assert.equal($('[data-action=edit]').disabled, false);
  $('[data-action=delete]').click();
  assert.match($('#dialog').textContent, /Non puoi annullare.*Le prossime ripetizioni non escono/s);
  await submit('#release-delete');
  assert.match($('#dialog [role=alert]').textContent, /YouTube non ha accettato/);
  // A fault of ours does not say that the platform refused.
  status = 500;
  await submit('#release-delete');
  assert.match($('#dialog [role=alert]').textContent, /Esito incerto\. Controlla il post su YouTube/);
  status = 200;
  await submit('#release-delete');
  assert.equal($('#dialog').hasAttribute('open'), false);
  assert.deepEqual(sent, [
    ['GET', '/api/posts/p-out/release-text', undefined],
    [
      'PUT',
      '/api/posts/p-out/release-text',
      { content: '<p>Nuovo &lt;i&gt;</p><p></p><p>B &amp; C</p>' },
    ],
    ['GET', '/api/posts/p-out/release-text', undefined],
    ['DELETE', '/api/posts/p-out/release', undefined],
    ['DELETE', '/api/posts/p-out/release', undefined],
    ['DELETE', '/api/posts/p-out/release', undefined],
  ]);
});

test('Channel settings save only what changed and keep the hours of the local clock', async (t) => {
  const offset = new Date().getTimezoneOffset();
  const saved = [];
  const { w, $, all } = await workspace(t, '#one/overview', () => ({}));
  $('#dialog').showModal = () => $('#dialog').setAttribute('open', '');
  $('#dialog').close = () => $('#dialog').removeAttribute('open');
  w.HTMLElement.prototype.scrollIntoView = () => {};
  const usual = w.fetch;
  let refused = false;
  w.fetch = async (path, opts) => {
    if (path === '/api/integrations/list')
      return {
        ok: true,
        json: async () => ({
          integrations: [
            {
              id: 'a',
              name: 'Mio',
              originalName: 'A',
              time: [{ time: 9 * 60 + 20 + offset }, { time: 23 * 60 + offset }],
              additionalSettings: JSON.stringify([
                { title: 'Verified', description: 'x', type: 'checkbox', value: false },
                { title: 'Other', description: 'x', type: 'text', value: 'kept' },
              ]),
            },
          ],
        }),
      };
    if (path.startsWith('/api/integrations/')) {
      saved.push([opts.method, path.split('/').pop(), JSON.parse(opts.body)]);
      return { ok: !refused };
    }
    return usual(path, opts);
  };
  async function submit(change) {
    $('#retire-a').click();
    await settle();
    await settle();
    change();
    $('#channel-form').dispatchEvent(new w.Event('submit', { cancelable: true }));
    await settle();
    await settle();
  }
  await submit(() => {
    assert.deepEqual(all('[name=slot]').map((el) => el.value), ['09:20', '23:00']);
    assert.match($('#dialog').textContent, /Account Premium/);
  });
  assert.deepEqual(saved, []);
  await submit(() => {
    $('#channelName').value = 'A';
    $('[name=option-0]').checked = true;
    all('[data-remove-slot]')[1].click();
    $('#add-slot').click();
    all('[name=slot]')[1].value = '07:05';
  });
  assert.deepEqual(saved.map(([method, path]) => method + ' ' + path), [
    'PUT custom-name',
    'POST settings',
    'POST time',
  ]);
  assert.deepEqual(saved[0][2], { name: '' });
  assert.deepEqual(
    JSON.parse(saved[1][2].additionalSettings).map((o) => o.value),
    [true, 'kept'],
  );
  assert.deepEqual(
    saved[2][2].time.map(({ time }) => time),
    [7 * 60 + 5, 9 * 60 + 20].map((n) => (((n + offset) % 1440) + 1440) % 1440),
  );
  refused = true;
  await submit(() => ($('#channelName').value = 'Nuovo'));
  assert.match($('#dialog [role=alert]').textContent, /non salvate/);
});

function bingFixture(name, a) {
  const { timeline, paginate } = require('./bing-report.cjs');
  const siteUrl = 'https://example.org/';
  const date = '2025-01-03';
  if (name === 'brandBingStatus')
    return { state: 'connected', version: 3, siteUrl, configured: true };
  if (name === 'brandBingImports')
    return {
      items: [
        {
          type: 'ai',
          importId: 'sample',
          rowCount: 1,
          startDate: date,
          endDate: date,
          importedAt: date,
        },
      ],
    };
  if (name === 'brandBingReport') {
    if (a.group === 'import')
      return paginate(a, {
        ...a,
        columns: ['Citations', 'Page'],
        rows: [['2', '<img src=x>']],
        coverage: { export: true },
      });
    const data = {
      date,
      clicks: 4,
      impressions: 10,
      ctr: 0.4,
      query: '<img src=x>',
      page: siteUrl,
      position: 5,
      clickPosition: 2,
      inIndex: 9,
    };
    return paginate(a, {
      group: a.group,
      ...timeline(a, { rows: [data] }),
      fetchedAt: date,
    });
  }
  if (name === 'brandAnalyticsStatus')
    return { state: 'connected', version: 7 };
  if (name === 'brandAnalyticsReport') {
    const current = {
      sessions: 3,
      engagedSessions: 2,
      keyEvents: 2,
      sessionKeyEventRate: 0.5,
    };
    return {
      dates: {
        current: { startDate: date, endDate: date },
        previous: { startDate: '2025-01-02', endDate: '2025-01-02' },
      },
      timeZone: 'Europe/Rome',
      totals: { current },
      keyEvents: ['open_store'],
      rows: [{ keys: { currentDate: '20250103' }, current }],
      coverage: { current: {}, previous: {} },
    };
  }
}
test('Bing and GA4 display separate totals on the same dates with independent versions, pivots and export rows', async (t) => {
  const { $, w, calls, all } = await workspace(
    t,
    '#analytics/bing/one',
    bingFixture
  );
  const tab = async (name) => {
    $('[data-bing-tab=' + name + ']').click();
    await settle();
  };
  assert.equal($('[data-section=bing]').getAttribute('aria-current'), 'page');
  assert.equal(
    all('.bing-columns [data-chart],.bing-columns [data-bing-chart]').length,
    2
  );
  assert.match($('.bing-columns').textContent, /40%/);
  assert.match($('[data-ga]').textContent, /Sessioni/);
  const ga = calls.find(([name]) => name === 'brandAnalyticsReport')[1];
  assert.deepEqual(ga, {
    brandId: 'one',
    version: 7,
    group: 'daily',
    traffic: 'bingOrganic',
    startDate: '2024-12-07',
    endDate: '2025-01-03',
  });
  const event = $('[data-ga] select');
  event.value = 'open_store';
  event.dispatchEvent(new w.Event('change'));
  await settle();
  assert.match($('[data-ga]').textContent, /50%/);
  assert.equal(calls.at(-1)[1].keyEvent, 'open_store');
  $('[data-bing-body] [data-days-choice="7"]').click();
  await settle();
  assert.equal(calls.at(-1)[1].startDate, '2024-12-28');
  await tab('query');
  assert.equal($('[data-bing-body] img'), null);
  assert.match($('[data-output]').textContent, /settimanali/);
  $('[data-pivot]').click();
  await settle();
  assert.deepEqual(calls.at(-1)[1], {
    brandId: 'one',
    version: 3,
    group: 'page',
    days: 7,
    compare: true,
    query: '<img src=x>',
  });
  $('[data-pivot]').click();
  await settle();
  assert.equal(calls.at(-1)[1].group, 'position');
  assert.equal(calls.at(-1)[1].url, 'https://example.org/');
  await tab('crawl');
  assert.match($('[data-output]').textContent, /Pagine in indice/);
  await tab('files');
  assert.match($('[data-file]').textContent, /Citations/);
  assert.equal($('[data-file] img'), null);
  assert.equal($('[data-bing-body] input[type=file]'), null);
  assert.ok(calls.every(([, data]) => data.brandId === 'one'));
});

test('A provider failure leaves the other side of Bing and GA4 usable', async (t) => {
  for (const fail of ['brandBingReport', 'brandAnalyticsReport']) {
    const { $ } = await workspace(t, '#analytics/bing/one', (name, a) => {
      if (name === fail) throw Error('Provider offline');
      return bingFixture(name, a);
    });
    const output = $('[data-output]');
    assert.match(output.textContent, /Provider offline/);
    assert.match(
      output.textContent,
      fail === 'brandBingReport' ? /Sessioni da Bing organico/ : /Impressioni/
    );
  }
});

test('Bing grant selection is restricted to managers and sends the selected URL with both versions', async (t) => {
  for (const admin of [false, true]) {
    const site = {
      state: 'select_site',
      version: 4,
      brandVersion: 8,
      website: 'https://example.org',
      configured: true,
      selectSite: true,
    };
    const { $, calls } = await workspace(
      t,
      '#one/overview',
      (name, a) => {
        if (name === 'brandBingStatus') return site;
        if (name === 'brandBingSites')
          return { ...site, sites: [site.website], source: 'pending' };
        if (name === 'brandBingConnect')
          return Object.assign(site, {
            state: 'connected',
            siteUrl: a.siteUrl,
            selectSite: false,
          });
        return { state: 'disconnected' };
      },
      admin
    );
    const select = $('#bing-site select');
    assert.equal(!!select, admin);
    assert.equal(!!$('#bing-site [data-authorize]'), admin);
    if (!admin) continue;
    select.value = site.website;
    $('#bing-site [data-associate]').click();
    await settle();
    assert.deepEqual(calls.find(([name]) => name === 'brandBingConnect')[1], {
      brandId: 'one',
      version: 4,
      brandVersion: 8,
      siteUrl: site.website,
      source: 'pending',
      confirm: false,
    });
    assert.equal($('#bing-site a').hash, '#analytics/bing/one');
  }
});

test('Bing overview and GA4 details use the dates of the same brand', async (t) => {
  const { $, calls, go } = await workspace(
    t,
    '#analytics/overview/one',
    (name, a) => {
      if (name === 'brandAnalyticsStatus') return productSite;
      if (name === 'brandAnalyticsReport' && !a.traffic)
        return sampleProduct(a);
      if (name === 'brandStoreApps') return { apps: [] };
      return bingFixture(name, a) || { state: 'disconnected', metrics: [] };
    }
  );
  const tile = $('[data-source-box=bing]');
  assert.match(tile.textContent, /40%/);
  assert.match(tile.textContent, /Sessioni GA4 · Bing organico/);
  await go('[data-source-box=bing] a');
  assert.match($('[data-daily]').textContent, /Sessioni GA4/);
  await go('.bing-columns a[href="#analytics/ga4/one"]');
  assert.equal($('[data-match-bing]').hidden, false);
  $('[data-match-bing]').click();
  await settle();
  const [name, a] = calls.at(-1);
  assert.equal(name, 'brandAnalyticsReport');
  assert.equal(a.group, 'landing');
  assert.equal(a.traffic, 'bingOrganic');
  assert.equal(a.version, productSite.version);
  assert.equal(a.startDate, '2024-12-07');
  assert.equal(a.endDate, '2025-01-03');
  assert.equal(a.brandId, 'one');
});

test('Bing upload requires a preview, invalidates it on edits and confirms only the reviewed export', async (t) => {
  const previews = [];
  const { w, $ } = await workspace(
    t,
    '#analytics/bing/one',
    (name, a) => {
      if (name !== 'one') return bingFixture(name, a);
      previews.push(a);
      return a.confirm
        ? { saved: true, importId: 'sample' }
        : {
            ...a,
            digest: 'preview',
            rowCount: 1,
            columns: ['Citations', 'Query'],
            preview: [['3', '<img src=x>']],
          };
    },
    true
  );
  $('[data-bing-tab=files]').click();
  await settle();
  const form = $('[data-bing-body] form');
  form.elements.startDate.value = '2025-01-01';
  form.elements.endDate.value = '2025-01-08';
  const submit = async () => {
    form.dispatchEvent(new w.Event('submit', { cancelable: true }));
    await settle();
  };
  await submit();
  assert.equal(previews[0].version, '3');
  assert.equal(previews[0].confirm, undefined);
  assert.ok($('[data-preview] button'));
  assert.equal($('[data-preview] img'), null);
  form.elements.endDate.value = '2025-01-09';
  form.elements.endDate.dispatchEvent(new w.Event('input', { bubbles: true }));
  assert.equal($('[data-preview] button'), null);
  await submit();
  $('[data-preview] button').click();
  await settle();
  assert.equal(previews.length, 3);
  assert.equal(previews[2].confirm, 'preview');
  assert.equal(previews[2].endDate, '2025-01-09');
});

test('LinkedIn offers Page creation and distinct grants, including a Page-only install', async (t) => {
  const { $, all } = await workspace(t, '#connections/add', (name) => {
    assert.equal(name, 'connections');
    return { configured: { 'linkedin-page': true, linkedin: false } };
  });
  assert.match($('#add-linkedin-page').textContent, /Pagina LinkedIn/);
  assert.ok($('a[href="https://www.linkedin.com/company/setup/new/"]'));
  assert.equal($('#add-linkedin'), null);
  const sections = all('.provider-options section').map((s) => s.textContent);
  assert.match(sections.find((s) => s.includes('Profilo personale')), /non configurato/);
});

test('LinkedIn author selection sends the exact resource and inventory revision shown', async (t) => {
  const credentials = ['linkedin-page', 'linkedin'].map((provider, i) => ({
    id: 'grant' + i,
    identityId: 'owner',
    name: 'Example',
    provider,
    inventoryVersion: 4 + i,
    status: 'ok',
    resources: [{
      name: 'Example',
      platform: provider,
      externalId: i ? 'person' : '82',
      canConnect: true,
    }],
  }));
  const { w, $, calls } = await workspace(t, '#connections', () => ({ credentials }));
  const first = $('#brand-grant0-linkedin-page-82');
  const second = $('#brand-grant1-linkedin-person');
  assert.match(first.labels[0].textContent, /Pagina aziendale/);
  assert.match(second.labels[0].textContent, /Profilo personale/);
  first.value = 'one';
  first.dispatchEvent(new w.Event('change'));
  assert.equal(second.value, '');
  $('#save-grant0-linkedin-page-82').click();
  await settle();
  const [, input] = calls.find(([name]) => name === 'assign');
  assert.equal(input.resourceKey, 'linkedin-page:82');
  assert.equal(input.inventoryVersion, 4);
  assert.equal(input.brandId, 'one');
});
