// Read and write public profile fields with the channel's existing grant. Each
// adapter reports what the provider returned: a field it could not read is never
// turned into an empty value, and provider messages never reach the caller.
const { createHash } = require('node:crypto');
const { platformFor, platforms, sources } = require('./profile-rules.cjs');
const { youtubeAccess, youtubeSetBanner } = require('./youtube.cjs');
const { mergeBranding } = require('./domain.cjs');
const graphVersion = 'v25.0';
const messages = {
  reconnect_required: 'L’autorizzazione è scaduta o revocata. Ricollega l’account.',
  permission_required: 'Il social ha rifiutato la richiesta per un permesso o un livello di accesso.',
  rate_limited: 'Il provider limita le richieste. Riprova più tardi.',
  provider_unavailable: 'Il provider non risponde. Riprova più tardi.',
  provider_rejected: 'Il provider ha rifiutato la richiesta.',
  access_denied: 'Il social ha rifiutato la richiesta con l’accesso attuale.',
  account_mismatch: 'Il collegamento apre un account diverso. Ricollega quello corretto.',
  not_configured: 'Le credenziali dell’app per questo provider non sono configurate.',
  paid_access_required: 'Questo social può addebitare ogni richiesta. Nessuna lettura senza un’autorizzazione esplicita per questo account.',
  permission_denied: 'Il social ha già rifiutato questa modifica. Nessun nuovo tentativo parte da solo.',
  permission_unverified: 'Non è stato possibile verificare il permesso necessario.',
  not_returned: 'Il provider non ha restituito il campo.',
  uncertain: 'Il provider non ha confermato la richiesta. Verifica prima di riprovare.',
};
class ProviderError extends Error {
  constructor(code, detail, { required, review, ungranted } = {}) {
    super(messages[code]);
    this.code = code;
    this.required = required;
    this.review = review;
    this.ungranted = ungranted;
    // Provider error identifiers only. Raw messages can echo request parameters.
    this.detail = /^[\w.-]{1,60}$/.test(String(detail ?? '')) ? String(detail) : undefined;
  }
}
const problem = (error) => ({
  code: error.code, message: error.message, ...(error.detail ? { providerCode: error.detail } : {}), ...(error.required?.length ? { required: error.required } : {}), ...(error.review ? { review: true } : {}), ...(error.ungranted ? { ungranted: true } : {}),
});
const read = (value) => ({ state: 'read', value: value ?? '' });
const image = (url) => ({ state: 'read', value: url ? { url } : null });
const unreadable = (error) => ({ state: 'unreadable', ...problem(error) });
// A lost write response has an unknown outcome, a lost read can simply be repeated.
async function request(url, options = {}) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(options.body ? 60000 : 20000) });
  } catch {
    throw new ProviderError(options.body ? 'uncertain' : 'provider_unavailable');
  }
  const body = await response.json().catch(() => null);
  if (!body) throw new ProviderError(options.body && response.status < 500 ? 'uncertain' : 'provider_unavailable', response.status);
  return { response, body };
}
async function graph(route, token, { params = {}, body, host = 'graph.facebook.com' } = {}) {
  const url = new URL(`https://${host}/${graphVersion}/${route}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const { response, body: result } = await request(url, {
    ...(body ? { method: 'POST', body } : {}), headers: { Authorization: 'Bearer ' + token },
  });
  if (response.ok && !result.error) return result;
  const { code, error_subcode, message } = result.error || {};
  // Meta names the permission only in the message. Known names are safe to keep.
  const required = [...new Set(String(message || '').match(/\b(?:pages_[a-z_]+|instagram_[a-z_]+|business_management|publish_video|read_insights)\b/g))];
  // Only an explicit statement proves that the app has to pass a review.
  const review = /must be reviewed and approved by (?:Facebook|Meta)/i.test(message);
  const id = [code, error_subcode].filter(Boolean).join('.');
  if (code === 190 || code === 102) throw new ProviderError('reconnect_required', id);
  if ([4, 17, 32, 613].includes(code) || response.status === 429) throw new ProviderError('rate_limited', id);
  if (code === 10 || code === 3 || (code >= 200 && code < 300)) throw new ProviderError('permission_required', id, { required, review });
  if (body && response.status >= 500) throw new ProviderError('uncertain', id);
  throw new ProviderError(response.status >= 500 || [1, 2].includes(code) ? 'provider_unavailable' : 'provider_rejected', id);
}
const form = (values) => new URLSearchParams(values);

const facebook = {
  async read({ token, refreshToken, internalId }) {
    const parts = {
      name: 'name', handle: 'username', url: 'link', bio: 'about', description: 'description',
      website: 'website', category: 'category', cover: 'cover{source}',
      avatar: 'picture.width(720).height(720){url,is_silhouette}',
    };
    const fields = {};
    let page = {};
    const pick = (key, data) => {
      if (key === 'cover') return image(data.cover?.source);
      if (key === 'avatar') return image(data.picture?.data?.is_silhouette ? null : data.picture?.data?.url);
      return read(data[parts[key]]);
    };
    try {
      page = await graph(internalId, token, { params: { fields: ['id', ...Object.values(parts)].join(',') } });
      for (const key of Object.keys(parts)) fields[key] = pick(key, page);
    } catch (error) {
      if (!['permission_required', 'provider_rejected'].includes(error.code)) throw error;
      // One restricted field rejects the whole query: ask for each one separately.
      const results = await Promise.all(Object.entries(parts).map(async ([key, name]) => {
        try {
          return [key, await graph(internalId, token, { params: { fields: 'id,' + name } })];
        } catch (e) {
          return [key, e];
        }
      }));
      const denied = results.find(([, r]) => r instanceof ProviderError && r.code === 'reconnect_required');
      if (denied) throw denied[1];
      if (results.every(([, r]) => r instanceof ProviderError)) throw results[0][1];
      for (const [key, r] of results) fields[key] = r instanceof ProviderError ? unreadable(r) : pick(key, r);
    }
    try {
      const { data } = await graph(internalId + '/call_to_actions', token, { params: { fields: 'type,web_url' } });
      fields.action = read(data?.[0]?.web_url);
    } catch (error) {
      fields.action = unreadable(error);
    }
    let scopes = null;
    try {
      // Page tasks and login permissions are separate requirements for each field.
      const [{ data: granted }, { data: pages }] = await Promise.all([
        graph('me/permissions', refreshToken || token),
        graph('me/accounts', refreshToken || token, { params: { fields: 'id,tasks', limit: 100 } }),
      ]);
      scopes = [...granted.filter((p) => p.status === 'granted').map((p) => p.permission), ...(pages.find((p) => p.id === internalId)?.tasks || [])];
    } catch {}
    return { fields, scopes, url: fields.url?.value || 'https://www.facebook.com/' + internalId };
  },
  async write({ token, internalId }, key, value) {
    if (['bio', 'description', 'website'].includes(key))
      return graph(internalId, token, { body: form({ [platforms.facebook.fields[key].provider]: value }) });
    // Upload without a post, then select the photo with stories and notices off.
    const upload = new FormData();
    upload.set('published', 'false');
    upload.set('source', new Blob([value.data], { type: value.mime }), value.name);
    const { id } = await graph(internalId + '/photos', token, { body: upload });
    if (!id) throw new ProviderError('uncertain');
    return key === 'cover'
      ? graph(internalId, token, { body: form({ cover: id, no_feed_story: 'true', no_notification: 'true' }) })
      : graph(internalId + '/picture', token, { body: form({ photo: id, suppress_stories: 'true' }) });
  },
};
const instagram = {
  async read({ token, internalId, providerIdentifier }) {
    const standalone = providerIdentifier === 'instagram-standalone';
    const data = await graph(standalone ? 'me' : internalId, token.split('___')[0], {
      host: standalone ? 'graph.instagram.com' : undefined,
      params: { fields: 'id,username,name,biography,website,profile_picture_url' + (standalone ? ',user_id' : '') },
    });
    const url = 'https://www.instagram.com/' + data.username + '/';
    return {
      account: standalone ? String(data.user_id || data.id) : String(data.id), url, scopes: null,
      fields: {
        name: read(data.name), handle: read(data.username), url: read(url), bio: read(data.biography),
        website: read(data.website), avatar: image(data.profile_picture_url),
      },
    };
  },
};
const x = {
  client({ token }, dep) {
    if (!process.env.X_API_KEY || !process.env.X_API_SECRET) throw new ProviderError('not_configured');
    const [accessToken, accessSecret] = token.split(':');
    return new (dep('twitter-api-v2').TwitterApi)({
      appKey: process.env.X_API_KEY, appSecret: process.env.X_API_SECRET, accessToken, accessSecret,
    });
  },
  error(error, writing) {
    if (error instanceof ProviderError) return error;
    const status = error.code, id = error.data?.errors?.[0]?.code;
    if (status === 401) return new ProviderError('reconnect_required', id || 401);
    if (status === 403 || status === 404) return new ProviderError('access_denied', id || status);
    if (status === 429) return new ProviderError('rate_limited', 429);
    if (status >= 400 && status < 500) return new ProviderError('provider_rejected', id || status);
    return new ProviderError(writing ? 'uncertain' : 'provider_unavailable');
  },
  async read(channel, dep) {
    let user;
    try {
      ({ data: user } = await x.client(channel, dep).v2.me({
        'user.fields': ['name', 'username', 'description', 'url', 'entities', 'profile_image_url', 'profile_banner_url'],
      }));
    } catch (error) {
      throw x.error(error);
    }
    // X stores shortened links. Compare and show their real destination.
    let bio = user.description || '';
    for (const link of user.entities?.description?.urls || [])
      if (link.expanded_url) bio = bio.replaceAll(link.url, link.expanded_url);
    const link = user.entities?.url?.urls?.[0];
    const url = 'https://x.com/' + user.username;
    return {
      account: String(user.id), url, scopes: null,
      fields: {
        name: read(user.name), handle: read(user.username), url: read(url), bio: read(bio),
        website: user.url && !link?.expanded_url && /^https?:\/\/t\.co\//.test(user.url)
          ? { state: 'unreadable', code: 'link_not_expanded', message: 'X non mostra la destinazione del link breve.' }
          : read(link?.expanded_url || user.url),
        avatar: image(/default_profile/.test(user.profile_image_url || '') ? null : user.profile_image_url?.replace(/_normal(?=\.\w+$)/, '_400x400')),
        cover: image(user.profile_banner_url && user.profile_banner_url.replace(/\/1500x500$/, '') + '/1500x500'),
      },
    };
  },
  async write(channel, key, value, dep) {
    try {
      const api = x.client(channel, dep).v1;
      if (key === 'avatar') return await api.updateAccountProfileImage(value.data);
      if (key === 'cover') return await api.updateAccountProfileBanner(value.data);
      return await api.updateAccountProfile({ [{ bio: 'description', website: 'url', name: 'name' }[key]]: value });
    } catch (error) {
      throw x.error(error, true);
    }
  },
};
// TikTok API for Business and the Display API have separate hosts, tokens and grants.
const tiktok = {
  // The grant is checked first: a bio left out of the response is not an empty bio.
  async granted({ token }) {
    if (!process.env.TIKTOK_BUSINESS_CLIENT_ID) throw new ProviderError('not_configured');
    const { body } = await request('https://business-api.tiktok.com/open_api/v1.3/tt_user/token_info/get/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_id: process.env.TIKTOK_BUSINESS_CLIENT_ID, access_token: token }),
    }).catch(() => {
      throw new ProviderError('permission_unverified');
    });
    if (body.code !== 0 || typeof body.data?.scope !== 'string') throw new ProviderError('permission_unverified', body.code);
    return body.data.scope.split(',').map((s) => s.trim());
  },
  async business({ token, internalId }, fields) {
    const url = new URL('https://business-api.tiktok.com/open_api/v1.3/business/get/');
    url.searchParams.set('business_id', internalId);
    url.searchParams.set('fields', JSON.stringify(fields));
    const { body } = await request(url, { headers: { 'Access-Token': token } });
    if (body.code === 0) return body.data || {};
    const text = String(body.message || '');
    if (body.code === 40105 || /access token (?:is|has)|access_token_invalid|auth_removed/i.test(text)) throw new ProviderError('reconnect_required', body.code);
    if (body.code === 40100 || /too many|rate_limit/i.test(text)) throw new ProviderError('rate_limited', body.code);
    if (body.code === 40130 || body.code === 40001 || /permission|scope/i.test(text)) throw new ProviderError('permission_required', body.code);
    throw new ProviderError('provider_rejected', body.code);
  },
  async display({ token }, fields) {
    const url = new URL('https://open.tiktokapis.com/v2/user/info/');
    url.searchParams.set('fields', fields.join(','));
    const { body } = await request(url, { headers: { Authorization: 'Bearer ' + token } });
    const code = body.error?.code;
    if (!code || code === 'ok') return body.data?.user || {};
    if (code === 'access_token_invalid') throw new ProviderError('reconnect_required', code);
    if (code === 'rate_limit_exceeded') throw new ProviderError('rate_limited', code);
    // The account did not grant the scope of these fields. TikTok documents this code.
    if (code === 'scope_not_authorized') throw new ProviderError('permission_required', code, { required: [fields.includes('bio_description') ? 'user.info.profile' : 'user.info.basic'], ungranted: true });
    throw new ProviderError(/scope/.test(code) ? 'permission_required' : 'provider_rejected', code);
  },
  async read(channel) {
    const business = channel.providerIdentifier === 'tiktok-business';
    const load = (fields) => (business ? tiktok.business : tiktok.display)(channel, fields);
    let scopes = null;
    const user = await load(business ? ['username', 'display_name', 'profile_image'] : ['open_id', 'display_name', 'avatar_large_url']);
    // Bio needs an extra grant. Its absence must not hide the rest of the profile.
    const extra = await (async () => {
      if (business) scopes = await tiktok.granted(channel);
      if (scopes && !scopes.includes('user.info.profile')) throw new ProviderError('permission_required', 'user.info.profile', { required: ['user.info.profile'] });
      const data = await load(business ? ['bio_description'] : ['username', 'bio_description']);
      if (typeof data.bio_description !== 'string') throw new ProviderError('not_returned');
      return data;
    })().catch((e) => {
      if (e.code === 'reconnect_required') throw e;
      return e instanceof ProviderError ? e : new ProviderError('provider_unavailable');
    });
    const denied = extra instanceof ProviderError;
    const username = business ? user.username : extra.username || channel.profile;
    const url = username && 'https://www.tiktok.com/@' + username;
    return {
      url, scopes,
      fields: {
        name: read(user.display_name), handle: denied && !business ? unreadable(extra) : read(username), url: read(url),
        bio: denied ? unreadable(extra) : read(extra.bio_description),
        avatar: image(business ? user.profile_image : user.avatar_large_url),
      },
    };
  },
};
const youtube = {
  error(error, writing) {
    if (error instanceof ProviderError) return error;
    const status = Number(error.response?.status || error.status || error.code);
    const id = error.response?.data?.error;
    const reason = typeof id === 'string' ? id : id?.errors?.[0]?.reason;
    if (reason === 'invalid_grant' || error.message === 'invalid_grant' || status === 401) return new ProviderError('reconnect_required', reason || 401);
    if (reason === 'invalid_client' || reason === 'unauthorized_client') return new ProviderError('not_configured', reason);
    if (/quota|rateLimit/i.test(reason || '') || status === 429) return new ProviderError('rate_limited', reason || 429);
    if (status === 403) return new ProviderError('permission_required', reason || 403);
    if (status === 409) return new ProviderError('account_mismatch');
    if (status >= 400 && status < 500) return new ProviderError('provider_rejected', reason || status);
    return new ProviderError(writing ? 'uncertain' : 'provider_unavailable');
  },
  async read(channel, dep) {
    let current;
    try {
      ({ channel: current } = await youtubeAccess(channel, dep));
    } catch (error) {
      throw youtube.error(error);
    }
    const { snippet = {}, brandingSettings = {} } = current;
    const url = 'https://www.youtube.com/channel/' + current.id;
    const thumbs = snippet.thumbnails || {};
    return {
      account: current.id, url, scopes: null,
      // The update endpoint falls back to English when no language is stored.
      cautions: brandingSettings.channel?.defaultLanguage ? {} : {
        description: [{ code: 'default_language', message: 'Il canale non ha una lingua predefinita: YouTube può impostarla su inglese durante l’aggiornamento.' }],
      },
      fields: {
        name: read(snippet.title), handle: read(snippet.customUrl), url: read(url),
        description: read(brandingSettings.channel?.description ?? snippet.description),
        avatar: image((thumbs.high || thumbs.medium || thumbs.default)?.url),
        cover: image(brandingSettings.image?.bannerExternalUrl),
      },
    };
  },
  async write(channel, key, value, dep) {
    let access;
    try {
      access = await youtubeAccess(channel, dep);
    } catch (error) {
      throw youtube.error(error);
    }
    try {
      if (key === 'cover') return await youtubeSetBanner(access, value.data, value.mime);
      // The API clears omitted settings, so the latest ones travel with the change.
      return await access.api.channels.update({ part: ['brandingSettings'], requestBody: mergeBranding(access.channel, value) });
    } catch (error) {
      throw youtube.error(error, true);
    }
  },
};
const linkedin = {
  async read({ providerIdentifier, internalId, token }) {
    const { client } = require('./linkedin.cjs');
    const page = providerIdentifier === 'linkedin-page';
    let account;
    try {
      account = page ? await client.organization(token, internalId) : await client.member(token);
    } catch (error) {
      const code = error.httpStatus;
      throw new ProviderError(({ 401: 'reconnect_required', 403: 'permission_required', 429: 'rate_limited' })[code] || 'provider_unavailable', code);
    }
    const fields = { name: read(account.name) };
    const missing = () => unreadable(new ProviderError('not_returned'));
    fields.avatar = account.picture ? image(account.picture) : missing();
    let url = null;
    if (page) {
      url = 'https://www.linkedin.com/company/' + encodeURIComponent(account.username || account.id) + '/';
      fields.url = read(url);
      fields.handle = account.username ? read(account.username) : missing();
      for (const [key, value] of Object.entries({ website: account.website, description: account.description, bio: account.tagline }))
        fields[key] = typeof value === 'string' ? read(value) : missing();
    }
    return { account: account.id, fields, url, scopes: null };
  },
};
const adapters = { facebook, instagram, x, tiktok, youtube, linkedin, 'linkedin-page': linkedin };

function createProviders({ db, dep, service }) {
  async function load(org, id) {
    const channel = await db.integration.findFirst({
      where: { id, organizationId: org, deletedAt: null, inBetweenSteps: false },
    });
    if (!channel) throw new ProviderError('reconnect_required');
    // TikTok tokens last one day and rotate: the shared service stores the new pair.
    if (!['tiktok','linkedin','linkedin-page'].includes(platformFor(channel.providerIdentifier)) || !channel.tokenExpiration || channel.tokenExpiration.getTime() > Date.now() + 60000)
      return channel;
    if (channel.providerIdentifier.startsWith('linkedin') && !channel.refreshToken)
      throw new ProviderError('reconnect_required');
    const fresh = await service('RefreshIntegrationService').refresh(channel);
    if (!fresh) throw new ProviderError('reconnect_required', 'refresh_failed');
    return { ...channel, token: fresh.accessToken, refreshToken: fresh.refreshToken };
  }
  // Tells a renewed connection from the one that was refused, without keeping the token.
  const grantOf = ({ token, refreshToken }) => createHash('sha256').update('profile-grant:' + (refreshToken || token)).digest('hex').slice(0, 16);
  // Say how a field can be changed now, before anyone approves it.
  function capability(platform, key, scopes) {
    const rule = platforms[platform].fields[key];
    if (rule.write !== 'api') return { method: 'manual', code: 'not_supported' };
    if (rule.switch && process.env[rule.switch] !== 'true') return { method: 'manual', code: 'write_unverified', switch: rule.switch };
    if (rule.access && !scopes) return { method: 'manual', code: 'permission_unverified' };
    const missing = (rule.access || []).filter((s) => !scopes.includes(s));
    return missing.length
      ? { method: 'manual', code: 'permission_required', missing }
      : { method: 'api', verified: rule.evidence.status === 'documented' };
  }
  // The only way to a provider. A paid network is refused here, before any client
  // exists, unless this request names the account.
  function charge(channel, paid) {
    if (!platforms[platformFor(channel.providerIdentifier)].paid) return;
    if (!paid?.channelIds.includes(channel.id)) throw new ProviderError('paid_access_required');
    paid.requests++;
  }
  async function inspect(org, channel, paid) {
    const platform = platformFor(channel.providerIdentifier);
    try {
      charge(channel, paid);
      const secrets = await load(org, channel.id);
      const result = await adapters[platform].read(secrets, dep);
      if (result.account && result.account !== secrets.internalId) throw new ProviderError('account_mismatch');
      return { ok: true, ...result, grant: grantOf(secrets) };
    } catch (error) {
      if (!(error instanceof ProviderError)) error = new ProviderError('provider_unavailable');
      return { ok: false, error: problem(error), reconnect: ['reconnect_required', 'account_mismatch'].includes(error.code) };
    }
  }
  async function write(org, channel, key, value, paid) {
    let secrets;
    try {
      charge(channel, paid);
      secrets = await load(org, channel.id);
      await adapters[platformFor(channel.providerIdentifier)].write(secrets, key, value, dep);
      return { accepted: true };
    } catch (error) {
      if (!(error instanceof ProviderError)) error = new ProviderError('uncertain');
      return { accepted: false, uncertain: error.code === 'uncertain', error: problem(error), ...(secrets ? { grant: grantOf(secrets) } : {}) };
    }
  }
  // Name what blocks one field, and who can remove it. Four facts stay separate:
  // the permission is named, granted, requested by Brand Folio, and open to the app.
  // The first three never prove the last one, so it is a check and not a verdict.
  const isTask = (name) => /^[A-Z_]+$/.test(name);
  const causes = {
    available: ['none', 'Disponibile.'],
    paid_consent: ['allow_paid', 'Ogni richiesta può essere addebitata: serve il consenso per la singola operazione.'],
    reconnect: ['reconnect', 'Il proprietario deve ricollegare l’account.'],
    missing_grant: ['reconnect', 'Il collegamento non include un permesso che Brand Folio richiede già. Ricollega l’account e accetta tutti i permessi.'],
    account_role: ['ask_admin', 'La persona che ha collegato l’account non ha il ruolo necessario. Un amministratore deve assegnarlo.'],
    not_requested: ['check_app_access', 'Brand Folio non chiede questo permesso quando collega l’account. Controlla prima quale accesso ha già l’app: non risulta che serva una revisione.'],
    app_review: ['request_review', 'Il social dichiara che l’app deve superare una revisione per questa funzione.'],
    access_unknown: ['check_app_access', 'Il social ha rifiutato la richiesta senza una causa verificabile. Controlla prima l’accesso dell’app e il ruolo sull’account.'],
    unsupported: ['manual_update', 'Il social non offre questa funzione nella sua API.'],
    unknown: ['inspect_again', 'La causa non è stata verificata. Ripeti la lettura.'],
  };
  function lack({ names = [], review, ungranted, source }, scopes, requested) {
    const missing = names.filter((name) => !scopes?.includes(name)).map((name) => ({
      name, type: isTask(name) ? 'page_task' : 'permission', granted: scopes || ungranted ? false : null, ...(isTask(name) ? {} : { requested: requested.includes(name) }), source,
    }));
    const some = (test) => missing.some(test);
    if (review) return { cause: 'app_review', missing };
    if (some((m) => m.requested === false)) return { cause: 'not_requested', missing };
    if (some((m) => m.requested && m.granted === false)) return { cause: 'missing_grant', missing };
    if (some((m) => m.type === 'page_task' && m.granted === false)) return { cause: 'account_role', missing };
    return {
      cause: 'access_unknown', missing,
      ...(names.length && scopes ? { message: `Il social indica ${names.join(', ')}, che risulta già concesso. Controlla prima il livello di accesso dell’app e il ruolo sull’account.` } : {}),
    };
  }
  function diagnose(platform, key, { state, how, requested, provider }) {
    const rule = platforms[platform].fields[key], seen = state?.fields[key];
    const pages = sources(platform, key);
    const answer = (found, more = {}) => {
      const [action, message] = causes[found.cause];
      return {
        cause: found.cause === 'access_unknown' ? 'unknown' : found.cause, message: found.message || message, action,
        ...(action === 'check_app_access' ? { appReview: 'not_established', check: platforms[platform].appAccess[provider] } : found.cause === 'app_review' ? { appReview: 'required' } : {}),
        ...(found.missing?.length ? { missing: found.missing } : {}), ...more,
      };
    };
    const refusal = (said, source) => lack({ names: said.required, review: said.review, ungranted: said.ungranted, source }, state?.scopes, requested);
    // A refused request can hide one field or the entire profile.
    const trouble = seen?.state === 'unreadable' ? seen : state && !state.ok ? state.error : null;
    const reading = (() => {
      if (rule.read === 'unsupported') return { cause: 'unsupported' };
      if (state?.withheld) return { cause: 'paid_consent' };
      if (state?.reconnect) return { cause: 'reconnect' };
      if (seen?.state === 'read' && state.ok) return { cause: 'available' };
      if (['permission_required', 'access_denied'].includes(trouble?.code)) return refusal(trouble, 'provider');
      return { cause: 'unknown', message: trouble?.message || 'Questo campo non è ancora stato letto.' };
    })();
    const writing = (() => {
      if (rule.write !== 'api') return { cause: 'unsupported' };
      if (state?.reconnect) return { cause: 'reconnect' };
      if (how.method === 'api') return { cause: 'available', ...(how.verified ? {} : { message: 'Il permesso esatto non è documentato: il risultato va controllato dopo ogni modifica.' }) };
      if (how.code === 'paid_access_required') return { cause: 'paid_consent' };
      if (how.code === 'permission_required') return refusal({ required: how.missing }, 'documentation');
      if (how.code === 'permission_denied') return refusal(how, 'provider');
      if (how.code === 'write_unverified') return { cause: 'access_unknown', message: 'Il permesso esatto non è documentato. La modifica dalla API resta spenta finché il workspace non la abilita per una prova.' };
      if (how.code === 'cannot_verify') return { ...(reading.cause === 'available' ? { cause: 'unknown' } : reading), message: 'Il valore attuale non è leggibile, quindi una modifica non si può verificare.' };
      return { cause: 'unknown', message: messages[how.code] };
    })();
    return {
      read: answer(reading, trouble && reading.cause !== 'available' ? { runtime: { code: trouble.code, providerCode: trouble.providerCode, at: trouble.at ?? state.checkedAt } } : {}),
      write: answer(writing, {
        method: how.method, ...(how.code ? { code: how.code } : {}), ...(how.switch ? { switch: how.switch } : {}),
        ...(rule.access ? { documented: rule.access } : {}),
        // The provider's last answer wins over what the granted permissions suggest.
        ...(how.nominal ? { nominal: how.nominal, runtime: { providerCode: how.providerCode, at: how.deniedAt, ...(how.required ? { required: how.required } : {}) } } : {}),
        // Active or resolved, with its origin: the history is never mistaken for the present.
        ...(how.refusal ? { refusal: how.refusal } : {}),
      }),
      sources: how.nominal && platforms[platform].errors ? [...new Set([...pages, platforms[platform].errors])] : pages,
      ...(rule.evidence?.note ? { note: rule.evidence.note } : {}),
      manual: rule.manual || null,
    };
  }
  return { inspect, write, capability, diagnose };
}
module.exports = { createProviders, messages, problem, ProviderError };
