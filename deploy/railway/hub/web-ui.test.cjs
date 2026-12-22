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
          (k) => ({ date: q.startDate, query: term, page }[k])
        );
        return { rows: [{ ...metric, keys }] };
      },
      input,
      new Date('2026-03-03T19:00:00Z')
    );
    return {
      ...data,
      offset: 0,
      rowCount: data.rows.length,
      fetchedAt: '2026-03-03T19:00:00Z',
    };
  };
  w.eval(read('web-csv.js') + '\n' + read('web.js'));
  await w.webAnalytics($('#view'), 'one');
  assert.equal($('[data-measure="clicks"] strong').textContent, '20');
  $('[data-measure="ctr"]').click();
  assert.match($('svg').getAttribute('aria-label'), /^CTR/);
  assert.equal($('img'), null);
  $('input[name="country"]').value = 'ITA';
  $('[data-key="query"]').click();
  await new Promise((resolve) => setImmediate(resolve));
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
});
