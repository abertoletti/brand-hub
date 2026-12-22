const test = require('node:test');
const assert = require('node:assert/strict');
const { matchingStream, metadata } = require('./ga.cjs');
const { gaReport } = require('./ga-report.cjs');
const { validateGoal, evaluate, scopedUrl } = require('./seo.cjs');
const { googleFailure } = require('./search-console.cjs');
const website = 'https://www.example.org';
const site = {
  brandId: 'test',
  propertyId: '42',
  streamId: '1122',
  host: 'www.example.org',
  timeZone: 'Europe/Rome',
  keyEvents: ['book'],
};
const now = new Date('2026-03-30T22:30:00Z');
const stream = {
  name: 'properties/42/dataStreams/1122',
  type: 'WEB_DATA_STREAM',
  webStreamData: { defaultUri: website },
};
test('scope is exact for GA4 and follows the property for Google index checks', async () => {
  assert(matchingStream(website, stream));
  for (const wrong of [
    'https://other.example.org',
    'https://www.example.org.evil',
    'https://www.example.org/path',
  ])
    assert(!matchingStream(wrong, stream));
  assert(!matchingStream(website, { ...stream, type: 'IOS_APP_DATA_STREAM' }));
  assert.equal(scopedUrl(website, 'sc-domain:example.org'), website + '/');
  for (const url of [
    'ftp://www.example.org',
    'https://example.org.evil',
    'https://user@www.example.org',
    website + '/outside/../other#hash',
  ])
    assert.throws(() => scopedUrl(url, 'sc-domain:example.org'));
  assert.throws(() => scopedUrl(website + '/blog/../out', website + '/blog/'));
  const testApi = {
    request: async ({ url, params }) => {
      if (url.endsWith('/dataStreams'))
        return {
          data: params.pageToken
            ? { dataStreams: [stream] }
            : { dataStreams: [], nextPageToken: 'two' },
        };
      if (url.endsWith('/keyEvents'))
        return { data: { keyEvents: [{ eventName: 'book' }] } };
      return { data: { name: 'properties/42', timeZone: site.timeZone } };
    },
  };
  const result = await metadata(testApi, '42', website);
  assert.deepEqual(result.keyEvents, ['book']);
  assert.equal(result.streams.length, 1);
  await assert.rejects(metadata(testApi, '77', website), { status: 403 });
});

test('goals validate units, dates and target direction and keep missing evidence unknown', () => {
  const goal = {
    deadline: '2026-06-30',
    metric: 'position',
    baseline: 10,
    target: 5,
    expectedUrl: website + '/',
  };
  const prop = 'sc-domain:example.org';
  assert.deepEqual(validateGoal(goal, prop), goal);
  for (const patch of [
    { deadline: '2026-06-31' },
    { target: 12 },
    { metric: 'ctr', target: 15 },
    { metric: 'clicks', target: 20.9 },
  ])
    assert.throws(() => validateGoal({ ...goal, ...patch }, prop));
  const data = {
    totals: { current: { position: 4 } },
    rows: [],
    coverage: { partial: false },
  };
  assert.equal(evaluate(goal, data).reached, true);
  assert.equal(evaluate(goal, data).expectedPage, null);
  assert.equal(
    evaluate(goal, { ...data, coverage: { partial: true } }).reached,
    null
  );
  assert.equal(
    evaluate(goal, { ...data, totals: { current: null } }).reached,
    null
  );
});

test('GA4 default reports use completed property dates, separate totals and explicit threshold warnings', async () => {
  const api = {
    request: async ({ data: q }) => {
      assert.deepEqual(
        q.metrics.map((m) => m.name),
        ['eventCount', 'totalUsers', 'keyEvents']
      );
      const current = q.dateRanges[0].endDate === '2026-03-30';
      const metricValues = [q.dimensions ? '40' : '501', '10', '4'].map(
        (value) => ({ value })
      );
      return {
        data: {
          rowCount: current ? 5001 : 1,
          rows: [
            {
              metricValues,
              dimensionValues: ['1122', 'web', current ? 'book' : 'start'].map(
                (value) => ({ value })
              ),
            },
          ],
          metadata: {
            dataLossFromOtherRow: true,
            samplingMetadatas: [{}],
            subjectToThresholding: true,
          },
        },
      };
    },
  };
  const report = await gaReport(api, site, {}, now);
  assert.deepEqual(report.dates.current, {
    startDate: '2026-03-03',
    endDate: '2026-03-30',
  });
  assert.equal(report.rows[0].current.eventCount, 40);
  assert.equal(report.rows[0].previous, null);
  assert.equal(report.rows[1].current, null);
  assert.equal(report.totals.current.eventCount, 501);
  for (const k of ['truncated', 'sampled', 'otherRow', 'thresholding'])
    assert.equal(report.coverage.current[k], true);
  assert(!report.coverage.previous.truncated);
  for (const invalid of [
    { keyEvent: 'book' },
    { group: 'sources', keyEvent: 'missing' },
    { startDate: '2026-03-30', endDate: '2026-03-31' },
  ])
    await assert.rejects(gaReport(api, site, invalid, now), { status: 400 });
});

test('daily series align by elapsed calendar day including DST and missing dates', async () => {
  const api = {
    request: async ({ data: q }) => {
      const dates =
        q.dateRanges[0].startDate === '2026-03-29'
          ? ['20260330', '20260329']
          : ['20260328'];
      return {
        data: {
          rows: dates.map((value) => ({
            dimensionValues: [{ value }],
            metricValues: [{ value: '4' }],
          })),
        },
      };
    },
  };
  const { rows } = await gaReport(api, site, { group: 'daily', days: 2 }, now);
  assert.deepEqual(rows[1].keys, {
    currentDate: '20260330',
    previousDate: '20260328',
  });
  assert.equal(rows[0].previous, null);
  assert.equal(rows[0].current.keyEvents, null);
});
test('provider quota, permission and transient errors are recoverable and do not echo provider data', () => {
  for (const [status, expected] of [
    [400, 400],
    [401, 403],
    [403, 403],
    [404, 404],
    [429, 429],
    [500, 503],
  ]) {
    assert.throws(
      () =>
        googleFailure(
          { response: { status, data: { error: 'private-token' } } },
          'GA4'
        ),
      (e) => e.status === expected && !e.message.includes('private-token')
    );
  }
});
