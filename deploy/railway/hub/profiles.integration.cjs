// Run only in a disposable production image and PostgreSQL instance (see README).
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const dep = require('node:module').createRequire('/app/package.json');
const { startMcp } = require('/app/apps/backend/dist/libraries/nestjs-libraries/src/chat/start.mcp.js');
const { mountHub } = require('./server.cjs');
const { startProviders } = require('./profile-providers.fixture.cjs');
const sharp = dep('sharp');
const secrets = ['fb-secret', 'ig-secret', 'x-secret', 'tt-secret', 'yt-secret', 'yt-refresh', 'yt-fresh'];
const png = (color, size = 400) => sharp({ create: { width: size, height: size, channels: 3, background: color } }).png().toBuffer();
const mark = (size, color = '#c2410c') => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512"><path d="M256 40L450 440H62Z" fill="${color}"/></svg>`)).png().toBuffer();

async function test() {
  assert.equal(process.env.BRAND_HUB_TEST_DB, 'disposable');
  Object.assign(process.env, { X_API_KEY: 'k', X_API_SECRET: 's', YOUTUBE_CLIENT_ID: 'c', YOUTUBE_CLIENT_SECRET: 's' });
  delete process.env.X_PROFILE_WRITES;
  const net = await startProviders(png);
  const db = new (dep('@prisma/client').PrismaClient)();
  const app = dep('express')();
  app.use((req, res, next) => {
    if (req.url.startsWith('/api/')) req.url = req.originalUrl = req.url.slice(4);
    next();
  });
  const org = await db.organization.create({ data: { name: 'Profile fixture' } });
  const channel = async (providerIdentifier, internalId, token, more = {}) =>
    (await db.integration.create({ data: { organizationId: org.id, name: 'Trail Notes', providerIdentifier, internalId, token, type: 'social', ...more } })).id;
  const ids = {
    facebook: await channel('facebook', '9001', 'fb-secret', { refreshToken: 'fb-secret' }),
    instagram: await channel('instagram', '9002', 'ig-secret'),
    x: await channel('x', '9003', 'x-secret:x'),
    tiktok: await channel('tiktok-business', '9004', 'tt-secret', { tokenExpiration: new Date(Date.now() - 1000), refreshToken: 'old' }),
    youtube: await channel('youtube', 'UC9005', 'yt-secret', { refreshToken: 'yt-refresh', tokenExpiration: new Date(Date.now() - 1000) }),
    other: await channel('x', '9103', 'other:x'),
    linkedin: await channel('linkedin', '9200', 'none'),
  };
  let refreshes = 0;
  const services = {
    PrismaService: db,
    AuthMiddleware: { use(req, res, next) { req.org = { ...org, users: [{ disabled: false, role: 'SUPERADMIN' }] }; req.user = { id: 'owner', name: 'Fixture' }; next(); } },
    OrganizationService: { getOrgByApiKey: (key) => (key === 'one' ? org : null) },
    LoadToolsService: { loadTools: async () => ({}) },
    RefreshIntegrationService: { refresh: async (row) => { refreshes++; return { accessToken: row.token, refreshToken: 'new' }; } },
  };
  const nest = { get: (cls) => services[cls.name], use: app.use.bind(app) };
  await startMcp(nest);
  await mountHub(nest);
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const outputs = [], used = new Set();
  // Every step below runs the packaged CLI in its own process.
  const run = (key, input, args) => new Promise((resolve) => {
    if (args[0] === 'profiles') used.add('profiles ' + args[1]);
    const child = execFile(process.execPath, [__dirname + '/public/brandhub.mjs', ...args],
      { env: { ...process.env, BRANDHUB_API_KEY: key, BRANDHUB_URL: origin }, maxBuffer: 32e6 },
      (error, stdout, stderr) => {
        outputs.push(stdout, stderr);
        resolve({ code: error ? error.code : 0, stdout, stderr });
      });
    child.stdin.end(input);
  });
  const cliAs = async (key, ...args) => {
    const { code, stdout, stderr } = await run(key, '', args);
    if (code === 1) throw Error(stderr);
    return Object.assign(JSON.parse(stdout), {});
  };
  const issue = async (options) => (await (await fetch(origin + '/hub/api/agents', {
    method: 'POST', headers: { origin: process.env.FRONTEND_URL, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'QA', ...options }),
  })).json()).key;
  const all = await issue({ brandIds: null, write: true, publish: true });
  const cli = (...args) => cliAs(all, ...args);
  const send = async (data, ...args) => {
    const { code, stdout, stderr } = await run(all, JSON.stringify(data), [...args, '--file', '-']);
    if (code) throw Error(stderr);
    return JSON.parse(stdout);
  };
  const brand = await cli('brands', 'create', 'Trail Notes', '--tagline', 'Sentieri senza fretta', '--description',
    'Percorsi a piedi vicino a te. Mappe semplici per camminare con calma.', '--website', 'https://trail.example.org', '--color', '#1f3a5f', '--accent', '#f2c14e');
  const rival = await cli('brands', 'create', 'Other Brand');
  for (const [key, id] of Object.entries(ids)) await cli('channels', 'assign', id, '--from', 'null', '--brand', key === 'other' ? rival.id : brand.id);
  const mine = (...args) => cli('profiles', ...args, '--brand', brand.id);
  const upload = async (name, buffer) => {
    const file = '/tmp/' + randomUUID() + '-' + name;
    await fs.writeFile(file, buffer);
    const [asset] = await cli('assets', 'upload', file, '--brand', brand.id, '--role', 'logo');
    return asset.id;
  };
  const setLogo = async (id) => {
    const { version } = await cli('brands', 'get', brand.id);
    return cli('call', 'brandUpdate', JSON.stringify({ brandId: brand.id, version, changes: { logoId: id } }));
  };
  const field = (report, platform, key) => report.accounts.find((a) => a.platform === platform).fields.find((f) => f.field === key);
  const save = async (data) => send({ version: (await mine('inspect', '--cached')).kitVersion, ...data }, 'profiles', 'save', '--brand', brand.id);
  const item = (plan, platform, key) => plan.items.find((i) => i.platform === platform && i.field === key);

  // P0: live audit.
  const rules = await cli('profiles', 'rules', '--platform', 'youtube');
  assert.deepEqual(rules.platforms.youtube.cover.canvas, [2560, 1440]);
  const cold = await mine('inspect', '--cached');
  assert.ok(cold.accounts.every((a) => a.connection.liveStatus === 'not_checked' && a.readiness.verified === 0));
  let report = await mine('inspect');
  assert.equal(report.accounts.length, 5);
  assert.equal(new Set(report.accounts.map((a) => a.channelId)).size, 5);
  assert.equal(report.skipped[0].code, 'unsupported_platform');
  assert.equal(refreshes, 1, 'An expired TikTok token goes through the shared refresh service');
  const youtube = report.accounts.find((a) => a.platform === 'youtube');
  assert.equal(youtube.connection.storedStatus, 'ok');
  assert.equal(youtube.connection.liveStatus, 'reconnect_required');
  assert.equal(youtube.connection.error.providerCode, 'invalid_grant');
  assert.equal(youtube.connection.action.humanRequired, true);
  assert.ok(youtube.fields.every((f) => f.status === 'reconnect_required' && f.current === null));
  assert.equal(youtube.readiness.ready, false);
  assert.equal(field(report, 'facebook', 'bio').current.value, 'Vecchio testo');
  assert.equal(field(report, 'facebook', 'website').status, 'matching', 'A trailing slash is not a difference');
  assert.deepEqual(field(report, 'facebook', 'bio').write.missing, ['pages_manage_metadata']);
  assert.equal(field(report, 'facebook', 'action').status, 'unreadable');
  assert.equal(field(report, 'instagram', 'website').status, 'missing');
  assert.equal(field(report, 'x', 'website').status, 'matching', 'The short link is expanded');
  assert.equal(field(report, 'x', 'bio').current.value, 'Vecchia bio https://old.example.org');
  assert.equal(field(report, 'x', 'cover').status, 'missing');
  assert.equal(field(report, 'tiktok', 'bio').reason.code, 'permission_required');
  assert.equal(field(report, 'tiktok', 'website').status, 'unsupported');
  assert.equal(field(report, 'tiktok', 'cover'), undefined);
  assert.equal(field(report, 'instagram', 'cover'), undefined);
  assert.ok(net.dispatched.has('img.example.net'), 'Remote images use the SSRF-safe dispatcher');
  // One restricted field must not hide the others.
  net.fb.fail.read = 'category';
  report = await mine('inspect', '--channels', ids.facebook);
  assert.equal(field(report, 'facebook', 'category').status, 'unreadable');
  assert.equal(field(report, 'facebook', 'category').current.value, 'Blog');
  assert.equal(field(report, 'facebook', 'website').status, 'matching');
  net.fb.fail = {};
  // The earlier YouTube tool reports the same recovery.
  await assert.rejects(cli('call', 'brandYouTubePreview', JSON.stringify({ brandId: brand.id, channelId: ids.youtube })), /409 reconnect_required/);
  console.log('Live audit, expired grant and partial permissions passed');

  // Permissions and brand isolation.
  const reader = await issue({ brandIds: [brand.id] });
  const writer = await issue({ brandIds: [brand.id], write: true });
  const outsider = await issue({ brandIds: [rival.id], write: true, publish: true });
  assert.equal((await cliAs(reader, 'profiles', 'inspect', '--brand', brand.id, '--cached')).accounts.length, 5);
  await assert.rejects(cliAs(reader, 'profiles', 'plan', '--brand', brand.id));
  await assert.rejects(cli('profiles', 'inspect', '--brand', brand.id, '--channels', ids.other), /403 channel_not_assigned/);
  await assert.rejects(cliAs(outsider, 'call', 'brandProfileInspect', JSON.stringify({ brandId: brand.id })), /403/);
  await assert.rejects(cliAs(outsider, 'call', 'brandProfileImage', JSON.stringify({ brandId: rival.id, ref: ids.x, name: 'avatar' })), /404/);

  // Copy.
  const composed = await mine('compose');
  for (const { platform, proposals } of composed.accounts)
    for (const p of proposals) assert.ok(p.value && (p.max === undefined || p.length <= p.max), platform + ' ' + p.variant);
  assert.equal(composed.accounts.find((a) => a.platform === 'tiktok').proposals[0].value.length <= 80, true);

  // Artwork.
  const make = (platform, slot, ...more) => mine('artwork', '--channel', ids[platform], '--slot', slot, ...more);
  await assert.rejects(make('x', 'avatar'), /logo_missing/);
  await setLogo(await upload('icon.png', await mark(192)));
  const tiny = await make('x', 'avatar');
  assert.equal(tiny.selected, false);
  assert.equal(tiny.data.violations[0].code, 'source_too_small');
  await setLogo(await upload('logo.png', await mark(512)));
  for (const platform of ['facebook', 'instagram', 'x', 'tiktok', 'youtube']) {
    const made = await make(platform, 'avatar');
    assert.ok(made.data.passed && made.selected, platform);
    assert.ok(made.data.layers[0].scale <= 1, 'The mark is never enlarged');
  }
  const covers = {};
  for (const platform of ['facebook', 'x', 'youtube']) {
    covers[platform] = await make(platform, 'cover', '--message', 'Percorsi a piedi vicino a te.');
    assert.ok(covers[platform].data.passed, JSON.stringify(covers[platform].data.violations));
  }
  for (const platform of ['instagram', 'tiktok']) await assert.rejects(make(platform, 'cover'), /slot_not_applicable/);
  const under = await make('x', 'cover', '--position', '150,300');
  assert.ok(under.data.violations.some((v) => v.code === 'overlay_overlap' && v.view === 'desktop'));
  assert.ok(under.data.violations.some((v) => v.code === 'overlay_overlap' && v.view === 'mobile'));
  const cropped = await make('x', 'cover', '--position', '600,20');
  assert.ok(cropped.data.violations.some((v) => v.code === 'outside_safe_area'));
  assert.equal(under.selected, false);
  const box = covers.youtube.data.layers.find((l) => l.id === 'headline-1').box;
  const logoLayer = covers.youtube.data.layers.find((l) => l.id === 'logo');
  assert.ok(box.x >= 509 && box.x + box.w <= 2051 && box.y >= 509);
  const outside = await make('youtube', 'cover', '--message', 'Percorsi a piedi vicino a te.', '--position', `${2051 - (box.x + box.w - logoLayer.x) + 60},560`);
  assert.ok(outside.data.violations.some((v) => v.code === 'outside_safe_area' && v.view === 'mobile'));
  const wordy = await make('x', 'cover', '--headline', 'Un titolo decisamente troppo lungo per stare leggibile dentro la copertina X', '--message', 'parole lunghe '.repeat(8));
  assert.equal(wordy.data.violations[0].code, 'layout_does_not_fit');
  assert.ok(wordy.data.brief.safeAreas.length === 2, 'A blocked layout still returns a production brief');
  const out = await fs.mkdtemp('/tmp/profile-');
  const clean = path.join(out, 'cover.png'), proof = path.join(out, 'proof.png');
  await mine('image', covers.x.id, 'cover.png', '--output', clean);
  await mine('image', covers.x.id, 'proof-mobile.png', '--output', proof);
  const orange = async (file) => {
    const { data } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    let n = 0;
    for (let i = 0; i < data.length; i += 3) if (Math.abs(data[i] - 194) < 6 && Math.abs(data[i + 1] - 65) < 6 && Math.abs(data[i + 2] - 12) < 6) n++;
    return n;
  };
  assert.equal(await orange(clean), 0, 'Guides must not reach the export');
  assert.ok((await orange(proof)) > 100);
  assert.deepEqual([(await sharp(clean).metadata()).width, (await sharp(clean).metadata()).height], [1500, 500]);
  const fast = covers.facebook.data.files.find((f) => f.name === 'cover-851x315.jpg');
  assert.ok(fast.bytes < 100000 && fast.width === 851);
  console.log('Avatars, covers, safe areas and clean exports passed');

  // Validation blocks.
  await save({ channelId: ids.x, fields: { bio: 'a'.repeat(161) } });
  await save({ channelId: ids.instagram, fields: { website: 'https://broken.example.org' } });
  await save({ channelId: ids.facebook, fields: { website: 'https://moved.example.org' } });
  await save({ channelId: ids.tiktok, fields: { bio: 'Sentieri facili. Link qui sotto' }, linkAvailable: false });
  let plan = await mine('plan');
  assert.equal(net.writes.length, 0);
  const codes = (i) => i.checks.filter((c) => c.severity === 'block').map((c) => c.code);
  assert.deepEqual(codes(item(plan, 'x', 'bio')), ['text_too_long']);
  assert.deepEqual(codes(item(plan, 'instagram', 'website')), ['broken_destination', 'broken_destination']);
  assert.ok(codes(item(plan, 'facebook', 'website')).includes('broken_destination'));
  assert.deepEqual(codes(item(plan, 'tiktok', 'bio')), ['link_unavailable']);
  assert.deepEqual(codes(item(plan, 'youtube', 'description')), ['reconnect_required']);
  await assert.rejects(mine('review', plan.id, '--approve', item(plan, 'x', 'bio').id, '--confirm'), /409 item_blocked/);
  await assert.rejects(mine('review', plan.id, '--approve', item(plan, 'x', 'bio').id), /confirm/);
  await save({ channelId: ids.x, fields: { bio: 'Sentieri facili, passo dopo passo.' } });
  await save({ channelId: ids.instagram, fields: { website: null, bio: 'Sentieri facili, passo dopo passo.' } });
  await save({ channelId: ids.facebook, fields: { website: null, bio: 'Sentieri facili, passo dopo passo.' } });
  await save({ channelId: ids.tiktok, fields: { bio: 'Sentieri facili per tutti.' }, linkAvailable: true });
  await assert.rejects(send({ version: 0, copy: { headline: 'Altro' } }, 'profiles', 'save', '--brand', brand.id), /409 version_conflict/);
  assert.equal(item(await mine('plan', '--fields', 'bio'), 'x', 'bio').method, 'manual', 'X writes stay off until enabled');
  console.log('Copy, link and eligibility checks passed');

  // P1: approvals and writes.
  process.env.X_PROFILE_WRITES = 'true';
  net.fb.scopes.push('pages_manage_metadata');
  net.yt.revoked = false;
  plan = await mine('plan');
  const xBio = item(plan, 'x', 'bio'), xCover = item(plan, 'x', 'cover');
  assert.equal(xBio.method, 'api');
  let reviewed = await mine('review', plan.id, '--approve', xBio.id, '--confirm');
  assert.equal(item(reviewed, 'x', 'bio').approval.digest, xBio.digest);
  assert.equal(item(reviewed, 'x', 'cover').approval, null);
  await assert.rejects(mine('apply', plan.id, '--items', [xBio.id, xCover.id].join(), '--confirm'), /409 approval_missing/);
  await assert.rejects(cliAs(writer, 'profiles', 'apply', plan.id, '--brand', brand.id, '--items', xBio.id, '--confirm'));
  await assert.rejects(cli('call', 'brandProfileApply', JSON.stringify({ brandId: brand.id, planId: plan.id, items: [{ id: xBio.id, digest: '0'.repeat(64) }], confirm: true })), /409 digest_mismatch/);
  assert.equal(net.writes.length, 0, 'A rejected request writes nothing');
  // Two identical requests at once, then a repeat.
  const twins = await Promise.all([1, 2].map(() => run(all, '', ['profiles', 'apply', plan.id, '--brand', brand.id, '--items', 'approved', '--confirm'])));
  assert.ok(twins.some((t) => t.code === 0));
  assert.deepEqual(net.writes, [['x', { description: 'Sentieri facili, passo dopo passo.' }]]);
  const repeat = await mine('apply', plan.id, '--items', xBio.id, '--confirm');
  assert.equal(repeat.status, 'complete');
  assert.equal(repeat.results[0].duplicate, true);
  assert.equal(net.writes.length, 1);
  assert.equal(net.x.banner, null, 'Approving the bio cannot change the cover');
  console.log('Per-field approval, scoped keys and duplicate submissions passed');

  // Partial result, retry of the unresolved field only.
  net.fb.website = 'https://old.example.org';
  plan = await mine('plan', '--channels', ids.facebook, '--fields', 'bio,website');
  await mine('review', plan.id, '--approve', 'ready', '--confirm');
  net.fb.fail = { website: 200 };
  const partial = await run(all, '', ['profiles', 'apply', plan.id, '--brand', brand.id, '--items', 'approved', '--confirm']);
  assert.equal(partial.code, 2);
  const outcome = JSON.parse(partial.stdout);
  assert.equal(outcome.status, 'partial');
  assert.equal(outcome.results.find((r) => r.field === 'website').error.code, 'permission_required');
  net.fb.fail = {};
  const count = net.writes.length;
  assert.equal((await mine('apply', plan.id, '--items', 'approved', '--confirm')).status, 'complete');
  assert.equal(net.writes.length, count + 1, 'Only the failed field is sent again');
  // Images upload without a story and survive a visual readback.
  plan = await mine('plan', '--channels', [ids.facebook, ids.x, ids.youtube].join(), '--fields', 'avatar,cover,description');
  assert.equal(item(plan, 'youtube', 'avatar').method, 'manual');
  await mine('review', plan.id, '--approve', 'ready', '--confirm');
  const media = JSON.parse((await run(all, '', ['profiles', 'apply', plan.id, '--brand', brand.id, '--items', 'approved', '--confirm'])).stdout);
  assert.deepEqual(media.results.filter((r) => r.outcome !== 'verified').map((r) => [r.platform, r.field, r.outcome]), [['youtube', 'avatar', 'manual_required']], JSON.stringify(media.results));
  // After a write the review still shows the image it was approved against.
  const replaced = item(plan, 'facebook', 'cover');
  const earlier = '/tmp/' + randomUUID() + '.png';
  assert.equal((await mine('image', plan.id, 'before-' + replaced.id, '--output', earlier)).sha256, replaced.before.value.sha256);
  assert.notEqual((await mine('image', ids.facebook, 'cover', '--output', '/tmp/' + randomUUID() + '.png')).sha256, replaced.before.value.sha256);
  const facebookWrites = net.writes.filter(([p]) => p === 'facebook').map(([, v]) => v);
  assert.ok(facebookWrites.some((v) => v.cover && v.no_feed_story === 'true' && v.no_notification === 'true'));
  assert.ok(facebookWrites.some((v) => v.picture && v.suppress_stories === 'true'));
  assert.equal(net.yt.settings.channel.keywords, 'sentieri', 'Unselected YouTube settings are preserved');
  assert.equal(net.yt.settings.channel.description.startsWith('Percorsi a piedi'), true);
  assert.equal(net.writes.filter(([p, v]) => p === 'youtube' && v === 'banner').length, 1);
  console.log('Partial failures, images, YouTube branding and readback passed');

  // Stale snapshot, lost response and slow propagation.
  const change = async (bio) => {
    await save({ channelId: ids.x, fields: { bio } });
    const next = await mine('plan', '--channels', ids.x, '--fields', 'bio');
    await mine('review', next.id, '--approve', 'ready', '--confirm');
    return next;
  };
  const applyX = async (p, ...more) => (JSON.parse((await run(all, '', ['profiles', 'apply', p.id, '--brand', brand.id, '--items', 'approved', '--confirm', ...more])).stdout)).results[0];
  const sent = () => net.writes.length;
  plan = await change('Prima versione.');
  net.x.description = 'Changed by the owner elsewhere';
  let before = sent();
  assert.equal((await applyX(plan)).error.code, 'stale_snapshot');
  assert.equal(sent(), before);
  plan = await change('Seconda versione.');
  net.x.mode = 'lost';
  assert.equal((await applyX(plan)).outcome, 'verified', 'A lost response is settled by the readback');
  plan = await change('Terza versione.');
  net.x.mode = 'lagging';
  before = sent();
  assert.equal((await applyX(plan)).outcome, 'unverified');
  assert.equal((await applyX(plan)).outcome, 'unverified');
  assert.equal(sent(), before + 1, 'An accepted change is not repeated without --retry');
  net.x.mode = 'ok';
  assert.equal((await applyX(plan, '--retry')).outcome, 'verified');
  assert.equal(sent(), before + 2);
  plan = await change('Quarta versione.');
  net.x.mode = 'denied';
  assert.equal((await applyX(plan)).error.code, 'access_denied');
  net.x.mode = 'ok';
  assert.equal((await applyX(plan)).outcome, 'verified');
  // Rollback uses a new review.
  const history = await mine('plans', plan.id);
  assert.equal(history.writes[0].restorable, true);
  const back = await mine('plan', '--restore', history.writes[0].writeId);
  assert.equal(back.items[0].after.value, 'Terza versione.');
  await mine('review', back.id, '--approve', 'ready', '--confirm');
  assert.equal((await applyX(back)).outcome, 'verified');
  assert.equal(net.x.description, 'Terza versione.');
  await save({ channelId: ids.x, fields: { bio: 'Terza versione.' } });
  console.log('Stale snapshots, uncertain responses, retries and rollback passed');

  // Manual accounts still get a full kit and dated evidence.
  plan = await mine('plan');
  const folder = path.join(out, 'kit');
  const kit = await mine('kit', plan.id, '--output', folder);
  const manifest = JSON.parse(await fs.readFile(kit.manifest, 'utf8'));
  const instagram = manifest.accounts.find((a) => a.platform === 'instagram');
  assert.ok(instagram.items.every((i) => i.method === 'manual' && i.manual.steps.length && i.manual.url));
  for (const account of manifest.accounts)
    for (const f of account.files) {
      const data = await fs.readFile(path.join(folder, `${account.platform}-${account.channelId}`, f.role, f.name));
      assert.equal(createHash('sha256').update(data).digest('hex'), f.sha256);
    }
  assert.ok(manifest.ruleVersion && manifest.sourceVersion && instagram.handle === 'trailnotes');
  const link = item(plan, 'youtube', 'website');
  await assert.rejects(mine('evidence', plan.id, '--item', link.id, '--observed', '2020-01-01', '--note', 'Old', '--confirm'), /invalid_evidence_date/);
  assert.equal((await mine('evidence', plan.id, '--item', link.id, '--observed', new Date().toISOString(), '--note', 'Aggiunto in Studio', '--confirm')).verifiedByProvider, false);
  // The owner completes Instagram and YouTube by hand.
  Object.assign(net.ig, { biography: 'Sentieri facili, passo dopo passo.', website: 'https://trail.example.org', profile_picture_url: 'https://img.example.net/ig-new' });
  net.images.set('ig-new', await sharp(path.join(folder, 'instagram-' + ids.instagram, 'clean', 'avatar.png')).resize(320).jpeg({ quality: 70 }).toBuffer());
  net.images.set('yt-new', await sharp(path.join(folder, 'youtube-' + ids.youtube, 'clean', 'avatar.png')).resize(240).jpeg({ quality: 70 }).toBuffer());
  net.yt.avatar = 'yt-new';
  report = await mine('inspect');
  const ready = (p) => report.accounts.find((a) => a.platform === p).readiness;
  assert.equal(ready('instagram').ready, true, JSON.stringify(ready('instagram')));
  assert.equal(ready('x').ready, true, JSON.stringify(ready('x')));
  assert.equal(ready('facebook').ready, true, JSON.stringify(ready('facebook')));
  assert.equal(ready('youtube').ready, true, JSON.stringify(ready('youtube')));
  assert.deepEqual(ready('youtube').documented, ['website'], 'Evidence is counted apart from verification');
  assert.equal(ready('youtube').verified, ready('youtube').required - 1, 'An owner confirmation never counts as a provider read');
  assert.equal(ready('tiktok').ready, false);
  await save({ channelId: ids.tiktok, exceptions: { bio: 'Controllata dal proprietario', avatar: 'Resta quella attuale' } });
  report = await mine('inspect', '--cached');
  assert.deepEqual([...ready('tiktok').exceptions].sort(), ['avatar', 'bio']);
  assert.equal(ready('tiktok').verified, ready('tiktok').required - 2, 'An exception never counts as a provider read');
  assert.equal(report.ready, true);
  console.log('Manual kit, evidence, exceptions and readiness passed');

  // P2: drift and invalidation.
  let drift = await mine('drift');
  assert.equal(drift.invalidated.length, 0);
  net.x.description = 'Tampered';
  await save({ channelId: ids.instagram, fields: { bio: 'Nuova bio approvata.' } });
  drift = await mine('drift');
  const cause = (platform, key) => drift.accounts.find((a) => a.platform === platform).changes.find((c) => c.field === key)?.cause;
  assert.equal(cause('x', 'bio'), 'changed_on_provider');
  assert.equal(cause('instagram', 'bio'), 'changed_in_brand');
  plan = await mine('plan', '--channels', [ids.x, ids.youtube].join());
  assert.ok(item(plan, 'x', 'bio'));
  await make('x', 'cover', '--headline', 'Cammina con calma');
  plan = await mine('plan', '--channels', ids.x);
  await mine('review', plan.id, '--approve', 'ready', '--confirm');
  before = sent();
  await setLogo(await upload('new.png', await mark(600, '#0f766e')));
  drift = await mine('drift', '--cached');
  assert.deepEqual(drift.invalidated.map((i) => i.slot).filter((s) => s === 'avatar').length, 5);
  assert.deepEqual(drift.invalidated.filter((i) => i.slot === 'cover').map((i) => i.channelId), [ids.youtube], 'Covers without the logo stay valid');
  await save({ copy: { message: 'Un altro messaggio' }, style: { background: '#103020' } });
  const stale = await mine('plans', plan.id);
  assert.equal(item(stale, 'x', 'cover').invalid[0].code, 'artwork_outdated');
  assert.equal(item(stale, 'x', 'bio').invalid.length, 0);
  await assert.rejects(mine('apply', plan.id, '--items', 'approved', '--confirm'), /409 stale_approval/);
  assert.equal(sent(), before);
  assert.ok((await mine('drift', '--cached')).approvals.some((a) => a.field === 'cover'));
  console.log('Drift report and targeted invalidation passed');

  // Dashboard uses the same operations and keeps the same limits.
  const page = (route, options = {}) => fetch(origin + '/hub/api/profiles/' + route, { ...options, headers: { origin: process.env.FRONTEND_URL, 'content-type': 'application/json', ...options.headers } });
  const web = await page('brandProfileInspect', { method: 'POST', body: JSON.stringify({ brandId: brand.id, live: false }) });
  assert.equal((await web.json()).accounts.length, 5);
  assert.equal((await page('brandProfileInspect', { method: 'POST', headers: { origin: 'https://evil.example.org' }, body: '{}' })).status, 403);
  assert.equal((await page('brandProfileApply', { method: 'POST', body: JSON.stringify({ brandId: brand.id }) })).status, 400);
  assert.equal((await page('constructor', { method: 'POST', body: '{}' })).status, 404);
  const vector = await page(`${brand.id}/files/${covers.x.id}/cover-editable.svg`);
  assert.match(vector.headers.get('content-disposition'), /attachment/);
  assert.match(await vector.text(), /<text id="headline-1"/);
  assert.equal((await page(`${rival.id}/files/${covers.x.id}/cover.png`)).status, 404);
  assert.equal((await page(`${brand.id}/files/${covers.x.id}/..%2F..%2Fcover.png`)).status, 404);
  const direct = (key) => fetch(`${origin}/brand-api/v1/brands/${brand.id}/profile-files/${covers.x.id}/cover.png`, { headers: { authorization: 'Bearer ' + key } });
  assert.equal((await direct(reader)).status, 200);
  assert.equal((await direct(outsider)).status, 403);

  // The published matrix must describe commands and tools that ran above.
  const guide = await fs.readFile(__dirname + '/public/SKILL.md', 'utf8');
  const rows = [...guide.matchAll(/^\| [^|]+ \| `(brand\w+)` \| `(profiles \w+)` \|$/gm)];
  const tools = (await cli('tools')).map((t) => t.name);
  const expected = tools.filter((t) => t.startsWith('brandProfile')).concat('brandArtworkCreate');
  assert.deepEqual(rows.map((r) => r[1]).sort(), expected.sort());
  await mine('image', ids.x, 'avatar', '--output', path.join(out, 'current.png'));
  const seen = await cli('call', 'brandProfileImage', JSON.stringify({ brandId: brand.id, ref: covers.x.id, name: 'proof-desktop.png' }));
  assert.equal([].concat(seen)[0].type, 'image');
  assert.deepEqual([...new Set(rows.map((r) => r[2]))].sort(), [...used].sort(), 'Every documented command must run in this test');
  for (const text of outputs) for (const secret of secrets) assert.ok(!text.includes(secret), 'Output exposes ' + secret);
  assert.equal(await db.post.count({ where: { organizationId: org.id } }), 0, 'Profile work never creates a post');
  console.log(rows.length + ' documented profile operations ran through CLI and MCP');
  server.close();
  await db.$disconnect();
}
test().then(() => process.exit(0), (error) => {
  console.error(error);
  process.exit(1);
});
