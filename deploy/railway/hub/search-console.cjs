const crypto = require('node:crypto');
const { fail } = require('./domain.cjs');
const { seal, unseal } = require('./discovery.cjs');
const scope = 'https://www.googleapis.com/auth/webmasters.readonly';
const endpoint = 'https://www.googleapis.com/webmasters/v3/sites';
const admin = (req) =>
  ['ADMIN', 'SUPERADMIN'].includes(req.org.users[0]?.role) &&
  !req.org.users[0].disabled;

function covers(property, website) {
  try {
    const site = new URL(website);
    if (property.startsWith('sc-domain:')) {
      const domain = property.slice(10).toLowerCase();
      return site.hostname === domain || site.hostname.endsWith('.' + domain);
    }
    const prefix = new URL(property);
    return prefix.origin === site.origin && site.href.startsWith(prefix.href);
  } catch {
    return false;
  }
}
function googleProvider(dep, env = process.env) {
  const dedicated =
    env.SEARCH_CONSOLE_CLIENT_ID || env.SEARCH_CONSOLE_CLIENT_SECRET;
  const id = dedicated ? env.SEARCH_CONSOLE_CLIENT_ID : env.YOUTUBE_CLIENT_ID;
  const secret = dedicated
    ? env.SEARCH_CONSOLE_CLIENT_SECRET
    : env.YOUTUBE_CLIENT_SECRET;
  const configured = !!(id && secret && env.FRONTEND_URL && env.JWT_SECRET);
  function client() {
    if (!configured) fail('Configura il client Google per Search Console.');
    const { google } = dep('googleapis');
    return new google.auth.OAuth2(
      id,
      secret,
      new URL(
        dedicated ? '/hub/api/web/callback' : '/integrations/social/youtube',
        env.FRONTEND_URL
      ).href
    );
  }
  return {
    configured,
    sharedClient: !dedicated,
    authorize(state, verifier) {
      return client().generateAuthUrl({
        scope: [scope],
        access_type: 'offline',
        prompt: 'consent select_account',
        state,
        code_challenge: crypto
          .createHash('sha256')
          .update(verifier)
          .digest('base64url'),
        code_challenge_method: 'S256',
      });
    },
    async exchange(code, verifier, website, context) {
      const auth = client();
      const { tokens } = await auth.getToken({ code, codeVerifier: verifier });
      if (
        !tokens.refresh_token ||
        (tokens.scope && !tokens.scope.split(' ').includes(scope))
      )
        throw Error('missing grant');
      auth.setCredentials(tokens);
      const { data } = await auth.request({ url: endpoint, timeout: 15000 });
      const properties = (data.siteEntry || [])
        .filter(
          (s) =>
            ['siteOwner', 'siteFullUser', 'siteRestrictedUser'].includes(
              s.permissionLevel
            ) && covers(s.siteUrl, website)
        )
        .map((s) => s.siteUrl);
      return {
        properties,
        grant: seal(tokens.refresh_token, env.JWT_SECRET, context),
      };
    },
    query(grant, context, property) {
      const auth = client();
      try {
        auth.setCredentials({
          refresh_token: unseal(grant, env.JWT_SECRET, context),
        });
      } catch {
        fail('Credenziali non disponibili. Ricollega Search Console.', 403);
      }
      return async (data) => {
        try {
          const result = await auth.request({
            url:
              endpoint +
              '/' +
              encodeURIComponent(property) +
              '/searchAnalytics/query',
            method: 'POST',
            data,
            timeout: 15000,
            retry: false,
          });
          return result.data;
        } catch (e) {
          const status = e.response?.status,
            body = e.response?.data;
          if (
            status === 429 ||
            /quota|rateLimit/i.test(body?.error?.errors?.[0]?.reason || '')
          )
            fail('Limite di Search Console raggiunto. Riprova più tardi.', 429);
          if ([401, 403].includes(status) || body?.error === 'invalid_grant')
            fail(
              'Accesso Search Console perso. Verifica la proprietà e ricollega Google.',
              403
            );
          if (status === 400)
            fail(
              'Search Console ha rifiutato i filtri. Verifica le date e la sintassi RE2.'
            );
          fail('Search Console non disponibile. Riprova tra poco.', 503);
        }
      };
    },
  };
}

function mountConsent({ router, db, store, wrap }, web) {
  router.post(
    '/api/web/start',
    wrap(async (req, res) => {
      if (!admin(req))
        fail('Solo gli amministratori possono autorizzare Google.', 403);
      const org = req.org.id;
      const { brandId, version, brandVersion } = req.body;
      if (typeof brandId !== 'string') fail('Indica il brand.');
      const site = await web.status(org, { brandId });
      if (!site.website) fail('Salva prima il sito web del brand.');
      if (version !== site.version || brandVersion !== site.brandVersion)
        fail('Brand modificato. Ricarica la pagina.', 409);
      const state = 'hub_web_' + crypto.randomBytes(32).toString('hex');
      const verifier = crypto.randomBytes(48).toString('base64url');
      const url = web.provider.authorize(state, verifier);
      await db.$executeRawUnsafe(
        "DELETE FROM brand_hub.documents WHERE org_id=$1 AND kind='web-oauth' AND updated_at < now()-interval '10 minutes'",
        org
      );
      await store.create(org, state, 'web-oauth', {
        brandId,
        version,
        brandVersion,
        userId: req.user.id,
        verifier,
        expiresAt: Date.now() + 600000,
      });
      res.json({ url });
    })
  );
  // Nginx routes hub_ states on the registered YouTube redirect to the Google
  // callback. Only consume Web states here. Let the social handler see its own.
  router.get(
    web.provider.sharedClient
      ? '/api/oauth/google/callback'
      : '/api/web/callback',
    wrap(async (req, res, next) => {
      const state = String(req.query.state || '');
      if (web.provider.sharedClient && !state.startsWith('hub_web_'))
        return next();
      if (!admin(req)) fail('Accesso riservato agli amministratori.', 403);
      if (!/^hub_web_[a-f0-9]{64}$/.test(state))
        fail('Richiesta di collegamento non valida.');
      const org = req.org.id;
      const [row] = await db.$queryRawUnsafe(
        "DELETE FROM brand_hub.documents WHERE org_id=$1 AND id=$2 AND kind='web-oauth' AND data->>'userId'=$3 RETURNING data",
        org,
        state,
        req.user.id
      );
      const back = (code) =>
        res.redirect(
          '/hub/?web=' +
            code +
            '#' +
            (row ? row.data.brandId + '/overview' : 'brands')
        );
      if (!row || row.data.expiresAt < Date.now()) return back('expired');
      if (req.query.error || typeof req.query.code !== 'string')
        return back('cancelled');
      try {
        return back(await web.consent(org, row.data, req.query.code));
      } catch (e) {
        return back(e.status === 409 ? 'expired' : 'failed');
      }
    })
  );
}
module.exports = { googleProvider, mountConsent, admin, covers };
