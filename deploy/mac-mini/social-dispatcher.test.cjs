const assert = require('node:assert/strict');
const { test } = require('node:test');
const { getSsrfSafeDispatcher } = require('/app/apps/backend/dist/libraries/nestjs-libraries/src/dtos/webhooks/ssrf.safe.dispatcher');

test('native fetch reaches the social dispatcher and rejects loopback DNS', async () => {
  const dispatcher = getSsrfSafeDispatcher();
  assert.ok(dispatcher);
  try {
    // Docker supplies localhost via /etc/hosts. An incompatible Undici
    // dispatcher fails before lookup and must not count as a blocked IP.
    await assert.rejects(
      fetch('https://localhost/', { dispatcher }),
      error => error.cause?.message === 'Blocked IP'
    );
  } finally {
    await dispatcher.close();
  }
});
