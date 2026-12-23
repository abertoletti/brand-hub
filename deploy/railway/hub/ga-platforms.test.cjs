const test = require('node:test');
const assert = require('node:assert/strict');
const { platformPlan } = require('./ga-platforms.cjs');

const web = { streamId: '1', host: 'www.example.org', streamName: 'Main site' };
const ios = {
  streamId: '2',
  platform: 'ios',
  appId: 'org.example.app',
  streamName: 'Example iOS',
};
const android = {
  ...ios,
  streamId: '3',
  platform: 'android',
  streamName: 'Example Android',
};
const info = { streams: [web], appStreams: [ios, android] };
const select = (patch, previous, packages) =>
  platformPlan({ ...info, ...patch }, 'production', previous, packages);

test('one production site and its native pair default to on, with or without a linked project', () => {
  for (const packages of [[], [android.appId]]) {
    const plan = select({}, null, packages);
    assert.deepEqual(plan.appStreamIds, ['2', '3']);
    assert.equal(plan.webStreamId, '1');
    assert.equal(plan.realtimeWeb, true);
    assert.equal(plan.automaticApps, true);
    assert.equal(plan.reasons['2'], packages.length ? 'store' : 'domain');
  }
  assert.deepEqual(select({}, { streamId: '1' }), select({}));
  assert.deepEqual(select({}, null, ['org.other.product']).appStreamIds, []);
});
test('shared, ambiguous and non-production streams need review', () => {
  const plan = select({
    streams: [web, { ...web, streamId: '9' }],
    appStreams: [
      ios,
      android,
      { ...android, streamId: '4' },
      { ...ios, streamId: '5', appId: 'org.example.app.debug' },
      { ...ios, streamId: '6', appId: 'org.example.other' },
    ],
  });
  assert.equal(plan.webStreamId, null);
  assert.equal(plan.realtimeWeb, false);
  assert.deepEqual(plan.appStreamIds, ['2']);
  assert.deepEqual(plan.reasons, {
    2: 'domain',
    3: 'duplicate',
    4: 'duplicate',
    5: 'test',
    6: 'review',
  });
  assert.equal(
    select({ streams: [{ ...web, streamName: 'Shared web' }] }).realtimeWeb,
    false,
  );
  for (const blocked of [
    platformPlan(info, 'test'),
    select({ propertyName: 'Example staging' }),
  ]) {
    assert.deepEqual(blocked.appStreamIds, []);
    assert.equal(blocked.realtimeWeb, false);
  }
});
test('an automatic connection follows the same native ID on a new platform, without trusting changed or duplicate identities', () => {
  const active = {
    streamId: '1',
    realtimeWeb: false,
    appStreams: [ios],
    automaticApps: true,
    automaticAppIds: [ios.appId],
  };
  for (let i = 0; i < 2; i++) {
    const plan = select({}, active);
    assert.deepEqual(plan.appStreamIds, ['2', '3']);
    assert.equal(plan.reasons['3'], 'approved_id');
    assert.equal(plan.realtimeWeb, false);
  }
  for (const changed of [
    { ...ios, streamId: '8' },
    { ...ios, appId: 'org.other.app' },
    { ...ios, streamName: 'Sandbox' },
    { ...android, appId: 'org.other.app' },
  ])
    assert.deepEqual(
      select({ appStreams: [changed] }, active).appStreamIds,
      [],
    );
  assert.deepEqual(
    select(
      { appStreams: [ios, android, { ...android, streamId: '8' }] },
      active,
    ).appStreamIds,
    ['2'],
  );
  assert.deepEqual(select({ appStreams: [] }, active).appStreamIds, []);
  assert.deepEqual(active.appStreams, [ios]);
});
test('explicit empty and partial lists stay fixed, including after a stream ID change or a new candidate', () => {
  for (const list of [[], [ios], [android]]) {
    const active = { streamId: '1', appStreams: list, realtimeWeb: false };
    const plan = select({}, active);
    assert.equal(plan.automaticApps, false);
    assert.equal(plan.realtimeWeb, false);
    assert.deepEqual(
      plan.appStreamIds,
      list.map((s) => s.streamId),
    );
    assert.deepEqual(
      select(
        {
          appStreams: [
            { ...ios, streamId: '7' },
            { ...android, streamId: '8' },
          ],
        },
        active,
      ).appStreamIds,
      [],
    );
  }
  assert.equal(
    select(
      { streams: [{ ...web, streamId: '4' }] },
      { streamId: '1', realtimeWeb: true, appStreams: [] },
    ).realtimeWeb,
    false,
  );
});
