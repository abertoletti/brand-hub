const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const { report } = require('./search-report.cjs');
const dep = fs.existsSync('/app/package.json')
  ? createRequire('/app/package.json')
  : require;
const { JSDOM } = dep('jsdom');

test('Web dashboard pivots between query and page while keeping period and country', async (t) => {
  const dom = new JSDOM('<div id="view"></div>', {
    runScripts: 'outside-only',
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  const $ = (s) => w.document.querySelector(s);
  const read = (file) => fs.readFileSync(__dirname + '/public/' + file, 'utf8');
  const requests = [];
  const term = '<img src=x> synthetic';
  const page = 'https://www.example.org/page';
  w.esc = (x) =>
    String(x)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
  w.api = async (path, { body }) => {
    if (path.endsWith('/brandWebsiteList'))
      return {
        version: 4,
        state: 'connected',
        scope: 'domain',
        property: 'sc-domain:example.org',
      };
    const input = JSON.parse(body);
    requests.push(input);
    const data = await report(
      async (q) => {
        const metric = { impressions: 100, clicks: 20, position: 1 };
        if (q.dataState === 'all')
          return { metadata: { first_incomplete_date: '2026-03-01' } };
        const keys = q.dimensions?.map(
          (k) => ({ date: q.startDate, query: term, page })[k],
        );
        return { rows: [{ ...metric, keys }] };
      },
      input,
      new Date('2026-03-03T19:00:00Z'),
    );
    return {
      ...data,
      offset: 0,
      rowCount: data.rows.length,
      fetchedAt: '2026-03-03T19:00:00Z',
    };
  };
  w.eval(
    read('ui.js') +
      '\n' +
      read('analytics-loading.js') +
      '\n' +
      read('analytics-controls.js') +
      '\n' +
      read('web-csv.js') +
      '\n' +
      read('web.js') +
      '\n' +
      read('web-insights.js'),
  );
  const first = w.webAnalytics($('#view'), 'one');
  assert($('[data-skeleton=search] .sk-tools'));
  await first;
  assert.equal($('[data-skeleton]'), null);
  assert.equal($('[data-measure="clicks"] strong').textContent, '20');
  $('[data-measure="ctr"]').click();
  assert.match($('.trend-hit svg').getAttribute('aria-label'), /^CTR/);
  assert.equal($('img'), null);
  $('input[name="country"]').value = 'ITA';
  $('[data-key="query"]').click();
  assert($('[data-summary] [data-skeleton=search] .sk-plot'));
  assert($('[data-results] [data-skeleton=searchRows] .sk-row'));
  assert.match($('[data-results]').textContent, /pagine/);
  assert.equal($('[data-measure]'), null);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal($('[data-skeleton]'), null);
  assert.deepEqual(requests[1], {
    brandId: 'one',
    version: 4,
    query: { operator: 'equals', expression: term },
    group: 'page',
    startDate: '2026-02-01',
    endDate: '2026-02-28',
    country: 'ITA',
    sort: 'clicks',
  });
  $('[data-key="page"]').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests[2].group, 'query');
  assert.equal(requests[2].page.expression, page);
  assert.equal(requests[2].country, 'ITA');
  $('form').reset();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(requests.at(-1), { brandId: 'one', version: 4 });
  // Sorting the table keeps the metric, scale and selected day of the chart.
  $('[data-measure="ctr"]').click();
  const chart = $('.trend-hit');
  chart.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Home' }));
  const reading = chart.getAttribute('aria-valuetext');
  const scale = $('.web-chart small').textContent;
  const sort = $('[name="sort"]');
  sort.value = 'impressions';
  sort.dispatchEvent(new w.Event('change'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.at(-1).sort, 'impressions');
  assert.equal($('.trend-hit'), chart);
  assert.equal(chart.getAttribute('aria-valuetext'), reading);
  assert.equal($('.web-chart small').textContent, scale);
});

test('SEO grouping, sort, paging and retry only replace the rows of the applied report', async (t) => {
  const w = insightWindow(t);
  const $ = (s) => w.document.querySelector(s);
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const pending = [];
  w.api = async (path, { body }) => {
    if (path.endsWith('brandWebsiteList'))
      return {
        state: 'connected',
        version: 3,
        property: 'sc-domain:example.org',
      };
    return new Promise((resolve, reject) =>
      pending.push({ input: JSON.parse(body), resolve, reject }),
    );
  };
  w.showError = (el, err, retry) => {
    assert.equal(el, $('[data-results]'));
    el.innerHTML = '<button type="button" data-retry>Riprova</button>';
    el.querySelector('button').onclick = retry;
  };
  async function answer(i, extras = {}) {
    const { input, resolve } = pending[i];
    const d = await report(
      async (q) =>
        q.dataState === 'all'
          ? { metadata: { first_incomplete_date: '2026-03-01' } }
          : {
              rows: [
                {
                  keys: q.dimensions?.map((k) =>
                    k === 'date' ? q.startDate : k,
                  ),
                  clicks: 4,
                  impressions: 10,
                  position: 1,
                },
              ],
            },
      input,
      new Date('2026-03-03T19:00:00Z'),
    );
    const response = { ...d, offset: 0, rowCount: 1, ...extras };
    resolve(response);
    await settle();
    return response;
  }
  const first = w.webAnalytics($('#view'), 'one');
  await settle();
  $('[data-breakdown=page]').click();
  $('[data-breakdown=queryPage]').click();
  assert.equal(pending.length, 1);
  const summary = await answer(0);
  assert.deepEqual(pending[1].input, {
    brandId: 'one',
    version: 3,
    ...summary.dates.current,
    reportId: summary.reportId,
    group: 'queryPage',
    sort: 'clicks',
  });
  await answer(1);
  await first;
  $('[data-measure=ctr]').click();
  const chart = $('[data-chart] svg');
  const card = $('[data-measure=ctr]');
  const source = $('[data-summary] details');
  source.open = true;
  const stable = () => {
    assert.equal($('[data-chart] svg'), chart);
    assert.equal($('[data-measure=ctr]'), card);
    assert.equal(card.getAttribute('aria-pressed'), 'true');
    assert.equal(source.open, true);
    assert.equal($('[data-summary] [data-skeleton]'), null);
  };
  $('[name=country]').value = 'ITA';
  $('[data-breakdown=page]').click();
  assert($('[data-results] [data-skeleton=searchRows]'));
  stable();
  $('[data-breakdown=query]').click();
  $('[data-breakdown=query]').click();
  assert.equal(pending.length, 4);
  assert.equal(pending[3].input.country, undefined);
  const rows = await answer(3, { nextCursor: 'next' });
  await answer(2);
  assert($('[data-key=query]'));
  assert.equal($('[data-key=page]'), null);
  $('[data-next]').click();
  assert.deepEqual(pending[4].input, {
    brandId: 'one',
    version: 3,
    cursor: 'next',
  });
  pending[4].resolve({
    ...rows,
    offset: 100,
    rowCount: 101,
    previousCursor: 'previous',
    nextCursor: null,
  });
  await settle();
  assert($('[data-back]'));
  stable();
  const sort = $('[name=sort]');
  sort.value = 'impressions';
  sort.dispatchEvent(new w.Event('change'));
  assert.equal(pending[5].input.cursor, undefined);
  assert.equal(pending[5].input.sort, 'impressions');
  pending[5].reject(Error('Temporary error'));
  await settle();
  stable();
  $('[data-retry]').click();
  assert.deepEqual(pending[6].input, pending[5].input);
  await answer(6, {
    coverage: { truncated: { current: true }, rowLimitPerPeriod: 5000 },
  });
  assert.match($('[data-results] .warning').textContent, /5000/);
  stable();
  $('[data-breakdown=country]').click();
  $('form').requestSubmit();
  assert($('[data-summary] [data-skeleton=search]'));
  assert.equal(pending[8].input.country, 'ITA');
  assert.equal(pending[8].input.reportId, undefined);
  const filtered = await answer(8);
  pending[7].reject(Error('Late error'));
  await settle();
  assert.equal($('[data-retry]'), null);
  assert.notEqual($('[data-chart] svg'), chart);
  $('[name=country]').value = 'FRA';
  $('[data-breakdown=device]').click();
  assert.equal(pending[9].input.country, 'ITA');
  assert.equal(pending[9].input.reportId, filtered.reportId);
  await answer(9);
  assert.equal($('[name=country]').value, 'FRA');
  assert.equal($('[data-results] th').textContent, 'Dispositivo');
});

test('intent editor uses percent while the API stores ratios and the URL check escapes Google text', async (t) => {
  const w = insightWindow(t);
  const el = w.document.querySelector('#view');
  const calls = [];
  const brandId = 'example';
  w.api = async (path, { body }) => {
    calls.push([path, JSON.parse(body)]);
    if (path.endsWith('brandUrlInspection'))
      return { index: { coverageState: '<img src=x>', verdict: 'PASS' } };
    return { state: 'connected', goals: [], version: 7, brandVersion: 3 };
  };
  await w.seoGoals(el, brandId);
  el.querySelector('[data-create]').click();
  const form = el.querySelector('form');
  for (const [k, v] of Object.entries({
    country: 'ita',
    intent: 'Near me',
    queryRegex: 'near',
    expectedUrl: 'https://example.org/',
    metric: 'ctr',
    baseline: 2,
    target: 3,
    deadline: '2027-01-01',
  }))
    form.elements[k].value = v;
  form.requestSubmit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[1][0], '/web/brandSeoGoalSave');
  assert.equal(calls[1][1].goal.baseline, 0.02);
  assert.equal(calls[1][1].goal.target, 0.03);
  assert.equal(calls[1][1].goal.country, 'ITA');
  assert.equal(calls[1][1].goalVersion, 0);
  await w.inspectPage(el, brandId, 7, 'https://example.org/');
  assert.match(el.textContent, /PASS/);
  assert.equal(el.querySelector('img'), null);
});

test('GA4 opens without a Search Console link and sends its own revision, filters and key event', async (t) => {
  const w = insightWindow(t);
  const el = w.document.querySelector('#view');
  const calls = [];
  const site = {
    environment: 'test',
    state: 'connected',
    keyEvents: ['open_store'],
    version: 8,
    host: 'www.example.org',
    propertyName: 'Example',
    streamName: 'Main',
  };
  w.api = async (path, { body }) => {
    const args = JSON.parse(body);
    calls.push([path, args]);
    if (path.endsWith('brandWebsiteList'))
      return { state: 'disconnected', version: 0 };
    if (path.endsWith('brandAnalyticsStatus')) return site;
    const range = { startDate: '2026-03-01', endDate: '2026-03-28' };
    return {
      dates: { current: range, previous: range },
      timeZone: 'Europe/Rome',
      group: args.group || 'events',
      keyEvent: args.keyEvent,
      rows: [
        {
          keys: { eventName: '<img src=x>' },
          current: { sessionKeyEventRate: 0.04 },
        },
      ],
      rowCount: 1,
      offset: 0,
      totals: {
        current: {
          sessions: 100,
          totalUsers: null,
          engagedSessions: 0,
          sessionKeyEventRate: 0.04,
        },
        previous: {
          sessions: 50,
          totalUsers: 40,
          engagedSessions: 12,
          sessionKeyEventRate: 0.02,
        },
      },
      coverage: { current: { thresholding: true }, previous: {} },
    };
  };
  const box = w.document.createElement('div');
  el.append(box);
  await w.gaPanel(box, 'abc');
  assert.equal(calls[0][0], '/web/brandAnalyticsStatus');
  assert.equal(calls.length, 2);
  assert.equal(box.querySelector('img'), null);
  assert.match(box.textContent, /soglie/);
  const form = box.querySelector('form');
  assert(form.elements.keyEvent.disabled);
  const filters = form.querySelector('[data-more]');
  assert(form.querySelector('[data-options]').hidden);
  filters.click();
  assert.equal(filters.getAttribute('aria-expanded'), 'true');
  form.elements.group.value = 'landing';
  form.elements.group.onchange();
  form.elements.keyEvent.value = 'open_store';
  form.elements.traffic.value = 'googleOrganic';
  form.elements.countryId.value = 'IT';
  form.requestSubmit();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls.at(-1), [
    '/web/brandAnalyticsReport',
    {
      brandId: 'abc',
      version: 8,
      group: 'landing',
      countryId: 'IT',
      traffic: 'googleOrganic',
      keyEvent: 'open_store',
    },
  ]);
  assert.equal(filters.getAttribute('aria-expanded'), 'false');
  const totals = box.querySelectorAll('.metric-grid .metric-item');
  assert.equal(totals[1].querySelector('strong').textContent, '0');
  assert.equal(totals[2].querySelector('strong').textContent, '—');
  assert.match(totals[4].textContent, /4%\s*\+2 pp/);
  assert.match(
    totals[4].parentElement.querySelector('[role=tooltip]').textContent,
    /2%/,
  );
  const match = box.querySelector('[data-match-dates]');
  assert(match.hidden);
  box.parentElement.dataset.startDate = '2026-03-01';
  box.parentElement.dataset.endDate = '2026-03-28';
  match.hidden = false;
  match.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.at(-1)[1].startDate, '2026-03-01');
  assert.equal(calls.at(-1)[1].endDate, '2026-03-28');
  assert.equal(calls.at(-1)[1].traffic, 'googleOrganic');
});
function insightWindow(t) {
  const dom = new JSDOM('<div id="view"></div>', {
    runScripts: 'outside-only',
  });
  t.after(() => dom.window.close());
  const w = dom.window;
  w.esc = (x) =>
    String(x)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  w.toast = (msg) => assert.fail(msg);
  w.showError = (_, e) => {
    throw e;
  };
  w.eval(
    [
      'ui.js',
      'analytics-controls.js',
      'analytics-loading.js',
      'web-csv.js',
      'web.js',
      'web-insights.js',
    ]
      .map((file) => fs.readFileSync(__dirname + '/public/' + file, 'utf8'))
      .join('\n'),
  );
  return w;
}

test('GA4 management lists only candidates and writes the selected apps with both revisions. Revoked consent preserves recovery.', async (t) => {
  const w = insightWindow(t);
  const el = w.document.querySelector('#view');
  w.state = { canManageTeam: true };
  w.toast = () => {};
  const calls = [];
  let revoked = false;
  w.api = async (path, { body }) => {
    calls.push([path, JSON.parse(body)]);
    if (revoked && path.endsWith('brandAnalyticsStreams'))
      throw Error('Expired grant');
    return {
      version: 8,
      brandVersion: 3,
      website: 'https://example.org',
      propertyId: '42',
      streamId: '11',
      state: 'connected',
      configured: true,
      environment: 'production',
      appStreams: [],
      availableApps: [
        {
          platform: 'ios',
          streamId: '12',
          appId: 'org.example.ios',
          streamName: '<img src=x>',
        },
        {
          platform: 'android',
          streamId: '13',
          appId: 'org.example.android',
          streamName: 'main',
        },
      ],
    };
  };
  await w.gaSettings(el, 'one', (fn) => fn);
  assert.equal(el.querySelector('img'), null);
  el.querySelector('[data-native]').click();
  el.querySelector('[data-live-web]').click();
  el.querySelector('[data-save-platforms]').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls[1], [
    '/web/brandAnalyticsConnect',
    {
      brandId: 'one',
      brandVersion: 3,
      version: 8,
      streamId: '11',
      appStreamIds: ['12'],
      realtimeWeb: true,
    },
  ]);
  revoked = true;
  await w.gaSettings(el, 'one', (fn) => fn);
  assert.equal(calls.at(-1)[1].localOnly, true);
  assert(el.querySelector('[data-unlink]'));
  assert(el.querySelector('select[name=propertyId]:disabled'));
  assert.equal(el.querySelector('[name=environment]').value, 'production');
  assert.match(el.textContent, /42 · Da ricollegare/);
  assert(!new w.FormData(el.querySelector('form')).has('propertyId'));
  assert.equal(el.querySelector('[data-save-platforms]'), null);
});
test('SEO daily chart resolves nearest date with pointer or keyboard, including missing and zero', (t) => {
  const w = insightWindow(t);
  const el = w.document.querySelector('#view');
  const range = { startDate: '2026-03-01', endDate: '2026-03-03' };
  const points = [12, null, 0].map((clicks, i) => ({
    date: '2026-03-0' + (i + 1),
    metrics: { clicks },
  }));
  w.webChart(
    el,
    { dates: { current: range }, trend: { current: points } },
    'clicks',
    false,
  );
  assert.equal(el.querySelector('table'), null);
  const slider = el.querySelector('[role=slider]');
  slider.getBoundingClientRect = () => ({ left: 10, width: 400 });
  slider.onpointermove({ clientX: 210 });
  assert.match(slider.getAttribute('aria-valuetext'), /02\/03\/2026.*—/);
  slider.onpointerdown({ clientX: 810 });
  assert.match(slider.getAttribute('aria-valuetext'), /03\/03\/2026.*0/);
  slider.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Home' }));
  assert.match(slider.getAttribute('aria-valuetext'), /01\/03\/2026.*12/);
  assert.equal(w.deltaLabel(7, 0), '+7 · % n.d.');
});

test('SEO CTR uses one fractional scale for both periods, with zero and missing separately', (t) => {
  const w = insightWindow(t);
  const el = w.document.querySelector('#view');
  const current = { startDate: '2026-03-04', endDate: '2026-03-06' };
  const previous = { startDate: '2026-03-01', endDate: '2026-03-03' };
  const points = (values, start) =>
    values.map((ctr, i) => ({
      date: '2026-03-0' + (i + start),
      metrics: { ctr },
    }));
  function render(now, before) {
    w.webChart(
      el,
      {
        dates: { current, previous },
        trend: { current: points(now, 4), previous: points(before, 1) },
      },
      'ctr',
      !!before.length,
    );
    return el.querySelector('.web-chart small').textContent;
  }
  assert.equal(render([0.008, null, 0], [0.012, 0.004, 0]), '1,32%');
  const slider = el.querySelector('[role=slider]');
  slider.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Home' }));
  assert.match(slider.getAttribute('aria-valuetext'), /0,8%.*1,2%/);
  slider.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'ArrowRight' }));
  assert.equal(el.querySelector('.trend-point').hidden, true);
  slider.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'End' }));
  assert.match(slider.getAttribute('aria-valuetext'), /0%/);
  assert.equal(w.compactChange(0.012, 0.008, 'ctr'), '+0,4 pp');
  assert.equal(render([0], []), '1%');
  assert.doesNotMatch(el.innerHTML, /NaN|Infinity/);
  assert.equal(render([1], []), '100%');
});

test('the CTR reading gives clicks and impressions, with 0/0 unavailable, and survives a table change', (t) => {
  const w = insightWindow(t);
  const el = w.document.querySelector('#view');
  const { metrics } = require('./search-report.cjs');
  const day = (date, clicks, impressions) => ({
    date,
    metrics: metrics({ clicks, impressions }),
  });
  w.webChart(
    el,
    {
      dates: {
        current: { startDate: '2026-03-04', endDate: '2026-03-06' },
        previous: { startDate: '2026-03-01', endDate: '2026-03-03' },
      },
      trend: {
        current: [
          day('2026-03-04', 1, 100),
          day('2026-03-05', 0, 100),
          day('2026-03-06', 0, 0),
        ],
        previous: [
          day('2026-03-01', 2, 100),
          day('2026-03-02', 1, 50),
          { date: '2026-03-03', metrics: null },
        ],
      },
    },
    'ctr',
    true,
  );
  const slider = el.querySelector('[role=slider]');
  const read = (key) => {
    slider.dispatchEvent(new w.KeyboardEvent('keydown', { key }));
    return slider.getAttribute('aria-valuetext');
  };
  assert.match(
    read('Home'),
    /04\/03\/2026 1% 1 clic · 100 impressioni.*01\/03\/2026 2% 2 clic · 100 impressioni/,
  );
  assert.match(read('ArrowRight'), /05\/03\/2026 0% 0 clic · 100 impressioni/);
  assert.match(
    read('End'),
    /06\/03\/2026 — \(CTR non disponibile\) 0 clic · 0 impressioni.*03\/03\/2026 —$/,
  );
  // The reserved space depends on the report. A day without data keeps it.
  const key = el.querySelector('.chart-key');
  for (const press of ['Home', 'ArrowRight', 'End']) {
    read(press);
    assert.equal(el.querySelector('.chart-key'), key);
    assert(key.classList.contains('with-volume'));
  }
  slider.getBoundingClientRect = () => ({ left: 0, width: 200 });
  slider.onpointerdown({ clientX: 0, pointerType: 'touch' });
  assert.match(slider.getAttribute('aria-valuetext'), /1 clic · 100/);
});

test('GA4 setup uses the server defaults. The switch draft can be undone and sends reviewed IDs once', async (t) => {
  const w = insightWindow(t);
  const el = w.document.querySelector('#view');
  w.state = { canManageTeam: true };
  w.toast = () => {};
  const selected = [];
  const apps = [
    {
      streamId: '2',
      platform: 'ios',
      appId: 'org.example.app',
      streamName: 'Main iOS',
    },
    {
      streamId: '3',
      platform: 'android',
      appId: 'org.example.app',
      streamName: 'Main Android',
    },
    {
      streamId: '4',
      platform: 'android',
      appId: 'org.other.app',
      streamName: 'Other',
    },
  ];
  const pending = {
    environment: 'production',
    propertyName: 'Example',
    appStreams: apps,
    streams: [
      { streamId: '1', host: 'www.example.org', streamName: 'Website' },
    ],
  };
  const data = {
    website: 'https://www.example.org',
    configured: true,
    version: 2,
    brandVersion: 3,
    state: 'select_stream',
    pending,
    defaults: {
      webStreamId: '1',
      realtimeWeb: true,
      automaticApps: true,
      appStreamIds: ['2', '3'],
      reasons: { 2: 'store', 3: 'store', 4: 'review' },
    },
  };
  w.api = async (path, { body }) => {
    if (path.endsWith('brandAnalyticsConnect')) selected.push(JSON.parse(body));
    return data;
  };
  await w.gaSettings(el, 'one', (f) => f);
  const find = (s) => el.querySelector(s);
  assert.equal(find('[data-stream]').value, '1');
  assert.equal(find('[data-link]').disabled, false);
  assert.equal(el.querySelectorAll('[role="switch"]:checked').length, 3);
  assert.equal(find('[value="4"]').checked, false);
  assert.match(find('[data-count]').textContent, /3 su 4 selezionate/);
  const info = find('.info-trigger');
  info.focus();
  assert.equal(info.getAttribute('aria-expanded'), 'true');
  info.dispatchEvent(
    new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );
  assert.equal(info.getAttribute('aria-expanded'), 'false');
  find('[data-native]').click();
  assert.match(find('[data-count]').textContent, /2 su 4/);
  find('[data-undo]').click();
  assert.equal(find('[data-native]').checked, true);
  find('[data-link]').click();
  find('[data-link]').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(selected, [
    {
      brandId: 'one',
      brandVersion: 3,
      version: 2,
      streamId: '1',
      appStreamIds: ['2', '3'],
      realtimeWeb: true,
      automaticApps: true,
    },
  ]);
  find('[data-native]').click();
  find('[data-link]').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(selected[1].automaticApps, undefined);
  assert.deepEqual(selected[1].appStreamIds, ['3']);
});

test('GA4 keeps saved off switches, restores automatic apps only on request, and readers see no credentials or controls', async (t) => {
  const w = insightWindow(t);
  w.state = { canManageTeam: true };
  w.toast = () => {};
  const el = w.document.querySelector('#view');
  const app = {
    streamId: '2',
    platform: 'ios',
    appId: 'org.example',
    streamName: 'Sample',
  };
  const data = {
    website: 'https://www.example.org',
    configured: true,
    propertyId: '77',
    streamId: '1',
    version: 2,
    brandVersion: 3,
    environment: 'production',
    state: 'connected',
    platformsConfigured: true,
    appStreams: [],
    realtimeWeb: false,
  };
  const calls = [];
  w.api = async (path, { body }) => {
    calls.push(JSON.parse(body));
    if (path.endsWith('brandAnalyticsStatus'))
      return { ...data, appStreams: [app] };
    return {
      ...data,
      availableApps: [app],
      automaticAppStreamIds: ['2'],
      defaults: {
        webStreamId: '1',
        realtimeWeb: false,
        automaticApps: false,
        appStreamIds: [],
        reasons: { 2: 'excluded' },
      },
    };
  };
  const find = (s) => el.querySelector(s);
  await w.gaSettings(el, 'one', (f) => f);
  assert.equal(find('[data-ga-actions]').hidden, true);
  assert.equal(find('[role="switch"]:checked'), null);
  assert.equal(find('.ga-connection').open, false);
  find('[data-auto-apps]').click();
  assert.equal(find('[data-ga-actions]').hidden, false);
  assert.equal(find('[data-native]').checked, true);
  assert.equal(find('[data-live-web]').checked, false);
  find('[data-save-platforms]').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[1].automaticApps, true);
  assert.equal(calls[1].realtimeWeb, false);
  w.state.canManageTeam = false;
  await w.gaSettings(el, 'one', (f) => f);
  assert.equal(
    find('input,form,[data-unlink],[data-auto-apps],[data-properties]'),
    null,
  );
  assert.equal(el.querySelectorAll('.ga-platform').length, 2);
  assert(find('[data-open]'));
});

test('GA4 property chooser keeps the existing grant until explicit confirmation', async (t) => {
  const w = insightWindow(t);
  const el = w.document.querySelector('#view');
  w.state = { canManageTeam: true };
  w.toast = () => {};
  const scope = { brandId: 'one', brandVersion: 2, version: 4 };
  const base = {
    ...scope,
    website: 'https://example.org',
    configured: true,
    state: 'connected',
    propertyId: '42',
    streamId: '11',
    environment: 'production',
    selectProperty: true,
  };
  const selection = { source: 'pending', propertyId: '66' };
  const streams = [{ host: 'example.org', streamId: '12', streamName: 'Main' }];
  const properties = ['66', '77'].map((propertyId) => ({
    propertyId,
    propertyName: 'Same',
    accountName: '<img src=x>',
    streams,
  }));
  const writes = [];
  w.api = async (path, { body }) => {
    const args = JSON.parse(body);
    if (path.endsWith('brandAnalyticsProperties'))
      return {
        ...base,
        source: 'pending',
        selectionEnvironment: 'production',
        properties,
      };
    if (path.endsWith('brandAnalyticsConnect')) {
      writes.push(args);
      return {};
    }
    if (!args.selection) return base;
    assert.deepEqual(args, {
      ...scope,
      selection: { ...selection, propertyId: args.selection.propertyId },
    });
    return {
      ...base,
      selectProperty: false,
      selection: args.selection,
      pending: {
        ...selection,
        propertyName: 'Same',
        environment: 'production',
        streams,
        appStreams: [],
      },
      defaults: {
        webStreamId: '12',
        appStreamIds: [],
        automaticApps: true,
        realtimeWeb: true,
      },
    };
  };
  const find = (s) => el.querySelector(s);
  await w.gaSettings(el, 'one', (fn) => fn);
  assert(!find('img'));
  assert.match(el.textContent, /42 non è disponibile/);
  assert(find('select[name=propertyId]').disabled);
  assert(!find('[data-link]'));
  properties.push({ ...properties[0], propertyId: '42' });
  await w.gaSettings(el, 'one', (fn) => fn);
  const picker = find('select[name=propertyId]');
  assert.equal(picker.value, '42');
  assert.equal(picker.disabled, false);
  assert.equal(picker.options.length, 4);
  assert.match(picker.options[1].textContent, /Same.*66/);
  picker.value = '66';
  await picker.onchange();
  assert.match(el.textContent, /da 42 a 66/);
  assert.equal(find('[data-stream]').value, '12');
  assert.equal(writes.length, 0);
  await find('[data-link]').onclick();
  assert.deepEqual(writes, [
    {
      ...scope,
      selection,
      streamId: '12',
      appStreamIds: [],
      automaticApps: true,
      realtimeWeb: true,
    },
  ]);
  properties.length = 0;
  await w.gaSettings(el, 'one', (fn) => fn);
  assert.match(el.textContent, /Nessuna proprietà accessibile/);
  assert(!find('[data-link]'));
});

test('GA4 first consent requests the environment without asking for an ID', async (t) => {
  const w = insightWindow(t);
  const el = w.document.querySelector('#view');
  w.state = { canManageTeam: true };
  const site = {
    version: 0,
    brandVersion: 2,
    state: 'disconnected',
    configured: true,
    website: 'https://example.org',
  };
  w.api = async () => site;
  await w.gaSettings(el, 'one', (fn) => fn);
  assert(!el.querySelector('input[name=propertyId]'));
  assert(el.querySelector('form select[name=environment]'));
  assert.match(el.textContent, /example.org/);
});

test('Existing Analytics access lists properties on demand and preserves the saved choice', async (t) => {
  const w = insightWindow(t);
  const el = w.document.querySelector('#view');
  w.state = { canManageTeam: true };
  const find = (s) => el.querySelector(s);
  let dirty = false,
    lists = 0;
  const site = {
    brandId: 'one',
    brandVersion: 2,
    version: 4,
    website: 'https://example.org',
    configured: true,
    state: 'connected',
    propertyId: '42',
    streamId: '11',
    environment: 'production',
    appStreams: [],
  };
  const streams = [{ host: 'example.org', streamId: '11', streamName: 'Main' }];
  const properties = ['66', '42'].map((propertyId) => ({
    propertyId,
    propertyName: 'Example',
    accountName: 'Team',
    streams,
  }));
  w.api = async (path, { body }) => {
    if (path.endsWith('brandAnalyticsProperties')) {
      lists++;
      return {
        ...site,
        source: 'active',
        selectionEnvironment: 'production',
        properties,
      };
    }
    assert(path.endsWith('brandAnalyticsStreams'));
    const { selection } = JSON.parse(body);
    if (!selection) return site;
    assert.deepEqual(selection, { propertyId: '42', source: 'active' });
    return {
      ...site,
      selection,
      pending: { ...site, streams },
      defaults: {
        webStreamId: '11',
        appStreamIds: [],
        automaticApps: false,
        realtimeWeb: false,
      },
    };
  };
  await w.gaSettings(el, 'one', (fn) => () => dirty ? undefined : fn());
  assert.equal(lists, 0);
  await find('[data-properties]').onclick();
  assert.equal(lists, 1);
  const picker = find('.ga-picker select');
  assert.equal(picker.value, '42');
  assert.equal(find('[data-stream]').value, '11');
  assert.equal(find('[data-live-web]').checked, false);
  dirty = true;
  picker.value = '66';
  await picker.onchange();
  assert.equal(picker.value, '42');
  dirty = false;
  await find('[data-cancel-choice]').onclick();
  assert(!find('.ga-picker'));
  assert(find('[data-properties]'));
});
