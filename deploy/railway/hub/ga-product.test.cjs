const test = require('node:test');
const assert = require('node:assert/strict');
const { productReport, selection } = require('./ga-product.cjs');
const { nativeStreams } = require('./ga.cjs');
const now = new Date('2026-03-30T22:30:00Z');
const site = {
  brandId: 'one',
  propertyId: '42',
  version: 7,
  host: 'www.example.org',
  streamId: '11',
  appStreams: [
    { streamId: '12', appId: 'org.example.app', platform: 'ios' },
    { streamId: '13', appId: 'org.example.app', platform: 'android' },
  ],
  timeZone: 'Europe/Rome',
  realtimeWeb: true,
};
function reader(calls = [], reject) {
  return {
    request: async ({ data: q, url }) => {
      calls.push(q);
      const dims = q.dimensions?.map((d) => d.name) || [];
      const live = url.endsWith(':runRealtimeReport');
      if (reject && dims.includes(reject)) throw new Error('unavailable');
      const metrics = q.metrics.map((m) => m.name);
      if (live && dims.includes('eventName'))
        assert.deepEqual(metrics, ['eventCount']);
      const rows = [];
      const one = (p, n, event = 'open_item') =>
        rows.push({
          dimensionValues: dims.map((k) => ({
            value:
              {
                platform: p,
                eventName: event,
                minutesAgo: '01',
                date: q.dateRanges?.[0].endDate.replaceAll('-', ''),
                country: 'Italy',
                newVsReturning: 'returning',
                streamId: '12',
                appVersion: '1.0',
              }[k] || 'other',
          })),
          metricValues: metrics.map((name) => ({
            value: name === 'eventCount' ? '77' : String(n),
          })),
        });
      if (!dims.length) one('web', 9);
      else if (dims.includes('platform')) {
        one('web', 4);
        one('iOS', 6);
        one('Android', 0);
      } else if (dims.includes('eventName')) {
        one('web', 3);
        one('web', 0, 'item_closed');
      } else one('web', 4);
      return {
        data: {
          rows,
          rowCount: rows.length,
          metadata: live
            ? {}
            : { subjectToThresholding: true, timeZone: site.timeZone },
        },
      };
    },
  };
}
test('Only app streams of the selected property with an exact native identifier are candidates', () => {
  const ios = {
    type: 'IOS_APP_DATA_STREAM',
    iosAppStreamData: { bundleId: 'org.example.app' },
    name: 'properties/42/dataStreams/12',
  };
  const rows = nativeStreams(
    [
      ios,
      { ...ios, name: 'properties/43/dataStreams/21' },
      { ...ios, name: ios.name + '/456' },
      { ...ios, iosAppStreamData: {} },
      { ...ios, type: 'WEB_DATA_STREAM' },
    ],
    '42',
  );
  assert.deepEqual(rows, [
    { ...site.appStreams[0], streamName: 'org.example.app' },
  ]);
});
test('Web retains host and stream restrictions, device mobile does not select native apps', () => {
  for (const platform of ['web', 'android', 'ios', 'all']) {
    const { restriction, selected } = selection(site, {
      group: 'usage',
      platform,
      device: 'mobile',
      countryId: 'it',
    });
    const [branches, market, device] = restriction.andGroup.expressions;
    assert.equal(
      branches.orGroup.expressions.length,
      platform === 'all' ? 3 : 1,
    );
    assert.equal(device.filter.fieldName, 'deviceCategory');
    assert.equal(market.filter.stringFilter.value, 'IT');
    for (const [i, expr] of branches.orGroup.expressions.entries()) {
      const actual = Object.fromEntries(
        expr.andGroup.expressions.map(({ filter }) => [
          filter.fieldName,
          filter.stringFilter.value,
        ]),
      );
      const s = selected[i];
      assert.deepEqual(actual, {
        streamId: s.streamId,
        platform: s.platform,
        ...(s.platform === 'web' ? { hostName: site.host } : {}),
      });
    }
  }
  for (const bad of [
    { streamId: '999' },
    { streamId: '11', platform: 'android' },
    { platform: 'web', appVersion: '1' },
  ])
    assert.throws(() => selection(site, bad), { status: 409 });
});
test('Totals are independent from daily and platform rows, previous dates span the DST boundary, zero is real', async () => {
  for (const days of [7, 28, 30, 90]) {
    const calls = [];
    const d = await productReport(
      reader(calls),
      site,
      { group: 'usage', days },
      now,
    );
    assert.equal(d.dates.current.endDate, '2026-03-30');
    assert.equal(
      Date.parse(d.dates.current.startDate) -
        Date.parse(d.dates.previous.startDate),
      days * 86400000,
    );
    assert.equal(d.totals.current.activeUsers, 9);
    assert.equal(
      d.rows.find((r) => r.keys.platform === 'android').current.activeUsers,
      0,
    );
    assert.equal(d.trend.current.length, 1);
    assert.equal(d.breakdown[1].keys.platform, 'ios');
    assert.equal(d.coverage.current.thresholding, true);
    assert.equal(
      calls.filter((q) => !q.dimensions && q.metrics[0].name === 'activeUsers')
        .length,
      2,
    );
    assert.equal(d.activeWindows.active28DayUsers, 9);
    assert.equal(d.activeWindows.endDate, d.dates.current.endDate);
  }
  const calls = [];
  const d = await productReport(
    reader(calls),
    site,
    {
      group: 'usage',
      eventName: 'open_item',
      compare: false,
      streamId: '12',
      appVersion: '1.0',
      startDate: '2026-02-28',
      endDate: '2026-03-03',
    },
    now,
  );
  assert.equal(d.dates.previous, null);
  assert.equal(d.totals.previous, null);
  assert(
    calls.every(
      (q) =>
        q.dateRanges[0].endDate === '2026-03-03' &&
        JSON.stringify(q.dimensionFilter).includes('open_item'),
    ),
  );
  for (const patch of [
    { days: 7, startDate: '2026-02-01' },
    { startDate: '2026-02-30', endDate: '2026-03-01' },
    { minutes: 5 },
    { offset: 100 },
    { group: 'features', eventName: 'open_item' },
  ])
    await assert.rejects(
      productReport(reader(), site, { group: 'usage', ...patch }, now),
    );
});
test('Feature share uses active users over the same whole window and retains native occurrence and user counts', async () => {
  const d = await productReport(reader(), site, { group: 'features' }, now);
  assert.equal(d.rows[0].current.activeShare, 3 / 9);
  assert.equal(d.rows[1].current.activeShare, 0);
  assert.equal(d.rows[0].current.eventCount, 77);
  assert.equal(d.breakdown.length, 3);
  for (const group of ['audience', 'starts', 'versions', 'acquisition']) {
    const calls = [];
    const r = await productReport(reader(calls), site, { group }, now);
    assert(r.rows.length);
    if (group === 'starts')
      assert(
        calls.every((q) =>
          JSON.stringify(q.dimensionFilter).includes('first_open'),
        ),
      );
  }
});
test('Realtime is stream-scoped and isolates missing sections, with explicit web scope and no historical filters', async () => {
  const calls = [],
    scope = { ...site, realtimeWeb: false };
  const live = await productReport(
    reader(calls, 'country'),
    scope,
    { group: 'realtime', minutes: 5 },
    now,
  );
  assert.equal(live.coverage.webExcluded, true);
  assert.equal(live.totals.activeUsers, 9);
  assert.deepEqual(live.coverage.failed, ['country']);
  assert.equal(live.events[0].values.activeUsers, undefined);
  assert(
    calls.every(
      (q) =>
        !q.dateRanges &&
        !JSON.stringify(q.dimensionFilter).includes('"web"') &&
        q.minuteRanges[0].startMinutesAgo === 4,
    ),
  );
  await assert.rejects(
    productReport(reader(), scope, { group: 'realtime', platform: 'web' }, now),
    { status: 409 },
  );
  await assert.rejects(
    productReport(reader(), site, { group: 'realtime', days: 7 }, now),
  );
  await assert.rejects(
    productReport(
      reader(),
      site,
      { group: 'realtime', eventName: 'open_item' },
      now,
    ),
  );
});

test('Rank and filter the full event list before slicing the requested page', async () => {
  const auth = {
    request: async ({ data: q }) => {
      const dims = q.dimensions || [];
      const rows = Array.from({ length: dims.length ? 103 : 1 }, (_, i) => ({
        dimensionValues: dims.map((d) => ({
          value:
            d.name === 'platform'
              ? 'web'
              : i === 0
                ? 'session_start'
                : 'step_' + i,
        })),
        metricValues: q.metrics.map((m) => ({
          value: String(m.name === 'eventCount' ? i : 103 - i),
        })),
      }));
      return { data: { rows, rowCount: rows.length } };
    },
  };
  const params = {
    group: 'features',
    rankBy: 'eventCount',
    eventKind: 'actions',
    compare: false,
  };
  const result = await productReport(auth, site, params, now);
  assert.equal(result.rowCount, 102);
  assert.equal(result.rows[0].keys.eventName, 'step_102');
  assert.equal(result.rows[0].automatic, false);
  assert.equal(result.nextOffset, 100);
  const end = await productReport(auth, site, { ...params, offset: 100 }, now);
  assert.deepEqual(
    end.rows.map((r) => r.keys.eventName),
    ['step_2', 'step_1'],
  );
  assert.equal(end.breakdown.length, 2);
  assert.equal(end.nextOffset, null);
  await assert.rejects(
    productReport(auth, site, { ...params, group: 'usage' }, now),
  );
});
