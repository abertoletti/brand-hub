// The Hub and the native connection screen share a client and the same ACL
// checks. The production image runs compiled JS. Local tests use Node 26.
const compiled =
  (process.env.POSTIZ_TEST_BACKEND || '/app/apps/backend/dist') +
  '/libraries/nestjs-libraries/src/integrations/social/linkedin.client.js';
const client = require('node:fs').existsSync(compiled)
  ? require(compiled)
  : require('../../../libraries/nestjs-libraries/src/integrations/social/linkedin.client.ts');
const { fail } = require('./domain.cjs');
const kinds = ['linkedin-page', 'linkedin'];
const isLinkedin = (p) => kinds.includes(p);
function configured(provider) {
  const { client_id, client_secret } = client.linkedinApp(provider);
  const hidden = (process.env.HIDDEN_PROVIDERS || '')
    .split(',')
    .map((p) => p.trim());
  return !!(client_id && client_secret) && !hidden.includes(provider);
}
async function authorize(provider, code) {
  const {
    accessToken: token,
    refreshToken,
    expiresIn,
  } = await client.exchange(provider, { code });
  let rootId, name;
  if (provider === 'linkedin-page') {
    const { memberId, ids } = await client.pageAccess(token);
    if (!ids.length) return null;
    rootId = 'linkedin-page_' + memberId;
    name = 'Pagine LinkedIn';
  } else {
    ({ id: rootId, name } = await client.member(token));
  }
  return {
    name,
    credentials: {
      token,
      rootId,
      refreshToken,
      expiresAt: Date.now() + expiresIn * 1000,
    },
  };
}

async function discover({
  provider,
  rootId,
  name,
  token,
  refreshToken,
  expiresAt,
}) {
  if (expiresAt <= Date.now())
    fail('Accesso LinkedIn scaduto. Rinnova il consenso.', 409);
  let accounts;
  if (provider === 'linkedin-page') {
    const { memberId, ids } = await client.pageAccess(token);
    if (memberId && 'linkedin-page_' + memberId !== rootId)
      fail('Accesso LinkedIn cambiato.', 409);
    accounts = [];
    // Bound concurrent lookups even for administrators with many Pages.
    for (let i = 0; i < ids.length; i += 5)
      accounts.push(
        ...(await Promise.all(
          ids.slice(i, i + 5).map((id) => client.organization(token, id)),
        )),
      );
  } else {
    const profile = await client.member(token);
    if (profile.id !== rootId) fail('Profilo LinkedIn cambiato.', 409);
    accounts = [profile];
  }
  return {
    identity: name,
    warnings: [],
    resources: accounts.map((a) => ({
      platform: provider,
      externalId: a.id,
      name: a.name,
      handle: a.username,
      website: /^https?:\/\//i.test(a.website || '') ? a.website : '',
      description: a.description || '',
      canConnect: true,
      rootId,
      token,
      refreshToken,
      expiresAt,
    })),
  };
}
async function verifyImport(resource, cache) {
  const { platform, token, externalId, expiresAt } = resource;
  if (
    !token ||
    cache.status !== 'ok' ||
    resource.stale ||
    !(expiresAt > Date.now()) ||
    !(Date.parse(cache.refreshedAt) > Date.now() - 900000)
  )
    fail(
      'Aggiorna i canali LinkedIn e verifica il consenso prima di associarli.',
      409,
    );
  try {
    const current =
      platform === 'linkedin-page'
        ? await client.authorizedPage(token, externalId)
        : await client.member(token);
    if (current.id !== externalId) throw Error('Account changed');
  } catch (error) {
    fail(safeError(error), 409);
  }
}
function safeError(error) {
  if (error.httpStatus === 401)
    return 'Accesso LinkedIn scaduto. Rinnova il consenso.';
  if (error.httpStatus === 403)
    return 'Verifica il ruolo sulla Pagina e i permessi dell’app LinkedIn.';
  if (error.httpStatus === 429)
    return 'LinkedIn ha limitato le richieste. Riprova più tardi.';
  return 'Verifica l’account e il ruolo su LinkedIn, poi aggiorna i canali o rinnova il consenso.';
}
module.exports = {
  client,
  kinds,
  isLinkedin,
  configured,
  authorize,
  discover,
  verifyImport,
  safeError,
};
