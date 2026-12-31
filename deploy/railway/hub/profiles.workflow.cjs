// The complete path of a new brand, run by profiles.integration.cjs. Every step
// goes first through the packaged CLI, then through plain MCP requests.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const dep = require('node:module').createRequire('/app/package.json');
const { createProfiles } = require('./profiles.cjs');
const { createStore } = require('./store.cjs');

// A 3:1 picture whose title and subtitle end 50 px from the right edge.
const words = { x: 590, y: 150, w: 862, h: 180 };
const coverSource = (sharp) => sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="500"><rect width="1500" height="500" fill="#1f3a5f"/><circle cx="420" cy="80" r="190" fill="#2c4d78"/><text x="1450" y="230" text-anchor="end" font-family="Sora" font-weight="700" font-size="72" fill="#ffffff">Sentieri senza fretta</text><text x="1450" y="308" text-anchor="end" font-family="Manrope" font-weight="600" font-size="42" fill="#f2c14e">Percorsi a piedi vicino a te</text></svg>')).png().toBuffer();
const list = (value) => value?.join(',');
const areas = (regions) => regions?.map(({ x, y, w, h }) => [x, y, w, h].join(',')).join(';');
// What rules 2026-12-21.2 left after Meta refused a write: a failed write record with
// code 283 and no named permission, an expired plan, and no refusal document.
async function legacyRefusal(db, org, { brandId, channelId, externalId, field, at }) {
  const planId = randomUUID(), itemId = randomUUID(), writeId = 'profile-write:' + randomUUID().replace(/-/g, '');
  const insert = (id, kind, data) => db.$executeRawUnsafe('INSERT INTO brand_hub.documents(org_id,id,kind,data) VALUES($1,$2,$3,$4::jsonb)', org.id, id, kind, JSON.stringify(data));
  const after = { origin: 'kit', artworkId: randomUUID(), name: field + '.png', sha256: '0'.repeat(64), mime: 'image/png', folder: 'artwork' };
  await insert(planId, 'profile-plan', {
    brandId, key: randomUUID(), ruleVersion: '2026-12-21.2', sourceVersion: 1, restoreWriteId: null, createdAt: at, createdBy: 'legacy', expiresAt: at, reviewedAt: at,
    items: [{ id: itemId, channelId, externalId, platform: 'facebook', account: 'Trail Notes', handle: 'trailnotes', url: null, field, label: field, status: 'different', method: 'api', methodReason: null,
      before: { state: 'read', value: null, readAt: at }, after, checks: [], blocked: false, snapshot: 'legacy', ruleVersion: '2026-12-21.2', sourceVersion: 1, digest: writeId.slice(14), approval: { digest: writeId.slice(14), at, by: 'legacy' } }],
    unchanged: [], notes: [], skipped: [],
  });
  await insert(writeId, 'profile-write', {
    brandId, planId, itemId, channelId, field, status: 'failed', startedAt: at, attempts: 1, after, sent: false, finishedAt: at,
    error: { code: 'permission_required', message: 'Il collegamento non include il permesso necessario.', providerCode: '283' },
  });
  return writeId;
}
// No refusal document at all, as on an installation that predates them.
const forgetRefusals = (db, org, channelId) => db.$executeRawUnsafe('DELETE FROM brand_hub.documents WHERE org_id=$1 AND id=$2', org.id, 'profile-denial:' + channelId);
const flags = (options) => Object.entries(options).flatMap(([key, value]) => value === undefined || value === false ? [] : value === true ? ['--' + key] : ['--' + key, String(value)]);

async function workflow({ net, db, org, ids, rival, origin, key, outsider, run, cli, upload, sharp, mark, outputs }) {
  const five = ['facebook', 'instagram', 'x', 'tiktok', 'youtube'];
  const failed = (text) => Object.assign(Error(text), { text });
  async function rpc(token, name, args) {
    const response = await fetch(origin + '/mcp', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    });
    const raw = await response.text();
    outputs.push(raw);
    const { result, error } = JSON.parse(raw.match(/^data: *(.*)$/m)?.[1] || raw);
    if (error || result.isError) throw failed(error?.message || result.content[0].text);
    return JSON.parse(result.content[0].text).output;
  }
  const command = async (brandId, args, input = '') => {
    const { code, stdout, stderr } = await run(key, input, ['profiles', ...args, '--brand', brandId]);
    if (code === 1) throw failed(stderr);
    return JSON.parse(stdout);
  };
  const refs = (plan, wanted) => plan.items.filter((i) => wanted.includes(i.id)).map(({ id, digest }) => ({ id, digest }));
  const transports = {
    cli: (b) => ({
      prepare: (o = {}) => command(b, ['prepare', ...flags({ cover: o.coverAssetId, fit: o.coverFit, regions: areas(o.coverRegions), avatar: o.avatarAssetId, 'address-in-bio': o.addressInBio, channels: list(o.channelIds) })]),
      permissions: () => command(b, ['permissions']),
      inspect: (live = true) => command(b, ['inspect', ...flags({ cached: !live })]),
      select: (o) => command(b, ['select', ...(o.assetId ? [o.assetId] : []), ...flags({ version: o.artworkId, slot: o.slot, channels: list(o.channelIds), fit: o.fit, regions: areas(o.regions) })]),
      versions: (slot) => command(b, ['versions', ...flags({ slot })]),
      save: (o) => command(b, ['save', '--file', '-'], JSON.stringify(o)),
      plan: (o = {}) => command(b, ['plan', ...flags({ channels: list(o.channelIds), fields: list(o.fields), restore: o.restoreWriteId })]),
      get: (id) => command(b, ['plans', id]),
      review: (plan, items) => command(b, ['review', plan.id, '--approve', items.join(), '--confirm']),
      apply: (plan, items, dryRun) => command(b, ['apply', plan.id, '--items', items.join(), dryRun ? '--dry-run' : '--confirm']),
      kit: (plan, all) => command(b, ['kit', plan.id, ...flags({ all })]),
      evidence: (plan, item, note) => command(b, ['evidence', plan.id, '--item', item.id, '--observed', new Date().toISOString(), '--note', note, '--confirm']),
    }),
    mcp: (brandId) => {
      const call = (name, args = {}) => rpc(key, name, { brandId, ...args });
      return {
        prepare: (o) => call('brandProfilePrepare', o),
        permissions: () => call('brandProfilePermissions'),
        inspect: (live = true) => call('brandProfileInspect', { live }),
        select: (o) => call('brandProfileArtworkSelect', o),
        versions: (slot) => call('brandProfileArtworkHistory', { slot }),
        save: (o) => call('brandProfileSave', o),
        plan: (o) => call('brandProfilePlan', o),
        get: (planId) => call('brandProfilePlanGet', { planId }),
        review: async (plan, items) => call('brandProfileReview', { planId: plan.id, version: plan.version, items: refs(plan, items), approved: true, confirm: true }),
        apply: (plan, items, dryRun) => call('brandProfileApply', { planId: plan.id, items: refs(plan, items), ...(dryRun ? { dryRun } : { confirm: true }) }),
        kit: (plan, all) => call('brandProfileKit', { planId: plan.id, ...(all ? { all } : {}) }),
        evidence: (plan, item, note) => call('brandProfileEvidence', { planId: plan.id, itemId: item.id, digest: item.digest, observedAt: new Date().toISOString(), note, confirm: true }),
      };
    },
  };
  const save = async (name, data) => {
    if (process.env.PROFILE_OUTPUT) await fs.writeFile(path.join(process.env.PROFILE_OUTPUT, name), Buffer.isBuffer(data) || typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n');
  };
  const picture = async (brandId, ref, name) => {
    const response = await fetch(`${origin}/brand-api/v1/brands/${brandId}/profile-files/${ref}/${name}`, { headers: { authorization: 'Bearer ' + key } });
    assert.equal(response.status, 200);
    return Buffer.from(await response.arrayBuffer());
  };
  const cover = await coverSource(sharp), logo = await mark(1024), summaries = {};
  const spent = net.xRequests;
  const home = (await cli('channels', 'list')).find((c) => c.id === ids.facebook).brandId;
  let owner = home;

  for (const [transport, connect] of Object.entries(transports)) {
    // Every account starts with somebody else's public profile.
    Object.assign(net.fb, { name: 'Trail Notes', about: 'Vecchio testo', description: undefined, website: 'https://old.example.org, https://shop.example.org', cover: 'fb-cover', picture: 'fb-avatar', fail: {}, refused: 0 });
    Object.assign(net.ig, { biography: 'Sentieri facili.', website: 'http://trail.example.org/', profile_picture_url: 'https://img.example.net/ig-avatar' });
    Object.assign(net.yt, { revoked: false, avatar: 'yt-avatar', settings: { channel: { description: 'Descrizione precedente', keywords: 'sentieri', defaultLanguage: 'it' } } });
    Object.assign(net, { upgrade: true, plainRequests: [] });
    delete process.env.META_PROFILE_WRITES;
    const { id } = await cli('brands', 'create', 'Fresh ' + transport, '--tagline', 'Sentieri senza fretta', '--description', 'Percorsi a piedi vicino a te. Mappe semplici per camminare con calma.', '--website', 'https://trail.example.org', '--color', '#1f3a5f', '--accent', '#f2c14e');
    for (const name of five) await cli('channels', 'assign', ids[name], '--from', owner, '--brand', id);
    owner = id;
    const steps = connect(id);
    const find = (plan, platform, field) => plan.items.find((i) => i.platform === platform && i.field === field);
    const seen = (report, platform, field) => report.accounts.find((a) => a.platform === platform).fields.find((f) => f.field === field);
    const settle = async (data) => steps.save({ version: (await steps.inspect(false)).kitVersion, ...data });
    const writes = net.writes.length;

    // Without a logo the problems are listed and the rest of the review is still there.
    const early = await steps.prepare({});
    assert.equal(early.setup.problems.filter((p) => p.code === 'logo_missing').length, 5);
    assert.ok(find(early.review, 'instagram', 'bio'));
    const { version } = await cli('brands', 'get', id);
    await cli('call', 'brandUpdate', JSON.stringify({ brandId: id, version, changes: { logoId: await upload('logo.png', logo, id) } }));
    const asset = await upload('cover.png', cover, id);

    // The reported defect: X shows a centered 2.5:1 area and cuts the right side.
    const cut = await steps.select({ assetId: asset, slot: 'cover', channelIds: [ids.x], fit: 'cover', regions: [words] });
    const [wrong] = cut.accounts;
    assert.deepEqual([wrong.passed, wrong.selected], [false, false]);
    const [issue] = wrong.violations;
    assert.deepEqual([issue.code, issue.view, issue.cut], ['outside_safe_area', 'desktop', { right: 107 }]);
    const guessed = (await steps.select({ assetId: asset, slot: 'cover', channelIds: [ids.x], fit: 'cover' })).accounts[0];
    assert.equal(guessed.transform.bounds, 'estimated');
    assert.ok(guessed.warnings.some((w) => w.code === 'possible_outside_safe_area' && w.view === 'desktop'), 'An imported picture gets a warning, not a false certainty');
    const right = await steps.select({ assetId: asset, slot: 'cover', regions: [words] });
    assert.deepEqual(right.accounts.map((a) => [a.platform, a.passed, a.selected]).sort(), [['facebook', true, true], ['x', true, true], ['youtube', false, false]]);
    assert.equal(right.accounts.find((a) => a.platform === 'youtube').violations[0].code, 'source_too_small');
    assert.deepEqual(right.skipped.filter((s) => s.code === 'slot_not_applicable').map((s) => s.platform).sort(), ['instagram', 'tiktok']);
    const fixed = right.accounts.find((a) => a.platform === 'x');
    await save('x-desktop-before.png', await picture(id, wrong.artworkId, 'proof-desktop.png'));
    await save('x-desktop-after.png', await picture(id, fixed.artworkId, 'proof-desktop.png'));
    await save('x-mobile-after.png', await picture(id, fixed.artworkId, 'proof-mobile.png'));
    assert.deepEqual((await sharp(await picture(id, fixed.artworkId, 'cover.png')).metadata()).width, 1500);
    // The file in the library is still the uploaded picture.
    const [before, after] = await Promise.all([cover, (await db.$queryRawUnsafe('SELECT id FROM brand_hub.documents WHERE org_id=$1 AND id=$2', org.id, asset)).map((r) => fs.readFile('/uploads/.brand-hub/' + r.id + '.png'))[0]].map(async (data) => sharp(await data).removeAlpha().raw().toBuffer()));
    assert.ok(before.equals(after), 'The original is never rewritten');

    // Another brand cannot use the image, the version or the accounts.
    await assert.rejects(rpc(outsider, 'brandProfileArtworkSelect', { brandId: rival.id, assetId: asset, slot: 'avatar' }), /404/);
    await assert.rejects(rpc(outsider, 'brandProfileArtworkSelect', { brandId: rival.id, artworkId: fixed.artworkId }), /404/);
    await assert.rejects(rpc(outsider, 'brandProfileArtworkSelect', { brandId: id, assetId: asset, slot: 'avatar' }), /403/);
    await assert.rejects(steps.select({ slot: 'cover' }), /400 choose_one_source/);

    // One call builds the review for the five accounts.
    const options = { coverAssetId: asset, coverRegions: [words], addressInBio: true, channelIds: five.map((name) => ids[name]) };
    const ready = await steps.prepare(options);
    const plan = ready.review;
    await save(`prepare-${transport}.json`, ready);
    assert.equal(plan.summary.accounts, 5);
    assert.deepEqual([...new Set(plan.items.map((i) => i.platform))].sort(), [...five].sort());
    assert.deepEqual(ready.setup.problems.map((p) => [p.platform, p.field, p.code]), [['youtube', 'cover', 'source_too_small']]);
    assert.equal(net.writes.length, writes, 'Preparing never writes to a profile');
    const bio = find(plan, 'instagram', 'bio');
    assert.equal(bio.before.value, 'Sentieri facili.');
    assert.ok(bio.after.value.startsWith('Sentieri senza fretta'));
    assert.equal(find(plan, 'x', 'bio').before.state, 'skipped');
    const plans = (await steps.versions()).versions.length;
    assert.equal((await steps.prepare({ ...options, channelIds: [ids.x, ids.facebook] })).setup.artwork.length, 0);
    assert.equal((await steps.versions()).versions.length, plans, 'Repeating the call adds no version');

    // Links: http that moves to https is the same address, and the bio is not a link.
    let report = await steps.inspect();
    assert.equal(seen(report, 'instagram', 'website').status, 'matching');
    assert.equal(seen(report, 'instagram', 'website').link.redirect.ok, true);
    assert.deepEqual([...new Set(net.plainRequests)], ['/'], 'Only the host of the brand is contacted');
    const tiktok = report.accounts.find((a) => a.platform === 'tiktok');
    assert.equal(tiktok.links.bio.clickable, false);
    assert.equal(find(plan, 'tiktok', 'bio').after.value.split('\n').at(-1), 'trail.example.org');
    net.ig.biography = 'Vai su trail.example.org.';
    const shown = (await steps.inspect()).accounts.find((a) => a.platform === 'instagram').links;
    assert.deepEqual([shown.bio.shown, shown.bio.countsAsWebsite], [true, false]);
    assert.equal(tiktok.links.bio.countsAsWebsite, false);
    net.upgrade = false;
    await db.$executeRawUnsafe("UPDATE brand_hub.documents SET data=data#-'{fields,website,redirect}' WHERE org_id=$1 AND id=$2", org.id, 'profile-snapshot:' + ids.instagram);
    assert.equal(seen(await steps.inspect(false), 'instagram', 'website').status, 'needs_review', 'A cached report asks nothing and claims nothing');
    const kept = seen(await steps.inspect(), 'instagram', 'website');
    assert.deepEqual([kept.status, kept.link.redirect.code], ['different', 'no_https_redirect']);
    net.upgrade = true;

    // Coverage: every applicable field has exactly one answer.
    for (const part of [report.coverage, report.coverage.all, ...report.accounts.map((a) => a.coverage)])
      assert.equal(part.applicable, part.apiVerified + part.manualEvidence + part.presentUnverified + part.unreadable + part.missing + part.different);
    assert.equal(report.accounts.find((a) => a.platform === 'x').coverage.unreadable, 7, 'Unread fields stay in the denominator');
    assert.deepEqual(tiktok.coverage.notApplicable.map((f) => f.field), ['cover']);
    await save(`coverage-${transport}.json`, { coverage: report.coverage, accounts: report.accounts.map(({ platform, coverage, links }) => ({ platform, coverage, links })) });

    // Permissions, field by field.
    const access = async (platform, field) => (await steps.permissions()).accounts.find((a) => a.platform === platform).fields.find((f) => f.field === field);
    const rights = await steps.permissions();
    const cause = (platform, field, side) => rights.accounts.find((a) => a.platform === platform).fields.find((f) => f.field === field)[side].cause;
    assert.deepEqual([
      cause('facebook', 'avatar', 'write'), cause('facebook', 'bio', 'write'), cause('instagram', 'bio', 'write'), cause('tiktok', 'bio', 'read'),
      cause('x', 'bio', 'read'), cause('youtube', 'description', 'write'), cause('youtube', 'website', 'read'),
    ], ['available', 'unknown', 'unsupported', 'not_requested', 'paid_consent', 'available', 'unsupported']);
    assert.equal(rights.accounts.flatMap((a) => a.fields).filter((f) => [f.read, f.write].some((s) => s.cause === 'app_review')).length, 0, 'No provider asked for a review');
    for (const account of rights.accounts) {
      assert.ok(account.cost.source.startsWith('https://'));
      for (const f of account.fields) assert.ok(f.sources.length && f.manual?.steps.length, account.platform + ' ' + f.field);
    }

    // Campaign values are added per account and never replace the ones in use.
    await settle({ attribution: { utm_source: '{platform}', utm_medium: 'social' } });
    await settle({ channelId: ids.youtube, attribution: { utm_medium: 'video' } });
    net.ig.website = 'https://trail.example.org/?utm_source=newsletter';
    const tagged = await steps.plan({ fields: ['website'] });
    assert.equal(find(tagged, 'instagram', 'website').after.value, 'https://trail.example.org?utm_source=newsletter&utm_medium=social');
    assert.equal(find(tagged, 'youtube', 'website').after.value, 'https://trail.example.org?utm_source=youtube&utm_medium=video');
    assert.equal(find(tagged, 'facebook', 'website').after.value, 'https://trail.example.org?utm_source=facebook&utm_medium=social, https://shop.example.org', 'Other links stay in the field');
    // A person applied the merged address: the step is no longer outstanding.
    const outstanding = async () => (await steps.kit(tagged)).accounts.flatMap((a) => a.items).filter((i) => i.field === 'website').length;
    const waiting = await outstanding();
    net.ig.website = find(tagged, 'instagram', 'website').after.value;
    await steps.inspect();
    assert.equal(await outstanding(), waiting - 1);
    net.ig.website += '&utm_id=7';
    assert.equal(seen(await steps.inspect(), 'instagram', 'website').status, 'matching');

    // Meta refuses one approved field although the granted permissions look right.
    process.env.META_PROFILE_WRITES = 'true';
    const review = await steps.plan({ channelIds: [ids.facebook, ids.youtube] });
    const chosen = [find(review, 'facebook', 'avatar'), find(review, 'facebook', 'bio'), find(review, 'youtube', 'description')];
    const skipped = find(review, 'facebook', 'cover');
    assert.ok(chosen.every((i) => i.method === 'api'));
    const approved = await steps.review(review, chosen.map((i) => i.id));
    assert.deepEqual(approved.items.filter((i) => i.approval).map((i) => i.id).sort(), chosen.map((i) => i.id).sort());
    const rehearsal = await steps.apply(review, [...chosen, skipped].map((i) => i.id), true);
    await save(`dry-run-${transport}.json`, rehearsal);
    assert.deepEqual([rehearsal.dryRun, rehearsal.wouldApply, rehearsal.results.find((r) => r.field === 'cover').error.code], [true, 3, 'approval_missing']);
    assert.equal(net.writes.length, writes, 'A dry run writes nothing');
    assert.equal((await steps.get(review.id)).writes.length, 0);
    await assert.rejects(rpc(key, 'brandProfileApply', { brandId: id, planId: review.id, items: refs(review, [chosen[0].id]) }), /400 confirmation_missing/);
    // The reported failure: Meta refuses the picture and the short text. One answer
    // has only a code, the other names a permission that Brand Folio never asks for.
    const named = { code: 283, message: '(#283) Requires pages_manage_metadata permission to manage the object. fb-secret' };
    const [avatar, about, channelText] = chosen, all = chosen.map((i) => i.id);
    const requests = () => [net.writes.length, net.fb.refused, net.fb.photos];
    // The kit, the review and the audit must describe the same profile.
    const account = async (outcomes) => {
      const [open, full, audit, stored] = [await steps.kit(review), await steps.kit(review, true), await steps.inspect(false), await steps.get(review.id)];
      const items = full.accounts.flatMap((a) => a.items), listed = open.accounts.flatMap((a) => a.items);
      assert.deepEqual(items.map((i) => i.itemId).sort(), review.items.map((i) => i.id).sort());
      assert.equal(Object.values(open.remaining).reduce((n, v) => n + v), open.total);
      assert.equal(open.total, review.items.length);
      for (const [state, count] of Object.entries(open.remaining)) assert.equal(items.filter((i) => i.state === state).length, count, state);
      assert.deepEqual(listed.map((i) => i.itemId).sort(), items.filter((i) => i.state === 'manual').map((i) => i.itemId).sort());
      assert.deepEqual(open.blocked.map((i) => i.itemId).sort(), items.filter((i) => i.state === 'blocked').map((i) => i.itemId).sort());
      for (const { reasons } of open.blocked) assert.equal(new Set(reasons.map((r) => r.code)).size, reasons.length, 'Each reason is stated once');
      for (const i of review.items) {
        const { readiness, fields } = audit.accounts.find((a) => a.channelId === i.channelId);
        if (!fields.find((f) => f.field === i.field).required) continue;
        const settled = ![...readiness.gaps, ...readiness.unknown].includes(i.field);
        assert.equal(['done', 'excepted'].includes(items.find((x) => x.itemId === i.id).state), settled, i.platform + ' ' + i.field);
      }
      for (const [item, state] of outcomes) assert.equal(items.find((i) => i.itemId === item.id).state, state, item.field);
      return { open, listed, audit, stored };
    };
    net.fb.fail = { upload: { code: 283, message: '(#283) The request was refused. fb-secret' }, about: named };
    const partial = await steps.apply(review, all);
    await save(`partial-${transport}.json`, partial);
    const result = (answer, item) => answer.results.find((r) => r.itemId === item.id);
    assert.deepEqual([partial.status, partial.verified, partial.total], ['partial', 1, 3]);
    for (const item of [avatar, about]) assert.deepEqual([result(partial, item).outcome, result(partial, item).error.providerCode, result(partial, item).fallback, result(partial, item).attempts], ['failed', '283', 'manual', 1]);
    assert.deepEqual([result(partial, avatar).error.required, result(partial, about).error.required], [undefined, ['pages_manage_metadata']]);
    const brief = ({ write }) => [write.cause, write.action, write.appReview, write.missing?.map((m) => [m.name, m.granted, m.requested, m.source]).join()];
    const generic = await access('facebook', 'avatar'), verdict = await access('facebook', 'bio');
    await save(`permission-283-${transport}.json`, { avatar: generic, bio: verdict });
    assert.deepEqual(brief(generic), ['unknown', 'check_app_access', 'not_established', undefined]);
    assert.deepEqual(brief(verdict), ['not_requested', 'check_app_access', 'not_established', 'pages_manage_metadata,false,false,provider']);
    assert.deepEqual([verdict.write.nominal.method, verdict.write.runtime.providerCode], ['api', '283']);
    assert.deepEqual([verdict.write.refusal.status, verdict.write.refusal.source, verdict.write.refusal.connection, verdict.write.refusal.uncertainty, verdict.write.refusal.profile], ['active', 'write', 'recorded', undefined, { status: 'different', provesWriteAccess: false }]);
    assert.equal(find(await steps.plan({ channelIds: [ids.facebook], fields: ['bio'] }), 'facebook', 'bio').methodReason, 'permission_denied');

    let books = await account([[avatar, 'manual'], [about, 'manual'], [channelText, 'done']]);
    await save(`kit-${transport}.json`, books.open);
    for (const item of [avatar, about]) {
      const [entry, ...more] = books.listed.filter((i) => i.itemId === item.id);
      assert.deepEqual([more.length, entry.method, entry.methodReason, entry.refusal.providerCode, entry.refusal.next.code, entry.manual.steps.length > 0], [0, 'manual', 'permission_denied', '283', 'check_app_access', true]);
    }
    const short = books.listed.find((i) => i.itemId === about.id);
    assert.equal(short.rollback.copy, 'Vecchio testo');
    assert.match(short.manual.steps.join(' '), /About.*Intro.*Edit bio.*testo attuale.*Informazioni aggiuntive sono un campo separato/);
    assert.doesNotMatch(JSON.stringify(books.open), /\d+\s*caratteri/);
    assert.equal(short.manual.currentText, 'Vecchio testo');
    // The checklist for the owner carries the same path and the same cue.
    const folder = await fs.mkdtemp('/tmp/kit-');
    const { steps: checklist } = await command(id, ['kit', review.id, '--output', folder]);
    const page = await fs.readFile(checklist, 'utf8'), section = page.slice(page.indexOf('### Bio'), page.indexOf('\n## ', page.indexOf('### Bio')));
    assert.match(section, /Testo attuale:\n> Vecchio testo\n[^]*About[^]*Intro[^]*Edit bio[^]*Nuovo testo:\n> Sentieri senza fretta/);
    assert.doesNotMatch(page, /\d+\s*caratteri/);
    await save(`steps-${transport}.md`, page);
    assert.deepEqual(['avatar', 'bio'].map((key) => seen(books.audit, 'facebook', key).status), ['different', 'different'], 'A refusal is not progress');

    // Repeating the call sends nothing: neither refused nor verified fields.
    const quiet = requests();
    const again = await steps.apply(review, all, false);
    assert.deepEqual(chosen.map((i) => [result(again, i).outcome, result(again, i).attempts, result(again, i).error?.code]), [['failed', 1, 'permission_denied'], ['failed', 1, 'permission_denied'], ['verified', 1, undefined]]);
    assert.deepEqual((await steps.apply(review, all, true)).results.map((r) => r.outcome), ['manual_required', 'manual_required', 'already_applied']);
    assert.deepEqual(requests(), quiet, 'No silent retry');
    await save(`repeat-${transport}.json`, { afterFirstApply: quiet[1], afterRepeatedApply: net.fb.refused });
    await account([[avatar, 'manual'], [about, 'manual'], [channelText, 'done']]);

    // An explicit retry is sent once and stays visible as a second attempt.
    const retried = await rpc(key, 'brandProfileApply', { brandId: id, planId: review.id, items: refs(review, [about.id]), retry: true, confirm: true });
    assert.deepEqual([retried.results[0].outcome, retried.results[0].attempts, net.fb.refused], ['failed', 2, quiet[1] + 1]);

    // The same picture refused at the second step, this time with a named permission.
    await settle({ channelId: ids.facebook, retryWrites: ['avatar'] });
    await account([[avatar, 'api'], [about, 'manual'], [channelText, 'done']]);
    net.fb.fail = { photo: named, about: named };
    assert.deepEqual(result(await steps.apply(review, [avatar.id]), avatar).error.required, ['pages_manage_metadata']);
    assert.deepEqual(brief(await access('facebook', 'avatar')), brief(verdict));
    await save(`permission-283-avatar-named-${transport}.json`, await access('facebook', 'avatar'));
    // A statement by Meta is the only thing that turns into a request for review.
    await settle({ channelId: ids.facebook, retryWrites: ['avatar'] });
    net.fb.fail.photo = { code: 10, message: '(#10) Your use of this endpoint must be reviewed and approved by Facebook. fb-secret' };
    await steps.apply(review, [avatar.id]);
    assert.deepEqual(brief(await access('facebook', 'avatar')).slice(0, 3), ['app_review', 'request_review', 'required']);

    // A changed text invalidates the approval of the refused field too.
    const wanted = about.after.value;
    await settle({ channelId: ids.facebook, fields: { bio: 'Un altro testo.' } });
    await assert.rejects(steps.apply(review, [about.id]), /409 stale_approval/);
    await account([[about, 'blocked'], [channelText, 'done']]);
    await settle({ channelId: ids.facebook, fields: { bio: wanted }, exceptions: { bio: 'Testo deciso con la redazione' } });
    await account([[about, 'excepted']]);
    await settle({ channelId: ids.facebook, exceptions: { bio: null } });

    // Once its cause is fixed, the approved picture goes through and leaves the kit.
    await settle({ channelId: ids.facebook, retryWrites: ['avatar'] });
    net.fb.fail = { about: named };
    assert.equal((await steps.apply(review, [avatar.id])).status, 'complete');
    books = await account([[avatar, 'done'], [about, 'manual'], [channelText, 'done']]);
    assert.ok(!books.listed.some((i) => [avatar.id, channelText.id].includes(i.itemId)));
    // A renewed connection or an explicit retry clears the refusal.
    const connection = { where: { id: ids.facebook } };
    await db.integration.update({ ...connection, data: { refreshToken: 'fb-secret-renewed' } });
    const renewed = await access('facebook', 'bio');
    assert.deepEqual([renewed.write.cause, renewed.write.refusal.status, renewed.write.refusal.resolution.code], ['available', 'resolved', 'connection_renewed']);
    await db.integration.update({ ...connection, data: { refreshToken: 'fb-secret' } });
    assert.equal((await access('facebook', 'bio')).write.cause, 'not_requested');
    // The owner updates the short text by hand: the next reading settles it.
    net.fb.about = wanted;
    await steps.inspect();
    await account([[about, 'done']]);
    // Someone changes it later: an old success does not hide the difference.
    net.fb.picture = 'fb-avatar';
    await steps.inspect();
    books = await account([[avatar, 'blocked']]);
    assert.deepEqual(books.open.blocked.find((i) => i.itemId === avatar.id).reasons.map((r) => r.code), ['changed_after_write']);
    net.fb.about = 'Vecchio testo';
    await steps.inspect();
    await account([[about, 'manual']]);
    await settle({ channelId: ids.facebook, retryWrites: ['bio'] });
    const reset = await access('facebook', 'bio');
    assert.deepEqual([reset.write.cause, reset.write.refusal.status, reset.write.refusal.resolution.code], ['available', 'resolved', 'owner_reset']);
    net.fb.fail = {};
    // The owner can approve a longer text. The API does not get it and nothing cuts it.
    const longer = wanted + ' Itinerari per tutte le stagioni, con mappe da stampare.';
    assert.ok([...longer].length > 100);
    await settle({ channelId: ids.facebook, fields: { bio: longer } });
    const extended = await steps.plan({ channelIds: [ids.facebook], fields: ['bio'] }), text = extended.items[0];
    assert.deepEqual([text.method, text.methodReason, text.blocked, text.checks.map((c) => c.code)], ['manual', 'api_text_limit', false, ['text_too_long']]);
    await steps.review(extended, [text.id]);
    const sent = requests();
    assert.equal((await steps.apply(extended, [text.id])).results[0].outcome, 'manual_required');
    assert.deepEqual(requests(), sent);
    const guide = await steps.kit(extended);
    await save(`kit-long-bio-${transport}.json`, guide);
    assert.deepEqual([guide.remaining.manual, guide.accounts[0].items[0].copy, guide.accounts[0].items[0].manual.currentText], [1, longer, 'Vecchio testo']);
    await settle({ channelId: ids.facebook, fields: { bio: wanted } });

    // The reported upgrade. Rules 2026-12-21.2 recorded Meta's refusal of the picture only
    // in its write record. Later the owner set the same picture by hand in a browser.
    const avatarItem = find(review, 'facebook', 'avatar');
    net.images.set('manual-avatar', await picture(id, avatarItem.after.artworkId, avatarItem.after.name));
    net.fb.picture = 'manual-avatar';
    await forgetRefusals(db, org, ids.facebook);
    const older = await legacyRefusal(db, org, { brandId: id, channelId: ids.facebook, externalId: '9001', field: 'avatar', at: new Date(Date.now() - 3 * 86400000).toISOString() });
    const legacyWrite = await legacyRefusal(db, org, { brandId: id, channelId: ids.facebook, externalId: '9001', field: 'avatar', at: new Date().toISOString() });
    // Another account once used this channel record: its refusal is not this account's.
    await legacyRefusal(db, org, { brandId: id, channelId: ids.facebook, externalId: '7777', field: 'cover', at: new Date().toISOString() });
    const legacySent = requests();
    const upgraded = await access('facebook', 'avatar');
    await save(`legacy-283-permissions-${transport}.json`, upgraded);
    const status = ({ write }) => [write.cause, write.code, write.refusal?.status, write.refusal?.source, write.refusal?.resolution?.code];
    assert.deepEqual(status(upgraded), ['unknown', 'permission_denied', 'active', 'legacy_write', undefined], 'The legacy refusal overrides the nominal grant');
    assert.deepEqual([upgraded.write.nominal.method, upgraded.write.runtime.providerCode, upgraded.write.refusal.providerCode, upgraded.write.refusal.writeId], ['api', '283', '283', legacyWrite]);
    assert.deepEqual([upgraded.write.appReview, upgraded.write.action, upgraded.write.missing, upgraded.write.refusal.required], ['not_established', 'check_app_access', undefined, undefined], 'No permission is invented and no review is claimed');
    assert.deepEqual([upgraded.write.refusal.connection, upgraded.write.refusal.automaticRetry, typeof upgraded.write.refusal.uncertainty], ['assumed', false, 'string']);
    assert.deepEqual(upgraded.write.refusal.profile, { status: 'matching', provesWriteAccess: false }, 'A matching picture is not write access');
    assert.equal((await access('facebook', 'cover')).write.refusal, undefined, 'A refusal of another account stays out');
    const audit = await steps.inspect();
    assert.deepEqual([seen(audit, 'facebook', 'avatar').status, seen(audit, 'facebook', 'avatar').write.code], ['matching', 'permission_denied'], 'The profile is done, the write is still refused');
    assert.equal(seen(audit, 'youtube', 'description').write.method, 'api', 'Other accounts keep their access');
    // Unrelated changes leave the refusal in place: a text, an unrelated permission, another brand, a restart.
    await settle({ channelId: ids.facebook, fields: { name: 'Trail Notes' } });
    net.fb.scopes.push('read_insights');
    assert.deepEqual(status(await access('facebook', 'avatar')), status(upgraded));
    net.fb.scopes.pop();
    const { id: elsewhere } = await cli('brands', 'create', 'Legacy move ' + transport);
    await cli('channels', 'assign', ids.facebook, '--from', id, '--brand', elsewhere);
    const restarted = createProfiles({ db, store: createStore(db, sharp, '/uploads/.brand-hub'), dep, app: { get: () => ({}) }, base: '/app/apps/backend/dist' });
    const moved = (await restarted.permissions(org.id, { brandId: elsewhere })).accounts[0].fields.find((f) => f.field === 'avatar');
    assert.deepEqual(status(moved).slice(1, 4), ['permission_denied', 'active', 'legacy_write'], 'Another brand and a new process see the same refusal');
    await cli('channels', 'assign', ids.facebook, '--from', elsewhere, '--brand', id);
    await assert.rejects(rpc(outsider, 'brandProfilePermissions', { brandId: id, channelIds: [ids.facebook] }), /403/);
    // The same Page in another workspace inherits nothing.
    const stranger = await db.organization.create({ data: { name: 'Unrelated ' + transport } });
    const strangerChannel = (await db.integration.create({ data: { organizationId: stranger.id, name: 'Trail Notes', providerIdentifier: 'facebook', internalId: '9001', token: 'fb-secret', refreshToken: 'fb-secret', type: 'social' } })).id;
    const strangerStore = createStore(db, sharp, '/uploads/.brand-hub'), strangerBrand = await strangerStore.createBrand(stranger.id, { name: 'Unrelated' });
    await strangerStore.updateBrand(stranger.id, strangerBrand.id, strangerBrand.version, { channelIds: [strangerChannel] });
    const unrelated = (await restarted.permissions(stranger.id, { brandId: strangerBrand.id, live: false })).accounts[0].fields.find((f) => f.field === 'avatar');
    assert.equal(unrelated.write.refusal, undefined);
    // A difference on the profile again: the review, the dry run and the kit keep it manual.
    net.fb.picture = 'fb-avatar';
    const refusedAgain = await steps.plan({ channelIds: [ids.facebook], fields: ['avatar'] }), picked = refusedAgain.items[0];
    assert.deepEqual([picked.method, picked.methodReason, picked.checks.some((c) => c.code === 'permission_denied')], ['manual', 'permission_denied', true]);
    await steps.review(refusedAgain, [picked.id]);
    assert.equal((await steps.apply(refusedAgain, [picked.id], true)).results[0].outcome, 'manual_required');
    assert.equal((await steps.apply(refusedAgain, [picked.id])).results[0].outcome, 'manual_required');
    const legacyKit = (await steps.kit(refusedAgain)).accounts[0].items[0];
    assert.deepEqual([legacyKit.state, legacyKit.refusal.providerCode, legacyKit.refusal.source, legacyKit.refusal.automaticRetry], ['manual', '283', 'legacy_write', false]);
    assert.deepEqual(requests(), legacySent, 'Nothing is sent, and nothing is retried on its own');
    // Renewal ends it, the old connection brings it back, as for a current refusal.
    await db.integration.update({ ...connection, data: { refreshToken: 'fb-secret-renewed' } });
    assert.deepEqual(status(await access('facebook', 'avatar')), ['available', undefined, 'resolved', 'legacy_write', 'connection_renewed']);
    await db.integration.update({ ...connection, data: { refreshToken: 'fb-secret' } });
    assert.equal((await access('facebook', 'avatar')).write.refusal.status, 'active');
    // The owner clears it explicitly. Later reads and a new process do not bring it back.
    await settle({ channelId: ids.facebook, retryWrites: ['avatar'] });
    const cleared = await access('facebook', 'avatar');
    await save(`legacy-283-cleared-${transport}.json`, cleared);
    assert.deepEqual(status(cleared), ['available', undefined, 'resolved', 'legacy_write', 'owner_reset']);
    const reread = (await restarted.permissions(org.id, { brandId: id, live: false })).accounts.find((a) => a.platform === 'facebook').fields.find((f) => f.field === 'avatar');
    assert.deepEqual(status(reread), status(cleared));
    // Recovery: one approved write goes through and is verified.
    const recovery = await steps.plan({ channelIds: [ids.facebook], fields: ['avatar'] });
    assert.equal(recovery.items[0].method, 'api');
    await steps.review(recovery, [recovery.items[0].id]);
    assert.equal((await steps.apply(recovery, [recovery.items[0].id])).results[0].outcome, 'verified');
    assert.equal(requests()[0], legacySent[0] + 1, 'Exactly one write');
    assert.deepEqual(status(await access('facebook', 'avatar')), ['available', undefined, 'resolved', 'legacy_write', 'owner_reset']);
    // Each legacy record was read once: the older one was already followed by an accepted write.
    const [{ data: legacyRecord }] = await db.$queryRawUnsafe('SELECT data FROM brand_hub.documents WHERE org_id=$1 AND id=$2', org.id, 'profile-denial:' + ids.facebook);
    assert.ok([older, legacyWrite].every((w) => legacyRecord.considered.includes(w)));
    assert.equal(legacyRecord.fields.avatar, undefined);
    net.fb.picture = 'fb-avatar';

    // Dated evidence, and every way it stops counting.
    const links = await steps.plan({ channelIds: [ids.youtube], fields: ['website'] });
    await steps.evidence(links, find(links, 'youtube', 'website'), 'Aggiunto in Studio');
    const state = async () => { const f = seen(await steps.inspect(false), 'youtube', 'website'); return [f.verification, ...(f.evidence.invalid || []).map((i) => i.code)]; };
    assert.deepEqual(await state(), ['manual_evidence']);
    await settle({ channelId: ids.youtube, attribution: { utm_medium: 'channel' } });
    assert.deepEqual(await state(), ['present_unverified', 'target_changed']);
    await settle({ channelId: ids.youtube, attribution: { utm_medium: 'video' } });
    assert.deepEqual(await state(), ['manual_evidence']);
    await db.$executeRawUnsafe("UPDATE brand_hub.documents SET data=jsonb_set(data,ARRAY['channels',$3,'evidence','website','observedAt'],to_jsonb($4::text)) WHERE org_id=$1 AND id=$2", org.id, 'profile-kit:' + id, ids.youtube, new Date(Date.now() - 100 * 86400000).toISOString());
    assert.deepEqual(await state(), ['present_unverified', 'evidence_expired']);

    // Rollback of a published value.
    const [written] = (await steps.get(review.id)).writes.filter((w) => w.field === 'description');
    const back = await steps.plan({ channelIds: [ids.youtube], restoreWriteId: written.writeId });
    assert.equal(back.items[0].after.value, 'Descrizione precedente');
    await steps.review(back, [back.items[0].id]);
    assert.equal((await steps.apply(back, [back.items[0].id])).status, 'complete');
    assert.equal(net.yt.settings.channel.description, 'Descrizione precedente');

    // Choosing another version cancels the approval of the previous one.
    const first = (await steps.versions('cover')).versions.find((v) => v.platform === 'facebook' && v.selected);
    const pending = await steps.plan({ channelIds: [ids.facebook], fields: ['cover'] });
    const image = find(pending, 'facebook', 'cover');
    await steps.review(pending, [image.id]);
    const swap = await steps.select({ assetId: asset, slot: 'cover', channelIds: [ids.facebook], fit: 'contain' });
    assert.equal(swap.accounts[0].previousArtworkId, first.artworkId);
    await assert.rejects(steps.apply(pending, [image.id]), /409 stale_approval/);
    const restored = await steps.select({ artworkId: first.artworkId });
    assert.equal(restored.restored, true);
    const history = (await steps.versions('cover')).versions.filter((v) => v.platform === 'facebook');
    assert.deepEqual(history.map((v) => [v.version, v.selected]), [[3, false], [2, true], [1, false]]);
    assert.deepEqual(history.map((v) => v.template), ['custom', 'custom', 'brand']);
    assert.equal(history[0].sources.artwork.sha256, history[1].sources.artwork.sha256, 'Versions share one original');
    assert.equal((await steps.apply(pending, [image.id])).status, 'complete', 'The same version makes the approval valid again');

    // A dated screenshot confirms the same 2.5:1 area, until it gets old.
    const shot = await upload('screen.png', await sharp({ create: { width: 1000, height: 700, channels: 3, background: '#334455' } }).png().toBuffer(), id);
    const mask = await cli('profiles', 'calibrate', '--brand', id, '--channel', ids.x, '--view', 'desktop', '--screenshot', shot, '--observed', new Date().toISOString(), '--cover', '0,60,1000,400', '--avatar', '150,450,110');
    assert.deepEqual(mask.mask.crop, [125, 0, 1250, 500]);
    const measured = async () => (await steps.select({ assetId: asset, slot: 'cover', channelIds: [ids.x], regions: [words] })).accounts[0];
    let screen = await measured();
    assert.deepEqual([screen.passed, screen.masks.find((m) => m.view === 'desktop').kind], [true, 'calibrated']);
    await db.$executeRawUnsafe("UPDATE brand_hub.documents SET data=jsonb_set(data,ARRAY['channels',$3,'masks','desktop','observedAt'],to_jsonb($4::text)) WHERE org_id=$1 AND id=$2", org.id, 'profile-kit:' + id, ids.x, new Date(Date.now() - 130 * 86400000).toISOString());
    screen = await measured();
    assert.ok(screen.warnings.some((w) => w.code === 'mask_expired'));

    // An account that cannot show a link leaves the denominator, and says so.
    await settle({ channelId: ids.tiktok, linkAvailable: false });
    report = await steps.inspect(false);
    assert.equal(seen(report, 'tiktok', 'website').verification, 'not_applicable');
    assert.equal(report.accounts.find((a) => a.platform === 'tiktok').coverage.notApplicable.length, 2);
    assert.equal(net.xRequests, spent, 'The entire path leaves X untouched');
    summaries[transport] = report.accounts.map((a) => [a.platform, a.fields.map((f) => [f.field, f.status, f.verification])]).sort();
    console.log('Fresh brand workflow passed through ' + transport);
  }
  assert.deepEqual(summaries.cli, summaries.mcp, 'Both transports end in the same state');
  await dashboard({ origin, brandId: owner, net, save, db, org, ids });
  for (const name of five) await cli('channels', 'assign', ids[name], '--from', owner, '--brand', home);
}
// The served page, with its real scripts and requests, in a document without a browser.
async function dashboard({ origin, brandId, net, save, db, org, ids }) {
  const { JSDOM, VirtualConsole } = require('node:module').createRequire('/app/package.json')('jsdom');
  const problems = [], virtualConsole = new VirtualConsole();
  // jsdom cannot parse the newest CSS. Every script error still fails the test.
  virtualConsole.on('jsdomError', (error) => /CSS stylesheet/.test(error.message) || problems.push(error.message));
  // The account connected first comes first, wherever its row lies.
  await db.integration.update({ where: { id: ids.youtube }, data: { createdAt: new Date(0) } });
  const { window } = await JSDOM.fromURL(origin + '/hub/#' + brandId + '/profiles', {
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
  const until = async (test, label) => {
    for (let i = 0; i < 300; i++) {
      const value = test();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw Error(`Dashboard: ${label} · ${$('#toast')?.textContent} · ${problems.join(' | ')} · ${$('#view')?.textContent.slice(0, 300)}`);
  };
  const open = async (selector, text) => {
    (await until(() => $(selector), selector)).click();
    return until(() => $('#dialog').open && $('#dialog').textContent.includes(text) && $('#dialog'), text);
  };
  const submit = (selector) => $(selector).dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  const clean = () => assert.doesNotMatch(window.document.body.innerHTML, /undefined|\[object Object\]|NaN/);
  const writes = net.writes.length, spent = net.xRequests;
  await until(() => $('#prepare-profiles'), 'audit');
  // Library previews follow the kind the agent listings report.
  const card = (file) => window.fileCard({ id: 'm', status: 'ready', brandId, type: 'image', ...file });
  assert.match(card({ path: '/uploads/a.mp4', originalName: 'master.mp4' }), /<video [^>]*class="preview"/);
  assert.match(card({ path: '/uploads/a.png', originalName: 'cover.png' }), /<img [^>]*class="preview"/);
  const unknown = card({ path: '/uploads/a.png', originalName: 'clip.mp4' });
  assert.match(unknown, /Tipo di file da verificare/);
  assert.doesNotMatch(unknown, /class="preview"/);
  assert.match($('.heading p').textContent, /campi obbligatori: .*verificati dal social/);
  assert.match($('#view').textContent, /TikTok non usa una copertina/);
  clean();
  await save('dashboard-audit.html', window.document.documentElement.outerHTML);
  const { facebook } = ids;
  assert.deepEqual([...window.document.querySelectorAll('[id^="rights-"]')].map((e) => e.id.slice(7)), [ids.youtube, facebook, ids.instagram, ids.x, ids.tiktok]);
  await open('#rights-' + facebook, 'Solo a mano');
  await save('dashboard-permissions.html', window.document.documentElement.outerHTML);
  clean();
  // The upgraded installation: a refusal recorded by rules 2026-12-21.2 and the picture set by hand.
  await forgetRefusals(db, org, ids.facebook);
  await legacyRefusal(db, org, { brandId, channelId: ids.facebook, externalId: '9001', field: 'avatar', at: new Date().toISOString() });
  net.fb.picture = 'manual-avatar';
  $('#dialog').close();
  const legacy = await open('#rights-' + facebook, 'Rifiuto attivo dal');
  assert.match(legacy.textContent, /Rifiuto attivo dal .*errore 283.*versione precedente di Brand Folio.*Nessun nuovo tentativo automatico/s);
  assert.match(legacy.textContent, /Collegamento associato il .*Se l’account era già stato ricollegato prima/s);
  assert.match(legacy.textContent, /non dimostra che l’app possa modificarlo/);
  assert.doesNotMatch(legacy.textContent, /Revisione richiesta|Serve l’approvazione/);
  clean();
  await save('dashboard-permissions-legacy.html', window.document.documentElement.outerHTML);
  $('#allow-avatar').click();
  await until(() => /tentativo richiede comunque/.test($('#toast').textContent), 'legacy reset');
  const history = await open('#rights-' + facebook, 'non più attivo');
  assert.match(history.textContent, /nuovo tentativo consentito dal proprietario/);
  assert.equal(history.querySelector('#allow-avatar'), null);
  clean();
  await save('dashboard-permissions-legacy-cleared.html', window.document.documentElement.outerHTML);
  $('#dialog').close();
  $('#toast').textContent = '';
  net.fb.picture = 'fb-avatar';
  await open('#versions-' + facebook, 'In uso');
  clean();
  await open('#art-' + facebook, 'Origine');
  await open('#prepare-profiles', 'Prepara tutti i profili');
  submit('#prepare-form');
  await until(() => /Confronto/.test($('#view h1')?.textContent) && $('#review-form'), 'review');
  assert.equal(window.document.querySelectorAll('#review-form > section').length, 5, 'One review shows the five accounts');
  clean();
  await save('dashboard-review.html', window.document.documentElement.outerHTML);
  const change = (network, label) => [...window.document.querySelectorAll('.profile-change')].find((e) => e.closest('section').querySelector('h2').textContent.startsWith(network) && e.querySelector('strong').textContent === label);
  const box = change('YouTube', 'Descrizione').querySelector('[name=item]');
  box.checked = $('#review-confirm').checked = true;
  submit('#review-form');
  assert.match((await open('#rehearse-profile', 'Prova senza applicare')).textContent, /1 di 1 campi possono essere applicati/);
  clean();
  assert.deepEqual([net.writes.length, net.xRequests], [writes, spent]);
  // Meta refuses two approved fields: both stay in the list as manual, once.
  $('#dialog').close();
  net.fb.fail = { photo: 283, about: { code: 283, message: '(#283) Requires pages_manage_metadata permission to manage the object. fb-secret' } };
  for (const label of ['Immagine profilo', 'Bio']) change('Facebook', label).querySelector('[name=item]').checked = true;
  $('#review-confirm').checked = true;
  submit('#review-form');
  await until(() => /3 campi approvati/.test($('#view').textContent), 'approvals');
  $('#apply-confirm').checked = true;
  $('#apply-profile').click();
  await until(() => /Il social ha rifiutato questa modifica \(errore 283\)/.test($('#view').textContent), 'refusal');
  for (const label of ['Immagine profilo', 'Bio']) {
    assert.match(change('Facebook', label).textContent, /Non applicato.*errore 283.*Come aggiornarlo a mano/s);
    assert.equal(change('Facebook', label).querySelectorAll('.note').length, 1);
  }
  assert.match(change('YouTube', 'Descrizione').textContent, /Applicato e verificato/);
  assert.equal($('#apply-profile'), null, 'Nothing refused is offered again');
  clean();
  await save('dashboard-refused.html', window.document.documentElement.outerHTML);
  window.location.hash = '#' + brandId + '/profiles';
  const rights = await open('#rights-' + facebook, 'Accesso da controllare');
  assert.match(rights.textContent, /pages_manage_metadata.*Come controllare l’accesso dell’app/s);
  assert.doesNotMatch(rights.textContent, /Revisione richiesta|Serve l’approvazione/);
  clean();
  await save('dashboard-permissions-refused.html', window.document.documentElement.outerHTML);
  $('#allow-bio').click();
  await until(() => /tentativo richiede comunque/.test($('#toast').textContent), 'retry');
  assert.equal([...(await open('#rights-' + facebook, 'Permessi di')).querySelectorAll('[id^="allow-"]')].map((e) => e.id).join(), 'allow-avatar');
  assert.deepEqual(problems, []);
  window.close();
  console.log('Dashboard prepares, explains and rehearses one review of five accounts');
}
module.exports = { workflow, coverSource, words };
