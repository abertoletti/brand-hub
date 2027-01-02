const test = require('node:test');
const assert = require('node:assert/strict');
const {
  available,
  presets,
  transfers,
  validate,
} = require('./permissions.cjs');
const { authorize, settings } = require('./access.cjs');

const make = (permissions, brandIds = null) => ({
  agent: 'example',
  permissions,
  brandIds,
});

test('an agent only gets explicitly registered operations, independently of summary flags', () => {
  const growth = { ...make(presets.growth.permissions), write: true };
  for (const id of [
    'brandStoreApps',
    'brandStoreReport',
    'brandStoreStatus',
    'brandSeoGoalSave',
    'brandAnalytics',
    'brandEpisodeResults',
  ])
    assert.ok(available(growth, id), id);
  for (const id of [
    'integrationSchema',
    'brandStoreAssign',
    'brandStoreProjects',
    'brandStoreSync',
    'brandSearchConnect',
    'brandAnalyticsProperties',
    'brandAnalyticsConnect',
    'brandProfileApply',
    'brandConnectionList',
    'brandPublish',
    'brandTrashPurge',
    'brandEditorialList',
    'brandChannelAssign',
    'brandAssetUpload',
    'brandMediaList',
  ])
    assert.throws(() => authorize(growth, id, {}), { status: 403 }, id);
  assert.ok(
    !available(make(presets.admin.permissions), 'brandFutureOperation')
  );
  assert.ok(
    !available(make(presets.admin.permissions, ['one']), 'brandStoreSync')
  );
  assert.ok(!available(make({}), 'integrationSchema'));
  assert.deepEqual(transfers(growth), {
    assets: false,
    media: false,
    profileFiles: false,
    bingImport: false,
  });
});

test('each sensitive operation requires its own grants and the right brand', () => {
  const social = make(presets.social.permissions, ['one']);
  assert.ok(available(social, 'brandEditorialReview'));
  assert.ok(!available(social, 'brandPublish'));
  assert.ok(!available(social, 'brandProfileApply'));
  assert.ok(
    available(
      make({ ...social.permissions, publish: 'write' }),
      'brandProfileApply'
    )
  );
  assert.throws(
    () => authorize(social, 'brandEditionSave', { brandId: 'other' }),
    { status: 403 }
  );
  assert.throws(
    () =>
      authorize(
        make({ profiles: 'read', seo: 'write' }),
        'brandProfileInspect',
        { brandId: 'one', paidChannelIds: ['channel'] }
      ),
    { status: 403 }
  );
  assert.throws(
    () =>
      authorize(make({ trash: 'write', purge: 'write' }), 'brandTrashPurge', {
        brandId: 'one',
        items: [{ kind: 'episode' }],
      }),
    { status: 403 }
  );
  assert.throws(
    () =>
      authorize(make({ connections: 'write' }), 'brandConnectionAssign', {
        newName: 'Example',
      }),
    { status: 403 }
  );
  assert.throws(
    () =>
      authorize(make({ assets: 'write' }), 'brandArtworkCreate', {
        channelId: 'a',
      }),
    { status: 403 }
  );
  assert.throws(() => validate({ storeSync: 'write' }, null));
  assert.throws(() =>
    validate({ storeProjects: 'write', apple: 'read' }, null)
  );
  assert.throws(() => validate({ apple: 'write' }, null));
  assert.throws(() => validate({ seo: 'write' }, null));
  assert.throws(() => validate({ purge: 'write' }, null));
  assert.throws(() => validate({ google: 'write' }, ['one']));
  assert.throws(() => validate(JSON.parse('{"__proto__":"write"}'), null));
  for (const { permissions } of Object.values(presets))
    validate(permissions, null);
});

test('Bing data, connection and file permissions are independent of Google and legacy access', () => {
  const legacy = { agent: 'old', brandIds: null, write: true };
  assert.equal(available(legacy, 'brandBingStatus'), false);
  assert.equal(available(make({ ga4: 'read', google: 'write' }), 'brandBingReport'), false);
  assert.equal(available(make({ bing: 'read' }, ['one']), 'brandBingReport'), true);
  assert.equal(available(make(presets.growth.permissions), 'brandBingConnect'), false);
  assert.equal(transfers(make(presets.growth.permissions)).bingImport, false);
  for (const grant of ['bingManage', 'bingImport']) {
    assert.throws(() => validate({ [grant]: 'write' }, null));
    const policy = { bing: 'read', [grant]: 'write' };
    assert.throws(() => validate(policy, ['one']));
    assert.equal(available(make(policy), 'brandBingSites'), grant === 'bingManage');
    assert.equal(transfers(make(policy)).bingImport, grant === 'bingImport');
  }
});

test('only enabled workspace administrators can change keys', async () => {
  const operations = {};
  const register = (name) => (_, run) => {
    operations[name] = run;
  };
  settings({
    router: {
      get: register('get'),
      post: register('post'),
      put: register('put'),
      delete: register('delete'),
    },
    db: {},
    wrap: (fn) => fn,
  });
  for (const user of [{ role: 'USER' }, { role: 'ADMIN', disabled: true }]) {
    const req = { org: { users: [user] } };
    for (const op of ['post', 'put', 'delete'])
      await assert.rejects(operations[op](req, {}), { status: 403 });
    await operations.get(req, {
      json(data) {
        assert.deepEqual(data.keys, []);
      },
    });
  }
});
