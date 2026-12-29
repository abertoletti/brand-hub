// Requests to an address chosen by a user must never reach the internal network.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const libs = '/app/apps/backend/dist/libraries/nestjs-libraries/src/';
const { ssrfSafeFetch, getSsrfSafeAxios } = require(libs + 'dtos/webhooks/ssrf.safe.dispatcher.js');

test('literal addresses and local names are refused before connecting', async () => {
  let reached = 0;
  const server = http.createServer((req, res) => { reached++; res.end('internal'); });
  await new Promise((resolve) => server.listen(0, '::', resolve));
  const { port } = server.address();
  assert.equal(await (await fetch(`http://127.0.0.1:${port}`)).text(), 'internal');
  assert.equal(reached, 1);
  for (const host of ['127.0.0.1', '2130706433', '[::1]', '[::ffff:127.0.0.1]', 'localhost'])
    for (const read of [ssrfSafeFetch, (url) => getSsrfSafeAxios().get(url)]) {
      const error = await read(`http://${host}:${port}/`).then(() => null, (e) => e);
      assert.match(String(error?.cause?.message || error?.message), /Blocked IP/, host);
    }
  assert.equal(reached, 1);
  server.close();
});

test('a member without a role in the workspace settings is refused', async () => {
  const { PermissionsService } = require('/app/apps/backend/dist/apps/backend/src/services/auth/permissions/permissions.service.js');
  const { Sections, AuthorizationActions } = require('/app/apps/backend/dist/apps/backend/src/services/auth/permissions/permission.exception.class.js');
  delete process.env.STRIPE_PUBLISHABLE_KEY;
  const service = new PermissionsService();
  for (const [role, section, allowed] of [['USER', Sections.ADMIN, false], ['ADMIN', Sections.ADMIN, true], ['SUPERADMIN', Sections.ADMIN, true], ['USER', Sections.CHANNEL, true]]) {
    const ability = await service.check('org', new Date(), role, [[AuthorizationActions.Create, section]]);
    assert.equal(ability.can(AuthorizationActions.Create, section), allowed, role + ' ' + section);
  }
});
