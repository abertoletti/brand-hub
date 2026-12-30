// Social profile audit and review. Every request uses an operation shared with agents.
const profileStatus = {
  matching: ['Allineato', 'ok'], observed: ['Letto', 'ok'], owner_evidence: ['Confermato a mano', 'manual'],
  missing: ['Vuoto', 'gap'], different: ['Diverso', 'gap'], needs_review: ['Da guardare', 'gap'], no_target: ['Da definire', 'gap'],
  unreadable: ['Non leggibile', 'unknown'], unsupported: ['Non esposto dal social', 'unknown'], stale: ['Da rileggere', 'unknown'],
  reconnect_required: ['Da ricollegare', 'unknown'], skipped: ['Non letto', 'manual'], exception: ['Eccezione', 'manual'], not_applicable: ['Non previsto', 'manual'], not_checked: ['Mai letto', 'unknown'],
};
const profileOutcome = {
  verified: 'Applicato e verificato', unverified: 'Inviato, non ancora visibile', needs_review: 'Da confermare a occhio',
  conflict: 'Profilo cambiato nel frattempo', failed: 'Non applicato', manual_required: 'Da aggiornare a mano', skipped: 'Saltato: richiesta a pagamento', in_progress: 'In corso',
};
const profileCoverage = {
  apiVerified: ['verificato dal social', 'verificati dal social'], manualEvidence: ['confermato a mano', 'confermati a mano'], presentUnverified: ['presente ma da verificare', 'presenti ma da verificare'],
  different: ['diverso', 'diversi'], missing: ['vuoto', 'vuoti'], unreadable: ['non leggibile', 'non leggibili'],
};
const profileCause = {
  available: ['Disponibile', 'ok'], unsupported: ['Solo a mano', 'manual'], paid_consent: ['A pagamento', 'manual'], reconnect: ['Da ricollegare', 'gap'],
  missing_grant: ['Permesso mancante', 'gap'], account_role: ['Ruolo mancante', 'gap'], not_requested: ['Accesso da controllare', 'unknown'], app_review: ['Revisione richiesta', 'gap'], unknown: ['Causa non nota', 'unknown'],
};
const profileFit = { safe: 'Tieni visibile il contenuto', cover: 'Riempi e ritaglia', contain: 'Mostra tutta l’immagine' };
const campaignLabels = { utm_source: 'Sorgente', utm_medium: 'Mezzo', utm_campaign: 'Campagna', utm_term: 'Termine', utm_content: 'Contenuto' };
const coverageText = (c) => Object.entries(profileCoverage).filter(([key]) => c[key]).map(([key, [one, many]]) => `${c[key]} ${c[key] === 1 ? one : many}`).join(' · ');
const profileCall = (operation, body = {}) =>
  api('/profiles/' + operation, { method: 'POST', body: JSON.stringify({ brandId: brand.id, ...body }) });
const profileFile = (ref, name) =>
  `/hub/api/profiles/${brand.id}/files/${encodeURIComponent(ref)}/${encodeURIComponent(name)}`;
const profileDate = (value) =>
  value ? new Date(value).toLocaleString('it-IT', { dateStyle: 'medium', timeStyle: 'short' }) : 'mai';
const refusalEnd = { owner_reset: 'nuovo tentativo consentito dal proprietario', write_accepted: 'una modifica successiva è stata accettata', connection_renewed: 'l’account è stato ricollegato', access_added: 'il permesso indicato è stato concesso' };
// Active and past refusals read differently, and a matching profile is never a permission.
function profileRefusal(r) {
  if (!r) return [];
  const origin = r.source === 'legacy_write' ? ' Registrato da una versione precedente di Brand Folio.' : '';
  return [r.status === 'active'
    ? `Rifiuto attivo dal ${profileDate(r.at)}${r.providerCode ? ` (errore ${r.providerCode})` : ''}.${origin} Nessun nuovo tentativo automatico.`
    : `Rifiuto del ${profileDate(r.at)}${r.providerCode ? ` (errore ${r.providerCode})` : ''} non più attivo: ${refusalEnd[r.resolution.code]}.${origin}`,
  ...(r.uncertainty ? [(r.boundAt ? `Collegamento associato il ${profileDate(r.boundAt)}. ` : '') + r.uncertainty] : []),
  ...(r.status === 'active' && r.profile?.status === 'matching' ? ['Il profilo mostra già il valore desiderato, impostato senza questa modifica: non dimostra che l’app possa modificarlo.'] : [])];
}
function profileBadge(status) {
  const [label, tone] = profileStatus[status] || [status, 'unknown'];
  return `<span class="badge profile-${tone}">${esc(label)}</span>`;
}
function profileValue(value, ref, name) {
  if (value === null || value === undefined) return '<span class="muted">Non disponibile</span>';
  if (typeof value === 'object') return `<img class="profile-image" src="${profileFile(ref, name)}?v=${value.sha256}" alt="Immagine attuale" loading="lazy">`;
  return value ? `<span class="profile-text">${esc(value)}</span>` : '<span class="muted">Vuoto</span>';
}
function profileTarget(target, ref) {
  if (!target) return '<span class="muted">Nessun valore</span>';
  return target.value !== undefined
    ? profileValue(target.value)
    : `<img class="profile-image" src="${profileFile(target.artworkId || ref, target.file || target.name)}" alt="Nuova immagine" loading="lazy">`;
}
const profileIssues = (list) =>
  list.length ? `<ul class="profile-checks">${list.map((c) => `<li${c.severity === 'warn' || c.severity === 'warning' ? '' : ' class="profile-block"'}>${esc(c.message)}</li>`).join('')}</ul>` : '';

async function renderProfiles(planId) {
  const current = brand.id;
  $('#view').innerHTML = '<p class="loading">Caricamento dei profili…</p>';
  try {
    if (planId) return await profileReview(planId, current);
    const [report, plans] = await Promise.all([profileCall('brandProfileInspect', { live: false }), profileCall('brandProfilePlanGet')]);
    if (brand?.id === current && location.hash.endsWith('/profiles')) profileAudit(report, plans);
  } catch (error) {
    $('#view').innerHTML = `<div class="empty"><h2>Non riusciamo ad aprire i profili.</h2><p>${esc(error.message)}</p><button class="btn" id="retry-profiles">Riprova</button></div>`;
    bind('retry-profiles', () => renderProfiles(planId));
  }
}
function profileAudit(report, plans) {
  const { accounts, coverage } = report;
  $('#view').innerHTML =
    heading('Profili social', accounts.length ? `${coverage.applicable} campi obbligatori: ${coverageText(coverage)}` : 'Associa un account per iniziare.',
      accounts.length ? '<div class="actions"><button class="btn ghost" id="drift-profiles">Cosa è cambiato</button><button class="btn secondary" id="read-profiles">Leggi dagli account</button><button class="btn secondary" id="plan-profiles">Confronta le modifiche</button><button class="btn" id="prepare-profiles">Prepara tutto</button></div>' : '') +
    (report.rules.stale ? '<p class="note warning">Le regole dei social vanno ricontrollate prima di applicare modifiche.</p>' : '') +
    accounts.map(profileAccount).join('') +
    (report.skipped.length ? `<p class="small">${report.skipped.length === 1 ? 'Un account non ha' : report.skipped.length + ' account non hanno'} regole per il profilo.</p>` : '') +
    (plans.length ? `<section class="card"><h2>Confronti recenti</h2>${plans.slice(0, 10).map((p) =>
      `<a class="line-item profile-plan" href="#${brand.id}/profiles/${p.id}"><span>${profileDate(p.createdAt)}</span><span class="small">${p.items} campi · ${p.approved} approvati</span>${uiIcon('next')}</a>`).join('')}</section>` : '');
  bind('read-profiles', async () => {
    const next = await profileCall('brandProfileInspect');
    profileAudit(next, plans);
    toast('Lettura completata.');
  });
  bind('drift-profiles', async () => {
    const drift = await profileCall('brandProfileDrift');
    const causes = { changed_on_provider: 'cambiato sul social', changed_in_brand: 'cambiato nel brand', never_aligned: 'mai allineato', not_verifiable: 'non verificabile' };
    const rows = drift.accounts.flatMap((a) => a.changes.map((c) => {
      const account = accounts.find((x) => x.channelId === a.channelId);
      return `<li>${esc(account.label)} · ${esc(account.fields.find((f) => f.field === c.field).label)}: ${causes[c.cause]}</li>`;
    }));
    dialog('Cosa è cambiato', `${rows.length ? `<ul>${rows.join('')}</ul>` : '<p>Nessuna differenza trovata.</p>'}
 ${drift.invalidated.length ? `<p class="note warning">Immagini da rifare: ${drift.invalidated.length}. Logo, stile o testo sono cambiati.</p>` : ''}
 ${drift.approvals.length ? `<p class="note warning">Approvazioni non più valide: ${drift.approvals.length}.</p>` : ''}
 <p class="small">Il controllo parte solo quando lo chiedi e non modifica i profili.</p>`);
  });
  bind('prepare-profiles', () => profilePrepare(report));
  bind('plan-profiles', async () => {
    const plan = await profileCall('brandProfilePlan');
    navigate(`${brand.id}/profiles/${plan.id}`);
  });
  for (const account of accounts) {
    bind('edit-' + account.channelId, () => profileEdit(account, report));
    bind('art-' + account.channelId, () => profileArtwork(account));
    bind('versions-' + account.channelId, () => profileVersions(account));
    bind('rights-' + account.channelId, () => profileRights(account, report.kitVersion));
    bind('paid-' + account.channelId, () => profilePaid(account));
  }
}
function profileAccount(account) {
  const { readiness: r, connection: c } = account;
  const done = r.verified + r.documented.length + r.exceptions.length;
  const channel = state.channels.find((x) => x.id === account.channelId);
  return `<section class="card profile-account" aria-labelledby="account-${esc(account.channelId)}">
 <div class="section-top"><div class="channel-name">${platform(channel)}<div><h2 id="account-${esc(account.channelId)}">${esc(account.account)}</h2><small>${esc(account.label)} · letto: ${profileDate(account.readAt)}</small></div></div>
 <span class="badge ${r.ready ? 'profile-ok' : 'muted'}">${r.ready ? 'Pronto' : `${done} di ${r.required}`}</span></div>
 ${c.error ? `<p class="note warning">${esc(c.error.message)}${c.action ? ` <a class="text-link" href="${esc(c.action.url)}">Ricollega</a>` : ''}</p>` : ''}
 ${c.skipped ? `<p class="note">${esc(c.skipped.message)} Puoi usare il confronto e il kit manuale.${c.skipped.manualOnly ? '' : ` <button class="btn ghost" id="paid-${esc(account.channelId)}">Leggi a pagamento</button>`}</p>` : ''}
 <p class="small">${esc(coverageText(account.coverage))}${account.coverage.notApplicable.map((f) => ' · ' + esc(f.message)).join('')}${account.links.bio?.shown && account.links.website.verification !== 'api_verified' ? ' · L’indirizzo nella bio è solo testo e non vale come link.' : ''}</p>
 <div class="profile-table" role="table" aria-label="Campi di ${esc(account.label)}"><div role="row" class="profile-row profile-head"><span role="columnheader">Campo</span><span role="columnheader">Sul profilo</span><span role="columnheader">Desiderato</span><span role="columnheader">Stato</span></div>
 ${account.fields.map((f) => `<div role="row" class="profile-row"><strong role="cell">${esc(f.label)}${f.required ? '' : '<small>Facoltativo</small>'}</strong>
 <div role="cell" data-label="Sul profilo">${profileValue(f.current?.value ?? (f.current ? '' : null), account.channelId, f.field)}</div>
 <div role="cell" data-label="Desiderato">${f.status === 'observed' ? '' : profileTarget(f.desired)}</div>
 <div role="cell">${profileBadge(f.exception && f.status !== 'matching' ? 'exception' : c.liveStatus === 'not_checked' && f.status === 'unreadable' ? 'not_checked' : f.status)}${f.exception ? `<small>Eccezione: ${esc(f.exception.reason)}</small>` : f.evidence && f.status === 'owner_evidence' ? `<small>${esc(f.evidence.note)} · ${profileDate(f.evidence.observedAt)}</small>` : f.evidence?.invalid ? `<small>${esc(f.evidence.invalid[0].message)}</small>` : f.reason && f.status !== 'skipped' ? `<small>${esc(f.reason.message)}</small>` : f.action && !['reconnect', 'allow_paid_read'].includes(f.action.code) ? `<small>${esc(f.action.message)}</small>` : ''}</div></div>`).join('')}</div>
 <div class="actions"><button class="btn secondary" id="edit-${esc(account.channelId)}">Modifica testi</button><button class="btn secondary" id="art-${esc(account.channelId)}">Prepara un’immagine</button><button class="btn ghost" id="versions-${esc(account.channelId)}">Versioni</button><button class="btn ghost" id="rights-${esc(account.channelId)}">Permessi</button></div></section>`;
}
const libraryOptions = (assets) => assets.map((a) => `<option value="${a.id}">${esc(a.data.name)} · ${a.data.width} × ${a.data.height}</option>`).join('');
const fitOptions = Object.entries(profileFit).map(([value, label]) => `<option value="${value}">${label}</option>`).join('');
const regionHint = 'Facoltativo. Una riga per area: X, Y, larghezza e altezza in pixel dell’originale. Serve a proteggere testo e logo.';
function readRegions(id) {
  const rows = $('#' + id).value.split('\n').filter((row) => row.trim()).map((row) => row.split(',').map(Number));
  if (rows.some((row) => row.length !== 4 || row.some((v) => !Number.isFinite(v)))) throw Error('Scrivi quattro numeri per ogni area, separati da virgole.');
  return rows.length ? rows.map(([x, y, w, h]) => ({ x, y, w, h })) : undefined;
}
// One form for the entire brand. The result opens as a single review.
function profilePrepare(report) {
  const assets = brandAssets();
  dialog('Prepara tutti i profili', `<form id="prepare-form"><p>Brand Folio crea le immagini e i testi che mancano, poi apre un solo confronto. I testi già scelti restano. Nulla viene pubblicato.</p>
 <div class="field"><label for="prepare-avatar">Immagine profilo</label><select id="prepare-avatar"><option value="">Logo ufficiale</option>${libraryOptions(assets)}</select></div>
 <div class="field"><label for="prepare-cover">Copertina</label><select id="prepare-cover"><option value="">Modello con titolo e colori del brand</option>${libraryOptions(assets)}</select></div>
 <div id="prepare-custom" hidden><div class="field"><label for="prepare-fit">Adattamento</label><select id="prepare-fit">${fitOptions}</select></div>${field('prepare-regions', 'Aree importanti', '', 'textarea', regionHint)}</div>
 <details class="fold"><summary>Misurazione delle visite</summary>${Object.entries(campaignLabels).map(([key, label]) => field('campaign-' + key, label, report.settings.attribution[key] ?? '', 'text', key === 'utm_source' ? 'Scrivi {platform} per usare il nome del social. I valori già presenti nel link restano.' : '')).join('')}</details>
 <button class="btn" type="submit">Prepara il confronto</button></form>`);
  $('#prepare-cover').onchange = () => ($('#prepare-custom').hidden = !$('#prepare-cover').value);
  submitForm('#prepare-form', async () => {
    const attribution = Object.fromEntries(Object.keys(campaignLabels).map((key) => [key, $('#campaign-' + key).value.trim() || null]));
    if (Object.entries(attribution).some(([key, value]) => (report.settings.attribution[key] ?? null) !== value))
      await profileCall('brandProfileSave', { version: report.kitVersion, attribution });
    const cover = $('#prepare-cover').value;
    const { setup, review } = await profileCall('brandProfilePrepare', {
      version: brand.version, avatarAssetId: $('#prepare-avatar').value || undefined,
      ...(cover ? { coverAssetId: cover, coverFit: $('#prepare-fit').value, coverRegions: readRegions('prepare-regions') } : {}),
    });
    $('#dialog').close();
    navigate(`${brand.id}/profiles/${review.id}`);
    if (setup.problems.length) toast(`Confronto pronto. Da decidere: ${setup.problems.map((p) => `${names[p.platform]}, ${p.message}`).slice(0, 2).join(' ')}`, true);
    else toast('Confronto pronto.');
  });
}
async function profileVersions(account) {
  const { versions } = await profileCall('brandProfileArtworkHistory', { channelIds: [account.channelId] });
  dialog('Versioni per ' + esc(account.label), versions.length ? versions.map((v) => {
    const clean = v.files.find((f) => f.role === 'clean');
    return `<article class="profile-change"><div class="section-top"><strong>${v.slot === 'avatar' ? 'Immagine profilo' : 'Copertina'} ${v.version}</strong><span class="badge ${v.selected ? 'profile-ok' : 'muted'}">${v.selected ? 'In uso' : v.selectable ? 'Disponibile' : v.passed ? 'Da rifare' : 'Bloccata'}</span></div>
 <img class="profile-image" src="${profileFile(v.artworkId, clean.name)}" alt="${esc(v.name)}" loading="lazy"><p class="small">${esc(v.name)} · ${profileDate(v.createdAt)}${v.transform ? ' · ' + esc(profileFit[v.transform.fit]) : ''}</p>${profileIssues([...v.violations, ...v.warnings])}
 ${v.selectable && !v.selected ? `<button type="button" class="btn secondary" id="use-${v.artworkId}">Usa questa versione</button>` : ''}${v.selected ? '' : `<button type="button" class="text-link delete" id="drop-${v.artworkId}">Elimina</button>`}</article>`;
  }).join('') : '<p>Nessuna immagine preparata per questo account.</p>');
  for (const v of versions)
    bind('drop-' + v.artworkId, () => removeArtwork(v, async () => {
      await profileVersions(account);
      toast('Versione spostata nel Cestino.');
    }));
  for (const v of versions)
    bind('use-' + v.artworkId, async () => {
      await profileCall('brandProfileArtworkSelect', { artworkId: v.artworkId });
      $('#dialog').close();
      await renderProfiles();
      toast('Versione scelta. Prepara un nuovo confronto per approvarla.');
    });
}
async function profileRights(account, version) {
  const { accounts: [report] } = await profileCall('brandProfilePermissions', { channelIds: [account.channelId] });
  const chip = (side) => `<span class="badge profile-${profileCause[side.cause][1]}">${profileCause[side.cause][0]}</span>`;
  const detail = (f) => [...new Set([f.read, f.write].filter((side) => side.cause !== 'available' || side.message !== 'Disponibile.').map((side) => side.message + (side.missing ? ` Permesso: ${side.missing.map((m) => m.name).join(', ')}.` : '') + (side.runtime?.providerCode ? ` Codice ricevuto: ${side.runtime.providerCode}.` : ''))), ...profileRefusal(f.write.refusal)];
  dialog('Permessi di ' + esc(account.label), `<p>${report.cost.charged ? `Le richieste possono essere addebitate. Lettura: ${esc(report.cost.read)}. Modifica: prezzo non pubblicato.` : 'Nessun addebito documentato per richiesta.'} <a class="text-link" href="${esc(report.cost.source)}" target="_blank" rel="noopener">Fonte</a></p>
 ${report.fields.map((f) => `<article class="profile-change"><div class="section-top"><strong>${esc(f.label)}</strong><div class="profile-rights"><span>Lettura ${chip(f.read)}</span><span>Modifica ${chip(f.write)}</span></div></div>${detail(f).map((m) => `<p class="small">${esc(m)}</p>`).join('')}${f.read.check || f.write.check ? `<p class="small"><a class="text-link" href="${esc(f.read.check || f.write.check)}" target="_blank" rel="noopener">Come controllare l’accesso dell’app</a></p>` : ''}<p class="small">${f.sources.map((url, i) => `<a class="text-link" href="${esc(url)}" target="_blank" rel="noopener">Fonte ${i + 1}</a>`).join(' ')}</p>${f.write.runtime ? `<div class="actions"><button type="button" class="btn secondary" id="allow-${f.field}">Ho risolto, permetti un nuovo tentativo</button></div>` : ''}</article>`).join('')}`);
  for (const f of report.fields)
    bind('allow-' + f.field, async () => {
      await profileCall('brandProfileSave', { version, channelId: account.channelId, retryWrites: [f.field] });
      $('#dialog').close();
      await renderProfiles();
      toast('Il prossimo tentativo richiede comunque un campo approvato.');
    });
}
function profilePaid(account) {
  dialog('Lettura a pagamento', `<form id="paid-form"><p>${esc(account.label)} può addebitare questa lettura sul credito dell’app. L’autorizzazione vale una volta e solo per ${esc(account.account)}.</p><label class="check"><input type="checkbox" id="paid-confirm">Autorizzo una lettura a pagamento.</label><button class="btn" type="submit">Leggi adesso</button></form>`);
  submitForm('#paid-form', async () => {
    if (!$('#paid-confirm').checked) throw Error('Conferma la lettura a pagamento.');
    const channelIds = [account.channelId];
    await profileCall('brandProfileInspect', { channelIds, paidChannelIds: channelIds });
    $('#dialog').close();
    await renderProfiles();
    toast('Lettura completata.');
  });
}
function profileEdit(account, report) {
  const settings = report.settings.channels[account.channelId];
  const editable = account.fields.filter((f) => !['avatar', 'cover', 'url', 'handle', 'category', 'action'].includes(f.field));
  const link = settings.linkAvailable === null ? '' : String(settings.linkAvailable);
  dialog('Testi per ' + esc(account.label), `<form id="profile-form">${editable.map((f) =>
    field('profile-' + f.field, esc(f.label), settings.fields[f.field] ?? '', ['bio', 'description'].includes(f.field) ? 'textarea' : 'text',
      f.desired?.origin === 'brand' ? 'Vuoto: usa il valore del brand.' : 'Vuoto: nessun valore specifico per questo account.')).join('')}
 <button type="button" class="btn ghost" id="suggest-bio">Proponi dai dati del brand</button>
 <div class="field"><label for="profile-link">Link cliccabile sul profilo</label><select id="profile-link"><option value="">Da verificare</option><option value="true">Disponibile</option><option value="false">Non disponibile</option></select></div>
 <details class="fold"><summary>Misurazione delle visite</summary>${Object.entries(campaignLabels).map(([key, label]) => field('campaign-' + key, label, settings.attribution[key] ?? report.settings.attribution[key] ?? '', 'text', key === 'utm_source' ? 'I valori già presenti nel link restano.' : '')).join('')}</details>
 <details class="fold"><summary>Eccezione motivata</summary><div class="field"><label for="exception-field">Campo</label><select id="exception-field"><option value="">Nessuna modifica</option>${account.fields.filter((f) => f.required).map((f) => `<option value="${f.field}">${esc(f.label)}</option>`).join('')}</select></div>${field('exception-reason', 'Motivo', '', 'text', 'Vuoto: rimuove l’eccezione. Un’eccezione non vale come verifica.')}</details>
 <button class="btn" type="submit">Salva testi</button></form>`);
  $('#exception-field').onchange = () => {
    $('#exception-reason').value = account.fields.find((f) => f.field === $('#exception-field').value)?.exception?.reason || '';
  };
  $('#profile-link').value = link;
  bind('suggest-bio', async () => {
    const { accounts } = await profileCall('brandProfileCompose', { channelIds: [account.channelId] });
    for (const p of accounts[0].proposals.filter((x) => x.variant === 'long')) {
      const input = $('#profile-' + p.field);
      if (input && !input.value) {
        input.value = p.value;
        dialogDirty = true;
      }
    }
  });
  submitForm('#profile-form', async () => {
    const { checks } = await profileCall('brandProfileSave', {
      version: report.kitVersion, channelId: account.channelId,
      fields: Object.fromEntries(editable.map((f) => [f.field, $('#profile-' + f.field).value.trim() || null])),
      ...($('#exception-field').value ? { exceptions: { [$('#exception-field').value]: $('#exception-reason').value.trim() || null } } : {}),
      linkAvailable: $('#profile-link').value ? $('#profile-link').value === 'true' : null,
      // Equal to the shared value: follow it. Emptied here: off for this account only.
      attribution: Object.fromEntries(Object.keys(campaignLabels).map((key) => {
        const value = $('#campaign-' + key).value.trim(), shared = report.settings.attribution[key] ?? '';
        return [key, value === shared ? null : value];
      })),
    });
    $('#dialog').close();
    await renderProfiles();
    const issue = Object.values(checks).flatMap((c) => c.issues).find((c) => c.severity === 'block');
    toast(issue ? 'Salvato. ' + issue.message : 'Testi salvati.', !!issue);
  });
}
const profileProofs = (id, { violations, warnings, files }) => `${profileIssues([...violations, ...warnings])}
 ${files.filter((f) => f.role === 'proof').map((f) => `<figure><img class="profile-proof" src="${profileFile(id, f.name)}" alt="Prova ${esc(f.view)}"><figcaption>${esc({ desktop: 'Computer', mobile: 'Telefono', tv: 'TV', avatar: 'Cerchio, quadrato e dimensioni piccole' }[f.view])}</figcaption></figure>`).join('')}`;
function profileArtwork(account) {
  const cover = account.fields.some((f) => f.field === 'cover');
  const photos = brandAssets().filter((a) => a.data.role !== 'logo');
  dialog('Immagine per ' + esc(account.label), `<form id="artwork-form"><div class="field"><label for="art-kind">Immagine</label><select id="art-kind"><option value="avatar">Immagine profilo dal logo</option>${cover ? '<option value="banner">Copertina</option>' : ''}</select></div>
 <div class="field"><label for="art-source">Origine</label><select id="art-source"><option value="">Creata da Brand Folio</option>${libraryOptions(brandAssets())}</select></div>
 <div id="art-custom" hidden><div class="field"><label for="art-fit">Adattamento</label><select id="art-fit">${fitOptions}</select></div>${field('art-regions', 'Aree importanti', '', 'textarea', regionHint)}<label class="check"><input type="checkbox" id="art-all">Usa la stessa immagine su tutti gli account</label></div>
 <div id="cover-options" hidden>${field('art-headline', 'Titolo', brand.data.tagline.slice(0, 80))}${field('art-message', 'Messaggio')}<div class="field"><label for="art-photo">Sfondo</label><select id="art-photo"><option value="">Colori del brand</option>${photos.map((a) => `<option value="${a.id}">${esc(a.data.name)}</option>`).join('')}</select></div></div>
 <button class="btn" type="submit">Prepara anteprima</button></form><div id="art-result" aria-live="polite"></div>`);
  const toggle = () => {
    $('#art-custom').hidden = !$('#art-source').value;
    $('#cover-options').hidden = $('#art-kind').value !== 'banner' || !!$('#art-source').value;
  };
  $('#art-kind').onchange = $('#art-source').onchange = toggle;
  submitForm('#artwork-form', async () => {
    const kind = $('#art-kind').value, photo = $('#art-photo').value;
    const source = $('#art-source').value;
    if (source) {
      const { accounts, skipped } = await profileCall('brandProfileArtworkSelect', {
        assetId: source, slot: kind === 'avatar' ? 'avatar' : 'cover', fit: $('#art-fit').value, regions: readRegions('art-regions'),
        ...($('#art-all').checked ? {} : { channelIds: [account.channelId] }),
      });
      $('#art-result').innerHTML = accounts.map((a) => `<h3>${esc(names[a.platform])}: ${a.selected ? 'anteprima pronta' : 'da correggere'}</h3>${profileProofs(a.artworkId, a)}`).join('') +
        skipped.filter((x) => x.message).map((x) => `<p class="small">${esc(x.message)}</p>`).join('') + (accounts.some((a) => a.selected) ? '<button class="btn" id="art-done">Usa nel confronto</button>' : '');
      bind('art-done', async () => { $('#dialog').close(); await renderProfiles(); });
      return;
    }
    const made = await profileCall('brandArtworkCreate', {
      channelId: account.channelId, version: brand.version, kind, name: `${account.label} ${kind === 'avatar' ? 'avatar' : 'copertina'}`,
      ...(kind === 'banner' ? { headline: $('#art-headline').value || undefined, message: $('#art-message').value, ...(photo ? { template: 'photo', backgroundAssetId: photo } : {}) } : {}),
    });
    $('#art-result').innerHTML = `<h3>${made.selected ? 'Anteprima pronta' : 'Da correggere'}</h3>${profileProofs(made.id, made.data)}
 <p class="small">Le guide sono solo nelle prove. I file da pubblicare restano puliti.</p>${made.selected ? '<button class="btn" id="art-done">Usa nel confronto</button>' : ''}`;
    bind('art-done', async () => { $('#dialog').close(); await renderProfiles(); });
  });
}
async function profileReview(planId, current) {
  const [plan, kit] = await Promise.all([profileCall('brandProfilePlanGet', { planId }), profileCall('brandProfileKit', { planId, all: true })]);
  if (brand?.id !== current) return;
  const outcomes = new Map(plan.writes.map((w) => [w.itemId, w]));
  const usable = (i) => !i.blocked && !i.invalid.length;
  const states = new Map(kit.accounts.flatMap((a) => a.items).map((i) => [i.itemId, i.state]));
  const ready = plan.items.filter((i) => i.approval && states.get(i.id) === 'api');
  $('#view').innerHTML = `${heading('Confronto', `Preparato: ${profileDate(plan.createdAt)}. Nessuna modifica è pubblica finché non la applichi.`)}
 ${plan.items.length ? `<p class="note">${esc([[kit.remaining.manual, 'da fare a mano'], [kit.remaining.api, 'applicabili da qui'], [kit.remaining.blocked, 'da correggere'], [kit.remaining.excepted, 'con eccezione'], [kit.remaining.done, 'completati']].filter(([n]) => n).map(([n, label]) => `${n} ${label}`).join(' · '))}</p>` : ''}
 ${plan.items.length ? '' : '<div class="empty"><h2>Nessuna modifica da valutare.</h2><p>I campi con un valore desiderato sono già allineati.</p></div>'}
 <form id="review-form">${kit.accounts.map((account) => `<section class="card profile-account"><h2>${esc(names[plan.items.find((i) => i.channelId === account.channelId)?.platform] || account.platform)} · ${esc(account.account)}</h2>${plan.items.filter((i) => i.channelId === account.channelId).map((i) => profileChange(i, account, outcomes.get(i.id), planId)).join('')}
 ${account.files.length ? `<details class="fold"><summary>File da scaricare</summary><ul class="profile-files">${account.files.map((f) => `<li><a class="text-link" href="${profileFile(f.ref, f.name)}?download=1">${esc(f.role === 'proof' ? 'Prova · ' + f.name : f.name)}</a>${f.note ? `<small>${esc(f.note)}</small>` : ''}</li>`).join('')}</ul></details>` : ''}</section>`).join('')}
 ${plan.items.some(usable) ? '<div class="card profile-decision"><label class="check"><input type="checkbox" id="review-confirm">Ho controllato account, testo, immagine e destinazione dei campi selezionati.</label><div class="actions"><button class="btn" type="submit">Approva i selezionati</button><button class="btn secondary" type="button" id="reject-items">Togli approvazione</button></div></div>' : ''}</form>
 ${ready.length ? `<section class="card"><h2>${ready.length === 1 ? 'Un campo approvato' : ready.length + ' campi approvati'} da applicare</h2><p>La modifica sarà visibile pubblicamente. Prima di scrivere il profilo viene riletto.</p><label class="check"><input type="checkbox" id="apply-confirm">Confermo la pubblicazione di questi campi.</label><div class="actions"><button class="btn secondary" id="rehearse-profile">Prova senza applicare</button><button class="btn" id="apply-profile">Applica ai profili</button></div></section>` : ''}`;
  const refs = (items) => items.map(({ id, digest }) => ({ id, digest }));
  const decide = async (approved) => {
    if (approved && !$('#review-confirm').checked) throw Error('Conferma di avere controllato i campi selezionati.');
    const chosen = plan.items.filter((i) => document.querySelector(`[name="item"][value="${i.id}"]`)?.checked);
    if (!chosen.length) throw Error('Seleziona almeno un campo.');
    await profileCall('brandProfileReview', { planId, version: plan.version, items: refs(chosen), approved, confirm: true });
    await renderProfiles(planId);
    toast(approved ? 'Campi approvati.' : 'Approvazione tolta.');
  };
  submitForm('#review-form', () => decide(true));
  bind('reject-items', () => decide(false));
  bind('rehearse-profile', async () => {
    const { results, wouldApply, total } = await profileCall('brandProfileApply', { planId, items: refs(ready), dryRun: true });
    const outcome = { would_apply: 'pronto', already_applied: 'già aggiornato', conflict: 'cambiato nel frattempo', blocked: 'non applicabile', skipped: 'richiede una spesa', manual_required: 'da fare a mano' };
    dialog('Prova senza applicare', `<p>${wouldApply} di ${total} campi possono essere applicati. Nessun profilo è stato modificato.</p><ul>${results.map((r) => `<li>${esc(names[r.platform])} · ${esc(plan.items.find((i) => i.id === r.itemId).label)}: ${outcome[r.outcome]}${r.error ? `. ${esc(r.error.message)}` : ''}</li>`).join('')}</ul>`);
  });
  bind('apply-profile', async () => {
    if (!$('#apply-confirm').checked) throw Error('Conferma la pubblicazione prima di applicare.');
    const result = await profileCall('brandProfileApply', { planId, items: refs(ready), confirm: true });
    await renderProfiles(planId);
    toast(result.status === 'complete' ? 'Profili aggiornati e verificati.' : `${result.verified} di ${result.total} campi verificati. Controlla gli altri.`, result.status !== 'complete');
  });
  document.querySelectorAll('[data-copy]').forEach((el) => (el.onclick = async () => {
    await navigator.clipboard.writeText(plan.items.find((i) => i.id === el.dataset.copy).after.value);
    toast('Testo copiato.');
  }));
  document.querySelectorAll('[data-evidence]').forEach((el) => (el.onclick = () => profileEvidence(plan, plan.items.find((i) => i.id === el.dataset.evidence))));
}
function profileChange(item, account, outcome, planId) {
  const kitItem = account.items.find((i) => i.itemId === item.id);
  const selectable = !item.blocked && !item.invalid.length && outcome?.outcome !== 'verified';
  return `<article class="profile-change"><div class="section-top"><label class="check">${selectable ? `<input type="checkbox" name="item" value="${item.id}">` : ''}<strong>${esc(item.label)}</strong></label><span class="badge ${outcome?.outcome === 'verified' ? 'profile-ok' : 'muted'}">${esc(outcome ? profileOutcome[outcome.outcome] || 'In corso' : kitItem.state === 'excepted' ? 'Eccezione' : item.approval ? 'Approvato' : kitItem.state === 'api' ? 'Applicabile da qui' : 'Da fare a mano')}</span></div>
 <div class="comparison"><div><h3>${outcome?.outcome === 'verified' ? 'Prima' : 'Adesso'}</h3>${profileValue(item.before.state === 'read' ? item.before.value ?? '' : item.before.value, planId, 'before-' + item.id)}</div><div><h3>Dopo</h3>${item.after.value !== undefined ? profileValue(item.after.value) : `<img class="profile-image" src="${profileFile(item.after.artworkId || planId, item.after.artworkId ? item.after.name : item.id)}" alt="Nuova immagine">`}</div></div>
 ${item.website?.finalUrl ? `<p class="small">Destinazione: ${esc(item.website.finalUrl)}</p>` : ''}${profileIssues([...item.invalid, ...item.checks])}${kitItem.refusal ? `<p class="note warning">Il social ha rifiutato questa modifica${kitItem.refusal.providerCode ? ` (errore ${esc(kitItem.refusal.providerCode)})` : ''}. ${esc(kitItem.refusal.next.message)}</p>` : outcome?.error ? `<p class="note warning">${esc(outcome.error.message)}</p>` : ''}
 ${kitItem.state === 'manual' || (item.method === 'manual' && kitItem.state !== 'done') ? `<details class="fold"><summary>Come aggiornarlo a mano</summary><ol>${kitItem.manual.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol><div class="actions"><a class="btn secondary" href="${esc(kitItem.manual.url)}" target="_blank" rel="noopener">Apri ${esc(names[item.platform] || item.platform)}</a>${item.after.value !== undefined ? `<button type="button" class="btn secondary" data-copy="${item.id}">Copia testo</button>` : ''}<button type="button" class="btn ghost" data-evidence="${item.id}">Segna come aggiornato</button></div></details>` : ''}</article>`;
}
function profileEvidence(plan, item) {
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  dialog('Conferma aggiornamento', `<form id="evidence-form"><p>${esc(item.label)} su ${esc(names[item.platform] || item.platform)}. La conferma resta distinta da una verifica del social.</p>${field('evidence-date', 'Visto sul profilo il', now, 'datetime-local')}${field('evidence-note', 'Cosa hai controllato')}<button class="btn" type="submit">Salva conferma</button></form>`);
  $('#evidence-note').required = $('#evidence-date').required = true;
  submitForm('#evidence-form', async () => {
    const observed = Math.min(Date.now(), new Date($('#evidence-date').value).getTime() + 59999);
    await profileCall('brandProfileEvidence', { planId: plan.id, itemId: item.id, digest: item.digest, observedAt: new Date(observed).toISOString(), note: $('#evidence-note').value, confirm: true });
    $('#dialog').close();
    await renderProfiles(plan.id);
    toast('Conferma salvata.');
  });
}
