const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const dep = require('node:module').createRequire('/app/package.json');
const sharp = dep('sharp');
const rules = require('./profile-rules.cjs');
const { checkText, compose, count, normalizeUrl } = require('./profile-copy.cjs');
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

test('covers keep every word clear of the avatar and inside the safe area', async () => {
  for (const platform of ['facebook', 'x', 'youtube']) assert.deepEqual(codes((await cover(platform)).violations), [], platform);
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
