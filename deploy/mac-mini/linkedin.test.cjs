const assert = require('node:assert/strict');
const { test } = require('node:test');
const social =
  (process.env.POSTIZ_TEST_BACKEND || '/app/apps/backend/dist') +
  '/libraries/nestjs-libraries/src/integrations/social/';
const { LinkedinProvider } = require(social + 'linkedin.provider');
const { LinkedinPageProvider } = require(social + 'linkedin.page.provider');
const { linkedinVersion } = require(social + 'linkedin.client');

test('LinkedIn author is bound through the pending workflow, also for identical display names', async (t) => {
  const authors = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.linkedin.com/rest/posts');
    assert.equal(options.headers['LinkedIn-Version'], linkedinVersion);
    authors.push(JSON.parse(options.body).author);
    return new Response(null, {
      status: 201,
      headers: { 'x-restli-id': 'urn:li:share:100' },
    });
  });
  const page = new LinkedinPageProvider();
  for (const [provider, id] of [
    [page, '82'],
    [new LinkedinProvider(), 'mbr'],
  ]) {
    const channel = {
      name: 'Test',
      internalId: id,
      providerIdentifier: provider.identifier,
    };
    const [post] = await provider.postPending(
      id,
      'synthetic',
      [{ id: 'one', message: 'Hello', media: [] }],
      channel,
    );
    const armed = await provider.finalizePost(
      'synthetic',
      post.pendingData,
      channel,
    );
    const ready = await provider.checkPostStatus(
      'synthetic',
      armed.pendingData,
      channel,
    );
    await assert.rejects(
      provider.finalizePost('synthetic', ready.pendingData, {
        ...channel,
        internalId: 'other',
      }),
      /author changed/,
    );
    const done = await provider.finalizePost(
      'synthetic',
      ready.pendingData,
      channel,
    );
    assert.equal(done.postId, 'urn:li:share:100');
  }
  await assert.rejects(
    page.postPending('linkedin-page_owner', 'test', [], {}),
    /select a page/,
  );
  assert.deepEqual(authors, ['urn:li:organization:82', 'urn:li:person:mbr']);
});

test('native Page selection validates current rights again, including reconnect', async (t) => {
  const page = new LinkedinPageProvider();
  let granted = true;
  t.mock.method(globalThis, 'fetch', async (url) => {
    const acl = {
      roleAssignee: 'urn:li:person:admin',
      role: 'CONTENT_ADMINISTRATOR',
      state: 'APPROVED',
      organization: 'urn:li:organization:82',
    };
    if (url.includes('/organizationAcls?'))
      return Response.json({ elements: granted ? [acl] : [] });
    assert.match(url, /\/rest\/organizations\/82$/);
    return Response.json({ id: 82, localizedName: 'Test' });
  });
  assert.equal((await page.companies('test'))[0].id, '82');
  await assert.rejects(page.fetchPageInformation('test', { page: '83' }));
  assert.equal((await page.reConnect('admin', '82', 'test')).id, '82');
  granted = false;
  await assert.rejects(page.reConnect('admin', '82', 'test'));
  await assert.rejects(page.fetchPageInformation('test', { page: '82' }));
});

test('video parts use the byte ranges, signed URLs and upload token from LinkedIn', async (t) => {
  const page = new LinkedinPageProvider();
  const parts = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('initializeUpload'))
      return Response.json({
        value: {
          video: 'urn:li:video:test',
          uploadToken: 'ticket',
          uploadInstructions: [
            { firstByte: 0, lastByte: 2, uploadUrl: 'https://example.org/a' },
            { firstByte: 3, lastByte: 4, uploadUrl: 'https://example.org/b' },
          ],
        },
      });
    if (url.endsWith('finalizeUpload')) {
      const result = JSON.parse(options.body).finalizeUploadRequest;
      assert.equal(result.uploadToken, 'ticket');
      assert.deepEqual(result.uploadedPartIds, ['a', 'b']);
      return Response.json({});
    }
    parts.push([url, Buffer.from(options.body).toString()]);
    return new Response(null, { headers: { etag: url.at(-1) } });
  });
  await page.uploadPicture(
    'video.mp4',
    'test',
    '82',
    Buffer.from('abcde'),
    'company',
  );
  assert.deepEqual(parts, [
    ['https://example.org/a', 'abc'],
    ['https://example.org/b', 'de'],
  ]);
});

test('member analytics are optional, zeros are measured and failed reads stay distinct', async (t) => {
  const { memberStats, pageStats } = require(social + 'linkedin.metrics');
  const previous = process.env.LINKEDIN_MEMBER_ANALYTICS;
  t.after(() => {
    if (previous === undefined) delete process.env.LINKEDIN_MEMBER_ANALYTICS;
    else process.env.LINKEDIN_MEMBER_ANALYTICS = previous;
  });
  const post = 'urn:li:ugcPost:7';
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.includes('memberCreatorPostAnalytics')) {
      assert.match(url, /entity=\(ugc:urn%3Ali%3AugcPost%3A7\)/);
      return Response.json({
        elements: [
          { metricType: 'IMPRESSION', count: 0 },
          { metricType: { enum: 'REACTION' }, count: 3 },
          { metricType: 'COMMENT' },
        ],
      });
    }
    const status = url.includes('networkSizes')
      ? 401
      : url.includes('organizationPageStatistics')
        ? 403
        : url.includes('FollowerStatistics')
          ? 429
          : 500;
    return new Response(null, { status });
  });
  process.env.LINKEDIN_MEMBER_ANALYTICS = 'false';
  assert.equal(
    (await memberStats('test', post))[0].unavailable,
    'not_configured',
  );
  process.env.LINKEDIN_MEMBER_ANALYTICS = 'true';
  assert.deepEqual(
    (await memberStats('test', post)).map((r) => [r.label, +r.data[0].total]),
    [
      ['Impressions', 0],
      ['Reactions', 3],
    ],
  );
  assert.deepEqual(
    (await pageStats('82', 'test', 7)).map((r) => r.unavailable),
    [
      'permission_required',
      'rate_limited',
      'provider_error',
      'reconnect_required',
    ],
  );
});

test('the two grants cannot substitute authors, even with optional member statistics enabled', async (t) => {
  const { exchange, authorizationUrl } = require(social + 'linkedin.client');
  const previous = { ...process.env };
  const env = {
    LINKEDIN_CLIENT_ID: 'member',
    LINKEDIN_CLIENT_SECRET: 'fake',
    LINKEDIN_MEMBER_ANALYTICS: 'true',
    LINKEDIN_PAGE_CLIENT_ID: 'pages',
    LINKEDIN_PAGE_CLIENT_SECRET: 'other',
  };
  Object.assign(process.env, env);
  t.after(() => {
    for (const k of Object.keys(env)) {
      if (previous[k] == null) delete process.env[k];
      else process.env[k] = previous[k];
    }
  });
  const permission = (provider) =>
    new URL(authorizationUrl(provider, 'state')).searchParams.get('scope');
  assert.match(permission('linkedin'), /r_member_postAnalytics/);
  assert.doesNotMatch(permission('linkedin-page'), /member/);
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      access_token: 'fixture',
      expires_in: 3600,
      scope: 'openid,profile,w_member_social',
    }),
  );
  assert.equal(
    (await exchange('linkedin', { code: 'example' })).accessToken,
    'fixture',
  );
  await assert.rejects(
    exchange('linkedin-page', { code: 'example' }),
    /Missing LinkedIn permissions/,
  );
});
