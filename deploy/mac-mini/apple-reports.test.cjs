const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { join } = require('node:path');
const { tmpdir } = require('node:os');

test('Apple setup is read-only by default and creates each missing request just once', async (t) => {
  const { setup } = await import('./apple-reports.mjs');
  const tmp = await fs.mkdtemp(join(tmpdir(), 'store-setup-'));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const key = join(tmp, 'test.p8');
  const { privateKey } = require('node:crypto').generateKeyPairSync('ec', {
    namedCurve: 'P-256',
  });
  await fs.writeFile(key, privateKey.export({ format: 'pem', type: 'pkcs8' }), {
    mode: 0o600,
  });
  const args = {
    app: '123456789',
    issuer: '12345678-2222-4333-a444-555555555555',
    kid: 'EXAMPLE123',
    key,
  };
  const requests = [];
  const fetch = async (url, init) => {
    assert.match(init.headers.authorization, /^Bearer /);
    if (init.method !== 'POST') return Response.json({ data: requests });
    const { data } = JSON.parse(init.body);
    assert.equal(data.relationships.app.data.id, args.app);
    requests.push({ ...data, id: String(requests.length + 1) });
    return Response.json({ data: requests.at(-1) });
  };
  assert.deepEqual(await setup(args, fetch), []);
  assert.equal(
    (await setup({ ...args, enable: true }, fetch))[0].type,
    'ONGOING'
  );
  await setup({ ...args, enable: true }, fetch);
  await setup({ ...args, snapshot: true }, fetch);
  assert.deepEqual(
    requests.map((r) => r.attributes.accessType),
    ['ONGOING', 'ONE_TIME_SNAPSHOT']
  );
  await fs.chmod(key, 0o644);
  await assert.rejects(setup(args, fetch), /private/);
});
