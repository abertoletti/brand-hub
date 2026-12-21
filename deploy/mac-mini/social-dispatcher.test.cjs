const assert = require('node:assert/strict');
const { test } = require('node:test');
const { getSsrfSafeDispatcher } = require('/app/apps/backend/dist/libraries/nestjs-libraries/src/dtos/webhooks/ssrf.safe.dispatcher');
const { TiktokBusinessProvider } = require('/app/apps/backend/dist/libraries/nestjs-libraries/src/integrations/social/tiktok.business.provider');

test('TikTok Business requests profile insights and preserves the registered callback', async () => {
  const provider = new TiktokBusinessProvider();
  const { url, state } = await provider.generateAuthUrl();
  const params = new URL(url).searchParams;
  assert.ok(params.get('scope').split(',').includes('user.insights'));
  assert.equal(params.get('state'), state);
  assert.equal(params.get('redirect_uri'), 'https://hub.example.org/integrations/social/tiktok-business/');
});

test('TikTok bio access stays out of the consent request until it is enabled', () => {
  const requested = () => new TiktokBusinessProvider().scopes.includes('user.info.profile');
  assert.equal(requested(), false);
  process.env.TIKTOK_BUSINESS_INCLUDE_PROFILE = 'true';
  try {
    assert.equal(requested(), true);
  } finally {
    delete process.env.TIKTOK_BUSINESS_INCLUDE_PROFILE;
  }
});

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
