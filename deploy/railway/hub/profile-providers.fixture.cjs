// Synthetic social networks behind the real HTTP clients. Every request that
// leaves the process is answered here, so tests can never reach an account.
const http = require('node:http');
const https = require('node:https');
const { once } = require('node:events');

async function startProviders(png) {
  const state = {
    dispatched: new Set(),
    writes: [],
    // Every request to X counts, whatever its answer.
    xRequests: 0,
    images: new Map(),
    // Whether http:// sends visitors to https:// on the brand's site.
    upgrade: true, plainRequests: [],
    fb: {
      id: '9001', name: 'Trail Notes', username: 'trailnotes', about: 'Vecchio testo', website: 'https://trail.example.org/',
      link: 'https://www.facebook.com/trailnotes', category: 'Blog', cover: 'fb-cover', picture: 'fb-avatar',
      scopes: ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement', 'business_management'], tasks: ['CREATE_CONTENT', 'MANAGE'], fail: {}, refused: 0, photos: 0,
    },
    ig: { id: '9002', username: 'trailnotes', name: 'Trail Notes', biography: 'Sentieri facili.', profile_picture_url: 'https://img.example.net/ig-avatar' },
    x: {
      id: '9003', username: 'trailnotes', name: 'Trail Notes', description: 'Vecchia bio https://t.co/a1', url: 'https://t.co/b2',
      avatar: 'x-avatar', banner: null, mode: 'ok',
    },
    tt: { id: '9004', username: 'trailnotes', display_name: 'Trail Notes', bio_description: 'Sentieri', scopes: 'user.info.basic,user.info.username', omit: false },
    yt: { id: 'UC9005', title: 'Trail Notes', customUrl: '@trailnotes', revoked: true, settings: { channel: { description: 'Descrizione precedente', keywords: 'sentieri', defaultLanguage: 'it' } }, avatar: 'yt-avatar' },
    x2: { id: '9103', username: 'other' },
  };
  for (const [name, color] of [['fb-cover', '#335577'], ['fb-avatar', '#884422'], ['ig-avatar', '#446622'], ['x-avatar', '#222288'], ['tt-avatar', '#882288'], ['yt-avatar', '#228888']])
    state.images.set(name, await png(color));
  const url = (name) => 'https://img.example.net/' + name;
  const store = (name, data) => (state.images.set(name, data), name);
  // A number answers without naming a permission. An object can carry Meta's own words.
  const oauthError = (fault) => ({ status: 400, json: { error: { type: 'OAuthException', message: 'fixture token fb-secret rejected', ...(typeof fault === 'object' ? fault : { code: fault }) } } });
  // Pull one binary part out of a multipart body.
  function part(body, type) {
    const boundary = Buffer.from('\r\n--' + type.match(/boundary="?([^";]+)/)[1]);
    const parts = [];
    let start = body.indexOf(boundary.subarray(2)) + boundary.length;
    for (let end; (end = body.indexOf(boundary, start)) > 0; start = end + boundary.length + 2) parts.push(body.subarray(start, end));
    const wanted = parts.map((p) => ({ head: p.subarray(0, p.indexOf('\r\n\r\n')).toString(), data: p.subarray(p.indexOf('\r\n\r\n') + 4) }));
    return { names: wanted.map((p) => p.head), file: wanted.find((p) => /image\/|octet-stream|name="(?:image|banner)"/.test(p.head))?.data };
  }
  const handlers = {
    'graph.facebook.com'({ method, path, query, body, type }) {
      const { fb, ig } = state;
      const id = path.split('/')[2];
      if (path.endsWith('/me/permissions')) return { json: { data: fb.scopes.map((permission) => ({ permission, status: 'granted' })) } };
      if (path.endsWith('/me/accounts')) return { json: { data: [{ id: fb.id, tasks: fb.tasks }] } };
      if (id === ig.id) return { json: ig };
      if (method === 'GET') {
        if (path.endsWith('/call_to_actions')) return oauthError(10);
        const fields = query.get('fields');
        if (fb.fail.read && fields.includes(fb.fail.read)) return oauthError(10);
        return { json: {
          id: fb.id, name: fb.name, username: fb.username, link: fb.link, category: fb.category,
          ...(fields.includes('about') && fb.about ? { about: fb.about } : {}), ...(fb.website ? { website: fb.website } : {}),
          ...(fb.description ? { description: fb.description } : {}),
          ...(fb.cover ? { cover: { source: url(fb.cover) } } : {}), picture: { data: { url: url(fb.picture), is_silhouette: false } },
        } };
      }
      if (path.endsWith('/photos')) {
        if (fb.fail.upload) return fb.refused++, oauthError(fb.fail.upload);
        const { names, file } = part(body, type);
        if (!names.some((n) => n.includes('name="published"'))) throw Error('Photo upload would create a post');
        return { json: { id: store('photo-' + ++fb.photos, file) } };
      }
      const values = Object.fromEntries(new URLSearchParams(body.toString()));
      for (const key of Object.keys(values)) if (fb.fail[key]) return fb.refused++, oauthError(fb.fail[key]);
      state.writes.push(['facebook', path.endsWith('/picture') ? { picture: true, ...values } : values]);
      if (path.endsWith('/picture')) fb.picture = values.photo;
      else for (const [key, value] of Object.entries(values)) if (key in fb || key === 'description') fb[key] = value;
      return { json: { success: true } };
    },
    'api.x.com'({ method, path, body, type, headers }) {
      state.xRequests++;
      const other = /oauth_token="other"/.test(headers.authorization);
      const x = other ? state.x2 : state.x;
      if (x.mode === 'revoked') return { status: 401, json: { errors: [{ code: 89 }] } };
      const me = () => ({
        id: x.id, username: x.username, name: x.name || 'Other', description: x.description || '', url: x.url,
        entities: { url: { urls: x.url ? [{ url: x.url, expanded_url: x.url === 'https://t.co/b2' ? 'https://trail.example.org' : x.url }] : [] }, description: { urls: [{ url: 'https://t.co/a1', expanded_url: 'https://old.example.org' }] } },
        profile_image_url: x.avatar && url(x.avatar) + '_normal.png', ...(x.banner ? { profile_banner_url: url(x.banner) } : {}),
      });
      if (path === '/2/users/me') return { json: { data: me() } };
      if (method !== 'POST' || !path.startsWith('/1.1/account/')) return { status: 404, json: {} };
      if (x.mode === 'denied') return { status: 403, json: { errors: [{ code: 453 }] } };
      const values = type.includes('urlencoded') ? Object.fromEntries(new URLSearchParams(body.toString())) : null;
      state.writes.push(['x', values || path]);
      if (x.mode === 'lagging') return { json: {} };
      if (values) for (const [key, value] of Object.entries(values)) x[key] = value;
      else if (path.includes('banner')) x.banner = store('x-banner-' + state.writes.length, part(body, type).file);
      else x.avatar = store('x-avatar-' + state.writes.length, part(body, type).file);
      // The change is stored but the response is lost.
      if (x.mode === 'lost') return { status: 503, json: {} };
      return { json: {} };
    },
    'business-api.tiktok.com'({ path, query, body }) {
      const { tt } = state;
      if (path.endsWith('/tt_user/token_info/get/'))
        return { json: JSON.parse(body).app_id === 'tt-app' ? { code: 0, data: { scope: tt.scopes } } : { code: 40002, message: 'fixture' } };
      const bio = JSON.parse(query.get('fields')).includes('bio_description');
      if (bio && !tt.scopes.includes('user.info.profile')) throw Error('Bio requested without its grant');
      return { json: { code: 0, data: { username: tt.username, display_name: tt.display_name, profile_image: url('tt-avatar'), ...(bio && !tt.omit ? { bio_description: tt.bio_description } : {}) } } };
    },
    'youtube.googleapis.com'({ method, path, body }) {
      const { yt } = state;
      if (path.startsWith('/upload/')) {
        const banner = store('yt-banner-' + (state.writes.length + 1), body);
        state.writes.push(['youtube', 'banner']);
        yt.settings.image = { bannerExternalUrl: url(banner) };
        return { json: { url: url(banner) } };
      }
      if (method === 'PUT') {
        const { brandingSettings } = JSON.parse(body);
        state.writes.push(['youtube', brandingSettings.channel]);
        yt.settings.channel = brandingSettings.channel;
        return { json: {} };
      }
      return { json: { items: [{ id: yt.id, snippet: { title: yt.title, customUrl: yt.customUrl, thumbnails: { high: { url: url(yt.avatar) } } }, brandingSettings: yt.settings }] } };
    },
    'oauth2.googleapis.com': () => state.yt.revoked
      ? { status: 400, json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } }
      : { json: { access_token: 'yt-fresh', expires_in: 3600, token_type: 'Bearer' } },
    'img.example.net'({ path }) {
      const data = state.images.get(path.slice(1).replace(/_400x400\.png$/, '').replace(/\/1500x500$/, ''));
      return data ? { data } : { status: 404, json: {} };
    },
    'trail.example.org'({ path, secure }) {
      if (secure) return { status: 200, json: {} };
      state.plainRequests.push(path);
      return state.upgrade ? { status: 301, location: 'https://trail.example.org' + path, json: {} } : { status: 200, json: {} };
    },
    'moved.example.org': () => ({ status: 301, location: 'http://insecure.example.org/', json: {} }),
    'broken.example.org': () => ({ status: 404, json: {} }),
  };
  handlers['www.googleapis.com'] = handlers['youtube.googleapis.com'];
  handlers['api.twitter.com'] = handlers['api.x.com'];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const target = new URL(req.url, 'http://fixture');
    try {
      const reply = handlers[req.headers['x-fixture-host']]({
        method: req.method, path: target.pathname, query: target.searchParams, body: Buffer.concat(chunks), type: req.headers['content-type'] || '', headers: req.headers, secure: req.headers['x-fixture-protocol'] !== 'http:',
      });
      res.writeHead(reply.status || 200, { 'content-type': reply.data ? 'image/png' : 'application/json', ...(reply.location ? { location: reply.location } : {}) });
      res.end(reply.data || JSON.stringify(reply.json));
    } catch (error) {
      console.error('Fixture', req.method, req.url, error);
      res.writeHead(500).end('{}');
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (input, options = {}) => {
    const target = new URL(input);
    if (target.hostname === '127.0.0.1') return nativeFetch(input, options);
    if (!handlers[target.hostname]) throw Error('Unexpected host ' + target.hostname);
    const { dispatcher, ...rest } = options;
    if (dispatcher) state.dispatched.add(target.hostname);
    return nativeFetch(`http://127.0.0.1:${port}${target.pathname}${target.search}`, { ...rest, headers: { ...Object.fromEntries(new Headers(rest.headers)), 'x-fixture-host': target.hostname, 'x-fixture-protocol': target.protocol } });
  };
  // googleapis and twitter-api-v2 use the Node client instead of fetch.
  https.request = (input, options, callback) => {
    if (typeof options === 'function') {
      callback = options;
      options = undefined;
    }
    // The Google client passes the URL and request options separately.
    options = input instanceof URL || typeof input === 'string'
      ? { ...require('node:url').urlToHttpOptions(new URL(input)), ...options }
      : input;
    const host = options.hostname || options.host;
    if (!handlers[host]) throw Error('Unexpected host ' + host);
    const headers = { ...options.headers, 'x-fixture-host': host };
    return http.request({ method: options.method, path: options.path, headers, hostname: '127.0.0.1', port }, callback);
  };
  return state;
}
module.exports = { startProviders };
