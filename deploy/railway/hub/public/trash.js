// The trash and the actions that take a record out of use. The server decides:
// every action first shows its answer for the exact versions on screen.
const lifecycle = (name, data) => planPost('lifecycle/' + name, data);
const trashLabels = {
  brand: 'Brand',
  series: 'Rubrica',
  episode: 'Episodio',
  draft: 'Bozza',
  edition: 'Contenuto per canale',
  asset: 'Materiale privato',
  artwork: 'Grafica del profilo',
  post: 'Post',
  media: 'Media',
  channel: 'Canale',
  file: 'File senza elemento',
};
const trashEffects = {
  moved_to_end: (n) => 'Il suo posto è occupato: torna in fondo, posizione ' + n,
  position: (n) => 'Torna alla posizione ' + n,
  same_name_as_active_brand: () => 'Esiste già un brand attivo con questo nome',
  kept_brand: () => 'Torna al suo brand',
  unassigned: () => 'Torna senza brand',
  published_history: () => 'Torna nello storico, senza ripubblicare',
  draft_never_scheduled: () => 'Torna come bozza, senza programmazione',
  messages: (n) => (n === '1' ? '' : n + ' messaggi della stessa discussione'),
  repetition_stopped: () => 'Non si ripete più',
  separate_post: () => 'Torna come post separato',
  disconnected_needs_new_login: () => 'Torna disconnesso: serve un nuovo accesso',
  credentials_erased: () => 'Le credenziali vengono cancellate',
  other_numbers_kept: () => 'Gli altri episodi mantengono il loro numero',
  web_reports_erased: (n) => 'Cancella anche ' + n + ' elementi Web salvati',
  store_reports_erased: (n) => 'Cancella anche lo storico e i progetti store del brand (' + n + ' elementi)',
  external_file_kept: () => 'Il file esterno resta dov’è',
  shared_file_kept: () => 'Il file resta: lo usa un altro elemento',
  retry: () => 'Riprova la rimozione del file',
};
const trashKind = (r) =>
  trashLabels[r.kind] + (r.provider ? ' ' + esc(names[r.provider] || r.provider) : '');
const trashEffect = (effect) => {
  const [code, value] = effect.split(':');
  return trashEffects[code] ? trashEffects[code](value) : code;
};
function fileSize(bytes) {
  if (bytes === null || bytes === undefined) return 'dimensione non disponibile';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  for (; bytes >= 1024 && i < 3; i++) bytes /= 1024;
  return bytes.toLocaleString('it-IT', { maximumFractionDigits: 1 }) + ' ' + units[i];
}
const reasonLines = (blockers = []) =>
  blockers
    .map((r) => `<br><small class="delete-block">${esc(r.message)}${r.count > 1 ? ' (' + r.count + ')' : ''}</small>`)
    .join('');

// Preview, explain, then repeat the same request with the confirmation.
async function lifecycleAction({ name, request, title, note, action, danger, done }) {
  const check = await lifecycle(name, { ...request, dryRun: true });
  const ready = check.ready ?? check.deletable;
  const items = check.items || [{ title: check.name, blockers: check.blockers }];
  dialog(
    ready ? title : 'Operazione non disponibile',
    `<form id="lifecycle-form"><ul>${items
      .map((i) => `<li>${esc(i.title || i.id)}${reasonLines(i.blockers)}</li>`)
      .join('')}</ul>${
      ready
        ? `<p>${note}</p><button type="submit" class="btn ${danger ? 'delete' : ''}">${action}</button>`
        : '<p>Nessuna modifica è stata fatta.</p>'
    }</form>`,
  );
  if (ready)
    submitForm('#lifecycle-form', async () => {
      await lifecycle(name, { ...request, ...(check.revision && { revision: check.revision }), confirm: true });
      $('#dialog').close();
      await done();
    });
}

// The options come from the provider. The words for the known ones are here.
const channelOptions = {
  Verified: [
    'Account Premium',
    'Permette i post lunghi. Quando ricolleghi l’account torna il valore letto dal social.',
  ],
};
// Times are stored as minutes from midnight UTC.
const clockMinutes = (minutes) => ((minutes % 1440) + 1440) % 1440;
function slotRow(time = '') {
  return `<div class="inline" data-slot><input type="time" name="slot" value="${esc(time)}" aria-label="Orario" required><button type="button" class="text-link" data-remove-slot>Togli</button></div>`;
}
async function saveChannel(id, path, method, body) {
  const response = await fetch(
    `/api/integrations/${encodeURIComponent(id)}/${path}`,
    {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  if (!response.ok) throw Error('Modifiche non salvate. Riprova.');
}
async function manageChannel(channel) {
  const response = await fetch('/api/integrations/list');
  const { integrations } = await response.json().catch(() => ({}));
  const current = integrations?.find((c) => c.id === channel.id);
  if (!response.ok || !current)
    throw Error('Impostazioni del canale non disponibili. Riprova.');
  const offset = new Date().getTimezoneOffset();
  const options = JSON.parse(current.additionalSettings);
  const slots = [
    ...new Set(current.time.map(({ time }) => clockMinutes(time - offset))),
  ]
    .sort((a, b) => a - b)
    .map((n) =>
      [Math.floor(n / 60), n % 60]
        .map((part) => String(part).padStart(2, '0'))
        .join(':'),
    );
  dialog(
    'Gestisci ' + esc(current.name),
    `<form id="channel-form">
    ${field('channelName', 'Nome in Brand Folio', current.name, 'text', 'Lascia vuoto per usare quello del social: ' + esc(current.originalName) + '.')}
    ${options
      .map((o, i) => {
        if (o.type !== 'checkbox') return '';
        const [title, detail] = channelOptions[o.title] || [o.title, o.description];
        return `<label class="check"><input type="checkbox" name="option-${i}" ${o.value ? 'checked' : ''}><span>${esc(title)}<br><small class="muted">${esc(detail)}</small></span></label>`;
      })
      .join('')}
    <fieldset class="channel-slots"><legend>Orari abituali</legend><div id="slots">${slots.map(slotRow).join('')}</div>
    <button type="button" class="text-link" id="add-slot">Aggiungi orario</button>
    <p class="small">Il primo orario libero viene proposto quando duplichi un post o quando un’automazione sceglie la data.</p></fieldset>
    <div class="actions"><button type="submit" class="btn">Salva</button><button type="button" class="btn secondary" id="retire-channel">${channel.disabled && !channel.refreshNeeded ? 'Riattiva' : 'Archivia'} o disconnetti…</button></div></form>`,
  );
  $('#slots').onclick = (event) =>
    event.target.closest('[data-remove-slot]')?.closest('[data-slot]').remove();
  bind('add-slot', () => {
    $('#slots').insertAdjacentHTML('beforeend', slotRow());
    $('#slots').lastElementChild.querySelector('input').focus();
  });
  bind('retire-channel', () => {
    if (!canCloseDialog()) return;
    $('#dialog').close();
    retireChannel(channel);
  });
  submitForm('#channel-form', async (data) => {
    const name = data.get('channelName').trim();
    if (name !== current.name)
      await saveChannel(channel.id, 'custom-name', 'PUT', {
        name: name === current.originalName ? '' : name,
      });
    const changed = options.map((o, i) =>
      o.type === 'checkbox' ? { ...o, value: data.has('option-' + i) } : o,
    );
    if (changed.some((o, i) => !!o.value !== !!options[i].value))
      await saveChannel(channel.id, 'settings', 'POST', {
        additionalSettings: JSON.stringify(changed),
      });
    const times = [...new Set(data.getAll('slot'))].sort();
    if (times.join() !== slots.join())
      await saveChannel(channel.id, 'time', 'POST', {
        time: times.map((value) => {
          const [hour, minute] = value.split(':').map(Number);
          return { time: clockMinutes(hour * 60 + minute + offset) };
        }),
      });
    $('#dialog').close();
    await load();
    toast('Canale aggiornato.');
  });
}

function retireChannel(channel) {
  const label = esc(channel.customName || channel.name);
  dialog(
    (channel.disabled && !channel.refreshNeeded ? 'Riattiva' : 'Archivia') + ' o disconnetti ' + label,
    `<form id="retire-form">
    ${channel.disabled ? '' : '<label class="check"><input type="radio" name="mode" value="archive" checked><span>Archivia<br><small class="muted">Non pubblica più. Post e analytics restano leggibili.</small></span></label>'}
    <label class="check"><input type="radio" name="mode" value="disconnect" ${channel.disabled ? 'checked' : ''}><span>Disconnetti<br><small class="muted">Cancella anche l’accesso salvato. I post restano. Ricollegando lo stesso account il canale riprende.</small></span></label>
    <label class="check"><input type="radio" name="mode" value="trash"><span>Sposta nel cestino<br><small class="muted">Solo per un canale mai usato.</small></span></label>
    <div id="retire-check" role="status"></div>
    <div class="actions"><button type="submit" class="btn">Continua</button>${channel.disabled && !channel.refreshNeeded ? '<button type="button" class="btn secondary" id="reactivate">Riattiva</button>' : ''}</div></form>`,
  );
  const target = { channelId: channel.id, version: channel.version };
  let checked;
  const form = $('#retire-form');
  form.onchange = (event) => {
    if (event.target.name !== 'mode') return;
    checked = null;
    $('#retire-check').replaceChildren();
    form.querySelector('[type=submit]').textContent = 'Continua';
  };
  bind('reactivate', async () => {
    await lifecycle('brandChannelReactivate', { ...target, confirm: true });
    $('#dialog').close();
    await load();
    toast('Canale riattivato. I suoi post restano in bozza.');
  });
  submitForm('#retire-form', async (data) => {
    const mode = data.get('mode');
    if (checked) {
      if (checked.needsQueuedDecision && !data.has('queued'))
        throw Error('Conferma lo spostamento dei post in bozza.');
      await lifecycle('brandChannelRetire', { ...target, mode, queued: data.has('queued') ? 'draft' : 'block', confirm: true });
      $('#dialog').close();
      await load();
      return toast({ archive: 'Canale archiviato.', disconnect: 'Canale disconnesso.', trash: 'Canale nel cestino.' }[mode]);
    }
    const check = await lifecycle('brandChannelRetire', { ...target, mode, dryRun: true });
    const waiting = check.scheduled + check.repeating;
    if (!check.ready && !check.needsQueuedDecision) {
      $('#retire-check').innerHTML = `<p class="warning">${check.publishing ? 'Un post è in pubblicazione. Riprova tra poco.' : 'Il canale ha post o collegamenti: archivialo o disconnettilo.'}</p>`;
      return;
    }
    checked = check;
    $('#retire-check').innerHTML = `<p>${check.postsKept} post restano nel calendario. ${check.credentials === 'erased' ? 'L’accesso salvato viene cancellato e le analytics tornano dopo un nuovo collegamento.' : 'Le analytics restano leggibili.'}</p>${
      waiting ? `<label class="check"><input type="checkbox" name="queued"><span>Sposta in bozza ${waiting} post programmati o ricorrenti. Non verranno pubblicati.</span></label>` : ''
    }`;
    form.querySelector('[type=submit]').textContent = 'Conferma';
  });
}

function archiveBrand(b) {
  return lifecycleAction({
    name: 'brandArchive',
    request: { brandId: b.id, version: b.version },
    title: 'Archivia ' + esc(b.data.name),
    note: 'Il brand esce dagli elenchi. Contenuti, materiali e storico restano invariati e tornano con il ripristino dal Cestino.',
    action: 'Archivia brand',
    done: async () => {
      await load();
      navigate('brands');
      toast('Brand archiviato.');
    },
  });
}
function removeMedia(m, brandId, done) {
  return lifecycleAction({
    name: 'brandMediaDelete',
    request: { ...(brandId && { brandId }), items: [{ id: m.id, version: m.version }] },
    title: 'Elimina file',
    note: 'Il file va nel Cestino e puoi ripristinarlo.',
    action: 'Elimina file',
    danger: true,
    done: async () => {
      await done();
      toast('File spostato nel Cestino.');
    },
  });
}
function unassignMedia(m, brandId, done) {
  return lifecycleAction({
    name: 'brandMediaUnassign',
    request: { brandId, items: [{ id: m.id, version: m.version }] },
    title: 'Togli dal brand',
    note: 'Il file resta nella libreria, senza brand.',
    action: 'Togli dal brand',
    done: async () => {
      await done();
      toast('File senza brand.');
    },
  });
}
function removeCredential(c) {
  return lifecycleAction({
    name: 'brandConnectionRemove',
    request: { connectionId: c.id },
    title: 'Rimuovi credenziale',
    note: 'Cancella per sempre l’accesso salvato e l’elenco dei suoi canali. Non passa dal Cestino. Per revocare il consenso apri le impostazioni del tuo account Google o Meta.',
    action: 'Rimuovi per sempre',
    danger: true,
    done: async () => {
      await connections();
      toast('Credenziale rimossa.');
    },
  });
}
function removeArtwork(v, done) {
  return lifecycleAction({
    name: 'brandProfileArtworkDelete',
    request: { brandId: brand.id, items: [{ id: v.artworkId, version: v.revision }] },
    title: 'Elimina versione',
    note: 'La versione va nel Cestino. Le altre mantengono il loro numero.',
    action: 'Elimina versione',
    danger: true,
    done,
  });
}

// The complete new order of a series. Episodes of other series can move in.
function arrangeSeries(group, groups, done) {
  let order = group.episodes.map((e) => e.row);
  const others = groups
    .filter((g) => g.brand.id === group.brand.id && g !== group)
    .flatMap((g) => g.episodes.map((e) => ({ row: e.row, from: g.series.data.name })));
  dialog(
    'Ordina ' + esc(group.series.data.name),
    `<form id="arrange-form"><ol id="arrange-list" class="arrange-list"></ol>
    ${others.length ? '<label class="field">Sposta qui da un’altra rubrica<select id="arrange-add"></select></label>' : ''}
    <p class="small">Approvazioni, contenuti, collegamenti e programmazione restano invariati.</p>
    <button type="submit" class="btn">Salva ordine</button></form>`,
  );
  function show(focus) {
    $('#arrange-list').innerHTML = order
      .map(
        (row, i) =>
          `<li><span>${esc(row.data.title)}</span><button type="button" class="btn secondary" data-move="${i}" data-by="-1" aria-label="Sposta su ${esc(row.data.title)}" ${i ? '' : 'disabled'}>↑</button><button type="button" class="btn secondary" data-move="${i}" data-by="1" aria-label="Sposta giù ${esc(row.data.title)}" ${i < order.length - 1 ? '' : 'disabled'}>↓</button></li>`,
      )
      .join('');
    if ($('#arrange-add'))
      $('#arrange-add').innerHTML =
        '<option value="">Scegli un episodio…</option>' +
        others
          .filter((o) => !order.includes(o.row))
          .map((o) => `<option value="${esc(o.row.id)}">${esc(o.from)} · ${esc(o.row.data.title)}</option>`)
          .join('');
    if (focus) $(focus)?.focus();
  }
  show();
  $('#arrange-list').onclick = (event) => {
    const el = event.target.closest('[data-move]');
    if (!el) return;
    const from = Number(el.dataset.move), to = from + Number(el.dataset.by);
    [order[from], order[to]] = [order[to], order[from]];
    show(`[data-move="${to}"][data-by="${el.dataset.by}"]`);
  };
  if ($('#arrange-add'))
    $('#arrange-add').onchange = (event) => {
      const found = others.find((o) => o.row.id === event.target.value);
      if (found) order = [...order, found.row];
      show('#arrange-add');
    };
  submitForm('#arrange-form', async () => {
    const result = await lifecycle('brandEpisodeArrange', {
      brandId: group.brand.id,
      seriesId: group.series.id,
      items: order.map(({ id, version }) => ({ id, version })),
      confirm: true,
    });
    await done(result.changed ? 'Ordine salvato.' : 'L’ordine era già questo.');
  });
}

// Posts that left the calendar but still hold their content.
async function staleLinks(b) {
  const links = await lifecycle('brandCalendarLinks', { brandId: b.id, stale: true });
  const label = (link) => {
    const row = [...state.editions, ...state.contents].find((r) => r.id === link.contentId);
    return row ? row.data.title || row.data.account + ' · ' + row.data.format : 'Contenuto non disponibile';
  };
  dialog(
    'Collegamenti da sistemare',
    links.length
      ? `<form id="links-form"><p>Questi post non sono più nel calendario ma bloccano ancora il loro contenuto. Scollegandoli resta lo storico.</p>${links
          .flatMap((link) =>
            link.posts
              .filter((p) => p.stale)
              .map(
                (p) =>
                  `<label class="check"><input type="checkbox" name="post" value="${esc(link.id + ' ' + p.postId)}"><span>${esc(label(link))}<br><small class="muted">${p.state === 'missing' ? 'Post non trovato' : p.published ? 'Pubblicato, poi rimosso' : 'Nel Cestino'}${p.publishDate ? ' · ' + planDate(p.publishDate) : ''}</small></span></label>`,
              ),
          )
          .join('')}<button type="submit" class="btn">Scollega selezionati</button></form>`
      : '<p>Tutti i collegamenti puntano a post presenti nel calendario.</p>',
  );
  if (!links.length) return;
  submitForm('#links-form', async (form) => {
    const chosen = form.getAll('post').map((v) => v.split(' '));
    if (!chosen.length) throw Error('Seleziona almeno un post.');
    const items = links
      .map((link) => ({ id: link.id, version: link.version, postIds: chosen.filter(([id]) => id === link.id).map(([, postId]) => postId) }))
      .filter((i) => i.postIds.length);
    await lifecycle('brandCalendarLinkDetach', { brandId: b.id, items, confirm: true });
    $('#dialog').close();
    await load();
    toast('Collegamenti sistemati. Lo storico è conservato.');
  });
}

function renderTrash(view) {
  const root = $('#app');
  if (view === 'history') return trashHistory(root);
  root.innerHTML =
    heading('Cestino', 'Niente viene eliminato in automatico. Ripristina oppure elimina per sempre ciò che scegli.', '<a class="btn secondary" href="#trash/history">Registro</a>') +
    `<form id="trash-filter" class="section-top tools"><input type="search" name="search" maxlength="120" aria-label="Cerca nel cestino" placeholder="Cerca per nome">
    <select name="kind" aria-label="Tipo"><option value="">Tutti i tipi</option>${Object.entries(trashLabels).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
    <select name="brand" aria-label="Brand"><option value="">Tutto il workspace</option>${state.brands.map((b) => `<option value="${esc(b.id)}">${esc(b.data.name)}</option>`).join('')}</select></form>
    <div id="trash-list" aria-live="polite"></div>`;
  const filter = $('#trash-filter'), list = $('#trash-list');
  const chosen = new Map();
  const key = (r) => r.kind + ':' + r.id;
  let page = 1, request = 0, timer;
  async function refresh() {
    const token = ++request;
    const data = new FormData(filter);
    try {
      const result = await lifecycle('brandTrashList', {
        ...(data.get('brand') && { brandId: data.get('brand') }),
        ...(data.get('kind') && { kinds: [data.get('kind')] }),
        ...(data.get('search').trim() && { search: data.get('search').trim() }),
        page,
      });
      if (token !== request || !list.isConnected) return;
      if (!result.results.length) {
        list.innerHTML = nothing('Il cestino è vuoto', 'Qui trovi gli elementi eliminati, con questi filtri.');
        return;
      }
      list.innerHTML = `<section class="card"><div class="section-top"><strong>${result.total} ${result.total === 1 ? 'elemento' : 'elementi'}</strong><div class="inline"><button type="button" class="btn secondary" id="trash-restore">Ripristina</button><button type="button" class="btn delete" id="trash-purge">Elimina per sempre</button></div></div>
      ${result.results
        .map((r) => {
          const owner = state.brands.find((b) => b.id === r.brandId);
          return `<label class="line-item trash-item"><input type="checkbox" value="${esc(key(r))}" ${chosen.has(key(r)) ? 'checked' : ''}><div><strong>${esc(r.title || r.id)}</strong><small>${trashKind(r)}${owner ? ' · ' + esc(owner.data.name) : r.brandId && r.kind !== 'brand' ? ' · brand archiviato' : ''} · ${planDate(r.deletedAt)}${r.bytes !== undefined ? ' · ' + fileSize(r.bytes) : ''}${r.state === 'PUBLISHED' ? ' · pubblicato' : ''}${r.credentials ? ' · contiene ancora un accesso' : ''}${r.error ? ' · rimozione non riuscita' : ''}</small></div></label>`;
        })
        .join('')}${
        page > 1 || result.more
          ? `<div class="inline pager"><button type="button" class="btn secondary" id="trash-prev" ${page === 1 ? 'disabled' : ''}>Precedente</button>${page}<button type="button" class="btn secondary" id="trash-next" ${result.more ? '' : 'disabled'}>Successiva</button></div>`
          : ''
      }</section>`;
      const actions = () => {
        for (const id of ['trash-restore', 'trash-purge']) $('#' + id).disabled = !chosen.size;
      };
      actions();
      list.querySelectorAll('[type=checkbox]').forEach((el) => {
        el.onchange = () => {
          const row = result.results.find((r) => key(r) === el.value);
          if (el.checked) chosen.set(el.value, row);
          else chosen.delete(el.value);
          actions();
        };
      });
      bind('trash-prev', () => { page--; return refresh(); });
      bind('trash-next', () => { page++; return refresh(); });
      list.querySelector('#trash-restore').onclick = () => decide('restore').catch((e) => toast(e.message, true));
      list.querySelector('#trash-purge').onclick = () => decide('purge').catch((e) => toast(e.message, true));
    } catch (error) {
      if (token === request) showError(list, error, refresh);
    }
  }
  async function decide(action) {
    const brandId = new FormData(filter).get('brand') || undefined;
    const selection = {
      ...(brandId && { brandId }),
      items: [...chosen.values()].map(({ kind, id, version }) => ({ kind, id, version })),
    };
    const check = await lifecycle('brandTrashPreview', { ...selection, action });
    const purge = action === 'purge';
    dialog(
      !check.ready ? 'Operazione non disponibile' : purge ? 'Elimina per sempre' : 'Ripristina',
      `<form id="trash-form"><ul>${check.items
        .map((i) => `<li>${esc(i.title || i.id)} <small>${trashKind({ ...chosen.get(key(i)), ...i })}</small>${reasonLines(i.blockers)}${i.effects.map(trashEffect).filter(Boolean).map((t) => `<br><small>${esc(t)}</small>`).join('')}</li>`)
        .join('')}</ul>${
        !check.ready
          ? `<p>Nessuna modifica. ${check.blocked} su ${check.total} ${check.blocked === 1 ? 'è bloccato' : 'sono bloccati'}.</p>`
          : purge
            ? `<p class="warning">Non puoi annullare questa operazione. Libera ${fileSize(check.bytes)}${check.unknownBytes ? ', più file di dimensione non disponibile' : ''}.</p><label class="field">Per confermare scrivi ${check.phrase}<input name="phrase" autocomplete="off" required></label><button type="submit" class="btn delete">Elimina per sempre</button>`
            : '<p>Nessun post verrà programmato o pubblicato.</p><button type="submit" class="btn">Ripristina</button>'
      }</form>`,
    );
    if (!check.ready) return;
    submitForm('#trash-form', async (form) => {
      const result = await lifecycle(purge ? 'brandTrashPurge' : 'brandTrashRestore', {
        ...selection,
        preview: check.preview,
        confirm: true,
        ...(purge && { phrase: form.get('phrase').trim() }),
      });
      $('#dialog').close();
      chosen.clear();
      page = 1;
      state = await api('/state');
      await refresh();
      if (result.failedFiles?.length) toast(result.failedFiles.length + ' file non rimossi. Li trovi qui: riprova più tardi.', true);
      else toast(purge ? 'Eliminati per sempre. Liberati ' + fileSize(result.reclaimedBytes) + '.' : result.restored === 1 ? 'Elemento ripristinato.' : result.restored + ' elementi ripristinati.');
    });
  }
  const changed = () => {
    chosen.clear();
    page = 1;
    refresh();
  };
  filter.onsubmit = (event) => event.preventDefault();
  filter.elements.kind.onchange = filter.elements.brand.onchange = changed;
  filter.elements.search.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(changed, 240);
  };
  refresh();
}
const historyLabels = {
  trash: 'Nel cestino', restore: 'Ripristinato', purge: 'Eliminato per sempre', archive: 'Archiviato', disconnect: 'Disconnesso',
  reactivate: 'Riattivato', unassign: 'Tolto dal brand', detach: 'Scollegato', arrange: 'Riordinato', 'stop-repeat': 'Ripetizione fermata',
  'delete-release': 'Eliminato dal social',
  'erase-connection': 'Credenziale rimossa', 'erase-file': 'File rimosso', 'keep-file': 'File conservato',
};
function trashHistory(root) {
  root.innerHTML = '<a class="return-link" href="#trash">← Cestino</a>' + heading('Registro', 'Chi ha archiviato, eliminato o ripristinato. Senza testi né file.') + '<div id="trash-history"></div>';
  const box = $('#trash-history');
  let page = 1;
  async function more() {
    const { results, more: next } = await lifecycle('brandTrashHistory', { page });
    if (!box.isConnected) return;
    box.querySelector('#history-more')?.remove();
    box.insertAdjacentHTML(
      'beforeend',
      results.map((r) => `<div class="line-item"><div><strong>${historyLabels[r.action] || esc(r.action)} · ${trashLabels[r.kind] || { link: 'Collegamento', connection: 'Credenziale' }[r.kind] || esc(r.kind)}</strong><small>${planDate(r.at)} · ${esc(r.actor.split(':')[0] === 'agent' ? 'agente' : r.actor.split(':')[0] === 'user' ? 'dashboard' : r.actor)} · ${esc(r.id)}</small></div></div>`).join('') || (page === 1 ? nothing('Nessuna operazione', 'Il registro parte dalla prima eliminazione.') : ''),
    );
    if (next) {
      box.insertAdjacentHTML('beforeend', '<button class="btn secondary" id="history-more">Carica altre</button>');
      bind('history-more', () => { page++; return more(); });
    }
  }
  more().catch((error) => showError(box, error, more));
}
