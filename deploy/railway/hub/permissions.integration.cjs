// Disposable keys exercise the native HTTP MCP client, CLI and settings API.
const assert = require('node:assert/strict');

async function testPermissions({
  dep,
  createKey,
  cliAs,
  call,
  hub,
  brandId,
  foreignId,
  pngFile,
}) {
  assert.equal(process.env.BRAND_HUB_TEST_DB, 'disposable');
  const { Client } = dep('@modelcontextprotocol/sdk/client/index.js');
  const { StreamableHTTPClientTransport } = dep(
    '@modelcontextprotocol/sdk/client/streamableHttp.js'
  );
  const inventory = async () => (await fetch(hub + '/agents')).json();
  const { presets, catalog } = await inventory();
  assert.ok(catalog.length > 10);
  const permissions = presets.growth.permissions;
  const previous = await createKey({ brandIds: null, write: true });
  const before = await cliAs(previous.key, 'status');
  assert.ok(before.tools.includes('brandStoreAssign'));
  const client = new Client({ name: 'direct-fixture', version: '1' });
  const origin = new URL(hub).origin;
  const transport = new StreamableHTTPClientTransport(
    new URL('/api/mcp', origin),
    {
      requestInit: { headers: { Authorization: 'Bearer ' + previous.key } },
    }
  );
  const edit = async (data, expected = 200) => {
    const response = await fetch(hub + '/agents/' + previous.id, {
      method: 'PUT',
      headers: {
        origin: process.env.FRONTEND_URL,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Synthetic analyst',
        brandIds: null,
        revision: 1,
        permissions,
        ...data,
      }),
    });
    const body = await response.json();
    assert.equal(response.status, expected, body.error);
    assert.ok(!body.key && !body.digest);
    return body;
  };
  try {
    await client.connect(transport);
    const list = async () =>
      (await client.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(await list(), before.tools.slice().sort());
    await edit(
      { brandIds: [brandId], permissions: presets.admin.permissions },
      400
    );
    await edit({ permissions: { unknown: 'write' } }, 400);
    await edit({ permissions: null }, 400);
    await edit({ permissions: {}, write: true }, 400);
    const changed = await edit({});
    assert.equal(changed.revision, 2);
    await edit({ permissions: presets.admin.permissions }, 409);

    // Reuse the same authenticated client. No restart, token change or adapter.
    const expected = [
      'brandStatus',
      'brandList',
      'brandGet',
      'brandChannelList',
      'brandAnalytics',
      'brandEpisodeResults',
      'brandWebsiteList',
      'brandSearchAnalytics',
      'brandUrlInspection',
      'brandSeoGoalsList',
      'brandSeoGoalReport',
      'brandSeoGoalSave',
      'brandSeoGoalArchive',
      'brandAnalyticsStatus',
      'brandAnalyticsReport',
      'brandBingStatus',
      'brandBingReport',
      'brandBingImports',
      'brandStoreApps',
      'brandStoreStatus',
      'brandStoreReport',
    ].sort();
    assert.deepEqual(await list(), expected);
    const status = await call('brandStatus', {}, previous.key);
    assert.equal(status.keyId, previous.id);
    assert.equal(status.revision, 2);
    assert.equal(status.publish, false);
    assert.equal(status.purge, false);
    assert.deepEqual(status.transfers, {
      media: false,
      assets: false,
      profileFiles: false,
      bingImport: false,
    });
    assert.deepEqual(status.permissions, permissions);
    assert.deepEqual(status.tools.slice().sort(), expected);
    assert.deepEqual(await cliAs(previous.key, 'status'), status);
    assert.deepEqual(
      (await cliAs(previous.key, 'tools')).map((t) => t.name).sort(),
      expected
    );
    const response = await client.callTool({
      name: 'brandStoreApps',
      arguments: { brandId },
    });
    assert.ok(!response.isError);
    const value = JSON.parse(response.content[0].text);
    assert.deepEqual(
      value.output ?? value,
      await cliAs(previous.key, 'stores', 'apps', '--brand', brandId)
    );
    const details = (await inventory()).keys.find((k) => k.id === previous.id);
    assert.equal(details.legacy, false);
    assert.deepEqual(details.permissions, permissions);
    assert.ok(!details.key && !details.digest);
    for (const op of [
      'brandStoreAssign',
      'brandStoreSync',
      'brandPublish',
      'brandSearchConnect',
      'brandContentCreate',
    ]) {
      await assert.rejects(call(op, { brandId }, previous.key));
      await assert.rejects(cliAs(previous.key, 'tools', op));
    }
    await assert.rejects(
      cliAs(previous.key, 'stores', 'projects', '--brand', brandId)
    );
    for (const category of ['assets', 'media'])
      await assert.rejects(
        cliAs(previous.key, category, 'upload', pngFile, '--brand', brandId),
        /403/
      );
    const files = await fetch(
      origin +
        '/api/brand-api/v1/brands/' +
        brandId +
        '/profile-files/image/sample',
      {
        headers: { Authorization: 'Bearer ' + previous.key },
      }
    );
    assert.equal(files.status, 403);
    const narrow = await createKey({ permissions: { media: 'write' } });
    await assert.rejects(
      cliAs(narrow.key, 'media', 'upload', pngFile, '--brand', foreignId),
      /Brand missing or ambiguous/
    );
    const denied = await fetch(
      origin + '/api/brand-api/v1/brands/' + foreignId + '/media',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + narrow.key },
      }
    );
    assert.equal(denied.status, 403);
    await assert.rejects(
      cliAs(narrow.key, 'assets', 'upload', pngFile, '--brand', brandId),
      /403/
    );
    await assert.rejects(call('brandAssetList', { brandId }, narrow.key));
    const ids = await call('brandList', {}, narrow.key);
    assert.deepEqual(
      ids.map((b) => b.id),
      [brandId]
    );
    assert.ok(!('channelIds' in ids[0]) && !('website' in ids[0]));
    const identity = await createKey({ permissions: { identity: 'read' } });
    const brand = await cliAs(identity.key, 'brands', 'get', brandId);
    assert.ok(!('channelIds' in brand.data));
    await assert.rejects(call('brandChannelList', {}, identity.key));
    await assert.rejects(call('brandKeyPolicies', {}, previous.key));
    await assert.rejects(call('brandKeyPolicies', {}, 'one'));
    const granted = { media: 'write', keyPolicies: 'write' };
    const delegate = await createKey({ brandIds: null, permissions: granted });
    const peer = await createKey({ brandIds: null, permissions: granted });
    const listing = await cliAs(delegate.key, 'access', 'list');
    assert.ok(!JSON.stringify(listing).includes(narrow.key));
    assert.ok(
      !listing.keys.some((k) =>
        [previous.id, delegate.id, peer.id].includes(k.id)
      )
    );
    assert.ok(listing.keys.every((k) => !k.key && !k.digest));
    const target = listing.keys.find((k) => k.id === narrow.id);
    const change = {
      keyId: target.id,
      revision: target.revision,
      name: target.name,
      brandIds: target.brandIds,
      permissions: { media: 'read' },
      confirm: true,
    };
    const save = (extra) =>
      call('brandKeyPolicyUpdate', { ...change, ...extra }, delegate.key);
    for (const keyId of [delegate.id, peer.id, previous.id])
      await assert.rejects(save({ keyId }), /403/);
    await assert.rejects(save({ permissions: { publish: 'write' } }), /403/);
    await assert.rejects(save({ brandIds: null, permissions: granted }), /403/);
    await assert.rejects(save({ confirm: false }));
    const fs = require('node:fs/promises');
    const file = pngFile + '.json';
    await fs.writeFile(file, JSON.stringify(change));
    try {
      await assert.rejects(
        cliAs(delegate.key, 'access', 'update', '--file', file)
      );
      const saved = await cliAs(
        delegate.key,
        'access',
        'update',
        '--file',
        file,
        '--confirm'
      );
      assert.equal(saved.revision, target.revision + 1);
      assert.equal(
        (await call('brandStatus', {}, narrow.key)).transfers.media,
        false
      );
      await assert.rejects(save({}), /409/);
      assert.deepEqual(
        (await inventory()).keys.find((k) => k.id === narrow.id).permissions,
        change.permissions
      );
    } finally {
      await fs.unlink(file);
    }
    console.log(
      'Direct MCP, server-side permission changes, CLI and transfer checks passed'
    );
    return previous;
  } finally {
    await client.close();
  }
}

module.exports = { testPermissions };
