const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const dep = require('./test-dependencies.cjs');
const sharp = dep('sharp');
const rules = require('./profile-rules.cjs');
const { checkText, compose, count, normalizeUrl, addTracking, compareLink, linkList, mergeLink, upgrades, checkUrl } = require('./profile-copy.cjs');
const { createArtwork } = require('./profile-artwork.cjs');
const artwork = createArtwork(sharp);
const style = { background: '#1f3a5f', textColor: '#ffffff', messageColor: '#f2c14e', accent: '#f2c14e', headingFont: 'Sora', bodyFont: 'Manrope' };
const cover = (platform, more = {}) =>
  artwork.cover(rules.platforms[platform].cover, {
    style, copy: { headline: 'Sentieri senza fretta', message: 'Percorsi a piedi vicino a te' }, template: 'brand', focal: { x: 0.5, y: 0.5 }, placement: null, ...more,
  });
const codes = (list, view) => list.filter((v) => !view || v.view === view).map((v) => v.code);
const mark = (size) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512"><path d="M256 40L450 440H62Z" fill="#c2410c"/></svg>`)).png().toBuffer();

test('every rule states its source or that it is an assumption', () => {
  for (const [name, platform] of Object.entries(rules.platforms)) {
    for (const [key, f] of Object.entries(platform.fields)) {
      if (f.limit) assert.ok(f.limit.source || f.limit.note, `${name}.${key}`);
      if (!f.derived) assert.ok(f.manual?.steps.length && f.manual.url.startsWith('https://'), `${name}.${key} needs a manual fallback`);
    }
    for (const view of platform.cover?.views || []) assert.ok(view.kind === 'assumption' ? view.note : view.source, `${name} ${view.id}`);
  }
  assert.equal(rules.platforms.instagram.cover, undefined);
  assert.equal(rules.platforms.tiktok.cover, undefined);
});

test('undocumented writes stay manual and paid networks need consent for each call', async () => {
  const { createProviders } = require('./profile-providers.cjs');
  const reached = [];
  const providers = createProviders({ dep: (name) => reached.push(name), db: { integration: { findFirst: () => reached.push('db') } }, service: () => {} });
  const all = Object.values(rules.platforms).flatMap((p) => Object.values(p.fields)).filter((f) => f.write === 'api');
  for (const f of all) {
    assert.ok(['documented', 'unverified'].includes(f.evidence.status) && f.evidence.sources.length, f.label);
    assert.equal(!!f.switch, f.evidence.status === 'unverified', f.label + ' needs a switch when its permission is not documented');
  }
  assert.equal(providers.capability('facebook', 'avatar', null).code, 'permission_unverified');
  assert.equal(providers.capability('facebook', 'bio', ['MANAGE']).code, 'write_unverified');
  const channel = { id: 'x-1', providerIdentifier: 'x' };
  for (const paid of [undefined, { channelIds: [], requests: 0 }, { channelIds: ['x-2'], requests: 0 }]) {
    assert.equal((await providers.inspect('org', channel, paid)).error.code, 'paid_access_required');
    assert.equal((await providers.write('org', channel, 'bio', 'Testo', paid)).error.code, 'paid_access_required');
  }
  assert.deepEqual(reached, [], 'The refusal comes before credentials or a client are loaded');
});

test('copy uses the counting method of each network', () => {
  assert.equal(count('Vai su https://trail.example.org/percorsi/facili/lunghi', 'x-weighted', dep), 30);
  assert.equal(count('🥾🥾', 'utf16'), 4);
  assert.equal(count('🥾🥾', 'characters'), 2);
  const long = checkText('facebook', 'bio', 'a'.repeat(101), { linkAvailable: true, dep });
  assert.deepEqual(codes(long.issues), ['text_too_long']);
  assert.deepEqual(codes(checkText('tiktok', 'bio', 'Mappe gratuite, link qui sotto', { linkAvailable: false, dep }).issues.filter((i) => i.severity === 'block')), ['link_unavailable']);
  assert.ok(codes(checkText('x', 'bio', 'Risparmio garantito su ogni uscita', { linkAvailable: true, dep }).issues).includes('guarantee_claim'));
  assert.equal(normalizeUrl('https://trail.example.org/'), normalizeUrl('https://trail.example.org'));
});

test('proposals join whole sentences and stay inside each limit', () => {
  const brand = { tagline: 'Sentieri senza fretta', description: 'Percorsi a piedi vicino a te. Mappe semplici per camminare con calma.', cta: 'Tocca il link qui sotto' };
  const [long] = compose('facebook', brand, { linkAvailable: false, dep });
  assert.equal(long.value, 'Sentieri senza fretta. Percorsi a piedi vicino a te. Mappe semplici per camminare con calma.');
  for (const platform of Object.keys(rules.platforms))
    for (const p of compose(platform, brand, { linkAvailable: false, dep })) {
      assert.equal(p.issues.filter((i) => i.severity === 'block').length, 0, platform);
      assert.ok(!/link/.test(p.value), 'A link invitation needs an available link');
    }
});

test('addresses are compared by destination and existing values survive', async () => {
  const site = 'https://trail.example.org';
  const result = (seen, wanted = site, configured) => compareLink(seen, wanted, configured).result;
  assert.equal(result('https://TRAIL.example.org/'), 'matching');
  assert.equal(result('https://trail.example.org/?utm_source=old&fbclid=1'), 'matching', 'Extra measurement is not another page');
  assert.equal(result('http://trail.example.org'), 'scheme', 'http needs proof of the redirect');
  for (const other of ['https://trail.example.org/en', 'https://trail.example.org/?page=2', 'https://www.trail.example.org', 'https://trail.example.org.evil.example', 'https://evil.example/?u=https://trail.example.org'])
    assert.equal(result(other), 'different', other);
  assert.equal(result('Shop https://b.example.org, https://trail.example.org/'), 'matching');
  assert.deepEqual(linkList('https://a.example/x,y; b.example | javascript:alert(1)'), ['https://a.example/x,y', 'b.example']);
  assert.equal(result(site, site + '?utm_source=bio'), 'different', 'A value written in the address is requested');
  assert.deepEqual(compareLink(site + '?utm_source=a', site + '?utm_source=b').replaced, ['utm_source']);
  assert.equal(result(site + '?utm_source=a', site + '?utm_source=b', ['utm_source']), 'matching', 'A configured value yields to the existing one');
  assert.equal(addTracking(site + '/p?a=%20b&utm_source=own#top', { utm_source: 'x', utm_medium: 'social' }), site + '/p?a=%20b&utm_source=own&utm_medium=social#top');
  assert.equal(mergeLink(site + '/?utm_source=a, https://b.example', site + '?utm_source=b&utm_medium=m', ['utm_source', 'utm_medium'], true), site + '?utm_source=a&utm_medium=m, https://b.example');
  // Nothing outside the brand's own host is contacted, and never with credentials.
  const native = globalThis.fetch, asked = [];
  globalThis.fetch = async (url) => { asked.push(String(url)); return new Response(null, { status: 301, headers: { location: 'https://trail.example.org/' } }); };
  try {
    assert.equal((await upgrades('http://trail.example.org/', site)).ok, true);
    assert.equal((await upgrades('http://evil.example/', site)).ok, false);
    assert.equal((await upgrades('http://user:pass@trail.example.org/', site)).ok, false);
    assert.equal((await upgrades('http://trail.example.org:8080/', site)).ok, false);
    for (const unsafe of ['https://user:pass@trail.example.org', 'https://trail.example.org:8443', 'file:///etc/passwd', 'http://trail.example.org'])
      assert.deepEqual(codes((await checkUrl(unsafe)).issues), ['invalid_url'], unsafe);
    assert.deepEqual(asked, ['http://trail.example.org/']);
  } finally {
    globalThis.fetch = native;
  }
});

test('an address in the bio is offered as text only without a clickable link', () => {
  const brand = { tagline: 'Sentieri senza fretta', description: 'Percorsi a piedi vicino a te.', website: 'https://trail.example.org/' };
  const found = (linkAvailable) => compose('tiktok', brand, { linkAvailable, dep }).find((p) => p.variant === 'with_address');
  assert.equal(found(true), undefined);
  assert.ok(found(false).value.endsWith('\ntrail.example.org') && found(false).length <= 80);
  assert.equal(found(null).address.clickable, false);
});

test('imported pictures show what a device cuts, and say when that is a guess', async () => {
  const { coverSource, words } = require('./profiles.workflow.cjs');
  const file = await coverSource(sharp), rule = rules.platforms.x.cover, focal = { x: 0.5, y: 0.5 };
  const adapt = (options) => artwork.custom(rule, 'cover', { file, focal, ...options });
  const declared = await adapt({ fit: 'cover', regions: [words] });
  assert.deepEqual(declared.violations.map((v) => [v.code, v.view, v.cut]), [['outside_safe_area', 'desktop', { right: 107 }]]);
  const guessed = await adapt({ fit: 'cover' });
  assert.deepEqual([guessed.violations.length, guessed.transform.bounds], [0, 'estimated']);
  const [found] = guessed.warnings.filter((w) => w.code === 'possible_outside_safe_area');
  assert.ok(Math.abs(found.cut.right - 105) <= 6, 'The estimate finds the real edge of the words');
  for (const options of [{ fit: 'safe', regions: [words] }, { fit: 'safe' }]) {
    const safe = await adapt(options);
    assert.deepEqual(safe.violations, []);
    assert.ok(!codes(safe.warnings).some((c) => c.startsWith('possible_') || c.startsWith('text_bounds')));
  }
  // Noise has no recognizable words: the answer is unknown, not fine.
  const noise = await sharp(require('node:crypto').randomBytes(1500 * 500 * 3), { raw: { width: 1500, height: 500, channels: 3 } }).png().toBuffer();
  const unclear = await artwork.custom(rule, 'cover', { file: noise, focal, fit: 'cover' });
  assert.equal(unclear.transform.bounds, 'unknown');
  assert.ok(codes(unclear.warnings).includes('text_bounds_unknown'));
  await assert.rejects(adapt({ fit: 'safe', regions: [{ x: 1400, y: 0, w: 200, h: 50 }] }), /regions_outside_artwork/);
  const full = { ...rule, views: [{ ...rule.views[0], exclusions: [{ shape: 'rect', x: 0, y: 0, w: 1500, h: 500, label: 'app controls' }] }] };
  assert.ok(codes((await artwork.custom(full, 'cover', { file, focal, fit: 'safe' })).violations).includes('no_safe_area'));
  // A calibrated avatar blocks the words under it.
  const covered = { ...rule, views: [{ ...rule.views[0], crop: [0, 0, 1500, 500], exclusions: [{ shape: 'circle', cx: 1200, cy: 240, r: 150, label: 'avatar' }], kind: 'calibrated' }] };
  assert.ok(codes((await artwork.custom(covered, 'cover', { file, focal, fit: 'cover', regions: [words] })).violations).includes('overlay_overlap'));
});

test('imported pictures adapt size and format without being enlarged', async () => {
  const focal = { x: 0.5, y: 0.5 };
  const noise = (w, h) => sharp(require('node:crypto').randomBytes(w * h * 3), { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
  const heavy = await artwork.custom(rules.platforms.youtube.cover, 'cover', { file: await noise(2560, 1440), focal, fit: 'cover' });
  const [banner] = heavy.files;
  assert.deepEqual([banner.name, banner.mime, banner.data.length <= rules.platforms.youtube.cover.exports[0].maxBytes], ['cover.jpg', 'image/jpeg', true]);
  const small = await artwork.custom(rules.platforms.youtube.cover, 'cover', { file: await noise(2048, 1152), focal, fit: 'cover' });
  assert.deepEqual([small.violations.length, small.files[0].width, small.files[0].height], [0, 2048, 1152]);
  const portrait = await artwork.custom(rules.platforms.instagram.avatar, 'avatar', { file: await noise(500, 700), focal, fit: 'cover' });
  assert.deepEqual([portrait.files[0].width, portrait.files[0].height, portrait.violations.length], [500, 500, 0]);
  const tiny = await artwork.custom(rules.platforms.instagram.avatar, 'avatar', { file: await noise(200, 200), focal, fit: 'cover' });
  assert.deepEqual(codes(tiny.violations), ['source_too_small']);
});

test('a refusal names only what is proven and never assumes an app review', () => {
  const { createProviders } = require('./profile-providers.cjs');
  const providers = createProviders({ dep: () => {}, db: {}, service: () => {} });
  const consent = ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement', 'business_management'];
  const everything = ['MANAGE', 'CREATE_CONTENT', ...consent];
  const seen = { state: 'read', value: '' };
  const state = (scopes = everything) => ({ ok: true, scopes, fields: { avatar: seen, bio: seen } });
  const explain = (platform, key, how, more = state(), provider = platform) => providers.diagnose(platform, key, { state: more, how, requested: consent, provider }).write;
  const refusal = (more = {}) => ({ method: 'manual', code: 'permission_denied', providerCode: '283', deniedAt: '2026-12-21T10:00:00Z', nominal: { method: 'api', verified: true }, ...more });
  const brief = ({ cause, action, appReview }) => [cause, action, appReview];
  const denied = (missing) => ({ method: 'manual', code: 'permission_required', missing });
  assert.equal(explain('facebook', 'avatar', { method: 'api', verified: true }).cause, 'available');
  for (const key of ['avatar', 'bio']) {
    assert.deepEqual(brief(explain('facebook', key, refusal())), ['unknown', 'check_app_access', 'not_established'], 'A code alone proves nothing');
    const named = explain('facebook', key, refusal({ required: ['pages_manage_metadata'] }));
    assert.deepEqual(brief(named), ['not_requested', 'check_app_access', 'not_established']);
    assert.deepEqual(named.missing, [{ name: 'pages_manage_metadata', type: 'permission', granted: false, requested: false, source: 'provider' }]);
    assert.ok(named.check.startsWith('https://developers.facebook.com/'));
    assert.deepEqual(brief(explain('facebook', key, refusal({ required: ['pages_manage_posts'] }))), ['unknown', 'check_app_access', 'not_established'], 'Granted and still refused');
    assert.deepEqual(brief(explain('facebook', key, refusal({ required: ['pages_manage_posts'] }), state(null))), ['unknown', 'check_app_access', 'not_established'], 'Unknown grants are not missing grants');
  }
  assert.deepEqual(brief(explain('facebook', 'avatar', refusal({ review: true }))), ['app_review', 'request_review', 'required'], 'Only the statement of the provider counts');
  assert.deepEqual(brief(explain('x', 'bio', refusal({ providerCode: '453' }), { ok: true, scopes: null, fields: { bio: seen } })), ['unknown', 'check_app_access', 'not_established']);
  assert.equal(explain('facebook', 'avatar', denied(['pages_manage_posts']), state(['MANAGE'])).cause, 'missing_grant');
  assert.equal(explain('facebook', 'avatar', denied(['MANAGE']), state(consent)).cause, 'account_role');
  assert.equal(explain('facebook', 'avatar', { method: 'api', verified: true }, { reconnect: true, fields: {} }).cause, 'reconnect');
  assert.equal(explain('instagram', 'bio', { method: 'manual', code: 'not_supported' }).cause, 'unsupported');
  // Both TikTok surfaces miss the same scope. Only one of them asks for it.
  const bio = (requested, more, scopes = null) => providers.diagnose('tiktok', 'bio', { state: { ok: true, scopes, fields: { bio: { state: 'unreadable', code: 'permission_required', required: ['user.info.profile'], ...more } } }, how: { method: 'manual', code: 'not_supported' }, requested, provider: 'tiktok' }).read;
  assert.equal(bio(['user.info.basic'], {}, ['user.info.basic']).cause, 'not_requested');
  assert.equal(bio(['user.info.profile'], { ungranted: true }).cause, 'missing_grant');
  // A refusal of the entire profile is explained like a refusal of one field.
  const whole = providers.diagnose('youtube', 'description', { state: { ok: false, checkedAt: '2026-12-21T10:00:00Z', error: { code: 'permission_required', providerCode: 'forbidden' }, fields: {} }, how: { method: 'api', verified: true }, requested: [], provider: 'youtube' }).read;
  assert.deepEqual([...brief(whole), whole.runtime.providerCode], ['unknown', 'check_app_access', 'not_established', 'forbidden']);
  for (const [name, platform] of Object.entries(rules.platforms)) {
    assert.ok(platform.cost.source.startsWith('https://') && typeof platform.cost.charged === 'boolean', name);
    for (const provider of platform.providers) assert.ok(platform.appAccess[provider].startsWith('https://'), provider);
    for (const key of Object.keys(platform.fields)) assert.ok(rules.sources(name, key).every((url) => url.startsWith('https://')), name + '.' + key);
  }
});

test('manual steps lead to the right text and never describe it by its length', () => {
  const { bio, description } = rules.platforms.facebook.fields;
  const path = bio.manual.steps.join(' ');
  assert.match(path, /About.*Intro.*Bio.*Edit bio.*lingua.*testo attuale.*Informazioni aggiuntive sono un campo separato/);
  assert.match(description.manual.steps.join(' '), /Additional Information.*bio è un campo separato/);
  assert.notEqual(bio.label, description.label);
  // Editors change their counters. No network gets a length in its instructions.
  for (const [name, { fields }] of Object.entries(rules.platforms))
    for (const [key, field] of Object.entries(fields))
      assert.doesNotMatch([field.label, ...(field.manual?.steps || [])].join(' '), /\d+\s*(?:caratteri|characters)|(?:caratteri|characters)\D{0,12}\d|\blimite\b|\b(?:breve|lungo)\b/i, name + '.' + key);
});

test('a limit of the API is not a limit of the editor', () => {
  const { limit } = rules.platforms.facebook.fields.bio;
  assert.deepEqual([limit.max, limit.scope, limit.kind], [100, 'api', 'requirement'], 'The documented API limit stays');
  const check = (length) => checkText('facebook', 'bio', 'a'.repeat(length), { linkAvailable: true, dep });
  assert.deepEqual(check(100).issues, []);
  const [issue, ...more] = check(101).issues;
  assert.deepEqual([issue.code, issue.severity, issue.scope, more.length], ['text_too_long', 'warning', 'api', 0]);
  assert.match(issue.message, /La API documenta.*a mano.*può avere un limite diverso/);
  assert.equal(checkText('x', 'bio', 'a'.repeat(161), { linkAvailable: true, dep }).issues[0].severity, 'block', 'A limit of the network itself still blocks');
});

test('covers keep every word clear of the avatar and inside the safe area', async () => {
  for (const platform of ['facebook', 'x', 'youtube', 'linkedin', 'linkedin-page']) assert.deepEqual(codes((await cover(platform)).violations), [], platform);
  const under = await cover('x', { placement: { x: 60, y: 300 } });
  for (const view of ['desktop', 'mobile']) assert.ok(codes(under.violations, view).includes('overlay_overlap'), view);
  const outside = await cover('youtube', { placement: { x: 100, y: 600 } });
  assert.ok(codes(outside.violations).includes('outside_safe_area'));
});

test('guides appear in proofs and never in exports', async () => {
  const made = await cover('x');
  const clean = made.files.find((f) => f.role === 'clean');
  // The guide colours are absent from every pixel of the file to publish.
  const guides = async (data) => {
    const px = await sharp(data).removeAlpha().raw().toBuffer();
    let n = 0;
    for (let i = 0; i < px.length; i += 3) if (px[i] < 70 && px[i + 1] < 110 && px[i + 2] > 200) n++;
    return n;
  };
  assert.equal(await guides(clean.data), 0);
  for (const proof of made.files.filter((f) => f.role === 'proof')) assert.ok((await guides(proof.data)) > 100, proof.name);
});

test('small logos are refused instead of enlarged', async () => {
  const rule = rules.platforms.x.avatar;
  assert.ok(codes((await artwork.avatar(rule, { logo: await mark(64), surface: '#ffffff' })).violations).includes('source_too_small'));
  assert.deepEqual((await artwork.avatar(rule, { logo: await mark(1024), surface: '#ffffff' })).violations, []);
});

test('visual readback accepts recompression and rejects another image', async () => {
  const folder = await fs.mkdtemp('/tmp/profiles-');
  const save = async (name, data) => (await fs.writeFile(path.join(folder, name), data), path.join(folder, name));
  const [one] = (await cover('facebook')).files, [two] = (await cover('facebook', { copy: { headline: 'Sentieri senza orari', message: 'Percorsi a piedi vicino a te' } })).files;
  const a = await save('a.png', one.data);
  assert.equal(await artwork.similarity(a, await save('b.jpg', await sharp(one.data).resize(851).jpeg({ quality: 70 }).toBuffer())), 'matching');
  assert.notEqual(await artwork.similarity(a, await save('c.png', two.data)), 'matching');
  await fs.rm(folder, { recursive: true });
});
