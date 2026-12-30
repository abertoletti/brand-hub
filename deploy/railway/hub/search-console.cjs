const crypto = require('node:crypto');
const { fail } = require('./domain.cjs');
const { seal, unseal } = require('./discovery.cjs');
const analyticsScope = 'https://www.googleapis.com/auth/analytics.readonly';
const searchScope = 'https://www.googleapis.com/auth/webmasters.readonly';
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
function googleProvider(dep, env = process.env, analytics = false) {
  const scope = analytics ? analyticsScope : searchScope;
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
      if (analytics)
        return {
          grant: seal(tokens.refresh_token, env.JWT_SECRET, context),
          auth,
        };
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
    authorized(grant, context) {
      const auth = client();
      try {
        auth.setCredentials({
          refresh_token: unseal(grant, env.JWT_SECRET, context),
        });
      } catch {
        fail('Credenziali non disponibili. Ricollega il servizio Google.', 403);
      }
      return auth;
    },
    async inspect(grant, context, property, url) {
      const auth = this.authorized(grant, context);
      try {
        const { data } = await auth.request({
          url: 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect',
          method: 'POST',
          data: {
            siteUrl: property,
            inspectionUrl: url,
            languageCode: 'it-IT',
          },
          timeout: 15000,
          retry: false,
        });
        const r = data.inspectionResult?.indexStatusResult;
        if (!r) throw Error('missing result');
        return Object.fromEntries(
          [
            'verdict',
            'coverageState',
            'lastCrawlTime',
            'robotsTxtState',
            'indexingState',
            'pageFetchState',
            'userCanonical',
            'googleCanonical',
            'crawledAs',
          ].map((key) => [key, r[key] ?? null])
        );
      } catch (e) {
        googleFailure(e, 'Controllo URL');
      }
    },
    query(grant, context, property) {
      const auth = this.authorized(grant, context);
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

function googleFailure(error, label) {
  const code = error.response?.status;
  const body = error.response?.data?.error;
  if (label.startsWith('GA4')) {
    if (body === 'invalid_grant')
      fail(
        label + ' · consenso scaduto o revocato. Autorizza di nuovo Google.',
        403
      );
    const reasons = body?.details?.map((d) => d.reason) || [];
    if (reasons.includes('SERVICE_DISABLED'))
      fail(label + ' · API disattivata nel progetto Google Cloud.', 403);
    if (reasons.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT'))
      fail(
        label +
          ' · manca il permesso di lettura Analytics. Autorizza di nuovo Google.',
        403
      );
  }
  if (
    code === 429 ||
    /quota|rateLimit/i.test(
      error.response?.data?.error?.errors?.[0]?.reason || ''
    )
  )
    fail(label + ' · quota raggiunta. Riprova più tardi.', 429);
  if (
    code === 403 &&
    label.startsWith('GA4') &&
    body?.status === 'PERMISSION_DENIED'
  )
    fail(
      label +
        ' · accesso negato. Verifica che l’account possa leggere la proprietà.',
      403
    );
  if (
    code === 401 ||
    code === 403 ||
    error.response?.data?.error === 'invalid_grant'
  )
    fail(
      label + ' · verifica i permessi, le API Google e il collegamento.',
      403
    );
  if (code === 404) fail(label + ' · risorsa non trovata.', 404);
  if (code === 400)
    fail(label + ' · richiesta non supportata. Verifica proprietà e filtri.');
  fail(label + ' · servizio non disponibile. Riprova tra poco.', 503);
}
function mountConsent({ router, db, store, wrap }, web, analytics = false) {
  const prefix = analytics ? 'hub_ga4_' : 'hub_web_';
  const outcome = analytics ? 'ga4' : 'web';
  router.post(
    analytics ? '/api/web/analytics-start' : '/api/web/start',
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
      const extra = {};
      if (analytics) {
        const { propertyId, environment } = req.body;
        if (
          (propertyId !== undefined &&
            (typeof propertyId !== 'string' ||
              !/^[1-9]\d{0,19}$/.test(propertyId))) ||
          !['production', 'test'].includes(environment)
        )
          fail('Verifica ambiente e proprietà GA4.');
        extra.environment = environment;
        if (propertyId) extra.propertyId = propertyId;
      }
      const state = prefix + crypto.randomBytes(32).toString('hex');
      const verifier = crypto.randomBytes(48).toString('base64url');
      const url = web.provider.authorize(state, verifier);
      await db.$executeRawUnsafe(
        "DELETE FROM brand_hub.documents WHERE org_id=$1 AND kind='web-oauth' AND updated_at < now()-interval '10 minutes'",
        org
      );
      await store.create(org, state, 'web-oauth', {
        brandId,
        ...extra,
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
      if (!state.startsWith(prefix)) return next();
      if (!admin(req)) fail('Accesso riservato agli amministratori.', 403);
      if (!/^[a-f0-9]{64}$/.test(state.slice(prefix.length)))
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
          '/hub/?' +
            outcome +
            '=' +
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
        return back(
          e.status === 409
            ? 'expired'
            : e.status === 403
            ? 'denied'
            : e.status === 404
            ? 'missing'
            : 'failed'
        );
      }
    })
  );
}
module.exports = { googleProvider, mountConsent, admin, covers, googleFailure };
