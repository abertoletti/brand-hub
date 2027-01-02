const { fail } = require('./domain.cjs');
const { seal, unseal } = require('./discovery.cjs');

const oauth = 'https://www.bing.com/webmasters/oauth/';
const endpoint = 'https://ssl.bing.com/webmaster/api.svc/json/';
const scope = 'webmaster.read';
const accessDenied = () =>
  fail('Accesso Bing non valido. Verifica il sito e rinnova il consenso.', 403);
const unavailable = () =>
  fail('Bing non disponibile o risposta incompleta. Riprova più tardi.', 503);

async function json(url, options) {
  let response, body;
  try {
    response = await fetch(url, {
      ...options,
      redirect: 'error',
      signal: AbortSignal.timeout(22000),
    });
    // Bound the decoded provider response, including compressed responses.
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > 24 * 1024 * 1024) throw Error();
      chunks.push(chunk);
    }
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    if (![401, 403, 429].includes(response?.status)) unavailable();
  }
  if (response.status === 429)
    fail('Quota Bing raggiunta. Riprova più tardi.', 429);
  if (
    [401, 403].includes(response.status) ||
    ['invalid_grant', 'access_denied', 'invalid_token'].includes(body?.error) ||
    body?.ErrorCode === 3 ||
    body?.ErrorCode === 4
  )
    accessDenied();
  if (response.status === 400 || body?.error || body?.ErrorCode)
    fail(
      'Bing ha rifiutato la richiesta. Controlla il sito, il consenso e i parametri.'
    );
  if (!response.ok || !body) unavailable();
  return body;
}

function provider(env = process.env) {
  const {
    BING_WEBMASTER_CLIENT_ID: client_id,
    BING_WEBMASTER_CLIENT_SECRET: client_secret,
    FRONTEND_URL,
    JWT_SECRET,
  } = env;
  const configured = !!(
    client_id &&
    client_secret &&
    FRONTEND_URL &&
    JWT_SECRET
  );
  function config() {
    if (!configured)
      fail(
        'Configura il client OAuth di Bing Webmaster Tools sul server.',
        503
      );
  }
  const callback = () =>
    new URL('/hub/api/web/bing-callback', FRONTEND_URL).href;
  async function exchange(params, context) {
    config();
    const r = await json(oauth + 'token', {
      method: 'POST',
      body: new URLSearchParams({ client_id, client_secret, ...params }),
    });
    // Bing can return "Read" for a webmaster.read request, including on refresh.
    if (
      r.scope !== undefined &&
      (typeof r.scope !== 'string' ||
        ![scope, 'read'].includes(r.scope.trim().toLowerCase()))
    )
      accessDenied();
    const refresh = r.refresh_token || params.refresh_token;
    if (!refresh || !r.access_token) accessDenied();
    const grant = seal(
      {
        refresh,
        access: r.access_token,
        expires: Date.now() + 1000 * (Number(r.expires_in) || 3600),
      },
      JWT_SECRET,
      context
    );
    return { grant, access: r.access_token };
  }
  return {
    configured,
    authorize(state) {
      config();
      return (
        oauth +
        'authorize?' +
        new URLSearchParams({
          client_id,
          response_type: 'code',
          redirect_uri: callback(),
          scope,
          state,
        })
      );
    },
    redeem: (code, ctx) =>
      exchange(
        { code, grant_type: 'authorization_code', redirect_uri: callback() },
        ctx
      ),
    async token(grant, context, persist) {
      config();
      let saved;
      try {
        saved = unseal(grant, JWT_SECRET, context);
      } catch {
        accessDenied();
      }
      if (saved.expires > Date.now() + 90000) return saved.access;
      const next = await exchange(
        { grant_type: 'refresh_token', refresh_token: saved.refresh },
        context
      );
      await persist(next.grant);
      return next.access;
    },
  };
}

async function read(token, method, args = {}) {
  if (!/^Get[A-Za-z]+$/.test(method))
    fail('Operazione Bing non consentita.', 403);
  const post = method === 'GetChildrenUrlInfo';
  const reply = await json(
    endpoint + method + (post ? '' : '?' + new URLSearchParams(args)),
    {
      method: post ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json; charset=utf-8',
      },
      ...(post ? { body: JSON.stringify(args) } : {}),
    }
  );
  if (!Object.hasOwn(reply, 'd') || reply.d == null) unavailable();
  return reply.d;
}

function covers(property, website) {
  try {
    const url = new URL(property),
      site = new URL(website);
    return (
      ['https:', 'http:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.origin === site.origin &&
      (url.pathname === site.pathname ||
        site.pathname.startsWith(url.pathname.replace(/\/?$/, '/')))
    );
  } catch {
    return false;
  }
}
async function sites(access, website) {
  const list = await read(access, 'GetUserSites');
  if (!Array.isArray(list)) unavailable();
  return [
    ...new Set(
      list
        .filter((s) => s?.IsVerified === true && covers(s.Url, website))
        .map((s) => s.Url)
    ),
  ];
}

module.exports = { provider, read, covers, sites, unavailable, accessDenied };
