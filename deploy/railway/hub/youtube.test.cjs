const test = require('node:test');
const assert = require('node:assert/strict');
const { youtubeBranding } = require('./youtube.cjs');

test('YouTube preview hides credentials and requires confirmation of the current account and snapshot', async () => {
  const channel = {
    id: 'account',
    snippet: { title: 'Channel' },
    brandingSettings: { channel: { description: 'Old', keywords: 'Keep' } },
  };
  const brand = {
    id: 'brand',
    version: 4,
    data: { channelIds: ['id'], description: 'New' },
  };
  const updates = [],
    events = [];
  const google = {
    auth: {
      OAuth2: class {
        setCredentials() {}
      },
    },
    youtube: () => ({
      channels: {
        list: async () => ({ data: { items: [channel] } }),
        update: async ({ requestBody }) => updates.push(requestBody),
      },
    }),
  };
  const api = youtubeBranding({
    db: {
      integration: {
        findFirst: async () => ({ internalId: 'account', token: 'hidden' }),
      },
    },
    store: { get: async () => brand, save: async (...a) => events.push(a) },
    dep: () => ({ google }),
  });
  const ids = { brandId: 'brand', channelId: 'id' };
  const review = await api.preview('org', ids);
  assert.ok(!JSON.stringify(review).includes('hidden'));
  assert.equal(review.proposedDescription, 'New');
  const input = {
    ...ids,
    brandVersion: review.brandVersion,
    snapshot: review.snapshot,
    description: true,
    banner: false,
  };
  await assert.rejects(api.apply('org', input), /Conferma/);
  await assert.rejects(
    api.apply('org', { ...input, confirm: true, brandVersion: 3 }),
    /cambiato/,
  );
  await assert.rejects(
    api.apply('org', { ...input, confirm: true, snapshot: 'wrong' }),
    /cambiato/,
  );
  assert.equal(updates.length, 0);
  await api.apply('org', { ...input, confirm: true });
  assert.equal(updates.length, 1);
  assert.deepEqual(updates[0].brandingSettings.channel, {
    description: 'New',
    keywords: 'Keep',
  });
  assert.equal(events.length, 1);
});
