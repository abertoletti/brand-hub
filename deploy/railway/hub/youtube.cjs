const {
  youtubeDescription,
  snapshot,
  mergeBranding,
  fail,
} = require('./domain.cjs');
const applying = new Set();
const reconnect = (error) =>
  error.message === 'invalid_grant' ||
  error.response?.data?.error === 'invalid_grant' ||
  error.response?.status === 401;
async function youtubeAccess(integration, dep) {
  const { google } = dep('googleapis');
  const auth = new google.auth.OAuth2(
    process.env.YOUTUBE_CLIENT_ID,
    process.env.YOUTUBE_CLIENT_SECRET,
  );
  auth.setCredentials({
    access_token: integration.token,
    refresh_token: integration.refreshToken || undefined,
    expiry_date: integration.tokenExpiration?.getTime(),
  });
  const api = google.youtube({ version: 'v3', auth });
  const response = await api.channels.list({
    part: ['snippet', 'brandingSettings'],
    mine: true,
  });
  const channel = response.data.items?.find(
    (item) => item.id === integration.internalId,
  );
  if (!channel)
    fail(
      'Il canale autorizzato non corrisponde a quello selezionato. Ricollega YouTube.',
      409,
    );
  return { api, channel };
}
// The upload sets the banner. Older API behavior only returned a URL to select,
// so select it when a fresh read still shows the previous banner.
async function youtubeSetBanner({ api, channel }, buffer, mimeType) {
  const uploaded = await api.channelBanners.insert({
    media: { mimeType, body: require('node:stream').Readable.from(buffer) },
  });
  const { data } = await api.channels.list({
    part: ['brandingSettings'],
    mine: true,
  });
  const current = data.items?.find((item) => item.id === channel.id);
  const banner = (item) => item?.brandingSettings?.image?.bannerExternalUrl;
  if (uploaded.data.url && current && banner(current) === banner(channel))
    await api.channels.update({
      part: ['brandingSettings'],
      requestBody: mergeBranding(current, undefined, uploaded.data.url),
    });
}
function youtubeBranding({ db, store: { get, artwork, save }, dep }) {
  async function youtube(org, brandId, channelId) {
    const brand = await get(org, brandId, 'brand');
    if (!brand.data.channelIds.includes(channelId))
      fail('Associa prima il canale YouTube al brand.');
    const integration = await db.integration.findFirst({
      where: {
        id: channelId,
        organizationId: org,
        providerIdentifier: 'youtube',
        deletedAt: null,
        inBetweenSteps: false,
        disabled: false,
      },
    });
    if (!integration) fail('Canale YouTube non disponibile.');
    let access;
    try {
      access = await youtubeAccess(integration, dep);
    } catch (error) {
      if (reconnect(error))
        fail(
          'reconnect_required · Autorizzazione YouTube scaduta o revocata. Ricollega il canale.',
          409,
        );
      throw error;
    }
    const { api, channel } = access;
    return { brand, api, channel, integration };
  }
  async function preview(org, { brandId, channelId }) {
    const { brand, channel } = await youtube(org, brandId, channelId);
    return {
      id: channel.id,
      title: channel.snippet.title,
      description:
        channel.brandingSettings?.channel?.description ||
        channel.snippet.description ||
        '',
      snapshot: snapshot(channel),
      proposedDescription: youtubeDescription(brand.data),
      brandVersion: brand.version,
    };
  }
  async function apply(org, body) {
    const { brandId, channelId } = body;
    if (body.confirm !== true) fail('Conferma esplicita richiesta.');
    const key = org + ':' + brandId;
    if (applying.has(key)) fail('Aggiornamento già in corso.', 409);
    applying.add(key);
    try {
      const { brand, api, channel } = await youtube(org, brandId, channelId);
      if (
        body.brandVersion !== brand.version ||
        body.snapshot !== snapshot(channel)
      )
        fail(
          'Il brand o il canale è cambiato. Ricarica il confronto prima di applicare.',
          409,
        );
      if (!body.description && !body.banner)
        fail('Seleziona almeno un elemento.');
      let bannerUrl;
      if (body.banner) {
        const buffer = await artwork(org, brand.data, 'banner');
        const uploaded = await api.channelBanners.insert({
          media: {
            mimeType: 'image/png',
            body: require('node:stream').Readable.from(buffer),
          },
        });
        bannerUrl = uploaded.data.url;
        if (!bannerUrl)
          fail('YouTube non ha restituito il banner. Riprova.', 502);
      }
      const requestBody = mergeBranding(
        channel,
        body.description ? youtubeDescription(brand.data) : undefined,
        bannerUrl,
      );
      await api.channels.update({ part: ['brandingSettings'], requestBody });
      await save(org, null, 'event', {
        brandId: brand.id,
        channelId: channel.id,
        action: 'youtube-branding',
        fields: [
          body.description ? 'description' : null,
          body.banner ? 'banner' : null,
        ].filter(Boolean),
        at: new Date().toISOString(),
      });
      return { ok: true, url: 'https://www.youtube.com/channel/' + channel.id };
    } finally {
      applying.delete(key);
    }
  }
  return { preview, apply };
}
module.exports = { youtubeBranding, youtubeAccess, youtubeSetBanner };
