const assert = require('node:assert/strict');
const { presets } = require('./permissions.cjs');

// The only actual HTTP requests are to the disposable Hub and its MCP endpoint.
module.exports = async function verify({
  db,
  org,
  hub,
  services,
  browser,
  call,
  cliAs,
  createKey,
  manager,
  outsider,
}) {
  assert.equal(process.env.BRAND_HUB_TEST_DB, 'disposable');
  const social =
    '/app/apps/backend/dist/libraries/nestjs-libraries/src/integrations/social/';
  const { memberStats, pageStats } = require(social + 'linkedin.metrics.js');
  const overrides = {
    LINKEDIN_CLIENT_ID: 'member-app',
    LINKEDIN_CLIENT_SECRET: 'private-member-fixture',
    LINKEDIN_PAGE_CLIENT_ID: 'page-app',
    LINKEDIN_PAGE_CLIENT_SECRET: 'private-page-fixture',
    LINKEDIN_MEMBER_ANALYTICS: 'true',
  };
  const env = { ...process.env };
  Object.assign(process.env, overrides);
  const original = global.fetch;
  const summary = services.IntegrationService.checkAnalytics;
  const details = services.PostsService.checkPostAnalytics;
  let granted = true,
    reads = 0;
  global.fetch = async (input, options) => {
    const url = new URL(input.url || input);
    if (url.origin === new URL(hub).origin) return original(input, options);
    if (url.href === 'https://www.linkedin.com/oauth/v2/accessToken') {
      const kind = options.body.get('code');
      const app = kind === 'linkedin-page' ? 'page' : 'member';
      assert.equal(options.body.get('client_id'), app + '-app');
      assert.equal(
        options.body.get('client_secret'),
        'private-' + app + '-fixture',
      );
      return Response.json({
        access_token: 'private-' + kind,
        expires_in: 3600,
      });
    }
    assert.equal(url.origin, 'https://api.linkedin.com');
    const page =
      options.headers.Authorization === 'Bearer private-linkedin-page';
    if (!page)
      assert.equal(options.headers.Authorization, 'Bearer private-linkedin');
    const data = (body) => Response.json(body);
    const path = url.pathname;
    if (path === '/v2/userinfo') {
      assert.equal(page, false);
      reads++;
      return data({ sub: 'person-1', name: 'Example' });
    }
    if (path === '/rest/organizationAcls') {
      assert.equal(page, true);
      const first = url.searchParams.get('start') === '0';
      return data({
        elements: [
          {
            state: 'APPROVED',
            role: !first && granted ? 'CONTENT_ADMINISTRATOR' : 'ANALYST',
            roleAssignee: 'urn:li:person:admin',
            organization: 'urn:li:organization:' + (first ? '8' : '82'),
          },
        ],
        paging: {
          total: 2,
          links: first
            ? [{ rel: 'next', href: 'https://example.invalid' }]
            : [],
        },
      });
    }
    if (path === '/rest/organizations/82') {
      assert.equal(page, true);
      return data({
        id: 82,
        localizedName: 'Example',
        vanityName: 'sample',
        localizedTagline: 'Test page',
        localizedWebsite: 'https://example.org/',
      });
    }
    if (path === '/rest/memberFollowersCount')
      return data({ elements: [{ memberFollowersCount: 17 }] });
    if (path === '/rest/memberCreatorPostAnalytics')
      return data({
        elements: [
          { metricType: 'IMPRESSION', count: 15 },
          { metricType: 'REACTION', count: 2 },
        ],
      });
    if (path.startsWith('/rest/networkSizes/'))
      return data({ firstDegreeSize: 41 });
    if (path === '/rest/organizationPageStatistics')
      return new Response(null, { status: 403 });
    if (path === '/rest/organizationalEntityFollowerStatistics')
      return new Response(null, { status: 429 });
    if (path === '/rest/organizationalEntityShareStatistics') {
      const post = url.searchParams.has('shares');
      return data({
        elements: (post ? [1] : [1, 2]).map((i) => ({
          timeRange: { start: Date.now() - i * 86400000 },
          totalShareStatistics: {
            impressionCount: 20,
            clickCount: 0,
            likeCount: 3,
            engagement: 0.15,
          },
        })),
      });
    }
    throw Error('Unexpected endpoint ' + path);
  };
  const admin = (tool, args) => call(tool, args, manager.key);
  async function consent(provider) {
    const page = provider === 'linkedin-page';
    const { url } = await browser('/connections/' + provider + '/start', {});
    const params = new URL(url).searchParams;
    assert.equal(
      params.get('redirect_uri'),
      process.env.FRONTEND_URL + '/integrations/social/' + provider,
    );
    const scopes = params.get('scope').split(' ');
    assert.equal(scopes.includes('w_organization_social'), page);
    assert.equal(scopes.includes('w_member_social'), !page);
    assert.equal(scopes.includes('openid'), !page);
    const callback =
      hub +
      '/oauth/' +
      provider +
      '/callback?code=' +
      provider +
      '&state=' +
      params.get('state');
    const finish = async () => {
      const result = await fetch(callback, { redirect: 'manual' });
      assert.equal(result.status, 302);
      return new URL(result.headers.get('location'), hub).searchParams;
    };
    const saved = await finish();
    assert.equal((await finish()).get('connection'), 'expired');
    return saved;
  }
  try {
    const { id: brandId } = await admin('brandCreate', {
      name: 'LinkedIn test',
    });
    const key = async (permissions) =>
      (await createKey({ brandIds: [brandId], permissions })).key;
    const socialKey = await key(presets.social.permissions);
    const reader = await key({ channels: 'read', social: 'read' });
    const read = (tool, args) => call(tool, args, reader);
    const edit = (tool, args) => call(tool, args, socialKey);
    const rules = await cliAs(
      socialKey,
      'profiles',
      'rules',
      '--platform',
      'linkedin-page',
    );
    assert.equal(
      rules.platforms['linkedin-page'].creationUrl,
      'https://www.linkedin.com/company/setup/new/',
    );
    assert.deepEqual(
      rules.platforms['linkedin-page'].cover.canvas,
      [1512, 256],
    );
    const status = await read('brandStatus');
    assert.ok(status.tools.includes('brandAnalytics'));
    assert.ok(!status.tools.includes('brandConnectionAssign'));
    await assert.rejects(read('brandConnectionList'));
    granted = false;
    assert.equal(
      (await consent('linkedin-page')).get('connection'),
      'no-pages',
    );
    granted = true;
    const channels = {},
      versions = {};
    for (const provider of ['linkedin-page', 'linkedin']) {
      const page = provider === 'linkedin-page';
      const login = await consent(provider);
      assert.equal(login.get('connection'), 'success');
      const connectionId = login.get('credential');
      assert.ok(connectionId);
      const refresh = () =>
        cliAs(manager.key, 'connections', 'refresh', connectionId);
      assert.equal((await refresh()).status, 'ok');
      const list = async () => {
        const view = await admin('brandConnectionList');
        assert.deepEqual(view, await browser('/credentials'));
        assert.ok(!JSON.stringify(view).includes('private-'));
        return view.credentials.find((c) => c.id === connectionId);
      };
      const grant = await list();
      assert.equal(grant.provider, provider);
      assert.deepEqual(
        grant.resources.map((r) => r.externalId),
        [page ? '82' : 'person-1'],
      );
      const resourceKey = provider + ':' + grant.resources[0].externalId;
      const assign = {
        connectionId,
        brandId,
        resourceKey,
        previousBrandId: null,
        inventoryVersion: grant.inventoryVersion,
      };
      await assert.rejects(edit('brandConnectionAssign', assign));
      await assert.rejects(read('brandConnectionAssign', assign));
      await refresh();
      await assert.rejects(admin('brandConnectionAssign', assign), /409/);
      await browser('/credentials/' + connectionId + '/assign', assign, 409);
      assign.inventoryVersion = (await list()).inventoryVersion;
      if (page) {
        granted = false;
        await assert.rejects(admin('brandConnectionAssign', assign), /409/);
        granted = true;
        assert.equal(reads, 0);
      }
      const result = await cliAs(
        manager.key,
        'connections',
        'assign',
        connectionId,
        '--resource',
        resourceKey,
        '--version',
        String(assign.inventoryVersion),
        '--from',
        'null',
        '--brand',
        brandId,
      );
      assert.equal(result.provider, provider);
      assert.equal(result.brandId, brandId);
      channels[provider] = result.channelId;
      versions[result.channelId] = result.channelVersion;
      assert.equal((await list()).resources[0].assignedBrandId, brandId);
      await assert.rejects(admin('brandConnectionAssign', assign), /409/);
    }
    const listed = await read('brandChannelList');
    assert.equal(listed.length, 2);
    for (const c of listed) {
      assert.equal(channels[c.providerIdentifier], c.id);
      assert.equal(c.version, versions[c.id]);
    }
    assert.ok(
      !(await call('brandChannelList', {}, outsider.key)).some(
        (c) => c.brandId === brandId,
      ),
    );
    const report = await edit('brandProfileInspect', { brandId });
    const field = (view, platform, name) =>
      view.accounts
        .find((a) => a.platform === platform)
        .fields.find((f) => f.field === name);
    assert.equal(
      field(report, 'linkedin-page', 'bio').current.value,
      'Test page',
    );
    assert.equal(field(report, 'linkedin', 'name').current.value, 'Example');
    const dashboard = await browser('/profiles/brandProfileInspect', {
      brandId,
      live: false,
    });
    assert.equal(
      field(dashboard, 'linkedin-page', 'bio').current.value,
      'Test page',
    );
    const change = {
      brandId,
      version: report.kitVersion,
      channelId: channels['linkedin-page'],
      fields: { bio: 'A new test slogan' },
    };
    await edit('brandProfileSave', change);
    await assert.rejects(edit('brandProfileSave', change), /409/);
    const plan = await edit('brandProfilePlan', {
      brandId,
      channelIds: [change.channelId],
    });
    assert.equal(plan.items.find((i) => i.field === 'bio').method, 'manual');

    const kit = await edit('brandProfileKit', { brandId, planId: plan.id });
    const slogan = kit.accounts
      .find((a) => a.platform === 'linkedin-page')
      .items.find((i) => i.field === 'bio');
    assert.equal(slogan.copy, 'A new test slogan');
    assert.equal(slogan.manual.url, 'https://www.linkedin.com/company/sample/');
    assert.ok(slogan.manual.steps.length > 0);
    const series = await edit('brandSeriesSave', {
      brandId,
      name: 'Test series',
      episodes: [{ title: 'Topic' }],
    });
    const episode = series.episodes[0];
    const episodeId = episode.id;
    const review = (kind, { id, version }) =>
      edit('brandEditorialReview', {
        brandId,
        kind,
        items: [{ id, version }],
        approved: true,
      });
    await review('episode', episode);
    const byPost = new Map();
    for (const [provider, channelId] of Object.entries(channels)) {
      const edition = await edit('brandEditionSave', {
        brandId,
        episodeId,
        channelId,
        format: 'Post',
        text: 'Example ' + provider,
      });
      const prepare = {
        brandId,
        editionId: edition.id,
        editionVersion: edition.version,
        date: new Date(Date.now() + 86400000).toISOString(),
      };
      await assert.rejects(edit('brandPublicationPrepare', prepare));
      await review('edition', edition);
      await assert.rejects(edit('brandPublicationPrepare', prepare), /409/);
      prepare.editionVersion++;
      const draft = await edit('brandPublicationPrepare', prepare);
      const screen = await browser(
        '/composer?brand=' + brandId + '&draft=' + edition.id,
      );
      assert.deepEqual(screen.channelIds, [channelId]);
      assert.equal(draft.post.integrationId, channelId);
      assert.equal(
        draft.post.postsAndComments[0].content,
        screen.draft.content,
      );
      const confirmed = { ...draft, confirm: true };
      await assert.rejects(edit('brandPublish', confirmed));
      const other = Object.values(channels).find((id) => id !== channelId);
      await assert.rejects(
        admin('brandPublish', {
          ...confirmed,
          post: { ...draft.post, integrationId: other },
        }),
        /Canale diverso/,
      );
      const [saved] = await admin('brandPublish', confirmed);
      const savedDraft = await edit('brandPublicationGet', {
        brandId,
        postId: saved.postId,
      });
      assert.equal(savedDraft.state, 'DRAFT');
      assert.equal(savedDraft.revision.post.integrationId, channelId);
      assert.equal(savedDraft.revision.editionId, edition.id);
      // Advance the synthetic database clock without contacting a publisher.
      await db.post.update({
        where: { id: saved.postId, organizationId: org },
        data: {
          publishDate: new Date(Date.now() - 86400000),
          state: 'PUBLISHED',
          releaseId: 'urn:li:share:100',
          releaseURL: 'https://example.org/post',
        },
      });
      byPost.set(saved.postId, channelId);
    }
    const onlyPage = await edit('brandEpisodeGet', {
      brandId,
      episodeId,
      providers: ['linkedin-page'],
    });
    assert.deepEqual(
      onlyPage.byChannel.map((c) => c.channelId),
      [channels['linkedin-page']],
    );
    const stats = (id, days, post) =>
      id === channels.linkedin
        ? memberStats('private-linkedin', post)
        : pageStats('82', 'private-linkedin-page', days, post);
    services.IntegrationService.checkAnalytics = (_, id, days) =>
      stats(id, days);
    services.PostsService.checkPostAnalytics = (_, id) =>
      stats(byPost.get(id), 7, 'urn:li:share:100');
    const value = (view, label) =>
      view.metrics.find((m) => m.original === label)?.value;
    for (const c of listed) {
      const page = c.providerIdentifier === 'linkedin-page';
      const input = {
        brandId,
        channelId: c.id,
        channelVersion: c.version,
        days: 7,
        view: 'overview',
      };
      const overview = await read('brandAnalytics', input);
      assert.equal(overview.timeZone, 'UTC');
      assert.equal(value(overview, 'Followers'), page ? 41 : 17);
      assert.deepEqual(
        await cliAs(reader, 'call', 'brandAnalytics', JSON.stringify(input)),
        overview,
      );
      assert.deepEqual(
        await browser(
          '/analytics/' +
            c.id +
            '?brandId=' +
            brandId +
            '&days=7&view=overview',
        ),
        overview,
      );
      if (page) {
        assert.equal(value(overview, 'Impressions'), 40);
        assert.equal(value(overview, 'Clicks'), 0);
        assert.equal(value(overview, 'Comments'), undefined);
        assert.equal(value(overview, 'Engagement'), 0.15);
        assert.deepEqual(
          overview.unavailable.map((r) => r.code),
          ['permission_required', 'rate_limited'],
        );
      }
      await assert.rejects(
        read('brandAnalytics', { ...input, channelVersion: 0 }),
        /409/,
      );
      await assert.rejects(call('brandAnalytics', input, outsider.key), /403/);
      const recent = await read('brandAnalytics', { ...input, view: 'recent' });
      assert.equal(recent.metricWindow, 'sincePublication');
      assert.equal(
        value(recent.publications[0], 'Impressions'),
        page ? 20 : 15,
      );
    }
    for (const window of ['24h', '7d', 'now']) {
      const result = await read('brandEpisodeResults', {
        brandId,
        episodeId,
        window,
      });
      assert.equal(result.publications.length, 2);
      if (window === 'now') {
        assert.deepEqual(
          result.publications.map((p) => value(p, 'Impressions')).sort(),
          [15, 20],
        );
        assert.ok(result.publications.every((p) => p.views === null));
      }
    }
    console.log(
      'LinkedIn Page and profile grants, ACLs, editions, profile kits and social reads passed',
    );
  } finally {
    global.fetch = original;
    services.IntegrationService.checkAnalytics = summary;
    services.PostsService.checkPostAnalytics = details;
    for (const k of Object.keys(overrides)) {
      if (env[k] == null) delete process.env[k];
      else process.env[k] = env[k];
    }
  }
};
