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
const { workflow } = require('./profiles.workflow.cjs');
const sharp = dep('sharp');
const secrets = ['fb-secret', 'ig-secret', 'x-secret', 'tt-secret', 'yt-secret', 'yt-refresh', 'yt-fresh'];
const png = (color, size = 400) => sharp({ create: { width: size, height: size, channels: 3, background: color } }).png().toBuffer();
const mark = (size, color = '#c2410c') => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512"><path d="M256 40L450 440H62Z" fill="${color}"/></svg>`)).png().toBuffer();

async function test() {
  assert.equal(process.env.BRAND_HUB_TEST_DB, 'disposable');
  Object.assign(process.env, { X_API_KEY: 'k', X_API_SECRET: 's', YOUTUBE_CLIENT_ID: 'c', YOUTUBE_CLIENT_SECRET: 's', TIKTOK_BUSINESS_CLIENT_ID: 'tt-app' });
  delete process.env.X_PROFILE_WRITES;
  delete process.env.META_PROFILE_WRITES;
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
    unsupported: await channel('reddit', '9200', 'none'),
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
  const upload = async (name, buffer, brandId = brand.id) => {
    const file = '/tmp/' + randomUUID() + '-' + name;
    await fs.writeFile(file, buffer);
    const [asset] = await cli('assets', 'upload', file, '--brand', brandId, '--role', 'logo');
    return asset.id;
  };
  const setLogo = async (id) => {
    const { version } = await cli('brands', 'get', brand.id);
    return cli('call', 'brandUpdate', JSON.stringify({ brandId: brand.id, version, changes: { logoId: id } }));
  };
  const field = (report, platform, key) => report.accounts.find((a) => a.platform === platform).fields.find((f) => f.field === key);
  const save = async (data) => send({ version: (await mine('inspect', '--cached')).kitVersion, ...data }, 'profiles', 'save', '--brand', brand.id);
  const item = (plan, platform, key) => plan.items.find((i) => i.platform === platform && i.field === key);

  const pay = ['--allow-paid', ids.x];

  // P0: live audit.
  const rules = await cli('profiles', 'rules', '--platform', 'youtube');
  assert.deepEqual(rules.platforms.youtube.cover.canvas, [2560, 1440]);
  const cold = await mine('inspect', '--cached');
  assert.ok(cold.accounts.every((a) => a.connection.liveStatus === (a.platform === 'x' ? 'skipped' : 'not_checked') && a.readiness.verified === 0));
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
  // Only the write documented with its permissions is available by default.
  assert.equal(field(report, 'facebook', 'avatar').write.method, 'api');
  for (const key of ['cover', 'bio', 'description', 'website'])
    assert.deepEqual(field(report, 'facebook', key).write, { method: 'manual', code: 'write_unverified', switch: 'META_PROFILE_WRITES' });
  assert.equal(field(report, 'facebook', 'action').status, 'unreadable');
  assert.equal(field(report, 'instagram', 'website').status, 'missing');
  assert.equal(field(report, 'tiktok', 'bio').reason.code, 'permission_required');
  assert.equal(field(report, 'tiktok', 'website').status, 'unsupported');
  assert.equal(field(report, 'tiktok', 'cover'), undefined);
  assert.equal(field(report, 'instagram', 'cover'), undefined);
  assert.ok(net.dispatched.has('img.example.net'), 'Remote images use the SSRF-safe dispatcher');
  // Instagram and Facebook data must not depend on X, and X must explain itself.
  const quiet = report.accounts.find((a) => a.platform === 'x');
  assert.equal(quiet.connection.liveStatus, 'skipped');
  assert.equal(quiet.connection.skipped.code, 'paid_access_required');
  for (const f of quiet.fields) {
    assert.equal(f.status, 'skipped');
    assert.equal(f.current, null, 'A skipped read has no value, not an empty one');
    assert.equal(f.reason.code, 'paid_access_required');
    assert.equal(f.action.parameter, 'paidChannelIds');
  }
  assert.deepEqual(quiet.readiness.gaps, []);
  assert.equal(quiet.readiness.unknown.length, quiet.readiness.required);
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

  // Page tasks count as much as login permissions.
  net.fb.tasks = ['CREATE_CONTENT'];
  assert.deepEqual(field(await mine('inspect', '--channels', ids.facebook), 'facebook', 'avatar').write.missing, ['MANAGE']);
  net.fb.tasks = ['CREATE_CONTENT', 'MANAGE'];
  // The Business API bio needs its own grant, and a missing value is not an empty bio.
  net.tt.scopes += ',user.info.profile';
  assert.equal(field(await mine('inspect', '--channels', ids.tiktok), 'tiktok', 'bio').current.value, 'Sentieri');
  net.tt.omit = true;
  const omitted = field(await mine('inspect', '--channels', ids.tiktok), 'tiktok', 'bio');
  assert.deepEqual([omitted.status, omitted.reason.code], ['unreadable', 'not_returned']);
  net.tt.omit = false;
  net.tt.scopes = 'user.info.basic,user.info.username';

  // Permissions and brand isolation.
  const reader = await issue({ brandIds: [brand.id] });
  const writer = await issue({ brandIds: [brand.id], write: true });
  const outsider = await issue({ brandIds: [rival.id], write: true, publish: true });
  assert.equal((await cliAs(reader, 'profiles', 'inspect', '--brand', brand.id, '--cached')).accounts.length, 5);
  await assert.rejects(cliAs(reader, 'profiles', 'plan', '--brand', brand.id));
  await assert.rejects(cli('profiles', 'inspect', '--brand', brand.id, '--channels', ids.other), /403 channel_not_assigned/);
  await assert.rejects(cliAs(outsider, 'call', 'brandProfileInspect', JSON.stringify({ brandId: brand.id })), /403/);
  await assert.rejects(cliAs(outsider, 'call', 'brandProfileImage', JSON.stringify({ brandId: rival.id, ref: ids.x, name: 'avatar' })), /404/);

  // No request that can be charged leaves without consent, even with X writes on.
  process.env.X_PROFILE_WRITES = 'true';
  await save({ channelId: ids.x, fields: { bio: 'Una bio per X.' } });
  await mine('compose');
  await mine('drift');
  const free = await mine('plan');
  const draft = item(free, 'x', 'bio');
  assert.deepEqual([draft.method, draft.methodReason, draft.before.state, draft.before.value, draft.blocked], ['manual', 'paid_access_required', 'skipped', null, false]);
  assert.ok(draft.checks.some((c) => c.code === 'paid_read_skipped'));
  const guideX = (await mine('kit', free.id)).accounts.find((a) => a.platform === 'x');
  assert.equal(guideX.items.find((i) => i.field === 'bio').copy, 'Una bio per X.');
  assert.ok(guideX.items.every((i) => i.manual.steps.length));
  await mine('review', free.id, '--approve', draft.id, '--confirm');
  for (const more of [[], ['--retry']]) {
    const attempt = JSON.parse((await run(all, '', ['profiles', 'apply', free.id, '--brand', brand.id, '--items', draft.id, '--confirm', ...more])).stdout);
    assert.deepEqual([attempt.results[0].outcome, attempt.paidRequests], ['manual_required', 0]);
  }
  // The owner can finish by hand and record it without a paid read.
  await mine('evidence', free.id, '--item', draft.id, '--observed', new Date().toISOString(), '--note', 'Aggiornata nell’app', '--confirm');
  assert.equal(field(await mine('inspect'), 'x', 'bio').status, 'owner_evidence');
  const dashboard = (operation, body = {}) => fetch(origin + '/hub/api/profiles/' + operation, {
    method: 'POST', headers: { origin: process.env.FRONTEND_URL, 'content-type': 'application/json' }, body: JSON.stringify({ brandId: brand.id, ...body }),
  });
  for (const [operation, body] of [['brandProfileInspect', { live: false }], ['brandProfileInspect'], ['brandProfileCompose'], ['brandProfilePlan'], ['brandProfileDrift']])
    assert.equal((await dashboard(operation, body)).status, 200);
  // Consent is limited to a paid account of this brand and to keys that can write.
  await assert.rejects(cliAs(reader, 'profiles', 'inspect', '--brand', brand.id, ...pay), /403 paid_access_denied/);
  await assert.rejects(cli('profiles', 'inspect', '--brand', brand.id, '--allow-paid', ids.other), /403 channel_not_assigned/);
  await assert.rejects(mine('inspect', '--allow-paid', ids.facebook), /400 paid_access_not_needed/);
  await assert.rejects(mine('inspect', '--channels', ids.facebook, ...pay), /403 channel_not_assigned/);
  assert.equal((await mine('inspect', '--cached', ...pay)).paidRequests, 0);
  assert.equal(net.xRequests, 0, 'No default path reaches X');
  // With consent, exactly one read and nothing that lasts beyond the call.
  report = await mine('inspect', ...pay);
  assert.deepEqual([report.paidRequests, net.xRequests], [1, 1]);
  assert.equal(field(report, 'x', 'website').status, 'matching', 'The short link is expanded');
  assert.equal(field(report, 'x', 'bio').current.value, 'Vecchia bio https://old.example.org');
  assert.equal(field(report, 'x', 'cover').status, 'missing');
  report = await mine('inspect');
  assert.equal(field(report, 'x', 'website').status, 'matching', 'A recent reading stays available');
  assert.equal(net.xRequests, 1);
  // On a public instance the app would pay, so consent is not enough.
  process.env.STRIPE_PUBLISHABLE_KEY = 'pk_test_profiles';
  const denied = await dashboard('brandProfileInspect', { paidChannelIds: [ids.x] });
  delete process.env.STRIPE_PUBLISHABLE_KEY;
  assert.equal(denied.status, 403);
  assert.match(await denied.text(), /paid_access_off/);
  assert.equal(net.xRequests, 1);
  delete process.env.X_PROFILE_WRITES;
  console.log('No paid request without consent, manual kit and scoped consent passed');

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
  // Dated screenshots replace the estimated masks of one account.
  const calibrate = (view, ...more) => mine('calibrate', '--channel', ids.x, '--view', view, ...more);
  const shot = await upload('screenshot.png', await png('#445566', 1200));
  const today = new Date().toISOString();
  const measured = ['--screenshot', shot, '--observed', today, '--cover', '0,100,1200,400', '--avatar', '150,500,100'];
  assert.ok(covers.x.data.warnings.some((w) => w.code === 'provisional_mask'));
  const mask = await calibrate('mobile', ...measured);
  assert.deepEqual(mask.mask.crop, [0, 0, 1500, 500]);
  assert.deepEqual(mask.mask.exclusions, [{ shape: 'circle', cx: 188, cy: 500, r: 125, label: 'avatar' }]);
  assert.ok((await mine('drift', '--cached')).invalidated.some((i) => i.channelId === ids.x && i.slot === 'cover'), 'The earlier cover used another mask');
  assert.ok((await make('x', 'cover')).data.warnings.some((w) => w.code === 'provisional_mask'), 'The desktop view is still an estimate');
  await calibrate('desktop', ...measured, '--overlays', '1000,100,200,60');
  const sure = await make('x', 'cover', '--message', 'Percorsi a piedi vicino a te.');
  assert.ok(sure.data.passed && !sure.data.warnings.some((w) => w.code === 'provisional_mask'));
  const near = await make('x', 'cover', '--headline', 'Sentieri', '--position', '200,350');
  assert.ok(near.data.violations.some((v) => v.code === 'overlay_overlap'), 'The measured avatar is enforced');
  await assert.rejects(calibrate('mobile', '--screenshot', shot, '--observed', '2020-01-01', '--cover', '0,0,1200,400'), /invalid_evidence_date/);
  await assert.rejects(calibrate('mobile', '--screenshot', shot, '--observed', today, '--cover', '0,900,1200,400'), /outside_screenshot/);
  await assert.rejects(mine('calibrate', '--channel', ids.youtube, '--view', 'mobile', ...measured), /view_not_calibratable/);
  await assert.rejects(cliAs(outsider, 'call', 'brandProfileCalibrate', JSON.stringify({ brandId: rival.id, channelId: ids.other, view: 'mobile', screenshotAssetId: shot, observedAt: today, cover: { x: 0, y: 0, w: 1200, h: 400 } })), /404/);
  for (const view of ['mobile', 'desktop']) assert.equal((await calibrate(view, '--reset')).calibrated, false);
  covers.x = await make('x', 'cover', '--message', 'Percorsi a piedi vicino a te.');
  assert.ok(covers.x.data.warnings.some((w) => w.code === 'provisional_mask'));
  assert.equal(net.xRequests, 1, 'Artwork and calibration never reach X');
  console.log('Mask calibration and reset passed');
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
  assert.equal(item(await mine('plan', '--fields', 'bio', ...pay), 'x', 'bio').methodReason, 'write_unverified', 'X writes stay off until enabled');
  console.log('Copy, link and eligibility checks passed');

  // P1: approvals and writes.
  process.env.X_PROFILE_WRITES = 'true';
  process.env.META_PROFILE_WRITES = 'true';
  net.yt.revoked = false;
  plan = await mine('plan', ...pay);
  const xBio = item(plan, 'x', 'bio'), xCover = item(plan, 'x', 'cover');
  assert.equal(xBio.method, 'api');
  let reviewed = await mine('review', plan.id, '--approve', xBio.id, '--confirm');
  assert.equal(item(reviewed, 'x', 'bio').approval.digest, xBio.digest);
  assert.equal(item(reviewed, 'x', 'cover').approval, null);
  await assert.rejects(mine('apply', plan.id, '--items', [xBio.id, xCover.id].join(), '--confirm', ...pay), /409 approval_missing/);
  await assert.rejects(cliAs(writer, 'profiles', 'apply', plan.id, '--brand', brand.id, '--items', xBio.id, '--confirm'));
  await assert.rejects(cli('call', 'brandProfileApply', JSON.stringify({ brandId: brand.id, planId: plan.id, items: [{ id: xBio.id, digest: '0'.repeat(64) }], confirm: true })), /409 digest_mismatch/);
  assert.equal(net.writes.length, 0, 'A rejected request writes nothing');
  // An approval is not consent to spend.
  const idle = net.xRequests;
  for (const more of [[], ['--retry']]) {
    const refused = JSON.parse((await run(all, '', ['profiles', 'apply', plan.id, '--brand', brand.id, '--items', 'approved', '--confirm', ...more])).stdout);
    assert.deepEqual([refused.results[0].outcome, refused.results[0].error.code, refused.status], ['skipped', 'paid_access_required', 'incomplete']);
  }
  assert.equal(net.xRequests, idle);
  // Two identical requests at once, then a repeat.
  const twins = await Promise.all([1, 2].map(() => run(all, '', ['profiles', 'apply', plan.id, '--brand', brand.id, '--items', 'approved', '--confirm', ...pay])));
  assert.ok(twins.some((t) => t.code === 0));
  assert.deepEqual(net.writes, [['x', { description: 'Sentieri facili, passo dopo passo.' }]]);
  const repeat = await mine('apply', plan.id, '--items', xBio.id, '--confirm');
  assert.equal(repeat.status, 'complete');
  assert.equal(repeat.results[0].duplicate, true);
  assert.equal(net.writes.length, 1);
  assert.equal(net.xRequests, idle + 3, 'One read, one write and one readback. The repeat costs nothing');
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
  assert.equal((await mine('apply', plan.id, '--items', 'approved', '--retry', '--confirm')).status, 'complete');
  assert.equal(net.writes.length, count + 1, 'Only the failed field is sent again');
  // Images upload without a story and survive a visual readback.
  plan = await mine('plan', '--channels', [ids.facebook, ids.x, ids.youtube].join(), '--fields', 'avatar,cover,description', ...pay);
  assert.equal(item(plan, 'youtube', 'avatar').method, 'manual');
  await mine('review', plan.id, '--approve', 'ready', '--confirm');
  const media = JSON.parse((await run(all, '', ['profiles', 'apply', plan.id, '--brand', brand.id, '--items', 'approved', '--confirm', ...pay])).stdout);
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
    const next = await mine('plan', '--channels', ids.x, '--fields', 'bio', ...pay);
    await mine('review', next.id, '--approve', 'ready', '--confirm');
    return next;
  };
  const applyFree = async (p, ...more) => (JSON.parse((await run(all, '', ['profiles', 'apply', p.id, '--brand', brand.id, '--items', 'approved', '--confirm', ...more])).stdout)).results[0];
  const applyX = (p, ...more) => applyFree(p, ...pay, ...more);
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
  const waiting = net.xRequests;
  assert.equal((await applyFree(plan)).outcome, 'skipped');
  assert.equal((await applyFree(plan, '--retry')).outcome, 'skipped');
  assert.equal(net.xRequests, waiting, 'Checking or retrying an uncertain write needs consent again');
  net.x.mode = 'ok';
  assert.equal((await applyX(plan, '--retry')).outcome, 'verified');
  assert.equal(sent(), before + 2);
  plan = await change('Quarta versione.');
  net.x.mode = 'denied';
  assert.equal((await applyX(plan)).error.code, 'access_denied');
  net.x.mode = 'ok';
  assert.equal((await applyX(plan, '--retry')).outcome, 'verified');
  // Rollback uses a new review.
  const history = await mine('plans', plan.id);
  assert.equal(history.writes[0].restorable, true);
  const back = await mine('plan', '--restore', history.writes[0].writeId, ...pay);
  assert.equal((await mine('plan', '--restore', history.writes[0].writeId)).items[0].method, 'manual', 'A rollback has a manual path too');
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
  let drift = await mine('drift', ...pay);
  assert.equal(drift.invalidated.length, 0);
  net.x.description = 'Tampered';
  await save({ channelId: ids.instagram, fields: { bio: 'Nuova bio approvata.' } });
  const unpaid = net.xRequests;
  drift = await mine('drift');
  assert.equal(net.xRequests, unpaid);
  assert.equal(drift.accounts.find((a) => a.platform === 'x').connection.liveStatus, 'skipped');
  drift = await mine('drift', ...pay);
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

  // A brand that starts from nothing, once per transport.
  await workflow({ net, db, org, ids, rival, origin, key: all, outsider, run, cli, upload, sharp, mark, outputs });

  // The published matrix must describe commands and tools that ran above.
  const guide = await fs.readFile(__dirname + '/public/SKILL.md', 'utf8');
  const rows = [...guide.matchAll(/^\| [^|]+ \| `(brand\w+)` \| `(profiles \w+)` \|$/gm)];
  const versions = (await mine('versions')).versions;
  assert.ok(versions.length);
  await mine('delete', versions[0].artworkId + ':' + versions[0].revision, '--dry-run');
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
