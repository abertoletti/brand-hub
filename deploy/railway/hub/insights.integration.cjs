const assert = require('node:assert/strict');
async function testInsights({
  call,
  cli,
  cliAs,
  browser,
  reader,
  growth,
  writer,
  manager,
  foreignId,
  oauth,
  callbackPath,
  brandId,
  brandVersion,
  version,
}) {
  const original = oauth.request;
  let expectedSource = 'google';
  const scope = { brandId, version };
  const url = 'https://www.example.org/1';
  const request = {
    ...scope,
    brandVersion,
    goalVersion: 0,
    goal: {
      intent: 'Shopping',
      country: 'ITA',
      device: 'MOBILE',
      queryRegex: '(?i)topic',
      excludeBrandRegex: '(?i)brand',
      expectedUrl: url,
      metric: 'ctr',
      baseline: 0.01,
      target: 0.025,
      deadline: '2027-05-01',
    },
  };
  const get = (name, args) => call(name, args, reader.key);
  const ui = (name, args) => browser('/web/' + name, args);
  const readNames = [
    'brandSeoGoalsList',
    'brandSeoGoalReport',
    'brandUrlInspection',
    'brandAnalyticsStatus',
    'brandAnalyticsReport',
  ];
  const permissions = (await get('brandStatus', {})).tools;
  for (const name of readNames) assert.ok(permissions.includes(name), name);
  for (const name of [
    'brandSeoGoalSave',
    'brandSeoGoalArchive',
    'brandAnalyticsProperties',
    'brandAnalyticsStreams',
    'brandAnalyticsConnect',
  ])
    assert.ok(!permissions.includes(name), name);
  await assert.rejects(get('brandSeoGoalSave', request));
  await assert.rejects(get('brandSeoGoalsList', { brandId: foreignId }));
  const saved = await call('brandSeoGoalSave', request, growth.key);
  const goals = await ui('brandSeoGoalsList', { brandId });
  assert.deepEqual(goals, await cli('web', 'goals', '--brand', brandId));
  assert.deepEqual(goals, await get('brandSeoGoalsList', { brandId }));
  assert.equal(goals.goals.length, 1);
  const record = {
    ...scope,
    goalId: saved.goalId,
    goalVersion: saved.goalVersion,
  };
  const edit = { ...request, ...record };
  const edited = await ui('brandSeoGoalSave', edit);
  assert.equal(edited.goalVersion, 2);
  await assert.rejects(call('brandSeoGoalSave', edit, writer.key));
  await assert.rejects(get('brandSeoGoalReport', record));
  record.goalVersion = 2;
  const gaScope = { brandId, version: 0, brandVersion };
  let gaConnection;
  let googleReads = 0;
  let denySaved = false;
  try {
    oauth.request = async (opts) => {
      googleReads++;
      if (opts.url.endsWith('index:inspect')) {
        assert.equal(opts.data.inspectionUrl, url);
        assert.equal(opts.data.siteUrl, 'sc-domain:example.org');
        return {
          data: {
            inspectionResult: {
              indexStatusResult: {
                coverageState: 'Indicizzata',
                verdict: 'PASS',
                googleCanonical: url,
                ignored: 'hidden',
              },
            },
          },
        };
      }
      if (opts.url.includes('analyticsadmin.googleapis.com')) {
        if (denySaved && opts.url.endsWith('/properties/123'))
          throw Object.assign(Error('forbidden'), {
            response: { status: 403, data: { error: { status: 'PERMISSION_DENIED' } } },
          });
        if (opts.url.endsWith('/accountSummaries'))
          return {
            data: {
              accountSummaries: [
                {
                  displayName: 'Team',
                  propertySummaries: [
                    { property: 'properties/123', displayName: 'Primary' },
                    { property: 'properties/456', displayName: 'Hidden' },
                  ],
                },
              ],
            },
          };
        if (opts.url.endsWith('/dataStreams'))
          return {
            data: {
              dataStreams: ['www.example.org', 'private.example.net']
                .map((host, i) => ({
                  name: 'properties/123/dataStreams/' + (55 + i),
                  displayName: 'Web ' + i,
                  type: 'WEB_DATA_STREAM',
                  webStreamData: { defaultUri: 'https://' + host },
                }))
                .concat([
                  {
                    name: 'properties/123/dataStreams/57',
                    type: 'IOS_APP_DATA_STREAM',
                    iosAppStreamData: { bundleId: 'org.example.mobile' },
                  },
                  {
                    name: 'properties/123/dataStreams/58',
                    type: 'ANDROID_APP_DATA_STREAM',
                    androidAppStreamData: { packageName: 'org.example.mobile' },
                  },
                  {
                    name: 'properties/123/dataStreams/59',
                    type: 'IOS_APP_DATA_STREAM',
                    iosAppStreamData: { bundleId: 'org.example.sandbox' },
                  },
                  {
                    name: 'properties/456/dataStreams/60',
                    type: 'ANDROID_APP_DATA_STREAM',
                    androidAppStreamData: {
                      packageName: 'org.another.product',
                    },
                  },
                ]),
            },
          };
        if (opts.url.endsWith('/keyEvents'))
          return { data: { keyEvents: [{ eventName: 'open_store' }] } };
        return {
          data: {
            name: 'properties/123',
            displayName: 'Primary',
            timeZone: 'Europe/Rome',
          },
        };
      }
      if (
        (opts.url.endsWith('properties/123:runReport') &&
          opts.data.dimensionFilter.andGroup.expressions[0].orGroup) ||
        opts.url.endsWith('properties/123:runRealtimeReport')
      ) {
        const q = opts.data;
        const text = JSON.stringify(q.dimensionFilter);
        assert(!text.includes('"59"') && !text.includes('"60"'));
        const values = {
          eventName: 'open_station',
          country: 'Italy',
          streamId: '57',
          platform: 'iOS',
          date: q.dateRanges?.[0].startDate.replaceAll('-', ''),
          minutesAgo: '01',
        };
        return {
          data: {
            rowCount: 1,
            rows: [
              {
                dimensionValues: (q.dimensions || []).map((d) => ({
                  value: values[d.name],
                })),
                metricValues: q.metrics.map((m) => ({
                  value: m.name === 'activeUsers' ? '4' : '7',
                })),
              },
            ],
          },
        };
      }
      if (opts.url.endsWith('properties/123:runReport')) {
        const q = opts.data;
        const filters = Object.fromEntries(
          q.dimensionFilter.andGroup.expressions.map(({ filter: f }) => [
            f.fieldName,
            f.stringFilter.value,
          ]),
        );
        assert.deepEqual(filters, {
          streamId: '55',
          hostName: 'www.example.org',
          platform: 'web',
          countryId: 'IT',
          sessionSource: expectedSource,
          sessionMedium: 'organic',
        });
        assert.equal(q.metrics.at(-1).name, 'sessionKeyEventRate:open_store');
        return {
          data: {
            rowCount: 1,
            metadata: { subjectToThresholding: true },
            rows: [
              {
                dimensionValues: q.dimensions?.[0]?.name === 'date'
                  ? [{ value: q.dateRanges[0].startDate.replaceAll('-', '') }]
                  : [{ value: '/search' }, { value: 'mobile' }],
                metricValues: ['1000', '90', '800', '55', '0.04'].map(
                  (value) => ({ value }),
                ),
              },
            ],
          },
        };
      }
      if (opts.data?.dataState === 'final')
        assert.deepEqual(
          opts.data.dimensionFilterGroups[0].filters.map((f) => f.expression),
          ['ITA', 'MOBILE', '(?i)topic', '(?i)brand'],
        );
      return original(opts);
    };
    const score = await get('brandSeoGoalReport', record);
    assert.equal(score.progress.value, 0.02);
    assert.equal(score.progress.reached, false);
    assert.equal(score.progress.expectedPage.keys.page, url);
    assert.deepEqual(
      score.progress,
      (await ui('brandSeoGoalReport', record)).progress,
    );
    assert.deepEqual(
      score.progress,
      (
        await cli(
          'web',
          'goal-report',
          record.goalId,
          '--brand',
          brandId,
          '--goal-version',
          '2',
        )
      ).progress,
    );
    const check = await get('brandUrlInspection', { ...scope, url });
    assert.equal(check.index.verdict, 'PASS');
    assert.equal(check.index.ignored, undefined);
    assert.deepEqual(
      check.index,
      (await cli('web', 'inspect', url, '--brand', brandId)).index,
    );
    assert.deepEqual(
      check.index,
      (await ui('brandUrlInspection', { ...scope, url })).index,
    );
    for (const args of [
      { ...scope, url: 'https://elsewhere.org/' },
      { ...scope, url, version: 1 },
      { ...scope, url, brandId: foreignId },
    ])
      await assert.rejects(get('brandUrlInspection', args));
    const archive = { ...record, brandVersion, confirm: true };
    await assert.rejects(get('brandSeoGoalArchive', archive));
    await call('brandSeoGoalArchive', archive, writer.key);
    assert.equal((await get('brandSeoGoalsList', { brandId })).goals.length, 0);
    await assert.rejects(get('brandSeoGoalReport', record));
    await assert.rejects(get('brandAnalyticsStatus', { brandId: foreignId }));
    assert.equal(
      (await get('brandAnalyticsStatus', { brandId })).state,
      'disconnected',
    );
    const { url: auth } = await ui('analytics-start', {
      ...gaScope,
      propertyId: '123',
      environment: 'test',
    });
    const params = new URL(auth).searchParams;
    assert.match(params.get('state'), /^hub_ga4_/);
    assert.equal(
      params.get('scope'),
      'https://www.googleapis.com/auth/analytics.readonly',
    );
    const callback = () =>
      fetch(callbackPath + params.get('state') + '&code=code', {
        redirect: 'manual',
      }).then((r) => r.headers.get('location'));
    assert.match(await callback(), /ga4=select/);
    assert.match(await callback(), /ga4=expired/);
    await assert.rejects(get('brandAnalyticsStreams', { brandId }));
    await assert.rejects(
      call('brandAnalyticsStreams', { brandId }, writer.key),
    );
    const streams = await call(
      'brandAnalyticsStreams',
      { brandId },
      manager.key,
    );
    assert.deepEqual(
      streams.pending.streams.map((s) => s.streamId),
      ['55'],
    );
    assert(!JSON.stringify(streams).includes('grant'));
    assert.deepEqual(streams.defaults.appStreamIds, []);
    assert.equal(streams.defaults.realtimeWeb, false);
    const link = { ...gaScope, version: streams.version, streamId: '55' };
    await assert.rejects(get('brandAnalyticsConnect', link));
    await assert.rejects(
      call('brandAnalyticsConnect', { ...link, streamId: '56' }, manager.key),
    );
    gaConnection = await ui('brandAnalyticsConnect', link);
    await assert.rejects(call('brandAnalyticsConnect', link, manager.key));
    const local = { brandId, localOnly: true };
    const before = googleReads;
    const savedStatus = await get('brandAnalyticsStatus', local);
    assert.deepEqual(savedStatus, gaConnection);
    assert.deepEqual(savedStatus, await ui('brandAnalyticsStatus', local));
    assert.deepEqual(
      savedStatus,
      await cli('ga4', 'status', '--brand', brandId, '--local-only'),
    );
    await assert.rejects(
      get('brandAnalyticsStatus', { ...local, brandId: foreignId }),
    );
    assert.equal(googleReads, before);
    const status = await get('brandAnalyticsStatus', { brandId });
    assert.ok(googleReads > before);
    assert.equal(status.environment, 'test');
    assert.deepEqual(status.keyEvents, ['open_store']);
    assert.deepEqual(status, await cli('ga4', 'status', '--brand', brandId));
    const input = {
      brandId,
      version: gaConnection.version,
      group: 'landing',
      countryId: 'IT',
      traffic: 'googleOrganic',
      keyEvent: 'open_store',
    };
    const result = await get('brandAnalyticsReport', input);
    assert.equal(result.coverage.current.thresholding, true);
    assert.equal(result.totals.current.estimatedSessionsWithKeyEvent, 40);
    assert.deepEqual(
      result.rows,
      (await ui('brandAnalyticsReport', input)).rows,
    );
    assert.deepEqual(
      result.rows,
      (
        await cli(
          'ga4',
          'report',
          '--brand',
          brandId,
          '--group',
          'landing',
          '--country',
          'IT',
          '--traffic',
          'googleOrganic',
          '--key-event',
          'open_store',
        )
      ).rows,
    );
    expectedSource = 'bing';
    for (const group of ['daily', 'landing']) {
      const args = { ...input, group, traffic: 'bingOrganic' };
      const bing = await call('brandAnalyticsReport', args, growth.key);
      assert.equal(bing.filters.sessionSource, 'bing');
      assert.equal(bing.filters.sessionMedium, 'organic');
      assert.equal(bing.totals.current.sessionKeyEventRate, 0.04);
      assert.deepEqual(bing.rows, (await ui('brandAnalyticsReport', args)).rows);
      assert.deepEqual(bing.rows, (await cliAs(growth.key, 'ga4', 'report',
        '--brand', brandId, '--group', group, '--country', 'IT',
        '--traffic', 'bingOrganic', '--key-event', 'open_store')).rows);
    }
    expectedSource = 'google';
    for (const patch of [
      { version: 1 },
      { brandId: foreignId },
      { keyEvent: 'unknown' },
    ])
      await assert.rejects(get('brandAnalyticsReport', { ...input, ...patch }));
    const discover = await call(
      'brandAnalyticsStreams',
      { brandId },
      manager.key,
    );
    assert.deepEqual(
      discover.availableApps.map((s) => s.streamId),
      ['57', '58', '59'],
    );
    assert(!JSON.stringify(status).includes('sandbox'));
    const replace = {
      ...link,
      version: gaConnection.version,
      appStreamIds: ['57', '58'],
      realtimeWeb: true,
    };
    await assert.rejects(get('brandAnalyticsConnect', replace));
    for (const ids of [['57', '57'], ['55'], ['60']])
      await assert.rejects(
        call(
          'brandAnalyticsConnect',
          { ...replace, appStreamIds: ids },
          manager.key,
        ),
      );
    gaConnection = await call('brandAnalyticsConnect', replace, manager.key);
    assert.equal(gaConnection.appStreams.length, 2);
    await assert.rejects(call('brandAnalyticsConnect', replace, manager.key));
    const query = {
      brandId,
      version: gaConnection.version,
      group: 'usage',
      platform: 'all',
      days: 30,
      compare: false,
    };
    for (const args of [
      { ...query, brandId: foreignId },
      { ...query, version: replace.version },
      { ...query, streamId: '59' },
    ])
      await assert.rejects(get('brandAnalyticsReport', args));
    const product = await call('brandAnalyticsReport', query, growth.key);
    assert.equal(product.totals.current.activeUsers, 4);
    assert.equal(product.dates.previous, null);
    assert.deepEqual(
      product.selectedStreams.map((s) => s.streamId),
      ['55', '57', '58'],
    );
    assert.deepEqual(
      product.trend,
      (await ui('brandAnalyticsReport', query)).trend,
    );
    assert.deepEqual(
      product.rows,
      (
        await cli(
          'ga4',
          'report',
          '--brand',
          brandId,
          '--group',
          'usage',
          '--platform',
          'all',
          '--days',
          '30',
          '--no-compare',
        )
      ).rows,
    );
    const actions = {
      ...query,
      group: 'features',
      eventKind: 'actions',
      rankBy: 'eventCount',
      countryId: 'IT',
    };
    const list = await call('brandAnalyticsReport', actions, growth.key);
    assert.deepEqual(
      list.rows,
      (await ui('brandAnalyticsReport', actions)).rows,
    );
    assert.deepEqual(
      list.rows,
      (
        await cli(
          'ga4',
          'report',
          '--brand',
          brandId,
          '--group',
          'features',
          '--event-kind',
          'actions',
          '--rank-by',
          'eventCount',
          '--country',
          'IT',
          '--days',
          '30',
          '--no-compare',
        )
      ).rows,
    );
    assert.equal(list.filters.rankBy, 'eventCount');
    assert.equal(list.rows[0].current.activeShare, 1);
    const live = {
      brandId,
      version: gaConnection.version,
      group: 'realtime',
      minutes: 5,
      platform: 'ios',
    };
    assert.deepEqual(
      (await get('brandAnalyticsReport', live)).platforms,
      (await ui('brandAnalyticsReport', live)).platforms,
    );
    // Newly authorized production scope has a web stream, a verified native
    // pair, a sandbox, and another property's app. All transports agree.
    async function authorizeProduction() {
      const { url } = await ui('analytics-start', {
        ...gaScope,
        version: gaConnection.version,
        propertyId: '123',
        environment: 'production',
      });
      const state = new URL(url).searchParams.get('state');
      const response = await fetch(callbackPath + state + '&code=code', {
        redirect: 'manual',
      });
      assert.match(response.headers.get('location'), /ga4=select/);
      const review = await ui('brandAnalyticsStreams', { brandId });
      assert.deepEqual(
        review,
        await cliAs(manager.key, 'ga4', 'streams', '--brand', brandId),
      );
      assert.deepEqual(
        review,
        await call('brandAnalyticsStreams', { brandId }, manager.key),
      );
      return { ...link, version: review.version, defaults: review.defaults };
    }
    const { defaults, ...production } = await authorizeProduction();
    assert.deepEqual(defaults.appStreamIds, ['57', '58']);
    assert.equal(defaults.realtimeWeb, true);
    assert.equal(defaults.reasons['59'], 'test');
    await assert.rejects(
      call(
        'brandAnalyticsConnect',
        { ...production, brandVersion: brandVersion - 1 },
        manager.key,
      ),
    );
    await assert.rejects(
      ui('brandAnalyticsConnect', {
        ...production,
        automaticApps: true,
        appStreamIds: ['57'],
      }),
    );
    gaConnection = await call('brandAnalyticsConnect', production, manager.key);
    assert.equal(gaConnection.automaticApps, true);
    assert.equal(gaConnection.realtimeWeb, true);
    assert.deepEqual(
      gaConnection.appStreams.map((s) => s.streamId),
      ['57', '58'],
    );
    const automatic = await get('brandAnalyticsStatus', { brandId });
    assert.deepEqual(automatic, await ui('brandAnalyticsStatus', { brandId }));
    assert.deepEqual(automatic, await cli('ga4', 'status', '--brand', brandId));
    assert(!JSON.stringify(automatic).includes('sandbox'));
    const args = [
      'ga4',
      'connect',
      '55',
      '--brand',
      brandId,
      '--brand-version',
      String(brandVersion),
      '--version',
    ];
    const pin = [
      ...args,
      String(gaConnection.version),
      '--apps',
      'none',
      '--realtime-web',
      'off',
    ];
    await assert.rejects(cliAs(reader.key, ...pin));
    gaConnection = await cliAs(manager.key, ...pin);
    await assert.rejects(cliAs(manager.key, ...pin));
    assert.equal(gaConnection.automaticApps, false);
    assert.equal(gaConnection.realtimeWeb, false);
    assert.deepEqual(gaConnection.appStreams, []);
    const onlyWeb = { ...query, version: gaConnection.version };
    assert.deepEqual(
      (await get('brandAnalyticsReport', onlyWeb)).selectedStreams.map(
        (s) => s.streamId,
      ),
      ['55'],
    );
    await assert.rejects(
      get('brandAnalyticsReport', {
        ...live,
        version: gaConnection.version,
        platform: 'all',
      }),
    );
    const { defaults: pinned, ...reconnect } = await authorizeProduction();
    assert.deepEqual(pinned.appStreamIds, []);
    assert.equal(pinned.realtimeWeb, false);
    gaConnection = await ui('brandAnalyticsConnect', reconnect);
    assert.deepEqual(gaConnection.appStreams, []);
    assert.equal(gaConnection.realtimeWeb, false);
    const restored = await call(
      'brandAnalyticsStreams',
      { brandId },
      manager.key,
    );
    assert.deepEqual(restored.automaticAppStreamIds, ['57', '58']);
    gaConnection = await cliAs(
      manager.key,
      ...args,
      String(gaConnection.version),
      '--apps',
      'auto',
    );
    assert.equal(gaConnection.automaticApps, true);
    assert.equal(gaConnection.realtimeWeb, false);
    assert.deepEqual(
      gaConnection.appStreams.map((s) => s.streamId),
      ['57', '58'],
    );
    gaConnection = await cliAs(
      manager.key,
      ...args,
      String(gaConnection.version),
      '--realtime-web',
      'on',
    );
    assert.equal(gaConnection.automaticApps, true);
    assert.deepEqual(
      gaConnection.appStreams.map((s) => s.streamId),
      ['57', '58'],
    );
    // Choosing an account first must leave the existing connection usable.
    const props = 'brandAnalyticsProperties';
    const activeCatalog = await call(props, { brandId }, manager.key);
    assert.equal(activeCatalog.source, 'active');
    assert.equal(activeCatalog.properties.length, 1);
    assert.equal(activeCatalog.properties[0].accountName, 'Team');
    assert.equal(activeCatalog.properties[0].propertyId, '123');
    assert.equal(activeCatalog.properties[0].streams[0].streamId, '55');
    assert(!JSON.stringify(activeCatalog).includes('Hidden'));
    assert.deepEqual(activeCatalog, await ui(props, { brandId }));
    assert.deepEqual(
      activeCatalog,
      await cliAs(manager.key, 'ga4', 'properties', '--brand', brandId),
    );
    await assert.rejects(call(props, { brandId }, growth.key));
    await assert.rejects(call(props, { brandId: foreignId }, manager.key));
    await assert.rejects(cli('ga4', 'properties', '--brand', brandId));
    const { url: chooseUrl } = await ui('analytics-start', {
      brandId,
      brandVersion,
      version: activeCatalog.version,
      environment: 'production',
    });
    const state = new URL(chooseUrl).searchParams.get('state');
    const redirected = await fetch(callbackPath + state + '&code=code', {
      redirect: 'manual',
    });
    assert.match(redirected.headers.get('location'), /ga4=select/);
    const choices = await ui(props, { brandId });
    assert.equal(choices.source, 'pending');
    assert.equal(
      (await ui('brandAnalyticsStreams', { brandId })).selectProperty,
      true,
    );
    const current = await get('brandAnalyticsStatus', { brandId });
    assert.equal(current.connectionId, activeCatalog.connectionId);
    assert.equal(current.verified, true);
    assert.equal((await get('brandAnalyticsStatus', local)).verified, false);
    const preview = {
      brandId,
      brandVersion,
      version: choices.version,
      selection: { source: 'pending', propertyId: '123' },
    };
    const flags = [
      '--brand',
      brandId,
      '--brand-version',
      String(brandVersion),
      '--version',
      String(choices.version),
      '--property',
      '123',
      '--source',
      'pending',
    ];
    const review = await call('brandAnalyticsStreams', preview, manager.key);
    assert.equal(review.pending.propertyName, 'Primary');
    assert.equal(review.defaults.webStreamId, '55');
    assert.deepEqual(review, await ui('brandAnalyticsStreams', preview));
    assert.deepEqual(
      review,
      await cliAs(manager.key, 'ga4', 'streams', ...flags),
    );
    assert(!JSON.stringify(review).includes('grant'));
    for (const patch of [
      { version: activeCatalog.version },
      { brandVersion: brandVersion + 1 },
      { selection: { source: 'active', propertyId: '123' } },
      { selection: { source: 'pending', propertyId: '456' } },
    ]) {
      await assert.rejects(
        call('brandAnalyticsStreams', { ...preview, ...patch }, manager.key),
      );
      await assert.rejects(
        call(
          'brandAnalyticsConnect',
          { ...preview, ...patch, streamId: '55' },
          manager.key,
        ),
      );
    }
    await assert.rejects(
      call(
        'brandAnalyticsConnect',
        { ...preview, streamId: '56' },
        manager.key,
      ),
    );
    await assert.rejects(
      call(
        'brandAnalyticsConnect',
        { ...preview, streamId: null },
        manager.key,
      ),
    );
    assert.equal(
      (await get('brandAnalyticsStatus', local)).connectionId,
      activeCatalog.connectionId,
    );
    denySaved = true;
    await assert.rejects(
      call(
        'brandAnalyticsConnect',
        {
          ...preview,
          selection: { source: 'pending', propertyId: '456' },
          streamId: '55',
        },
        manager.key,
      ),
      /accesso negato/,
    );
    denySaved = false;
    assert.equal(
      (await get('brandAnalyticsStatus', local)).connectionId,
      activeCatalog.connectionId,
    );
    gaConnection = await cliAs(manager.key, 'ga4', 'connect', '55', ...flags);
    await assert.rejects(cliAs(manager.key, 'ga4', 'connect', '55', ...flags));
    assert.equal(gaConnection.propertyId, '123');
    assert.equal(gaConnection.streamId, '55');
    assert.deepEqual(gaConnection.appStreams, current.appStreams);
    assert.equal(gaConnection.realtimeWeb, true);
    const allLive = { ...live, platform: 'all', version: gaConnection.version };
    const verifiedLive = await get('brandAnalyticsReport', allLive);
    assert.deepEqual(
      verifiedLive.selectedStreams.map((s) => s.streamId),
      ['55', '57', '58'],
    );
    assert.deepEqual(
      verifiedLive.selectedStreams,
      (await ui('brandAnalyticsReport', allLive)).selectedStreams,
    );
    assert.equal((await get('brandWebsiteList', { brandId })).version, version);
    console.log(
      'SEO goals, Google index inspection, GA4 consent, streams, reports and access checks passed',
    );
  } finally {
    oauth.request = original;
  }
  return async (changed) => {
    assert.equal(
      (await get('brandAnalyticsStatus', { brandId })).state,
      'website_changed',
    );
    await assert.rejects(
      get('brandAnalyticsReport', { brandId, version: gaConnection.version }),
    );
    const off = await call(
      'brandAnalyticsConnect',
      {
        brandId,
        version: gaConnection.version,
        brandVersion: changed.version,
        streamId: null,
      },
      manager.key,
    );
    assert.equal(off.state, 'disconnected');
  };
}
module.exports = { testInsights };
