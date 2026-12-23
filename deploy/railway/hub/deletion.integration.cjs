// Run only in a disposable production image and PostgreSQL instance (see README).
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { execFile } = require('node:child_process');
const dep = require('node:module').createRequire('/app/package.json');
const { startMcp } = require('/app/apps/backend/dist/libraries/nestjs-libraries/src/chat/start.mcp.js');
const { mountHub } = require('./server.cjs');
const { paragraphs } = require('./composer.cjs');

async function test() {
  assert.equal(process.env.BRAND_HUB_TEST_DB, 'disposable');
  const db = new (dep('@prisma/client').PrismaClient)();
  const app = dep('express')();
  app.use((req, res, next) => {
    if (req.url.startsWith('/api/')) req.url = req.originalUrl = req.url.slice(4);
    next();
  });
  const org = await db.organization.create({ data: { name: 'Deletion fixture' } });
  const other = await db.organization.create({ data: { name: 'Other workspace' } });
  const channel = async (providerIdentifier) =>
    (await db.integration.create({
      data: { organizationId: org.id, name: 'Trail Notes', providerIdentifier, internalId: randomUUID(), token: 'fixture', type: 'social' },
    })).id;
  const [instagram, facebook, rival] = [await channel('instagram'), await channel('facebook'), await channel('x')];
  let disabled = false;
  const services = {
    PrismaService: db,
    AuthMiddleware: { use(req, res, next) { req.org = { ...org, users: [{ disabled, role: 'USER' }] }; req.user = { id: 'owner', name: 'Fixture' }; next(); } },
    OrganizationService: { getOrgByApiKey: (key) => (key === 'one' ? org : key === 'two' ? other : null) },
    LoadToolsService: { loadTools: async () => ({}) },
  };
  const nest = { get: (cls) => services[cls.name], use: app.use.bind(app) };
  await startMcp(nest);
  await mountHub(nest);
  const server = app.listen(0, '127.0.0.1');
  await require('node:events').once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;

  async function call(name, args, key = 'one') {
    const response = await fetch(origin + '/mcp', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const raw = await response.text();
    const { result, error } = JSON.parse(raw.match(/^data: *(.*)$/m)?.[1] || raw);
    if (error || result.isError) throw Error(error?.message || result.content[0].text);
    const data = JSON.parse(result.content[0].text);
    return data.output ?? data;
  }
  async function web(path, body, status = 200, headers = { origin: process.env.FRONTEND_URL }) {
    const response = await fetch(origin + '/hub/api' + path, body
      ? { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {});
    const data = await response.json();
    assert.equal(response.status, status, path + ': ' + JSON.stringify(data).slice(0, 400));
    return data;
  }
  const run = (key, args, input = '') => new Promise((resolve) => {
    const child = execFile(process.execPath, [__dirname + '/public/brandhub.mjs', ...args],
      { env: { ...process.env, BRANDHUB_API_KEY: key, BRANDHUB_URL: origin }, maxBuffer: 32e6 },
      (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
    child.stdin.end(input);
  });
  const issue = async (brandIds, options) => {
    const { issue: create } = require('./access.cjs');
    return (await create(db, org.id, { name: 'QA', brandIds, ...options })).key;
  };
  // The complete stored state, to prove that nothing else changed.
  const dump = async () => ({
    documents: await db.$queryRawUnsafe('SELECT org_id,id,kind,version,data,updated_at FROM brand_hub.documents ORDER BY org_id,id'),
    posts: await db.post.findMany({ orderBy: { id: 'asc' } }),
    media: await db.media.findMany({ orderBy: { id: 'asc' } }),
    channels: await db.integration.findMany({ orderBy: { id: 'asc' } }),
  });
  const refs = (rows) => rows.map(({ id, version }) => ({ id, version }));
  const codes = (item) => item.blockers.map((b) => b.code).sort();
  const remove = (kind, rows, more = {}, key) =>
    call('brandEditorialDelete', { brandId, kind, items: refs(rows), confirm: true, ...more }, key);
  const preview = (kind, rows) => call('brandEditorialDelete', { brandId, kind, items: refs(rows), dryRun: true });
  const reasons = async (kind, row) => codes((await preview(kind, [row])).items[0]);
  // A refused call must leave every row as it was.
  async function denied(action, pattern) {
    const before = await dump();
    await assert.rejects(action(), pattern);
    assert.deepEqual(await dump(), before);
  }

  const { id: brandId } = await call('brandCreate', { name: 'Trail Notes' });
  const { id: otherBrand } = await call('brandCreate', { name: 'Rival' });
  for (const [channelId, target] of [[instagram, brandId], [facebook, brandId], [rival, otherBrand]])
    await call('brandChannelAssign', { channelId, previousBrandId: null, brandId: target });
  const reader = await issue([brandId], {}), publisher = await issue([brandId], { publish: true });
  const writer = await issue([brandId], { write: true }), outsider = await issue([otherBrand], { write: true });

  // 15 episodes converted from one proposal. Six are approved and in the calendar.
  const original = await call('brandContentCreate', { brandId, title: 'Original proposal', body: 'Fifteen ideas.' });
  const series = await call('brandSeriesSave', {
    brandId, name: 'Slow trails', source: { id: original.id, version: original.version },
    episodes: Array.from({ length: 15 }, (_, i) => ({ title: 'Episode ' + (i + 1), body: 'Idea ' + (i + 1) })),
  });
  const kept = [1, 4, 6, 9, 12, 14], unused = series.episodes.filter((e) => !kept.includes(e.data.position));
  assert.equal(unused.length, 9);
  await call('brandEditorialReview', { brandId, kind: 'episode', items: refs(series.episodes.filter((e) => kept.includes(e.data.position))), approved: true });
  for (const row of unused.slice(0, 3))
    row.version = (await call('brandEditorialReview', { brandId, kind: 'episode', items: refs([row]), approved: false, feedback: 'Try another angle' }))[0].version;
  const uploads = [];
  for (let i = 0; i < 6; i++) {
    const file = await db.media.create({ data: { organizationId: org.id, name: i + '.png', path: '/uploads/' + i + '.png' } });
    await call('brandMediaAssign', { brandId, mediaId: file.id });
    uploads.push(file);
  }
  const approved = (await call('brandEditorialList', { brandId })).contents.filter((c) => c.data.approved);
  assert.equal(approved.length, 6);
  let day = 1;
  for (const [i, episode] of approved.entries()) {
    const draft = await call('brandEditionSave', { brandId, episodeId: episode.id, channelId: instagram, format: 'Reel', text: 'Caption ' + i, mediaIds: [uploads[i].id] });
    const [edition] = await call('brandEditorialReview', { brandId, kind: 'edition', items: refs([draft]), approved: true });
    for (let n = 0; n < 6; n++) {
      const post = await db.post.create({ data: { organizationId: org.id, integrationId: instagram, content: paragraphs('Caption ' + i), publishDate: new Date(Date.now() + day++ * 86400000), group: randomUUID(), state: 'QUEUE' } });
      await web('/composer/link', { brand: brandId, draft: edition.id, version: edition.version, postIds: [post.id] });
    }
  }
  assert.equal(await db.post.count({ where: { organizationId: org.id, state: 'QUEUE' } }), 36);
  const numbers = async () => {
    const result = {};
    for (const row of approved) result[row.id] = (await call('brandEpisodeGet', { brandId, episodeId: row.id })).number;
    return result;
  };
  const numbered = await numbers();
  assert.deepEqual(Object.values(numbered).sort((a, b) => a - b), kept);

  // Preview: the same answer from MCP, dashboard and CLI, and no write.
  const start = await dump();
  const plan = await preview('episode', unused);
  assert.equal(plan.deletable, true);
  assert.equal(plan.total, 9);
  assert.deepEqual(await web('/delete', { brandId, kind: 'episode', items: refs(unused), dryRun: true }), plan);
  const rehearsal = await run(writer, ['episodes', 'delete', ...unused.map((e) => e.id + ':' + e.version), '--brand', brandId, '--dry-run']);
  assert.equal(rehearsal.code, 0, rehearsal.stderr);
  assert.deepEqual(JSON.parse(rehearsal.stdout), plan);
  assert.deepEqual(await dump(), start);

  // Refused calls. Each one compares the whole database before and after.
  const [first, second] = unused;
  const args = { brandId, kind: 'episode', items: refs(unused) };
  await denied(() => call('brandEditorialDelete', args), /400 .*Conferma/);
  await denied(() => call('brandEditorialDelete', { ...args, dryRun: false }), /400 .*Conferma/);
  await denied(() => call('brandEditorialDelete', { ...args, confirm: false }), /./);
  await denied(() => remove('episode', [...unused, approved[0]]), /409 .*Bloccati 1 su 10.*approved.*has_editions/);
  await denied(() => remove('episode', [first, { id: second.id, version: second.version + 1 }]), /409 .*version_conflict/);
  await denied(() => remove('episode', [first, first]), /400/);
  await denied(() => remove('episode', [first, { id: randomUUID(), version: 1 }]), /404 .*not_found/);
  await denied(() => remove('episode', [{ id: 'not-an-id', version: 1 }]), /./);
  await denied(() => remove('episode', [approved[0]]), /409/);
  await denied(() => remove('episode', unused, { brandId: otherBrand }), /404 .*not_found/);
  await denied(() => remove('draft', [first]), /409 .*wrong_kind/);
  await denied(() => remove('edition', [first]), /404/);
  await denied(() => remove('draft', [original]), /409 .*converted_source/);
  await denied(() => remove('series', [series]), /409 .*converted_source.*has_episodes/);
  for (const key of [reader, publisher, outsider, 'two']) await denied(() => remove('episode', unused, {}, key), /./);
  for (const key of [reader, publisher]) await denied(() => remove('episode', unused, { confirm: undefined, dryRun: true }, key), /./);
  const hidden = await call('brandEditorialDelete', { ...args, brandId: otherBrand, dryRun: true });
  assert.ok(!JSON.stringify(hidden.items).includes('Episode '), 'another brand never sees a title');
  const body = { ...args, confirm: true };
  const refused = async (...request) => {
    const before = await dump();
    await web(...request);
    assert.deepEqual(await dump(), before);
  };
  await refused('/delete', { ...body, confirm: undefined }, 400);
  await refused('/delete', { ...body, dryRun: 'true' }, 400);
  await refused('/delete', { ...body, kind: 'brand' }, 400);
  await refused('/delete', { ...body, kind: '__proto__' }, 400);
  await refused('/delete', { ...body, items: [...body.items, ...refs([approved[1]])] }, 409);
  await refused('/delete', body, 403, { origin: 'https://example.org' });
  disabled = true;
  await refused('/delete', body, 403);
  disabled = false;
  const pairs = unused.map((e) => e.id + ':' + e.version);
  for (const extra of [[], ['--confirm', '--dry-run'], ['--confirm', '--file', '-']]) {
    const { code } = await run(writer, ['episodes', 'delete', ...pairs, '--brand', brandId, ...extra]);
    assert.equal(code, 1);
  }
  assert.equal((await run(writer, ['episodes', 'delete', first.id, '--brand', brandId, '--confirm'])).code, 1);
  assert.equal((await run(reader, ['episodes', 'delete', ...pairs, '--brand', brandId, '--confirm'])).code, 1);
  const mixed = await run(writer, ['episodes', 'delete', ...pairs, approved[0].id + ':' + approved[0].version, '--brand', brandId, '--dry-run']);
  assert.equal(mixed.code, 2);
  assert.equal(JSON.parse(mixed.stdout).blocked, 1);
  assert.equal((await run(writer, ['drafts', 'delete', '--file', '-', '--brand', brandId, '--confirm'], rehearsal.stdout)).code, 1);
  assert.deepEqual(await dump(), start);
  console.log('Preview parity, permissions, confirmation and refused batches passed');

  // Two agents confirm the same batch. One wins, the other changes nothing.
  const twice = await Promise.all([1, 2].map(() =>
    run(writer, ['episodes', 'delete', '--file', '-', '--brand', brandId, '--confirm'], rehearsal.stdout)));
  assert.deepEqual(twice.map((r) => r.code).sort(), [0, 1]);
  assert.match(twice.find((r) => r.code).stderr, /already_deleted/);
  const done = JSON.parse(twice.find((r) => !r.code).stdout);
  assert.equal(done.deleted, 9);
  assert.deepEqual(refs(done.items), refs(unused));

  const end = await dump(), gone = new Set(unused.map((e) => e.id));
  assert.deepEqual(end.documents.filter((d) => !gone.has(d.id)), start.documents.filter((d) => !gone.has(d.id)));
  for (const table of ['posts', 'media', 'channels']) assert.deepEqual(end[table], start[table], table);
  for (const row of end.documents.filter((d) => gone.has(d.id))) {
    const before = start.documents.find((d) => d.id === row.id);
    assert.equal(row.kind, 'deletion');
    assert.deepEqual([row.data.kind, row.data.version, row.data.data, row.data.brandId], ['content', before.version, before.data, brandId]);
    assert.match(row.data.deletedBy, /^agent:/);
  }
  const left = await call('brandEditorialList', { brandId });
  assert.deepEqual(left.contents.filter((c) => c.data.seriesId).map((c) => [c.id, c.version]).sort(), approved.map((c) => [c.id, c.version]).sort());
  assert.equal(left.linkedPosts.filter((p) => p.state === 'QUEUE').length, 36);
  assert.deepEqual(await numbers(), numbered);
  assert.equal((await call('brandContentGet', { brandId, contentId: original.id })).data.body, 'Fifteen ideas.');
  await assert.rejects(call('brandContentUpdate', { brandId, contentId: original.id, version: original.version, changes: { body: 'x' } }), /409/);
  assert.deepEqual(await reasons('episode', first), ['already_deleted']);
  await assert.rejects(call('brandEpisodeSave', { brandId, seriesId: series.id, ...refs([first])[0], title: 'Back' }), /404/);
  const next = await call('brandEpisodeSave', { brandId, seriesId: series.id, title: 'Later idea' });
  assert.equal(next.data.position, 16);
  assert.equal((await call('brandEpisodeGet', { brandId, episodeId: next.id })).number, 16);
  await remove('episode', [next]);
  console.log('15 episodes: exactly 9 deleted; 6 approved, 36 queued posts, media, numbers and source unchanged');

  // Editions: only a draft that never reached the calendar.
  const idea = async (title, target = trial.id) => {
    const row = await call('brandEpisodeSave', { brandId, seriesId: target, title });
    return (await call('brandEditorialReview', { brandId, kind: 'episode', items: refs([row]), approved: true }))[0];
  };
  const trial = await call('brandSeriesSave', { brandId, name: 'Trial' });
  const parent = await idea('Parent');
  const edition = (text, version = {}) => call('brandEditionSave', { brandId, episodeId: parent.id, channelId: instagram, format: 'Reel', text, mediaIds: [uploads[0].id], ...version });
  const review = async (row, yes = true) => (await call('brandEditorialReview', { brandId, kind: 'edition', items: refs([row]), approved: yes }))[0];
  for (const [state, code, deletedAt] of [['QUEUE', 'scheduled'], ['PUBLISHED', 'published'], ['DRAFT', 'pending'], ['ERROR', 'pending'], ['DRAFT', 'publication_history', new Date()]]) {
    let row = await review(await edition(state + code));
    assert.deepEqual(await reasons('edition', row), ['approved']);
    const post = await db.post.create({ data: { organizationId: org.id, integrationId: instagram, content: 'edited in the composer', publishDate: new Date(), group: randomUUID(), state } });
    await web('/composer/link', { brand: brandId, draft: row.id, version: row.version, postIds: [post.id] });
    if (deletedAt) await db.post.update({ where: { id: post.id }, data: { deletedAt } });
    row = await review(row, false);
    assert.deepEqual(await reasons('edition', row), [code]);
    await denied(() => remove('edition', [row]), new RegExp('409 .*' + code));
  }
  // Any other mention blocks too, also from a kind of record that is not known yet.
  const plain = await edition('Mentioned');
  for (const [kind, data] of [['composition', { brandId, draftId: plain.id, postIds: [] }], ['future-kind', { brandId: otherBrand, nested: [{ note: 'see ' + plain.id }] }]]) {
    const id = randomUUID();
    await db.$executeRawUnsafe('INSERT INTO brand_hub.documents(org_id,id,kind,data) VALUES($1,$2,$3,$4::jsonb)', org.id, id, kind, JSON.stringify(data));
    assert.deepEqual(await reasons('edition', plain), ['referenced']);
    await db.$executeRawUnsafe('DELETE FROM brand_hub.documents WHERE org_id=$1 AND id=$2', org.id, id);
  }
  assert.deepEqual(await reasons('edition', plain), []);
  // The post was saved but its link failed. Only the text shows the relation.
  const lost = await edition('Lost link');
  const stray = await db.post.create({ data: { organizationId: org.id, integrationId: instagram, content: paragraphs('Lost link'), publishDate: new Date(), group: randomUUID(), state: 'QUEUE' } });
  assert.deepEqual(await reasons('edition', lost), ['unlinked_post']);
  await db.post.update({ where: { id: stray.id }, data: { deletedAt: new Date() } });
  assert.deepEqual(await reasons('edition', lost), []);
  await denied(() => remove('episode', [parent]), /409 .*approved.*has_editions/);
  const cli = async (...line) => {
    const { code, stdout, stderr } = await run(writer, [...line, '--brand', brandId]);
    if (code) throw Error(stderr);
    return JSON.parse(stdout);
  };
  const before = await dump();
  assert.equal((await cli('editions', 'delete', lost.id + ':' + lost.version, '--confirm')).deleted, 1);
  const after = await dump();
  assert.deepEqual(after.documents.filter((d) => d.id !== lost.id), before.documents.filter((d) => d.id !== lost.id));
  assert.deepEqual([after.posts, after.media], [before.posts, before.media]);

  // Series: empty, or emptied by earlier deletions. Drafts: never used.
  await denied(() => remove('series', [trial]), /409 .*has_episodes/);
  const empty = await call('brandSeriesSave', { brandId, name: 'Empty', episodes: [{ title: 'Only one' }] });
  await denied(() => remove('series', [empty]), /409 .*has_episodes/);
  await remove('episode', empty.episodes);
  await denied(() => remove('series', [{ id: empty.id, version: empty.version + 1 }]), /409 .*version_conflict/);
  assert.equal((await web('/delete', { brandId, kind: 'series', items: refs([empty]), confirm: true })).deleted, 1);
  const note = await call('brandContentCreate', { brandId, title: 'Note', body: 'Private note' });
  const used = await call('brandContentCreate', { brandId, title: 'Used', body: 'Used note' });
  const calendar = await db.post.create({ data: { organizationId: org.id, integrationId: instagram, content: 'Used', publishDate: new Date(), group: randomUUID(), state: 'DRAFT' } });
  await web('/composer/link', { brand: brandId, draft: used.id, version: used.version, postIds: [calendar.id] });
  assert.ok((await cli('drafts', 'list')).some((d) => d.id === note.id));
  await denied(() => remove('draft', [note, used]), /409 .*Bloccati 1 su 2.*pending/);
  await denied(() => remove('episode', [note]), /409 .*wrong_kind/);
  assert.equal((await cli('drafts', 'delete', note.id + ':1', '--confirm')).deleted, 1);

  // Private images: every kind of use blocks, and the file stays on disk.
  const png = (await dep('sharp')({ create: { width: 1200, height: 1200, channels: 3, background: '#335544' } }).png().toBuffer()).toString('base64');
  const image = (name) => call('brandAssetUpload', { brandId, name, role: 'photo', base64: png });
  const [logo, source, shot, spare, race] = [await image('Logo'), await image('Source'), await image('Screenshot'), await image('Spare'), await image('Race')];
  const assets = (rows, more = { dryRun: true }, key) => call('brandAssetDelete', { brandId, items: refs(rows), ...more }, key);
  await call('brandUpdate', { brandId, version: (await call('brandGet', { brandId })).version, changes: { logoId: logo.id } });
  await call('brandProfileArtworkSelect', { brandId, assetId: source.id, slot: 'avatar', channelIds: [instagram], fit: 'cover' });
  await call('brandProfileCalibrate', { brandId, channelId: facebook, view: 'desktop', screenshotAssetId: shot.id, observedAt: new Date().toISOString(), cover: { x: 0, y: 0, w: 1100, h: 420 } });
  const usage = (await assets([logo, source, shot, spare])).items.map(codes);
  assert.deepEqual(usage, [['official_logo'], ['profile_history'], ['profile_history'], []]);
  await denied(() => assets([spare, logo], { confirm: true }), /409 .*official_logo/);
  await denied(() => assets([spare], {}), /400/);
  await denied(() => assets([spare], { confirm: true }, reader), /./);
  await denied(() => call('brandAssetDelete', { brandId: otherBrand, items: refs([spare]), confirm: true }), /404/);
  await denied(() => call('brandEditorialDelete', { brandId, kind: 'asset', items: refs([spare]), confirm: true }), /./);
  assert.equal((await cli('assets', 'delete', spare.id + ':1', '--confirm')).deleted, 1);
  assert.equal((await fetch(origin + '/hub/api/assets/' + spare.id)).status, 404);
  assert.ok((await fs.stat('/uploads/.brand-hub/' + spare.id + '.png')).size > 0);
  assert.ok(!(await call('brandAssetList', { brandId })).some((a) => a.id === spare.id));
  console.log('Editions, series, drafts and private images: used records blocked, unused ones deleted');

  // Races. Hold the workspace lock so both requests wait, then release them.
  // Whoever wins, no record may point to a deleted one.
  async function contend(...actions) {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    let results;
    await db.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1))', org.id);
      results = Promise.allSettled(actions.map(async (action, i) => {
        await new Promise((resolve) => setTimeout(resolve, i * 60));
        return action();
      }));
      setTimeout(release, 400);
      await held;
    }, { timeout: 10000 });
    return (await results).map((r) => r.status === 'fulfilled');
  }
  const wins = {};
  for (const flip of [false, true]) {
    const order = async (label, deletion, use) => {
      const outcome = await contend(...(flip ? [use, deletion] : [deletion, use]));
      const [deleted, usedIt] = flip ? outcome.reverse() : outcome;
      assert.equal(Number(deleted) + Number(usedIt), 1, label + ' ' + outcome);
      (wins[label] ||= []).push(deleted ? 'delete' : 'use');
    };
    const [a, b, c] = (await call('brandSeriesSave', { brandId, name: 'Race', episodes: [{ title: 'A' }, { title: 'B' }, { title: 'C' }] })).episodes;
    await order('approval', () => remove('episode', [a, b]), () => call('brandEditorialReview', { brandId, kind: 'episode', items: refs([b]), approved: true }));
    await order('edit', () => remove('episode', [c]), () => call('brandEpisodeSave', { brandId, seriesId: c.data.seriesId, ...refs([c])[0], title: 'C2' }));
    const target = await call('brandSeriesSave', { brandId, name: 'Race target' });
    await order('new episode', () => remove('series', [target]), () => call('brandEpisodeSave', { brandId, seriesId: target.id, title: 'Late' }));
    const legacy = await call('brandContentCreate', { brandId, title: 'Race draft', body: 'Race draft ' + flip });
    const post = await db.post.create({ data: { organizationId: org.id, integrationId: instagram, content: 'race', publishDate: new Date(), group: randomUUID(), state: 'DRAFT' } });
    await order('calendar link', () => remove('draft', [legacy]), () => web('/composer/link', { brand: brandId, draft: legacy.id, version: 1, postIds: [post.id] }));
    const convert = await call('brandContentCreate', { brandId, title: 'Convert' });
    await order('conversion', () => remove('draft', [convert]), () => call('brandSeriesSave', { brandId, name: 'Converted', source: refs([convert])[0], episodes: [{ title: 'One' }] }));
    const art = flip ? race : await image('Race 2');
    await order('artwork', () => assets([art], { confirm: true }), () => call('brandProfileArtworkSelect', { brandId, assetId: art.id, slot: 'avatar', channelIds: [instagram], fit: 'cover' }));
    const mask = await image('Race mask');
    await order('screenshot', () => assets([mask], { confirm: true }), () => call('brandProfileCalibrate', { brandId, channelId: facebook, view: 'mobile', screenshotAssetId: mask.id, observedAt: new Date().toISOString(), cover: { x: 0, y: 0, w: 1100, h: 420 } }));
    const mark = await image('Race logo');
    const { version } = await call('brandGet', { brandId });
    await order('logo', () => assets([mark], { confirm: true }), () => call('brandUpdate', { brandId, version, changes: { logoId: mark.id } }));
  }
  const dangling = await db.$queryRawUnsafe(`SELECT d.id,d.kind FROM brand_hub.documents d JOIN brand_hub.documents x ON x.org_id=d.org_id AND x.kind='deletion' AND d.kind<>'deletion' AND strpos(d.data::text,x.id)>0 WHERE d.org_id=$1`, org.id);
  assert.deepEqual(dangling, []);
  console.log('Races passed: ' + Object.entries(wins).map(([k, v]) => k + ' ' + v.join('/')).join(', '));

  // The largest batch on a large workspace stays well inside the transaction limit.
  const bulk = await call('brandSeriesSave', { brandId, name: 'Bulk', episodes: Array.from({ length: 100 }, (_, i) => ({ title: 'Bulk ' + i, body: 'x'.repeat(4000) })) });
  const bulk2 = await call('brandSeriesSave', { brandId, name: 'Bulk 2', episodes: Array.from({ length: 100 }, (_, i) => ({ title: 'More ' + i, body: 'x'.repeat(4000) })) });
  await db.$executeRawUnsafe("INSERT INTO brand_hub.documents(org_id,id,kind,data) SELECT $1,gen_random_uuid()::text,'event',jsonb_build_object('brandId',$2::text,'note',repeat('filler ',700)) FROM generate_series(1,5000)", org.id, brandId);
  const began = Date.now();
  assert.equal((await remove('episode', [...bulk.episodes, ...bulk2.episodes])).deleted, 200);
  const elapsed = Date.now() - began;
  assert.ok(elapsed < 8000, elapsed + ' ms');
  console.log('200 records among 5,000 others deleted in ' + elapsed + ' ms');

  await dashboard({ origin, brandId, call, web, dump, image });
  server.close();
  await db.$disconnect();
}

// The served page with its real scripts and requests.
async function dashboard({ origin, brandId, call, dump, image }) {
  const { JSDOM, VirtualConsole } = dep('jsdom');
  const row = await call('brandSeriesSave', { brandId, name: 'Screen', episodes: ['One', 'Two', 'Three', 'Four'].map((title) => ({ title })) });
  await call('brandEditorialReview', { brandId, kind: 'episode', items: refsOf([row.episodes[1]]), approved: true });
  const material = await image('Old banner');
  const problems = [], virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => /CSS stylesheet/.test(error.message) || problems.push(error.message));
  const { window } = await JSDOM.fromURL(origin + '/hub/#' + brandId + '/contents/series/' + row.id, {
    runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole,
    beforeParse(view) {
      view.fetch = (route, options = {}) => fetch(new URL(route, origin), { ...options, headers: { ...options.headers, origin: process.env.FRONTEND_URL } });
      Object.assign(view.HTMLDialogElement.prototype, {
        showModal() { this.open = true; }, close() { this.open = false; this.dispatchEvent(new view.Event('close')); },
      });
      view.HTMLElement.prototype.scrollIntoView = () => {};
      view.scrollTo = () => {};
      view.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
    },
  });
  const $ = (selector) => window.document.querySelector(selector);
  const button = (text, root = window.document) => [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === text && !b.hidden);
  const until = async (check, label) => {
    for (let i = 0; i < 200; i++) {
      const value = check();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error(`Dashboard: ${label} · ${problems.join(' | ')} · ${$('#toast')?.textContent} · ${$('#app')?.textContent.slice(0, 400)}`);
  };
  const dialog = (text) => until(() => $('#dialog').open && $('#dialog').textContent.includes(text) && $('#dialog'), text);
  const submit = () => $('#delete-records').dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  // Rows lead with the title and link to the episode ID. The stable number is in the episode's references.
  const path = (episode) => '#' + brandId + '/contents/episode/' + episode.id;
  const lines = () => [...window.document.querySelectorAll('.plan-list .plan-line > .plan-grow')].map((a) => [a.querySelector('span').firstChild.data.trim(), a.getAttribute('href')]);
  const listed = (...indexes) => indexes.map((i) => [row.episodes[i].data.title, path(row.episodes[i]) + '/idea']);
  const references = () => $('.plan-head details')?.textContent || '';
  const numbered = (number, id, version) => `Numero stabile nella rubrica · ${number}ID · ${id}Revisione · v${version}`;

  await until(() => lines().length === 4, 'series');
  assert.deepEqual(lines(), listed(0, 1, 2, 3));
  assert.ok($('[data-plan-delete]').hidden, 'nothing is selected by default');
  assert.ok(!button('Elimina rubrica'));
  for (const id of [row.episodes[0].id, row.episodes[2].id]) $(`[data-plan-check][value="${id}"]`).click();
  const before = await dump();
  (await until(() => button('Elimina 2 bozze'), 'bulk button')).click();
  assert.match((await dialog('Elimina 2 episodi')).textContent, /One · v1.*Three · v1/s);
  assert.deepEqual(await dump(), before);
  submit();
  await until(() => lines().length === 2, 'rows after the bulk deletion');
  assert.deepEqual(lines(), listed(1, 3));

  // A stale page: the server answers with the reason and offers no button.
  // Hash navigation keeps the loaded model, so the page still holds v1.
  await call('brandEpisodeSave', { brandId, seriesId: row.id, ...refsOf([row.episodes[3]])[0], title: 'Four, edited' });
  window.location.hash = path(row.episodes[3]);
  const remove = await until(() => button('Elimina episodio'), 'episode button');
  assert.equal($('.plan-head h2').textContent, 'Four');
  assert.ok(references().includes(numbered(4, row.episodes[3].id, 1)), references());
  remove.click();
  assert.match((await dialog('Eliminazione non disponibile')).textContent, /versione cambiata/);
  assert.ok(!$('#dialog [type=submit]'));
  window.location.hash = path(row.episodes[1]);
  await until(() => references().includes(numbered(2, row.episodes[1].id, 2)), 'approved episode');
  assert.equal($('.plan-head h2').textContent, 'Two');
  assert.ok(!button('Elimina episodio'));

  window.location.hash = '#' + brandId + '/assets';
  (await until(() => $(`[data-delete="${material.id}"]`), 'asset button')).click();
  await dialog('Old banner');
  submit();
  await until(() => $('#view') && !$(`[data-delete="${material.id}"]`), 'asset removed');
  assert.doesNotMatch(window.document.body.innerHTML, /undefined|\[object Object\]|NaN/);
  assert.deepEqual(problems, []);
  window.close();
  console.log('Dashboard selection, preview, stale page and private images passed');
}
const refsOf = (rows) => rows.map(({ id, version }) => ({ id, version }));

test().then(() => process.exit(0), (error) => { console.error(error); process.exit(1); });
