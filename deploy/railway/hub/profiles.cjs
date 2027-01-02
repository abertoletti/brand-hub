const { randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { fail, youtubeDescription } = require('./domain.cjs');
const rules = require('./profile-rules.cjs');
const { block, warn, checkText, checkUrl, compose, linkParts, linkList, addTracking, compareLink, mergeLink, upgrades } = require('./profile-copy.cjs');
const { createArtwork, transformVersion, inputsHash, brief, contrast, rgb, sha256 } = require('./profile-artwork.cjs');
const { createProviders, messages, problem, ProviderError } = require('./profile-providers.cjs');
const DAY = 86400000;
// Refusals that a repeated request cannot change.
const denialCodes = ['permission_required', 'access_denied', 'permission_denied'];
const verified = ['matching', 'observed'];
const unknown = ['skipped', 'unreadable', 'unsupported', 'stale', 'reconnect_required'];
// Six answers and one exclusion. Each applicable field counts exactly once.
const verificationStates = { api_verified: 'apiVerified', manual_evidence: 'manualEvidence', present_unverified: 'presentUnverified', unreadable: 'unreadable', missing: 'missing', different: 'different' };
const evidenceIssues = {
  evidence_expired: `La conferma ha più di ${rules.evidenceMaxAgeDays} giorni.`,
  target_changed: 'Il valore desiderato è cambiato dopo la conferma.',
  account_changed: 'La conferma riguarda un altro account.',
  superseded_by_read: 'Una lettura più recente ha sostituito la conferma.',
  superseded_by_write: 'Una modifica più recente ha sostituito la conferma.',
};
// The owner of a private instance pays for these requests. On a public one the
// app would pay them for its customers, so there are none.
const unpaid = () => !!process.env.STRIPE_PUBLISHABLE_KEY;
const paidRequired = () => ({
  ...problem(new ProviderError('paid_access_required')),
  ...(unpaid() ? { message: 'Il profilo di questo social si controlla a mano.', manualOnly: true } : {}),
});
const staleSnapshot = { code: 'stale_snapshot', message: 'Il profilo è cambiato dopo il confronto. Prepara un nuovo confronto.' };
const applying = new Set();
const stop = (code, message, status = 409) => fail(code + ' · ' + message, status);
const kitId = (brandId) => 'profile-kit:' + brandId;
const snapshotId = (channelId) => 'profile-snapshot:' + channelId;
const denialId = (channelId) => 'profile-denial:' + channelId;
// This flow replaces the token of the existing channel and keeps its posts.
const reconnectAction = () => ({
  code: 'reconnect', humanRequired: true,
  message: 'Il proprietario deve autorizzare di nuovo l’account.',
  url: process.env.FRONTEND_URL + '/hub/#connections',
});

function createProfiles({ db, store, dep, app, base }) {
  const sharp = dep('sharp');
  const artwork = createArtwork(sharp);
  const library = base + '/libraries/nestjs-libraries/src';
  const providers = createProviders({
    db, dep,
    service: (name) => app.get(require(library + '/integrations/refresh.integration.service.js')[name], { strict: false }),
  });
  const dispatcher = () => require(library + '/dtos/webhooks/ssrf.safe.dispatcher.js').getSsrfSafeDispatcher();
  const root = path.join(store.uploadDir, 'profiles');
  const filePath = (folder, name) => path.join(root, folder, path.basename(name));

  async function readKit(org, brandId) {
    const [row] = await store.list(org, 'profile-kit', brandId);
    return { style: {}, copy: {}, channels: {}, ...row?.data, version: row?.version ?? 0 };
  }
  // Paid access lasts for one request and only for the accounts it names.
  function payment(channels, channelIds = []) {
    if (channelIds.length && unpaid()) stop('paid_access_off', 'Il profilo di questo social si controlla a mano, con il kit manuale.', 403);
    for (const id of channelIds) {
      const channel = channels.find((c) => c.id === id);
      if (!channel) stop('channel_not_assigned', 'L’account da leggere a pagamento non fa parte di questa richiesta.', 403);
      if (!rules.platforms[channel.platform].paid) stop('paid_access_not_needed', rules.platforms[channel.platform].label + ' non addebita queste richieste.', 400);
    }
    return { channelIds, requests: 0 };
  }
  const withheld = (channel, paid) => !!rules.platforms[channel.platform].paid && !paid.channelIds.includes(channel.id);
  async function scope(org, brandId, channelIds) {
    const brand = await store.get(org, brandId, 'brand');
    const linked = (await store.channels(org)).filter((c) => brand.data.channelIds.includes(c.id));
    const wanted = channelIds ? [...new Set(channelIds)] : linked.map((c) => c.id);
    const channels = [], skipped = [];
    for (const id of wanted) {
      const channel = linked.find((c) => c.id === id);
      if (!channel) stop('channel_not_assigned', 'Il canale non appartiene a questo brand.', 403);
      const platform = rules.platformFor(channel.providerIdentifier);
      if (platform) channels.push({ ...channel, platform });
      else skipped.push({ channelId: id, provider: channel.providerIdentifier, code: 'unsupported_platform' });
    }
    return { brand, kit: await readKit(org, brandId), channels, skipped };
  }
  // A row left by a brand that no longer owns the channel must stay invisible.
  async function snapshot(org, brandId, channel) {
    const rows = await store.list(org, 'profile-snapshot', brandId);
    return rows.find((r) => r.id === snapshotId(channel.id) && r.data.externalId === channel.internalId)?.data;
  }
  async function saveImage(url) {
    if (new URL(url).protocol !== 'https:') throw Error('image');
    const response = await fetch(url, { dispatcher: dispatcher(), signal: AbortSignal.timeout(20000) });
    const length = Number(response.headers.get('content-length') || 0);
    if (!response.ok || length > 20e6) throw Error('image');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length || buffer.length > 20e6) throw Error('image');
    const { width, height, format } = await sharp(buffer, { limitInputPixels: 50e6 }).metadata();
    const hash = sha256(buffer);
    await fs.mkdir(path.join(root, 'observed'), { recursive: true });
    await fs.writeFile(filePath('observed', hash), buffer);
    return { sha256: hash, width, height, mime: 'image/' + format, bytes: buffer.length };
  }
  // What is known without a request. A withheld read never looks like an empty one.
  async function recall(org, brandId, channel, paid) {
    const previous = await snapshot(org, brandId, channel);
    if (!withheld(channel, paid)) return previous;
    return { ok: false, checkedAt: null, readAt: null, error: null, scopes: null, cautions: {}, url: null, fields: {}, ...previous, reconnect: false, withheld: true };
  }
  async function observe(org, brandId, channel, paid) {
    if (withheld(channel, paid)) return recall(org, brandId, channel, paid);
    const previous = await snapshot(org, brandId, channel);
    const result = await providers.inspect(org, channel, paid);
    const at = new Date().toISOString();
    const fields = { ...previous?.fields };
    if (result.ok)
      for (const key of Object.keys(rules.platforms[channel.platform].fields)) {
        let next = result.fields[key];
        if (!next) continue;
        if (next.state === 'read' && next.value?.url)
          next = await saveImage(next.value.url).then(
            (value) => ({ state: 'read', value }),
            () => ({ state: 'unreadable', code: 'image_unavailable', message: 'L’immagine non è scaricabile in questo momento.' }),
          );
        const old = fields[key];
        fields[key] = next.state === 'read'
          ? { ...next, readAt: at, lastMatch: old?.lastMatch, ...(old?.redirect ? { redirect: old.redirect } : {}) }
          : { ...next, at, last: old?.state === 'read' ? { value: old.value, readAt: old.readAt } : old?.last, lastMatch: old?.lastMatch };
      }
    const data = {
      brandId, channelId: channel.id, externalId: channel.internalId, platform: channel.platform,
      checkedAt: at, ok: result.ok, readAt: result.ok ? at : previous?.readAt ?? null,
      error: result.error ?? null, reconnect: !!result.reconnect,
      scopes: result.ok ? result.scopes : previous?.scopes ?? null, grant: result.ok ? result.grant : previous?.grant ?? null, cautions: result.cautions ?? {}, url: result.url ?? previous?.url ?? null, fields,
    };
    await store.put(org, snapshotId(channel.id), 'profile-snapshot', data);
    return data;
  }

  // A refused write outweighs what the granted permissions suggest, until the owner
  // renews the connection, a later write succeeds or a new attempt is requested.
  // The refusal belongs to the account, so it follows the channel to another brand.
  async function denials(org, brandId, channel) {
    const row = (await store.list(org, 'profile-denial')).find((r) => r.id === denialId(channel.id));
    const record = row?.data.externalId === channel.internalId
      ? { fields: { ...row.data.fields }, resolved: { ...row.data.resolved }, considered: [...(row.data.considered || [])] }
      : { fields: {}, resolved: {}, considered: [] };
    if (await adopt(org, brandId, channel, record)) await store.put(org, denialId(channel.id), 'profile-denial', { brandId, channelId: channel.id, externalId: channel.internalId, ...record });
    return record;
  }
  async function saveDenials(org, brandId, channel, change) {
    const record = await denials(org, brandId, channel);
    change(record);
    await store.put(org, denialId(channel.id), 'profile-denial', { brandId, channelId: channel.id, externalId: channel.internalId, ...record });
  }
  // A cleared refusal stays as history, so the owner can tell it from one never received.
  function resolve(record, key, code) {
    if (!record.fields[key]) return;
    record.resolved[key] = { ...record.fields[key], resolution: { code, at: new Date().toISOString() } };
    delete record.fields[key];
  }
  // Before rules 2026-12-21.3 a refusal lived only in its write record. Each such
  // record is read once, so a reset by the owner is never undone by a later read.
  async function adopt(org, brandId, channel, record) {
    let changed = false;
    const writes = (await store.list(org, 'profile-write')).filter((w) => w.data.channelId === channel.id);
    const accepted = (w) => w.data.sent === true && ['verified', 'unverified', 'needs_review'].includes(w.data.status);
    const legacy = writes.filter((w) => !record.considered.includes(w.id) && w.data.status === 'failed' && w.data.fallback === undefined && ['permission_required', 'access_denied'].includes(w.data.error?.code));
    const when = (w) => w.data.finishedAt ?? w.data.startedAt;
    for (const w of legacy.sort((a, b) => Date.parse(when(a)) - Date.parse(when(b)))) {
      record.considered.push(w.id);
      changed = true;
      // A write record names the channel but not the account behind it: the plan does.
      const item = (await store.get(org, w.data.planId, 'profile-plan').catch(() => null))?.data.items.find((i) => i.id === w.data.itemId);
      if (item?.externalId && item.externalId !== channel.internalId) continue;
      const key = w.data.field, at = when(w);
      const current = record.fields[key] ?? record.resolved[key];
      if (current && Date.parse(current.at) >= Date.parse(at)) continue;
      const entry = {
        code: w.data.error.code, providerCode: w.data.error.providerCode, required: w.data.error.required, review: w.data.error.review,
        at, source: 'legacy_write', writeId: w.id, planId: w.data.planId, grant: null, scopes: null,
      };
      const later = writes.find((x) => x.data.field === key && accepted(x) && Date.parse(x.data.finishedAt) > Date.parse(at));
      if (later) record.resolved[key] = { ...entry, resolution: { code: 'write_accepted', at: later.data.finishedAt } };
      else {
        record.fields[key] = entry;
        delete record.resolved[key];
      }
    }
    // The connection used for the refusal is unknown: bind it to the first one seen
    // afterwards, so a later renewal still ends it. The binding is reported as assumed.
    const seen = await snapshot(org, brandId, channel);
    for (const entry of Object.values(record.fields))
      if (entry.source === 'legacy_write' && !entry.grant && seen?.grant) {
        Object.assign(entry, { grant: seen.grant, scopes: seen.scopes, boundAt: seen.checkedAt });
        changed = true;
      }
    return changed;
  }
  // Only a renewed connection, or a named permission granted since, ends a refusal by
  // itself. Removing or adding an unrelated permission, time, rules and plans do not.
  function standing(denial, state) {
    if (!denial) return null;
    if (state?.grant && denial.grant && state.grant !== denial.grant) return { active: false, code: 'connection_renewed' };
    const added = state?.scopes && denial.scopes ? (denial.required || []).filter((name) => state.scopes.includes(name) && !denial.scopes.includes(name)) : [];
    if (added.length) return { active: false, code: 'access_added', added };
    return { active: true };
  }
  // What the owner needs to know about the last refusal of one field.
  function refusalReport(denial, stands, resolved) {
    const entry = denial ?? resolved;
    const resolution = denial ? (stands.active ? null : { code: stands.code, ...(stands.added ? { added: stands.added } : {}) }) : resolved.resolution;
    const connection = entry.grant ? (entry.boundAt ? 'assumed' : 'recorded') : 'unknown';
    return {
      status: resolution ? 'resolved' : 'active', source: entry.source ?? 'write', at: entry.at, providerCode: entry.providerCode ?? null,
      ...(entry.required?.length ? { required: entry.required } : {}), ...(entry.writeId ? { writeId: entry.writeId } : {}),
      connection, ...(entry.boundAt ? { boundAt: entry.boundAt } : {}), ...(resolution ? { resolution } : {}), automaticRetry: false,
      ...(!resolution && connection !== 'recorded' ? { uncertainty: (entry.boundAt ? 'Il collegamento usato per il rifiuto non è noto: Brand Folio lo ha associato a quello letto per primo dopo l’aggiornamento.' : 'Il collegamento usato per il rifiuto non è noto e non è ancora stato letto.') + ' Se l’account era già stato ricollegato prima, la causa potrebbe essere risolta: controlla l’accesso dell’app, poi consenti un nuovo tentativo.' } : {}),
    };
  }
  // The permissions that Brand Folio asks for when an account is connected.
  function requested(provider) {
    const { socialIntegrationList } = require(library + '/integrations/integration.manager.js');
    return socialIntegrationList.find((p) => p.identifier === provider)?.scopes || [];
  }

  function resolveStyle(brand, kit) {
    const background = kit.style.background || brand.data.color;
    const readable = (color) => contrast(rgb(color), rgb(background)) >= 4.5;
    const textColor = kit.style.textColor || (readable('#ffffff') ? '#ffffff' : '#111827');
    return {
      background, textColor, accent: brand.data.accent,
      messageColor: kit.style.messageColor || (readable(brand.data.accent) ? brand.data.accent : textColor),
      headingFont: kit.style.headingFont || 'Sora', bodyFont: kit.style.bodyFont || 'Manrope',
      surface: kit.style.surface || '#ffffff',
    };
  }
  // Resolve the exact inputs so that a later change can be compared with this preview.
  // PostgreSQL returns object keys in its own order, and the hash depends on it.
  const ordered = (regions) => regions?.map(({ x, y, w, h }) => ({ x, y, w, h })) ?? null;
  async function artworkInputs(org, brand, kit, channelId, platform, slot, options) {
    const style = resolveStyle(brand, kit);
    const files = {}, sources = {};
    const load = async (key, id) => {
      const asset = await store.asset(org, id);
      if (asset.data.brandId !== brand.id) fail('Elemento non trovato.', 404);
      files[key] = await fs.readFile(asset.file);
      sources[key] = { assetId: id, sha256: sha256(files[key]) };
    };
    if (options.template === 'custom') {
      await load('artwork', options.sourceAssetId);
      const { masks } = channelKit(kit, channelId);
      return { style, files, copy: null, sources, inputs: {
        sources, template: 'custom', transform: transformVersion, fit: options.fit || 'safe', focal: options.focalPoint || { x: 0.5, y: 0.5 },
        background: options.background || null, regions: ordered(options.regions), ...(slot === 'cover' && Object.keys(masks).length ? { masks } : {}),
      } };
    }
    if (slot === 'avatar') {
      if (platform === 'linkedin') stop('photo_required', 'Scegli una foto personale con brandProfileArtworkSelect.', 400);
      if (!brand.data.logoId) stop('logo_missing', 'Scegli il logo ufficiale del brand prima di preparare l’immagine.');
      await load('logo', brand.data.logoId);
      return { style, files, copy: null, sources, inputs: { sources, surface: options.surface || style.surface } };
    }
    const copy = {
      headline: options.headline ?? kit.copy.headline ?? (brand.data.tagline || brand.data.name),
      message: options.message ?? kit.copy.message ?? '',
    };
    if ([...copy.headline].length > 80) stop('headline_too_long', 'Indica un titolo di massimo 80 caratteri per la copertina.', 400);
    if ((options.includeLogo ?? platform === 'youtube') && brand.data.logoId) await load('logo', brand.data.logoId);
    if (options.template === 'photo') {
      if (!options.backgroundAssetId) stop('background_missing', 'Indica una foto privata del brand per lo sfondo.', 400);
      await load('photo', options.backgroundAssetId);
    }
    const { surface, ...cover } = style;
    const inputs = {
      sources, style: cover, copy, template: options.template || 'brand',
      focal: options.focalPoint || { x: 0.5, y: 0.5 }, placement: options.placement || null,
      // Present only after a calibration, so other previews keep their hash.
      ...(Object.keys(channelKit(kit, channelId).masks).length ? { masks: channelKit(kit, channelId).masks } : {}),
    };
    return { style, files, copy, sources, inputs };
  }
  async function artworkCurrent(org, brand, kit, row) {
    try {
      const { channelId, platform, slot, options, inputsHash: hash } = row.data;
      const { inputs } = await artworkInputs(org, brand, kit, channelId, platform, slot, options);
      return inputsHash(platform, slot, inputs) === hash;
    } catch (error) {
      if (error.status || error.code === 'ENOENT') return false;
      throw error;
    }
  }
  async function saveKit(org, brandId, kit, client) {
    const { version, ...data } = kit;
    const row = { ...data, brandId };
    if (version) return store.save(org, kitId(brandId), 'profile-kit', row, version, client);
    const created = await store.create(org, kitId(brandId), 'profile-kit', row, client);
    if (!created) stop('version_conflict', 'Le impostazioni del profilo sono cambiate. Rileggile prima di salvare.');
    return created;
  }
  const channelKit = (kit, id) => ({ fields: {}, artwork: {}, exceptions: {}, evidence: {}, masks: {}, attribution: {}, drafts: {}, linkAvailable: null, ...kit.channels[id] });

  // Independent additions to one account can merge with a concurrent edit.
  async function editChannel(org, brandId, channelId, change, screenshotId) {
    for (let attempt = 0; ; attempt++) {
      const kit = await readKit(org, brandId);
      const own = channelKit(kit, channelId);
      change(own);
      try {
        const next = { ...kit, channels: { ...kit.channels, [channelId]: own } };
        return await (screenshotId ? store.useAssets(org, brandId, [screenshotId], (tx) => saveKit(org, brandId, next, tx)) : saveKit(org, brandId, next));
      } catch (error) {
        if (error.status !== 409 || attempt === 5) throw error;
      }
    }
  }

  async function createProfileArtwork(org, a) {
    const { brand, kit, channels } = await scope(org, a.brandId, [a.channelId]);
    if (!channels.length) stop('unsupported_platform', 'Questo social non ha regole per il profilo.', 400);
    const [{ platform, id: channelId }] = channels;
    if (brand.version !== a.version) fail('Brand modificato. Rileggi il brand.', 409);
    if (a.ruleVersion && a.ruleVersion !== rules.version) stop('rules_changed', 'Le regole del profilo sono cambiate. Rileggile.');
    const slot = a.kind === 'avatar' ? 'avatar' : 'cover';
    const base = rules.platforms[platform][slot];
    if (!base) stop('slot_not_applicable', rules.platforms[platform].label + ' non usa una copertina.', 400);
    const options = {};
    for (const key of ['template', 'headline', 'message', 'backgroundAssetId', 'focalPoint', 'placement', 'includeLogo', 'surface', 'sourceAssetId', 'fit', 'background', 'regions'])
      if (a[key] !== undefined) options[key] = a[key];
    const { style, files, copy, sources, inputs } = await artworkInputs(org, brand, kit, channelId, platform, slot, options);
    const rule = inputs.masks ? { ...base, views: maskedViews(base, inputs.masks) } : base;
    const made = inputs.template === 'custom'
      ? await artwork.custom(rule, slot, { ...inputs, file: files.artwork, previews: a.previews })
      : slot === 'avatar'
      ? await artwork.avatar(rule, { logo: files.logo, surface: inputs.surface })
      : await artwork.cover(rule, { ...inputs, copy, style, logo: files.logo, photo: files.photo, previews: a.previews });
    const folder = randomUUID();
    await fs.mkdir(path.join(root, folder), { recursive: true });
    const saved = [];
    for (const { data, ...file } of made.files) {
      await fs.writeFile(filePath(folder, file.name), data, { flag: 'wx' });
      saved.push({ ...file, bytes: data.length, sha256: sha256(data) });
    }
    const passed = !made.violations.length;
    const row = await store.useAssets(org, a.brandId, Object.values(sources).map((s) => s.assetId), (tx) => store.save(org, null, 'profile-artwork', {
      brandId: a.brandId, channelId, platform, slot, name: a.name, folder, options, sources,
      ruleVersion: rules.version, sourceVersion: brand.version, inputsHash: inputsHash(platform, slot, inputs),
      passed, violations: made.violations, warnings: made.warnings, layers: made.layers, files: saved, ...(made.transform ? { transform: made.transform } : {}),
      // Which device areas were estimated and which were measured, and when.
      masks: (rule.views || []).map(({ id, kind, confidence, observedAt }) => ({ view: id, kind, confidence, observedAt: observedAt ?? null })),
      ...(inputs.template === 'custom' ? {} : { brief: brief(platform, slot, { style, copy }, rule) }), createdAt: new Date().toISOString(),
    }, null, tx));
    let selected = false;
    if (passed && a.select !== false) {
      await editChannel(org, a.brandId, channelId, (own) => {
        own.artwork = { ...own.artwork, [slot]: row.id };
      });
      selected = true;
    }
    const { folder: hidden, ...data } = row.data;
    return { id: row.id, version: row.version, selected, data };
  }

  // Every preparation is a version. The uploaded original stays as it is, and an
  // earlier version can be selected again while its inputs are unchanged.
  async function versions(org, brand, kit, channels, slot) {
    const rows = (await store.list(org, 'profile-artwork', brand.id)).filter((r) => channels.some((c) => c.id === r.data.channelId) && (!slot || r.data.slot === slot));
    rows.sort((a, b) => a.data.createdAt.localeCompare(b.data.createdAt));
    // A version in the trash keeps its number, so the others keep theirs.
    const trashed = (await store.list(org, 'deletion', brand.id)).filter((r) => r.data.kind === 'profile-artwork').map((r) => r.data.data)
      .concat((await db.$queryRawUnsafe("SELECT details FROM brand_hub.audit WHERE org_id=$1 AND brand_id=$2 AND action='purge' AND kind='artwork'", org, brand.id)).map((r) => r.details));
    const counts = {}, result = [];
    for (const row of rows) {
      const { channelId, platform, slot: kind, name, options, sources, transform, passed, createdAt, files, violations, warnings } = row.data;
      const number = (counts[channelId + kind] = (counts[channelId + kind] || 0) + 1) + trashed.filter((t) => t.channelId === channelId && t.slot === kind && t.createdAt < createdAt).length;
      const current = await artworkCurrent(org, brand, kit, row);
      result.push({
        artworkId: row.id, revision: row.version, channelId, platform, slot: kind, version: number, name, createdAt, template: options.template || (kind === 'avatar' ? 'logo' : 'brand'),
        sources, ...(transform ? { transform } : {}), passed, current, selected: channelKit(kit, channelId).artwork[kind] === row.id, selectable: passed && current,
        violations, warnings, files: files.map(({ name: file, role, mime, width, height, sha256: hash }) => ({ name: file, role, mime, width, height, sha256: hash })),
      });
    }
    return result.reverse();
  }
  async function artworkHistory(org, { brandId, channelIds, slot }) {
    const { brand, kit, channels } = await scope(org, brandId, channelIds);
    return { brandId, versions: await versions(org, brand, kit, channels, slot) };
  }
  async function selectArtwork(org, a) {
    if (Boolean(a.assetId) === Boolean(a.artworkId)) stop('choose_one_source', 'Indica un’immagine della libreria oppure una versione già preparata.', 400);
    const { brand, kit, channels, skipped } = await scope(org, a.brandId, a.channelIds);
    if (a.artworkId) {
      const row = await store.get(org, a.artworkId, 'profile-artwork');
      if (row.data.brandId !== a.brandId || !channels.some((c) => c.id === row.data.channelId) || (a.slot && a.slot !== row.data.slot)) fail('Elemento non trovato.', 404);
      if (!row.data.passed) stop('artwork_blocked', 'Questa immagine non ha superato i controlli.');
      if (!(await artworkCurrent(org, brand, kit, row))) stop('artwork_outdated', 'Logo, stile, sagome o regole sono cambiati dopo questa versione: preparane una nuova.');
      const { channelId, platform, slot } = row.data;
      await editChannel(org, a.brandId, channelId, (own) => { own.artwork = { ...own.artwork, [slot]: row.id }; });
      return { restored: true, accounts: [{ channelId, platform, slot, artworkId: row.id, previousArtworkId: channelKit(kit, channelId).artwork[slot] ?? null, selected: true, passed: true }], skipped };
    }
    if (!a.slot) stop('slot_missing', 'Indica avatar o cover.', 400);
    const asset = await store.asset(org, a.assetId);
    if (asset.data.brandId !== a.brandId) fail('Elemento non trovato.', 404);
    const accounts = [];
    for (const channel of channels) {
      if (!rules.platforms[channel.platform][a.slot]) {
        skipped.push({ channelId: channel.id, platform: channel.platform, code: 'slot_not_applicable', message: rules.platforms[channel.platform].label + ' non usa una copertina.' });
        continue;
      }
      const made = await createProfileArtwork(org, {
        brandId: a.brandId, channelId: channel.id, version: brand.version, kind: a.slot === 'avatar' ? 'avatar' : 'banner', name: a.name || asset.data.name,
        template: 'custom', sourceAssetId: a.assetId, fit: a.fit, focalPoint: a.focalPoint, background: a.background, regions: a.regions, select: a.select,
      });
      const { slot, passed, transform, masks, violations, warnings, layers, files } = made.data;
      accounts.push({ channelId: channel.id, platform: channel.platform, slot, artworkId: made.id, previousArtworkId: channelKit(kit, channel.id).artwork[slot] ?? null, selected: made.selected, passed, transform, masks, violations, warnings, layers, files });
    }
    const original = await fs.readFile(asset.file);
    return { original: { assetId: asset.id, name: asset.data.name, width: asset.data.width, height: asset.data.height, sha256: sha256(original) }, accounts, skipped };
  }

  // A calibration replaces the estimated geometry of one view for one account.
  function maskedViews(rule, masks) {
    return rule.views.map((view) => {
      const mask = masks[view.id];
      if (!mask) return view;
      const old = Date.now() - Date.parse(mask.observedAt) > rules.maxAgeDays * DAY;
      return { ...view, crop: mask.crop, exclusions: mask.exclusions, kind: old ? 'assumption' : 'calibrated', confidence: old ? 'low' : 'high', observedAt: mask.observedAt, ...(old ? { expired: true } : {}) };
    });
  }
  // Measurements arrive in screenshot pixels and are stored in cover pixels.
  async function calibrate(org, a, actor) {
    const { channels } = await scope(org, a.brandId, [a.channelId]);
    const rule = channels.length && rules.platforms[channels[0].platform].cover;
    if (!rule) stop('slot_not_applicable', 'Questo social non usa una copertina.', 400);
    const view = rule.views.find((v) => v.id === a.view);
    if (!view || view.kind !== 'assumption') stop('view_not_calibratable', 'Questa vista non esiste o usa un’area documentata dal social.', 400);
    let mask = null;
    if (!a.reset) {
      if (!a.screenshotAssetId || !a.observedAt || !a.cover) stop('calibration_incomplete', 'Indica screenshot, data e area della copertina.', 400);
      const shot = await store.get(org, a.screenshotAssetId, 'asset');
      if (shot.data.brandId !== a.brandId) fail('Elemento non trovato.', 404);
      const observed = Date.parse(a.observedAt);
      if (observed > Date.now() + 60000 || Date.now() - observed > rules.maxAgeDays * DAY) stop('invalid_evidence_date', `Usa uno screenshot degli ultimi ${rules.maxAgeDays} giorni.`, 400);
      const { cover } = a;
      if (cover.x + cover.w > shot.data.width || cover.y + cover.h > shot.data.height) stop('outside_screenshot', `Le misure superano lo screenshot (${shot.data.width} × ${shot.data.height}).`, 400);
      // The networks fill the visible frame with the cover and crop it from the center.
      const [width, height] = rule.canvas;
      const scale = Math.max(cover.w / width, cover.h / height);
      const w = Math.min(width, Math.round(cover.w / scale)), h = Math.min(height, Math.round(cover.h / scale));
      const crop = [Math.round((width - w) / 2), Math.round((height - h) / 2), w, h];
      const x = (v) => Math.round(crop[0] + (v - cover.x) / scale), y = (v) => Math.round(crop[1] + (v - cover.y) / scale);
      const length = (v) => Math.ceil(v / scale);
      if (w < 2 * view.margin + 100 || h < 2 * view.margin + 100) stop('invalid_calibration', 'L’area della copertina è troppo piccola: controlla le misure.', 400);
      mask = {
        crop, exclusions: [
          ...(a.avatar ? [{ shape: 'circle', cx: x(a.avatar.cx), cy: y(a.avatar.cy), r: length(a.avatar.r), label: 'avatar' }] : []),
          ...(a.overlays || []).map((o) => ({ shape: 'rect', x: x(o.x), y: y(o.y), w: length(o.w), h: length(o.h), label: o.label || 'app controls' })),
        ],
        screenshotAssetId: a.screenshotAssetId, observedAt: new Date(observed).toISOString(), recordedAt: new Date().toISOString(), by: actor,
      };
    }
    const saved = await editChannel(org, a.brandId, a.channelId, (own) => {
      own.masks = { ...own.masks };
      if (mask) own.masks[a.view] = mask;
      else delete own.masks[a.view];
    }, mask?.screenshotAssetId);
    return {
      channelId: a.channelId, view: a.view, kitVersion: saved.version, calibrated: !!mask,
      estimated: { crop: view.crop, exclusions: view.exclusions }, ...(mask ? { mask } : {}),
      next: { code: 'create_artwork', tool: 'brandArtworkCreate', message: 'Prepara di nuovo la copertina: quella precedente usa un’altra sagoma.' },
    };
  }

  async function target(org, brand, kit, channel, key) {
    const own = channelKit(kit, channel.id);
    const rule = rules.platforms[channel.platform].fields[key];
    if (rule.image) {
      if (!own.artwork[key]) return null;
      const row = await store.get(org, own.artwork[key], 'profile-artwork');
      const file = row.data.files.find((f) => f.role === 'clean');
      return { origin: 'artwork', artworkId: row.id, name: file.name, sha256: file.sha256, mime: file.mime, folder: row.data.folder, row };
    }
    if (own.fields[key] !== undefined) return attributed(kit, own, channel, key, { origin: 'override', value: own.fields[key] });
    const inherited = key === 'name' && channel.platform !== 'linkedin' ? brand.data.name
      : key === 'website' ? brand.data.website
      : key === 'description' && channel.platform === 'youtube' ? youtubeDescription(brand.data) : '';
    return inherited ? attributed(kit, own, channel, key, { origin: 'brand', value: inherited }) : null;
  }
  // Campaign values are added to the site address. A value already in it is kept.
  function attributed(kit, own, channel, key, wanted) {
    if (key !== 'website' || !linkParts(wanted.value)) return wanted;
    const chosen = { ...kit.attribution, ...own.attribution };
    const params = Object.fromEntries(rules.campaignKeys.filter((k) => chosen[k]).map((k) => [k, chosen[k].replaceAll('{platform}', channel.platform)]));
    const value = addTracking(wanted.value, params);
    return value === wanted.value ? wanted : { ...wanted, value, configured: Object.keys(params).filter((k) => !new URL(wanted.value).searchParams.has(k)) };
  }
  // A merged address answers for the desired value it was built from.
  const requestedHash = (after) => targetHash(after.requested !== undefined ? { value: after.requested } : after);
  const targetHash = (t) => sha256(JSON.stringify(t.value !== undefined ? ['text', t.value] : ['file', t.sha256]));
  const publicTarget = (t) => t && (t.value !== undefined
    ? { origin: t.origin, value: t.value, ...(t.configured ? { configured: t.configured } : {}) }
    : { origin: t.origin, artworkId: t.artworkId, file: t.name, sha256: t.sha256 });
  const empty = (value) => value === '' || value === null;
  // redirect keeps the answer of the brand's own host next to the value it explains.
  async function compareWebsite(seen, value, wanted, live) {
    const targets = linkList(wanted.value);
    if (!targets.length) return { status: 'different' };
    let status = 'matching', link;
    for (const target of targets) {
      const found = compareLink(value, target, wanted.configured);
      link ??= { position: found.position ?? null, others: found.others.filter((v) => !targets.some((t) => linkParts(t).page === linkParts(v).page)), kept: found.kept, missing: found.missing, replaced: found.replaced };
      if (found.result === 'different') status = 'different';
      if (found.result !== 'scheme') continue;
      const known = seen.redirect;
      let answer = known?.from === found.found && known.to === target && Date.now() - Date.parse(known.at) < DAY ? known : null;
      if (!answer && live) answer = seen.redirect = { from: found.found, to: target, at: new Date().toISOString(), ...(await upgrades(found.found, target, dispatcher())) };
      link.redirect = answer ? { ok: answer.ok, checkedAt: answer.at, ...(answer.code ? { code: answer.code } : {}) } : { ok: null, code: 'not_checked' };
      if (status !== 'different') status = !answer ? 'needs_review' : answer.ok ? status : 'different';
    }
    return { status, link };
  }
  async function compare(rule, seen, wanted, live) {
    const { value } = seen;
    if (rule.image) return { status: value ? await artwork.similarity(filePath('observed', value.sha256), filePath(wanted.folder, wanted.name)) : 'different' };
    if (rule.link) return compareWebsite(seen, value, wanted, live);
    return { status: value.replace(/\r\n/g, '\n').trim() === wanted.value.replace(/\r\n/g, '\n').trim() ? 'matching' : 'different' };
  }
  // Why an owner confirmation no longer counts. An empty list means it does.
  function evidenceProblems(evidence, channel, wanted, seen) {
    const at = Date.parse(evidence.observedAt), codes = [];
    if (wanted && evidence.target !== targetHash(wanted)) codes.push('target_changed');
    if (evidence.externalId && evidence.externalId !== channel.internalId) codes.push('account_changed');
    if (evidence.supersededAt) codes.push('superseded_by_write');
    if (seen?.state === 'read' && Date.parse(seen.readAt) >= at) codes.push('superseded_by_read');
    if (Date.now() - at > rules.evidenceMaxAgeDays * DAY) codes.push('evidence_expired');
    return codes.map((code) => ({ code, message: evidenceIssues[code] }));
  }
  async function evaluate(channel, own, key, state, wanted, live) {
    const rule = rules.platforms[channel.platform].fields[key], seen = state?.fields[key];
    if (rule.eligibility && own.linkAvailable === false) return { status: 'not_applicable' };
    const evidence = own.evidence[key];
    const documented = evidence && !evidenceProblems(evidence, channel, wanted, seen).length;
    if (!state) return { status: documented && rule.read === 'unsupported' ? 'owner_evidence' : 'unreadable' };
    if (state.reconnect) return { status: 'reconnect_required' };
    // Without a paid read, a newer owner confirmation outweighs an older reading.
    if (state.withheld && documented) return { status: 'owner_evidence' };
    if (state.withheld && !seen) return { status: 'skipped' };
    if (rule.read === 'unsupported') return { status: documented ? 'owner_evidence' : 'unsupported' };
    if (!seen || seen.state !== 'read') return { status: documented ? 'owner_evidence' : 'unreadable' };
    if (!state.ok || Date.now() - Date.parse(seen.readAt) > DAY) return { status: 'stale' };
    if (empty(seen.value)) return { status: wanted?.value === '' ? 'matching' : 'missing' };
    if (!wanted) return { status: rule.targetOptional ? 'observed' : 'no_target' };
    return compare(rule, seen, wanted, live);
  }
  // The question a reader asks: who says this field is right, and since when.
  function verification(status, last, evidence) {
    if (verified.includes(status)) return 'api_verified';
    if (status === 'owner_evidence') return 'manual_evidence';
    if (['not_applicable', 'missing', 'different'].includes(status)) return status;
    return (last && !empty(last.value)) || evidence ? 'present_unverified' : 'unreadable';
  }
  function coverage(fields, absent) {
    const count = (list) => {
      const applicable = list.filter((f) => f.verification !== 'not_applicable');
      return { applicable: applicable.length, ...Object.fromEntries(Object.entries(verificationStates).map(([state, name]) => [name, applicable.filter((f) => f.verification === state).length])) };
    };
    return {
      ...count(fields.filter((f) => f.required)), all: count(fields),
      notApplicable: [...absent, ...fields.filter((f) => f.verification === 'not_applicable').map((f) => ({ field: f.field, code: 'not_eligible', message: 'Il proprietario ha indicato che questo account non può mostrare un link.' }))],
    };
  }
  function capability(channel, key, state, denied) {
    if (state?.withheld) return { method: 'manual', code: 'paid_access_required' };
    const result = providers.capability(channel.platform, key, state?.scopes);
    const denial = denied?.fields[key], stands = standing(denial, state), resolved = denied?.resolved[key];
    const refusal = denial || resolved ? refusalReport(denial, stands, resolved) : null;
    // A matching value set by hand is not an accepted write, so it never ends a refusal.
    if (result.method === 'api' && stands?.active)
      return { method: 'manual', code: 'permission_denied', providerCode: denial.providerCode, deniedAt: denial.at, ...(denial.required ? { required: denial.required } : {}), ...(denial.review ? { review: true } : {}), nominal: result, refusal };
    // Without a reliable read there is no before value to protect or confirm.
    if (result.method === 'api' && state?.ok && state.fields[key]?.state !== 'read') return { method: 'manual', code: 'cannot_verify', ...(refusal ? { refusal } : {}) };
    return refusal ? { ...result, refusal } : result;
  }
  function nextStep(status, channel, key, how, wanted) {
    if (status === 'reconnect_required') return reconnectAction();
    if (['matching', 'observed', 'owner_evidence', 'not_applicable'].includes(status)) return null;
    if (how.code === 'paid_access_required' && ['skipped', 'stale'].includes(status))
      return { code: 'allow_paid_read', tool: 'brandProfileInspect', parameter: 'paidChannelIds', humanRequired: true, message: 'Usa il kit manuale oppure autorizza la lettura a pagamento.' };
    if (status === 'stale' || (status === 'unreadable' && !how.missing)) return { code: 'inspect_again', message: 'Ripeti la lettura prima di decidere.' };
    if (!wanted && channel.platform === 'linkedin' && key === 'avatar')
      return { code: 'select_photo', tool: 'brandProfileArtworkSelect', message: 'Scegli una foto personale.' };
    if (!wanted)
      return rules.platforms[channel.platform].fields[key].image
        ? { code: 'create_artwork', tool: 'brandArtworkCreate', message: 'Prepara l’immagine per questo account.' }
        : { code: 'set_target', tool: 'brandProfileSave', message: 'Definisci il valore desiderato per questo account.' };
    return how.method === 'api'
      ? { code: 'review_and_apply', tool: 'brandProfilePlan', message: 'Confronta la modifica e approvala.' }
      : { code: 'manual_update', humanRequired: true, reason: how.code, message: 'Il proprietario aggiorna il campo a mano con il kit.' };
  }
  // An address inside the bio helps a reader but never fills the website field.
  function linkSummary(brand, channel, own, fields) {
    const website = fields.find((f) => f.field === 'website'), bio = fields.find((f) => f.field === 'bio');
    const page = linkParts(website?.desired?.value || brand.data.website || '')?.page;
    const text = bio?.current?.value;
    return {
      website: { status: website.status, verification: website.verification, available: linkState(channel.platform, own) },
      bio: bio ? { shown: page && typeof text === 'string' ? linkList(text).some((v) => linkParts(v).page === page) : null, clickable: rules.platforms[channel.platform].fields.bio.textLink ?? null, countsAsWebsite: false } : null,
    };
  }
  async function audit(org, brand, kit, channel, live, paid) {
    const state = live ? await observe(org, brand.id, channel, paid) : await recall(org, brand.id, channel, paid);
    const own = channelKit(kit, channel.id);
    const denied = await denials(org, brand.id, channel);
    const definition = rules.platforms[channel.platform];
    const fields = [];
    let changed = false;
    for (const [key, rule] of Object.entries(definition.fields)) {
      const seen = state?.fields[key];
      const wanted = await target(org, brand, kit, channel, key);
      const known = seen?.redirect;
      const { status, link } = await evaluate(channel, own, key, state, wanted, live);
      if (seen?.redirect !== known) changed = true;
      if (status === 'matching' && state.fields[key].readAt === state.readAt && live && !state.withheld) {
        state.fields[key].lastMatch = { target: targetHash(wanted), at: state.readAt };
        changed = true;
      }
      const how = capability(channel, key, state, denied);
      const last = seen?.state === 'read' ? seen : seen?.last;
      const exception = own.exceptions[key];
      const invalid = own.evidence[key] ? evidenceProblems(own.evidence[key], channel, wanted, seen) : [];
      fields.push({
        field: key, label: rule.label, required: rule.required, status, verification: verification(status, last, own.evidence[key]), ...(link ? { link } : {}),
        current: last ? { value: last.value, readAt: last.readAt, ageHours: Math.round((Date.now() - Date.parse(last.readAt)) / 360000) / 10 } : null,
        ...(status === 'skipped' ? { reason: paidRequired() } : {}),
        ...(seen?.state === 'unreadable' ? { reason: { code: seen.code, message: seen.message, providerCode: seen.providerCode } } : {}),
        desired: publicTarget(wanted), write: how, action: exception ? null : nextStep(status, channel, key, how, wanted),
        ...(own.evidence[key] ? { evidence: { ...own.evidence[key], valid: !invalid.length, ...(invalid.length ? { invalid } : {}) } } : {}), ...(exception ? { exception } : {}),
      });
    }
    if (changed) await store.put(org, snapshotId(channel.id), 'profile-snapshot', state);
    const absent = ['avatar', 'cover'].filter((slot) => !definition[slot]).map((slot) => ({ field: slot, code: 'slot_not_applicable', message: definition.label + ' non usa una copertina.' }));
    const needed = fields.filter((f) => f.required && f.status !== 'not_applicable');
    const by = (test) => needed.filter(test).map((f) => f.field);
    const documented = by((f) => f.status === 'owner_evidence');
    const good = by((f) => verified.includes(f.status));
    const excepted = by((f) => f.exception && !good.includes(f.field) && !documented.includes(f.field));
    const settled = new Set([...good, ...documented, ...excepted]);
    return {
      channelId: channel.id, platform: channel.platform, label: definition.label, provider: channel.providerIdentifier,
      accountType: definition.accountType, account: channel.customName || channel.name, externalId: channel.internalId,
      url: state?.url ?? null, disabled: channel.disabled,
      connection: {
        // The stored flag can lag behind a revoked grant, so both are shown.
        storedStatus: channel.refreshNeeded ? 'reconnect_required' : 'ok',
        liveStatus: !state ? 'not_checked' : state.reconnect ? 'reconnect_required' : state.withheld ? 'skipped' : state.ok ? 'ok' : state.error.code,
        checkedAt: state?.checkedAt ?? null, error: state?.error ?? null,
        action: state?.reconnect ? reconnectAction() : null,
        ...(state?.withheld ? { skipped: paidRequired() } : {}),
      },
      readAt: state?.readAt ?? null, fields, coverage: coverage(fields, absent), links: linkSummary(brand, channel, own, fields),
      readiness: {
        ready: settled.size === needed.length, required: needed.length, verified: good.length,
        documented, exceptions: excepted,
        unknown: by((f) => unknown.includes(f.status) && !settled.has(f.field)),
        gaps: by((f) => !unknown.includes(f.status) && !settled.has(f.field)),
      },
    };
  }
  async function inspect(org, { brandId, channelIds, live = true, paidChannelIds }) {
    const { brand, kit, channels, skipped } = await scope(org, brandId, channelIds);
    const paid = payment(channels, live ? paidChannelIds : []);
    const accounts = await Promise.all(channels.map((c) => audit(org, brand, kit, c, live, paid)));
    const sum = (key) => accounts.reduce((n, a) => n + a.readiness[key], 0);
    const total = (pick) => Object.fromEntries(['applicable', ...Object.values(verificationStates)].map((key) => [key, accounts.reduce((n, a) => n + pick(a.coverage)[key], 0)]));
    return {
      brandId, brandVersion: brand.version, kitVersion: kit.version, live, rules: { version: rules.version, ...rules.age() },
      ready: accounts.length > 0 && accounts.every((a) => a.readiness.ready),
      required: sum('required'), verified: sum('verified'), paidRequests: paid.requests, accounts, skipped,
      coverage: { ...total((c) => c), all: total((c) => c.all) },
      settings: { style: resolveStyle(brand, kit), copy: kit.copy, attribution: kit.attribution || {}, channels: Object.fromEntries(channels.map((c) => {
        const { fields, linkAvailable, artwork: selected, masks, attribution } = channelKit(kit, c.id);
        return [c.id, { fields, linkAvailable, artwork: selected, masks, attribution }];
      })) },
    };
  }
  // Reads what the provider grants today and explains every field, readable or not.
  async function permissions(org, { brandId, channelIds, live = true, paidChannelIds }) {
    const { brand, kit, channels, skipped } = await scope(org, brandId, channelIds);
    const paid = payment(channels, live ? paidChannelIds : []);
    const accounts = await Promise.all(channels.map(async (channel) => {
      const state = live ? await observe(org, brandId, channel, paid) : await recall(org, brandId, channel, paid);
      const denied = await denials(org, brandId, channel), definition = rules.platforms[channel.platform], consent = requested(channel.providerIdentifier);
      const fields = [];
      for (const [key, rule] of Object.entries(definition.fields).filter(([, r]) => !r.derived)) {
        const how = capability(channel, key, state, denied);
        // A profile that already shows the desired value says nothing about who may change it.
        if (how.refusal) {
          const { status } = await evaluate(channel, channelKit(kit, channel.id), key, state, await target(org, brand, kit, channel, key), false);
          how.refusal.profile = { status, provesWriteAccess: false };
        }
        fields.push({ field: key, label: rule.label, required: rule.required, ...providers.diagnose(channel.platform, key, { state, how, requested: consent, provider: channel.providerIdentifier }) });
      }
      return {
        channelId: channel.id, platform: channel.platform, label: definition.label, account: channel.customName || channel.name,
        checkedAt: state?.checkedAt ?? null, granted: state?.scopes ?? null, requested: consent, cost: definition.cost,
        requests: { charged: definition.cost.charged, inspect: 1, applyField: definition.paid ? 3 : null }, fields,
      };
    }));
    return { brandId, live, rules: { version: rules.version, ...rules.age() }, paidRequests: paid.requests, accounts, skipped };
  }
  const linkState = (platform, own) => own.linkAvailable ?? (rules.platforms[platform].fields.website.eligibility ? null : true);
  async function composeAll(org, { brandId, channelIds }) {
    const { brand, kit, channels, skipped } = await scope(org, brandId, channelIds);
    return {
      brandVersion: brand.version, ruleVersion: rules.version, skipped,
      accounts: channels.map((c) => ({
        channelId: c.id, platform: c.platform,
        proposals: compose(c.platform, brand.data, { linkAvailable: linkState(c.platform, channelKit(kit, c.id)), dep }),
      })),
    };
  }
  async function saveSettings(org, a, actor) {
    const { brand, kit, channels } = await scope(org, a.brandId, a.channelId ? [a.channelId] : []);
    if (kit.version !== a.version) stop('version_conflict', 'Le impostazioni del profilo sono cambiate. Rileggile prima di salvare.');
    const next = { ...kit, style: { ...kit.style }, copy: { ...kit.copy } };
    const merge = (into, changes) => {
      for (const [key, value] of Object.entries(changes || {}))
        if (value === null) delete into[key];
        else into[key] = value;
      return into;
    };
    // An empty campaign value turns the shared one off for a single account.
    if (a.attribution && !a.channelId) next.attribution = merge({ ...kit.attribution }, a.attribution);
    merge(next.style, a.style);
    merge(next.copy, a.copy);
    const checks = {};
    if (a.retryWrites && !a.channelId) stop('channel_missing', 'Indica l’account da riprovare.', 400);
    if (a.channelId) {
      if (!channels.length) stop('unsupported_platform', 'Questo social non ha regole per il profilo.', 400);
      const [{ platform }] = channels;
      const own = channelKit(kit, a.channelId);
      const known = rules.platforms[platform].fields;
      for (const key of [...Object.keys(a.fields || {}), ...Object.keys(a.exceptions || {}), ...Object.keys(a.artwork || {})])
        if (!known[key]) stop('field_not_applicable', `${key}: campo non disponibile su ${rules.platforms[platform].label}.`, 400);
      for (const key of Object.keys(a.fields || {}))
        if (known[key].image || known[key].derived) stop('field_not_editable', `${key}: usa un’immagine del kit o verifica l’account.`, 400);
      for (const [slot, id] of Object.entries(a.artwork || {})) {
        if (id === null) continue;
        const row = await store.get(org, id, 'profile-artwork');
        if (row.data.brandId !== a.brandId || row.data.channelId !== a.channelId || row.data.slot !== slot) fail('Elemento non trovato.', 404);
        if (!row.data.passed) stop('artwork_blocked', 'Questa immagine non ha superato i controlli.');
      }
      own.fields = merge({ ...own.fields }, a.fields);
      own.artwork = merge({ ...own.artwork }, a.artwork);
      own.exceptions = merge({ ...own.exceptions }, Object.fromEntries(Object.entries(a.exceptions || {}).map(([key, reason]) =>
        [key, reason === null ? null : { reason, at: new Date().toISOString(), by: actor }])));
      if (a.linkAvailable !== undefined) own.linkAvailable = a.linkAvailable;
      if (a.attribution) own.attribution = merge({ ...own.attribution }, a.attribution);
      next.channels = { ...kit.channels, [a.channelId]: own };
      for (const [key, value] of Object.entries(own.fields))
        if (!known[key].link) checks[key] = checkText(platform, key, value, { linkAvailable: linkState(platform, own), dep });
    }
    const saved = await saveKit(org, brand.id, next);
    if (a.retryWrites) await saveDenials(org, brand.id, channels[0], (record) => a.retryWrites.forEach((key) => resolve(record, key, 'owner_reset')));
    return { kitVersion: saved.version, checks };
  }

  const publicPlan = ({ id, version, data }, validity = {}) => ({
    id, version, ...data,
    summary: {
      accounts: new Set([...data.items, ...data.unchanged, ...data.notes].map((i) => i.channelId)).size, items: data.items.length,
      api: data.items.filter((i) => i.method === 'api').length, manual: data.items.filter((i) => i.method !== 'api').length,
      blocked: data.items.filter((i) => i.blocked).length, approved: data.items.filter((i) => i.approval).length, unchanged: data.unchanged.length,
    },
    items: data.items.map(({ after: { folder, ...after }, ...item }) => ({ ...item, after, invalid: validity[item.id] || [] })),
  });
  // Text and URL values are bound as shown. Images are bound by checksum.
  const digest = (planKey, item) => sha256(JSON.stringify([
    planKey, item.channelId, item.externalId, item.field, item.method, item.snapshot, item.ruleVersion, targetHash(item.after), item.website?.finalUrl ?? null,
  ]));
  const snapshotHash = (channel, key, seen) => sha256(JSON.stringify([
    channel.internalId, key, seen?.state === 'read' ? (seen.value?.sha256 ?? seen.value) : null,
  ]));
  async function plan(org, a, actor) {
    const { brand, kit, channels, skipped } = await scope(org, a.brandId, a.channelIds);
    const paid = payment(channels, a.paidChannelIds);
    let restore;
    if (a.restoreWriteId) {
      const row = await store.get(org, a.restoreWriteId, 'profile-write');
      if (row.data.brandId !== a.brandId) fail('Elemento non trovato.', 404);
      if (!channels.some((c) => c.id === row.data.channelId)) stop('channel_not_assigned', 'Il canale non appartiene a questo brand.', 403);
      if (row.data.before === undefined) stop('nothing_to_restore', 'Questa operazione non ha modificato il profilo.');
      restore = row.data;
    }
    const planKey = randomUUID(), items = [], unchanged = [], notes = [], urls = new Map();
    for (const channel of channels.filter((c) => !restore || c.id === restore.channelId)) {
      const state = await observe(org, a.brandId, channel, paid);
      const own = channelKit(kit, channel.id), denied = await denials(org, a.brandId, channel);
      for (const [key, rule] of Object.entries(rules.platforms[channel.platform].fields)) {
        if (rule.derived || (a.fields && !a.fields.includes(key)) || (restore && restore.field !== key)) continue;
        let wanted;
        if (!restore) wanted = await target(org, brand, kit, channel, key);
        else if (!rule.image) wanted = { origin: 'restore', value: restore.before };
        else if (restore.before) wanted = { origin: 'restore', name: restore.before.sha256, sha256: restore.before.sha256, mime: restore.before.mime, folder: 'observed' };
        const { status, link } = await evaluate(channel, own, key, state, wanted, true);
        const ref = { channelId: channel.id, platform: channel.platform, field: key, status };
        if (status === 'not_applicable') {
          notes.push({ ...ref, code: 'not_applicable' });
          continue;
        }
        if (!wanted) {
          if (rule.required && !rule.targetOptional) notes.push({ ...ref, code: 'no_target' });
          continue;
        }
        if (['matching', 'owner_evidence'].includes(status)) {
          unchanged.push(ref);
          continue;
        }
        const checks = [];
        const how = capability(channel, key, state, denied);
        if (state.reconnect) checks.push(block('reconnect_required', 'Ricollega l’account prima di applicare. Il kit manuale resta disponibile.'));
        else if (state.withheld) checks.push(warn('paid_read_skipped', paidRequired().message + ' Controlla il valore attuale sul profilo.'));
        else if (!state.ok) checks.push(block('provider_unavailable', state.error.message));
        else if (state.fields[key]?.state !== 'read') checks.push(warn('current_unknown', 'Il valore attuale non è leggibile: controllalo sul profilo prima di cambiarlo.'));
        if (how.code === 'permission_denied') checks.push(warn('permission_denied', `Il social ha rifiutato questa modifica${how.providerCode ? ` (errore ${how.providerCode})` : ''}: usa la procedura manuale.`));
        checks.push(...(state.cautions[key] || []).map((c) => warn(c.code, c.message)));
        if (rules.age().stale) checks.push(warn('rules_stale', 'Le regole di questo social vanno ricontrollate.'));
        if (key === 'handle') checks.push(warn('handle_change', 'Cambiare il nome utente può interrompere i link esistenti.'));
        let text, website, value = wanted.value;
        if (rule.image) {
          const [minimum] = rules.platforms[channel.platform][key].min;
          if (restore && (restore.before.width < minimum || !['image/png', 'image/jpeg'].includes(wanted.mime)))
            checks.push(block('restore_not_usable', 'Il provider ha fornito una copia troppo piccola dell’immagine precedente. Usa il file originale.'));
          if (wanted.row) {
            checks.push(...wanted.row.data.violations, ...wanted.row.data.warnings);
            if (!(await artworkCurrent(org, brand, kit, wanted.row))) checks.push(block('artwork_outdated', 'Logo, stile o testo sono cambiati: prepara una nuova immagine.'));
          }
        } else if (rule.link && wanted.value) {
          const seen = state.fields[key]?.state === 'read' ? state.fields[key].value : null;
          // Measurement values and other links on the profile are carried over.
          if (seen && !restore) value = mergeLink(seen, wanted.value, wanted.configured, rule.links === 'many');
          const [address = value] = linkList(value);
          if (!urls.has(address)) urls.set(address, await checkUrl(address, dispatcher()));
          const { issues, ...detail } = urls.get(address);
          website = detail;
          checks.push(...issues);
          if (rule.limit && [...value].length > rule.limit.max) checks.push((rule.limit.kind === 'requirement' ? block : warn)('url_too_long', `Indirizzo lungo ${[...value].length} caratteri: il limite indicato è ${rule.limit.max}.`));
          if (link?.replaced.length && !restore) checks.push(warn('tracking_replaced', `I valori di misurazione ${link.replaced.join(', ')} già presenti vengono sostituiti.`));
          if (link?.kept.length && value !== wanted.value) checks.push(warn('tracking_kept', `I valori di misurazione ${link.kept.join(', ')} già presenti restano invariati.`));
          if (link?.redirect?.code) checks.push(warn('scheme_unverified', 'Sul profilo l’indirizzo inizia con http:// e non risulta un passaggio automatico a https://.'));
          if (rule.links === 'first') checks.push(warn('other_links_unknown', 'Il profilo può avere altri link che non si leggono da qui: aggiorna il primo e lascia gli altri.'));
          else if (link?.others.length && rule.links === 'many') checks.push(warn('other_links_kept', 'Gli altri link già presenti restano nel campo.'));
          if (linkState(channel.platform, own) === false) checks.push(block('link_unavailable', 'Questo account non può mostrare un link.'));
          else if (linkState(channel.platform, own) === null) checks.push(warn('link_unconfirmed', 'Verifica che l’account possa mostrare un link cliccabile.'));
        } else if (wanted.value) {
          const { issues, ...detail } = checkText(channel.platform, key, wanted.value, { linkAvailable: linkState(channel.platform, own), dep });
          text = detail;
          checks.push(...issues);
        }
        // A text beyond the limit of the API keeps its full length and is entered by hand.
        const method = checks.some((c) => c.code === 'text_too_long' && c.scope === 'api') ? 'manual' : how.method;
        if (method === 'api' && !how.verified) checks.push(warn('write_unverified', 'Il social non documenta il permesso esatto: prova un campo alla volta e controlla il risultato.'));
        const seen = state.fields[key];
        const item = {
          id: randomUUID(), channelId: channel.id, externalId: channel.internalId, platform: channel.platform,
          account: channel.customName || channel.name, handle: state.fields.handle?.value || null, url: state.url,
          field: key, label: rule.label, status, method, methodReason: method === how.method ? how.code ?? null : 'api_text_limit',
          ...(how.missing ? { missingPermissions: how.missing } : {}),
          before: { state: seen?.state ?? (state.withheld ? 'skipped' : 'unreadable'), value: (seen?.state === 'read' ? seen : seen?.last)?.value ?? null, readAt: (seen?.state === 'read' ? seen : seen?.last)?.readAt ?? null },
          ...(link ? { link } : {}),
          after: wanted.value !== undefined ? { origin: wanted.origin, value, ...(value !== wanted.value ? { requested: wanted.value } : {}), ...(wanted.configured ? { configured: wanted.configured } : {}) }
            : { origin: wanted.origin, artworkId: wanted.artworkId, name: wanted.name, sha256: wanted.sha256, mime: wanted.mime, folder: wanted.folder },
          ...(text ? { text } : {}), ...(website ? { website } : {}),
          checks, blocked: checks.some((c) => c.severity === 'block'),
          snapshot: snapshotHash(channel, key, seen), ruleVersion: rules.version, sourceVersion: brand.version, approval: null,
        };
        items.push({ ...item, digest: digest(planKey, item) });
      }
    }
    const row = await store.save(org, null, 'profile-plan', {
      brandId: a.brandId, key: planKey, ruleVersion: rules.version, sourceVersion: brand.version, restoreWriteId: a.restoreWriteId ?? null,
      createdAt: new Date().toISOString(), createdBy: actor, expiresAt: new Date(Date.now() + 7 * DAY).toISOString(),
      items, unchanged, notes, skipped,
    });
    return { ...publicPlan(row), paidRequests: paid.requests };
  }
  async function invalidity(org, brand, kit, linked, data) {
    const reasons = {};
    for (const item of data.items) {
      const list = (reasons[item.id] = []);
      const add = (code, message) => list.push({ code, message });
      const channel = linked.find((c) => c.id === item.channelId);
      if (!channel) { add('channel_moved', 'Il canale non appartiene più a questo brand.'); continue; }
      if (Date.parse(data.expiresAt) < Date.now()) add('plan_expired', 'Il confronto è scaduto.');
      if (item.ruleVersion !== rules.version) add('rules_changed', 'Le regole del profilo sono cambiate.');
      if (item.after.origin === 'restore') continue;
      const wanted = await target(org, brand, kit, channel, item.field);
      if (!wanted || targetHash(wanted) !== requestedHash(item.after)) add('target_changed', 'Il valore desiderato è cambiato.');
      else if (wanted.row && !(await artworkCurrent(org, brand, kit, wanted.row))) add('artwork_outdated', 'Logo, stile o testo sono cambiati.');
      else if (wanted.value && !rules.platforms[item.platform].fields[item.field].link &&
        checkText(item.platform, item.field, wanted.value, { linkAvailable: linkState(item.platform, channelKit(kit, item.channelId)), dep }).issues.some((c) => c.severity === 'block') && !item.blocked)
        add('checks_changed', 'I controlli sul testo sono cambiati.');
    }
    return reasons;
  }
  async function openPlan(org, brandId, planId) {
    const context = await scope(org, brandId);
    const row = await store.get(org, planId, 'profile-plan');
    if (row.data.brandId !== brandId) fail('Elemento non trovato.', 404);
    return { ...context, row, invalid: await invalidity(org, context.brand, context.kit, context.channels, row.data) };
  }
  function pick(row, wanted) {
    if (new Set(wanted.map((i) => i.id)).size !== wanted.length) stop('duplicate_items', 'Un campo compare più volte.', 400);
    return wanted.map(({ id, digest: value }) => {
      const item = row.data.items.find((i) => i.id === id);
      if (!item) stop('item_not_found', 'Campo non presente in questo confronto.', 404);
      if (item.digest !== value) stop('digest_mismatch', 'L’approvazione non corrisponde alla modifica mostrata. Rileggi il confronto.');
      return item;
    });
  }
  async function planGet(org, { brandId, planId }) {
    if (planId) {
      const { row, invalid } = await openPlan(org, brandId, planId);
      const writes = (await store.list(org, 'profile-write', brandId)).filter((w) => w.data.planId === planId);
      return { ...publicPlan(row, invalid), writes: writes.map(publicWrite) };
    }
    await store.get(org, brandId, 'brand');
    return (await store.list(org, 'profile-plan', brandId)).slice(0, 50).map(({ id, version, data }) => ({
      id, version, createdAt: data.createdAt, expiresAt: data.expiresAt, restoreWriteId: data.restoreWriteId,
      items: data.items.length, approved: data.items.filter((i) => i.approval).length, blocked: data.items.filter((i) => i.blocked).length,
    }));
  }
  async function review(org, a, actor) {
    const { row, invalid } = await openPlan(org, a.brandId, a.planId);
    const chosen = pick(row, a.items);
    if (a.approved)
      for (const item of chosen) {
        if (item.blocked) stop('item_blocked', `${item.label} (${item.account}): ${item.checks.find((c) => c.severity === 'block').message}`);
        if (invalid[item.id].length) stop('stale_approval', `${item.label} (${item.account}): ${invalid[item.id][0].message} Prepara un nuovo confronto.`);
      }
    const at = new Date().toISOString();
    const items = row.data.items.map((item) => !chosen.includes(item) ? item : {
      ...item, approval: a.approved ? { digest: item.digest, at, by: actor } : null,
      feedback: a.approved ? undefined : a.feedback || undefined,
    });
    const saved = await store.save(org, row.id, 'profile-plan', { ...row.data, items, reviewedAt: at }, a.version);
    return publicPlan(saved, invalid);
  }

  const publicWrite = ({ id, data }) => ({
    writeId: id, itemId: data.itemId, channelId: data.channelId, field: data.field, outcome: data.status,
    at: data.finishedAt ?? data.startedAt, attempts: data.attempts, alreadyApplied: !!data.alreadyApplied, error: data.error ?? null, ...(data.fallback && data.status === 'failed' ? { fallback: data.fallback } : {}),
    restorable: data.before !== undefined && data.status !== 'failed' && data.status !== 'conflict',
  });
  async function current(org, brandId, channel, item, paid) {
    const rule = rules.platforms[item.platform].fields[item.field];
    const state = await observe(org, brandId, channel, paid);
    const seen = state.fields[item.field];
    const readable = state.ok && seen?.state === 'read';
    const result = !readable ? null
      : empty(seen.value) ? (item.after.value === '' ? 'matching' : 'different')
      : item.after.value === '' ? 'different' : (await compare(rule, seen, item.after, true)).status;
    return { state, seen, readable, result };
  }
  const untouchedSince = async (channel, item, now) => snapshotHash(channel, item.field, now.seen) === item.snapshot ||
    (!!rules.platforms[item.platform].fields[item.field].image && !!now.seen.value && !!item.before.value &&
      (await artwork.similarity(filePath('observed', now.seen.value.sha256), filePath('observed', item.before.value.sha256))) === 'matching');
  async function applyItem(org, brandId, planId, item, channel, retry, paid) {
    const id = 'profile-write:' + item.digest;
    if (withheld(channel, paid)) {
      const done = (await store.list(org, 'profile-write', brandId)).find((w) => w.id === id && w.data.status === 'verified');
      return done ? { ...publicWrite(done), duplicate: true }
        : { outcome: 'skipped', error: paidRequired(), manual: rules.platforms[item.platform].fields[item.field].manual };
    }
    const rule = rules.platforms[item.platform].fields[item.field];
    const start = { brandId, planId, itemId: item.id, channelId: item.channelId, field: item.field, status: 'started', startedAt: new Date().toISOString(), attempts: 1, after: item.after };
    // The approval digest is the primary key, so one approval can hold one write.
    let row = await store.create(org, id, 'profile-write', start);
    let previous;
    if (!row) {
      row = await store.get(org, id, 'profile-write');
      previous = row.data;
      if (previous.status === 'verified') return { ...publicWrite(row), duplicate: true };
      if (previous.status === 'started' && Date.now() - Date.parse(previous.startedAt) < 180000)
        return { ...publicWrite(row), outcome: 'in_progress' };
      row = await store.save(org, id, 'profile-write', { ...previous, status: 'started', startedAt: start.startedAt, attempts: previous.attempts + 1 }, row.version);
    }
    const finish = async (status, extra = {}) => {
      const data = { ...row.data, error: null, fallback: undefined, ...extra, status, finishedAt: new Date().toISOString() };
      return publicWrite(await store.save(org, id, 'profile-write', data, row.version));
    };
    const read = () => current(org, brandId, channel, item, paid);
    const now = await read();
    if (!now.readable) return finish('failed', { error: now.state.error ?? { code: now.seen?.code ?? 'unreadable', message: 'Il valore attuale non è leggibile.' } });
    if (now.result === 'matching') return finish('verified', { alreadyApplied: !previous?.sent });
    const untouched = await untouchedSince(channel, item, now);
    if (previous?.sent && now.result === 'needs_review') return finish('needs_review', { error: { code: 'visual_review', message: 'L’immagine è simile ma va confermata a occhio.' } });
    if (!untouched) return finish('conflict', { error: staleSnapshot });
    // An accepted request may still be propagating: never repeat it by default.
    if (previous?.sent && !retry) return finish('unverified', { error: { code: 'not_visible_yet', message: 'Il provider ha accettato la modifica ma non la mostra ancora. Ripeti la verifica più tardi.' } });
    // A refusal stands until the connection changes, the owner clears it or this
    // call asks for a retry. Repeating the same call sends nothing.
    const how = capability(channel, item.field, now.state, await denials(org, brandId, channel));
    if (how.code === 'permission_denied' && !retry)
      return finish('failed', { attempts: previous?.attempts ?? 0, fallback: 'manual', error: { code: how.code, message: messages.permission_denied, providerCode: how.providerCode, ...(how.required ? { required: how.required } : {}) } });
    const value = item.after.value !== undefined ? item.after.value
      : { name: item.after.name, mime: item.after.mime, data: await fs.readFile(filePath(item.after.folder, item.after.name)) };
    if (item.after.sha256 && sha256(value.data) !== item.after.sha256) return finish('failed', { error: { code: 'file_changed', message: 'Il file approvato non corrisponde più.' } });
    // Recorded before the request, so a crash cannot look like an unsent change.
    row = await store.save(org, id, 'profile-write', { ...row.data, before: now.seen.value, sent: true }, row.version);
    const result = await providers.write(org, channel, item.field, value, paid);
    if (!result.accepted && !result.uncertain) {
      // Remembered per field, so the next review starts from what really happened.
      if (denialCodes.includes(result.error.code))
        await saveDenials(org, brandId, channel, ({ fields, resolved }) => {
          fields[item.field] = { code: result.error.code, providerCode: result.error.providerCode, required: result.error.required, review: result.error.review, at: new Date().toISOString(), source: 'write', writeId: id, grant: result.grant ?? null, scopes: now.state.scopes };
          delete resolved[item.field];
        });
      return finish('failed', { sent: false, before: undefined, error: result.error, fallback: 'manual' });
    }
    if ((await denials(org, brandId, channel)).fields[item.field]) await saveDenials(org, brandId, channel, (record) => resolve(record, item.field, 'write_accepted'));
    await supersede(org, brandId, item);
    let after;
    // One readback where each read is charged.
    for (const wait of rules.platforms[item.platform].paid ? [1500] : [0, 1500, 4000]) {
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      after = await read();
      if (after.result === 'matching') return finish('verified');
    }
    return after.result === 'needs_review'
      ? finish('needs_review', { error: { code: 'visual_review', message: 'L’immagine è simile ma va confermata a occhio.' } })
      : finish('unverified', { error: result.error ?? { code: 'not_visible_yet', message: 'Il provider ha accettato la modifica ma non la mostra ancora. Ripeti la verifica più tardi.' } });
  }
  // The profile changed through the API, so an earlier manual confirmation is history.
  async function supersede(org, brandId, item) {
    if (!channelKit(await readKit(org, brandId), item.channelId).evidence[item.field]) return;
    await editChannel(org, brandId, item.channelId, (own) => {
      own.evidence = { ...own.evidence, [item.field]: { ...own.evidence[item.field], supersededAt: new Date().toISOString() } };
    });
  }
  // The same checks as a real run, with no write and no write record.
  async function rehearse(org, brandId, channels, chosen, invalid, { retry, paid }) {
    const results = [];
    for (const item of chosen) {
      const { manual } = rules.platforms[item.platform].fields[item.field];
      const channel = channels.find((c) => c.id === item.channelId);
      const ref = { itemId: item.id, channelId: item.channelId, platform: item.platform, field: item.field };
      const answer = async () => {
        if (item.approval?.digest !== item.digest) return { outcome: 'blocked', error: { code: 'approval_missing', message: 'Manca l’approvazione.' } };
        if (invalid[item.id].length) return { outcome: 'blocked', error: { code: 'stale_approval', message: invalid[item.id][0].message } };
        if (item.method !== 'api') return { outcome: 'manual_required', reason: item.methodReason, manual };
        if (channel.disabled) return { outcome: 'blocked', error: { code: 'channel_disabled', message: 'Il canale è disattivato.' } };
        if (withheld(channel, paid)) return { outcome: 'skipped', error: paidRequired(), manual };
        const now = await current(org, brandId, channel, item, paid);
        if (!now.readable) return { outcome: 'blocked', error: now.state.error ?? { code: 'unreadable', message: 'Il valore attuale non è leggibile.' }, manual };
        if (now.result === 'matching') return { outcome: 'already_applied' };
        if (!(await untouchedSince(channel, item, now))) return { outcome: 'conflict', error: staleSnapshot };
        const how = capability(channel, item.field, now.state, await denials(org, brandId, channel));
        if (how.code === 'permission_denied' && !retry) return { outcome: 'manual_required', reason: how.code, error: { code: how.code, message: messages.permission_denied, providerCode: how.providerCode }, manual };
        return { outcome: 'would_apply', ...(how.method === 'api' ? {} : { risk: { code: how.code, providerCode: how.providerCode, missing: how.missing }, manual }) };
      };
      results.push({ ...ref, ...(await answer()) });
    }
    return results;
  }
  async function apply(org, a) {
    const { row, invalid, channels } = await openPlan(org, a.brandId, a.planId);
    const chosen = pick(row, a.items);
    const paid = payment(channels, a.paidChannelIds);
    if (a.dryRun) {
      const results = await rehearse(org, a.brandId, channels, chosen, invalid, { retry: a.retry, paid });
      const count = (outcome) => results.filter((r) => r.outcome === outcome).length;
      return { planId: row.id, dryRun: true, status: 'dry_run', wouldApply: count('would_apply'), total: results.length, paidRequests: paid.requests, results };
    }
    if (a.confirm !== true) stop('confirmation_missing', 'Conferma esplicita richiesta.', 400);
    // Validate the entire request first: one missing approval stops every write.
    for (const item of chosen) {
      if (item.approval?.digest !== item.digest) stop('approval_missing', `${item.label} (${item.account}): manca l’approvazione.`);
      if (invalid[item.id].length) stop('stale_approval', `${item.label} (${item.account}): ${invalid[item.id][0].message} Prepara un nuovo confronto.`);
    }
    const locks = [...new Set(chosen.map((i) => org + ':' + i.channelId))];
    if (locks.some((l) => applying.has(l))) stop('in_progress', 'È già in corso un aggiornamento su questo account.');
    locks.forEach((l) => applying.add(l));
    const results = [];
    try {
      for (const item of chosen) {
        const ref = { itemId: item.id, channelId: item.channelId, platform: item.platform, field: item.field };
        if (item.method !== 'api') {
          results.push({ ...ref, outcome: 'manual_required', reason: item.methodReason, manual: rules.platforms[item.platform].fields[item.field].manual });
          continue;
        }
        const channel = channels.find((c) => c.id === item.channelId);
        if (channel.disabled) {
          results.push({ ...ref, outcome: 'failed', error: { code: 'channel_disabled', message: 'Il canale è disattivato.' } });
          continue;
        }
        const outcome = await applyItem(org, a.brandId, row.id, item, channel, a.retry, paid).catch((error) => {
          console.error('[Brand Folio] profile write', error.status || error.code || error.name);
          return { outcome: 'unverified', error: { code: 'uncertain', message: 'Esito non confermato. Verifica lo stato prima di riprovare.' } };
        });
        results.push({ ...ref, ...outcome, ...(outcome.fallback ? { manual: rules.platforms[item.platform].fields[item.field].manual } : {}) });
      }
    } finally {
      locks.forEach((l) => applying.delete(l));
    }
    const done = results.filter((r) => r.outcome === 'verified').length;
    return { planId: row.id, status: done === results.length ? 'complete' : done ? 'partial' : 'incomplete', verified: done, total: results.length, paidRequests: paid.requests, results };
  }
  async function evidence(org, a, actor) {
    const { row } = await openPlan(org, a.brandId, a.planId);
    const [item] = pick(row, [{ id: a.itemId, digest: a.digest }]);
    const observed = Date.parse(a.observedAt);
    if (observed > Date.now() + 60000 || observed < Date.parse(row.data.createdAt)) stop('invalid_evidence_date', 'La data deve essere successiva al confronto e non futura.', 400);
    const hard = item.checks.find((c) => c.severity === 'block' && !['reconnect_required', 'provider_unavailable'].includes(c.code));
    if (hard) stop('item_blocked', hard.message);
    if (a.screenshotAssetId) {
      const asset = await store.get(org, a.screenshotAssetId, 'asset');
      if (asset.data.brandId !== a.brandId) fail('Elemento non trovato.', 404);
    }
    await editChannel(org, a.brandId, item.channelId, (own) => {
      own.evidence = { ...own.evidence, [item.field]: {
        target: requestedHash(item.after), externalId: item.externalId, observedAt: new Date(observed).toISOString(), note: a.note,
        screenshotAssetId: a.screenshotAssetId ?? null, recordedAt: new Date().toISOString(), by: actor, planId: row.id, itemId: item.id,
      } };
    }, a.screenshotAssetId);
    const readable = !rules.platforms[item.platform].paid && rules.platforms[item.platform].fields[item.field].read !== 'unsupported';
    return { ok: true, channelId: item.channelId, field: item.field, verifiedByProvider: false,
      ...(readable ? { next: { code: 'inspect_again', tool: 'brandProfileInspect', message: 'Questo campo è leggibile: conferma con una nuova lettura.' } } : {}) };
  }
  // What is left to do for one reviewed field. Every field has exactly one state,
  // taken from the same reading, evidence and exceptions as the audit.
  async function progress(org, context, item, write) {
    const { brand, kit, channels, invalid } = context;
    const channel = channels.find((c) => c.id === item.channelId), sent = write?.data.status === 'verified';
    if (!channel) return { state: sent ? 'done' : 'blocked' };
    const own = channelKit(kit, channel.id), seen = await snapshot(org, brand.id, channel);
    const state = seen && withheld(channel, { channelIds: [] }) ? { ...seen, withheld: true } : seen;
    if (item.after.origin !== 'restore') {
      const wanted = item.after.value !== undefined ? { value: item.after.requested ?? item.after.value, configured: item.after.configured } : item.after;
      const { status } = await evaluate(channel, own, item.field, state, wanted, false);
      if (['matching', 'owner_evidence'].includes(status)) return { state: 'done' };
      // A newer reading outweighs an earlier success.
      if (sent && ['missing', 'different'].includes(status) && Date.parse(state.fields[item.field].readAt) > Date.parse(write.data.finishedAt))
        return { state: 'blocked', reason: { code: 'changed_after_write', message: 'Il profilo è cambiato dopo la modifica. Prepara un nuovo confronto.' } };
      if (!sent && own.exceptions[item.field]) return { state: 'excepted' };
    }
    if (sent) return { state: 'done' };
    if (item.blocked || invalid[item.id].length) return { state: 'blocked' };
    // A field planned as manual because of a refusal still says which refusal.
    if (item.method !== 'api' && item.methodReason !== 'permission_denied') return { state: 'manual' };
    const how = capability(channel, item.field, state, await denials(org, brand.id, channel));
    if (how.code === 'permission_denied')
      return { state: 'manual', refusal: { providerCode: how.providerCode, at: how.deniedAt, ...(how.required ? { required: how.required } : {}), source: how.refusal.source, connection: how.refusal.connection, automaticRetry: false, next: { code: 'check_app_access', tool: 'brandProfilePermissions', message: 'Aggiorna il campo a mano. Prima di riprovare dalla API controlla l’accesso dell’app.' } } };
    if (item.method !== 'api') return { state: 'manual' };
    // Once a refusal is cleared, the approved field can go through the API again.
    return { state: write?.data.fallback === 'manual' && !denialCodes.includes(write.data.error?.code) ? 'manual' : 'api' };
  }
  async function kitExport(org, { brandId, planId, all }) {
    const context = await openPlan(org, brandId, planId), { row, invalid, brand } = context;
    const writes = new Map((await store.list(org, 'profile-write', brandId)).filter((w) => w.data.planId === planId).map((w) => [w.data.itemId, w]));
    const accounts = [], remaining = { manual: 0, api: 0, blocked: 0, excepted: 0, done: 0 }, blocked = [];
    for (const item of row.data.items) {
      const { state, reason, refusal } = await progress(org, context, item, writes.get(item.id));
      remaining[state]++;
      if (state === 'blocked') blocked.push({ itemId: item.id, channelId: item.channelId, field: item.field, reasons: [...(reason ? [reason] : []), ...invalid[item.id], ...item.checks.filter((c) => c.severity === 'block')].filter((r, i, all) => all.findIndex((x) => x.code === r.code) === i) });
      if (!all && state !== 'manual') continue;
      let account = accounts.find((x) => x.channelId === item.channelId);
      if (!account) accounts.push((account = { channelId: item.channelId, platform: item.platform, account: item.account, handle: item.handle, url: item.url, items: [], files: [] }));
      const { steps, url } = rules.platforms[item.platform].fields[item.field].manual;
      const manualUrl = item.platform === 'linkedin-page' && item.url ? item.url : url;
      const before = item.before.value;
      account.items.push({
        itemId: item.id, digest: item.digest, field: item.field, label: item.label, state, method: state === 'manual' ? 'manual' : item.method, methodReason: refusal ? 'permission_denied' : writes.get(item.id)?.data.error?.code ?? item.methodReason, ...(refusal ? { refusal } : {}),
        approved: !!item.approval, blocked: item.blocked, invalid: invalid[item.id], checks: item.checks,
        ...(item.after.value !== undefined ? { copy: item.after.value } : { file: item.after.name }),
        manual: { url: manualUrl, steps: steps.map((step) => step.replace(/(?:avatar|cover)\.png/, item.after.name ?? '$&')), ...(typeof before === 'string' ? { currentText: before, readAt: item.before.readAt } : {}) },
        // Enough to undo the change by hand. Unknown stays unknown.
        rollback: { known: item.before.readAt !== null, readAt: item.before.readAt, ...(before?.sha256 ? { file: 'before-' + item.id } : item.before.readAt !== null ? { copy: before ?? '' } : {}) },
      });
      if (before?.sha256) account.files.push({ ref: row.id, name: 'before-' + item.id, role: 'rollback', mime: before.mime, width: before.width, height: before.height, sha256: before.sha256, note: 'Immagine letta dal profilo prima della modifica. Può essere più piccola dell’originale.' });
      if (item.after.artworkId) {
        const art = await store.get(org, item.after.artworkId, 'profile-artwork');
        account.files.push(...art.data.files.map(({ name, role, mime, width, height, bytes, sha256: hash, note }) => ({
          ref: art.id, name, role, mime, width, height, bytes, sha256: hash, ...(note ? { note } : {}),
        })));
        if (art.data.brief) account.briefs = { ...account.briefs, [item.field]: art.data.brief };
      } else if (item.after.sha256)
        account.files.push({ ref: row.id, name: item.id, role: 'clean', mime: item.after.mime, sha256: item.after.sha256, note: 'Immagine precedente da ripristinare.' });
    }
    return {
      planId: row.id, brandId, brand: brand.data.name, ruleVersion: row.data.ruleVersion, sourceVersion: row.data.sourceVersion,
      createdAt: row.data.createdAt, reviewedAt: row.data.reviewedAt ?? null, exportedAt: new Date().toISOString(), scope: all ? 'all' : 'outstanding', total: row.data.items.length, remaining, blocked, accounts,
    };
  }
  // One call from brand identity to one review. It only fills what is missing or
  // outdated: text already chosen for an account is never replaced.
  async function prepare(org, a, actor) {
    const { brand, kit, channels } = await scope(org, a.brandId, a.channelIds);
    if (a.version && brand.version !== a.version) fail('Brand modificato. Rileggi il brand.', 409);
    payment(channels, a.paidChannelIds);
    const problems = [], artworkDone = [], copy = [];
    for (const [slot, assetId] of [['avatar', a.avatarAssetId], ['cover', a.coverAssetId]]) {
      // A member's face is not the brand logo. Require a chosen photo.
      const targets = channels.filter((c) => rules.platforms[c.platform][slot] &&
        (slot !== 'avatar' || c.platform !== 'linkedin' || assetId));
      if (!targets.length) continue;
      if (assetId) {
        const options = { fit: slot === 'avatar' ? a.avatarFit : a.coverFit, regions: slot === 'cover' ? a.coverRegions : undefined, background: a.background };
        // Repeating the call must not add versions of the same picture.
        const pending = [];
        for (const channel of targets) {
          const chosen = channelKit(kit, channel.id).artwork[slot];
          const row = chosen && (await store.get(org, chosen, 'profile-artwork'));
          const same = row?.data.options.sourceAssetId === assetId && ['fit', 'background'].every((key) => row.data.options[key] === options[key]) && JSON.stringify(ordered(row.data.options.regions)) === JSON.stringify(ordered(options.regions));
          if (!same || !(await artworkCurrent(org, brand, kit, row))) pending.push(channel.id);
        }
        if (!pending.length) continue;
        const { accounts } = await selectArtwork(org, { ...options, brandId: a.brandId, assetId, slot, channelIds: pending });
        for (const { channelId, platform, artworkId, selected, violations } of accounts) {
          artworkDone.push({ channelId, platform, slot, artworkId, selected, source: 'custom' });
          problems.push(...violations.map((v) => ({ channelId, platform, field: slot, ...v })));
        }
        continue;
      }
      for (const channel of targets) {
        const ref = { channelId: channel.id, platform: channel.platform };
        const chosen = channelKit(kit, channel.id).artwork[slot];
        const row = chosen && (await store.get(org, chosen, 'profile-artwork'));
        if (row && (await artworkCurrent(org, brand, kit, row))) continue;
        try {
          const made = await createProfileArtwork(org, {
            ...(row?.data.options ?? (slot === 'cover' ? { headline: a.headline, message: a.message } : {})),
            brandId: a.brandId, channelId: channel.id, version: brand.version, kind: slot === 'avatar' ? 'avatar' : 'banner', name: row?.data.name ?? `${rules.platforms[channel.platform].label} ${slot}`,
          });
          artworkDone.push({ ...ref, slot, artworkId: made.id, selected: made.selected, source: row ? 'refreshed' : 'brand' });
          problems.push(...made.data.violations.map((v) => ({ ...ref, field: slot, ...v })));
        } catch (error) {
          if (!error.status) throw error;
          const [code, message] = error.message.split(' · ');
          problems.push({ ...ref, field: slot, code: message ? code : 'artwork_failed', severity: 'block', message: message ?? code });
        }
      }
    }
    for (const channel of channels) {
      const own = channelKit(await readKit(org, a.brandId), channel.id);
      const proposals = compose(channel.platform, brand.data, { linkAvailable: linkState(channel.platform, own), dep });
      for (const key of ['bio', 'description']) {
        const rule = rules.platforms[channel.platform].fields[key];
        // Text written by an earlier preparation follows the brand until someone edits it.
        const draft = own.fields[key] !== undefined && own.drafts[key] === own.fields[key];
        if (!rule?.required || (!draft && (await target(org, brand, kit, channel, key)))) continue;
        const usable = proposals.filter((p) => p.field === key && !p.issues.some((i) => i.severity === 'block'));
        const pick = (draft && a.addressInBio === undefined && usable.find((p) => p.value === own.fields[key])) || (a.addressInBio && usable.find((p) => p.variant === 'with_address')) || usable.find((p) => p.variant === 'long');
        if (!pick) {
          problems.push({ channelId: channel.id, platform: channel.platform, field: key, code: 'missing_facts', severity: 'block', message: 'Completa messaggio principale o descrizione del brand.' });
          continue;
        }
        if (draft && pick.value === own.fields[key]) continue;
        await editChannel(org, a.brandId, channel.id, (next) => {
          if (next.fields[key] !== own.fields[key]) return;
          next.fields = { ...next.fields, [key]: pick.value };
          next.drafts = { ...next.drafts, [key]: pick.value };
        });
        copy.push({ channelId: channel.id, platform: channel.platform, field: key, variant: pick.variant, value: pick.value });
      }
    }
    const review = await plan(org, { brandId: a.brandId, channelIds: a.channelIds, paidChannelIds: a.paidChannelIds }, actor);
    return { setup: { artwork: artworkDone, copy, problems }, review };
  }
  // Every reference is resolved through a record owned by the brand, never a path.
  async function file(org, brandId, ref, name) {
    const owned = async (kind) => {
      const row = (await store.list(org, kind, brandId)).find((r) => r.id === ref);
      return row?.data;
    };
    const art = await owned('profile-artwork');
    if (art) {
      const found = art.files.find((f) => f.name === name);
      if (found) return { path: filePath(art.folder, found.name), ...found };
    }
    const saved = !art && (await owned('profile-plan'));
    const item = saved && saved.items.find((i) => i.id === name && i.after.origin === 'restore' && i.after.sha256);
    if (item) return { path: filePath('observed', item.after.sha256), name, mime: item.after.mime, sha256: item.after.sha256 };
    // The review keeps showing the image it was prepared from, even after a write.
    const before = saved && saved.items.find((i) => 'before-' + i.id === name)?.before.value;
    if (before?.sha256) return { path: filePath('observed', before.sha256), name, mime: before.mime, sha256: before.sha256, width: before.width, height: before.height };
    const { channels } = await scope(org, brandId);
    const channel = channels.find((c) => c.id === ref);
    const seen = channel && ['avatar', 'cover'].includes(name) && (await snapshot(org, brandId, channel))?.fields[name];
    const value = seen?.state === 'read' ? seen.value : seen?.last?.value;
    if (value?.sha256) return { path: filePath('observed', value.sha256), name, mime: value.mime, sha256: value.sha256, width: value.width, height: value.height };
    return fail('Elemento non trovato.', 404);
  }
  async function preview(org, a) {
    const found = await file(org, a.brandId, a.ref, a.name);
    const { path: location, ...metadata } = found;
    const png = await sharp(location).resize(1600, 1600, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    return { ...metadata, structuredContent: metadata, content: [{ type: 'image', mimeType: 'image/png', data: png.toString('base64') }] };
  }
  async function drift(org, a) {
    const { brand, kit, channels } = await scope(org, a.brandId, a.channelIds);
    const before = new Map();
    for (const c of channels) before.set(c.id, await snapshot(org, a.brandId, c));
    const report = await inspect(org, a);
    const accounts = report.accounts.map((account) => ({
      channelId: account.channelId, platform: account.platform, connection: account.connection,
      changes: account.fields.flatMap((f) => {
        const match = before.get(account.channelId)?.fields[f.field]?.lastMatch;
        if (['matching', 'observed', 'owner_evidence', 'no_target', 'not_applicable'].includes(f.status) || (f.status === 'unsupported' && !f.evidence)) return [];
        // Same target as the last confirmed match: the profile moved, not the brand.
        const wanted = f.desired && targetHash(f.desired);
        const cause = f.status === 'unsupported' ? 'changed_in_brand' : unknown.includes(f.status) ? 'not_verifiable'
          : !match ? 'never_aligned' : match.target === wanted ? 'changed_on_provider' : 'changed_in_brand';
        return [{ field: f.field, status: f.status, cause, lastMatchedAt: match?.at ?? null, action: f.action }];
      }),
    }));
    const invalidated = [];
    for (const channel of channels)
      for (const [slot, id] of Object.entries(channelKit(kit, channel.id).artwork)) {
        const row = await store.get(org, id, 'profile-artwork');
        if (!(await artworkCurrent(org, brand, kit, row))) invalidated.push({ channelId: channel.id, slot, artworkId: id, code: 'artwork_outdated' });
      }
    const approvals = [];
    const { channels: linked } = await scope(org, a.brandId);
    for (const row of await store.list(org, 'profile-plan', a.brandId)) {
      if (!row.data.items.some((i) => i.approval)) continue;
      const invalid = await invalidity(org, brand, kit, linked, row.data);
      for (const item of row.data.items) if (item.approval && invalid[item.id].length) approvals.push({ planId: row.id, itemId: item.id, field: item.field, reasons: invalid[item.id] });
    }
    return {
      checkedAt: new Date().toISOString(), live: report.live, paidRequests: report.paidRequests, aligned: !invalidated.length && accounts.every((x) => !x.changes.length),
      accounts, invalidated, approvals, automation: 'none',
    };
  }
  return { inspect, permissions, prepare, selectArtwork, artworkHistory, calibrate, compose: composeAll, save: saveSettings, createArtwork: createProfileArtwork, plan, planGet, review, apply, evidence, kit: kitExport, drift, file, preview };
}
module.exports = { createProfiles };
