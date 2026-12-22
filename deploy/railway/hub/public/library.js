function mediaLibrary() {
  if (selectedBrands && mediaView === 'unassigned') mediaView = 'library';
  const tabs = { library: 'Per i post', kit: 'Kit privato' };
  if (!selectedBrands) tabs.unassigned = 'Da assegnare';
  $('#view').innerHTML = `<div class="section-top tools">${switcher(
    tabs,
    mediaView,
  )}
 <button class="btn" id="upload">${uiIcon('plus')} Carica file</button></div>
 <div id="library"></div>`;
  const kit = mediaView === 'kit';
  onSwitch((value) => {
    mediaView = value;
    mediaLibrary();
  });
  bind('upload', () =>
    chooseBrand('Carica file per un brand', visibleBrands(), (b) =>
      uploadMedia(b, kit),
    ),
  );
  const container = $('#library');
  if (kit) {
    container.innerHTML =
      visibleBrands()
        .map((b) => {
          const assets = state.assets.filter((a) => a.data.brandId === b.id);
          return `<section class="card kit"><div class="section-top">${brandLabel(
            b,
          )}<a class="text-link" href="#${
            b.id
          }/assets">Gestisci materiali →</a></div>
    <div class="library-grid">${
      assets
        .map(
          (a) => `<div><a href="/hub/api/assets/${
            a.id
          }" target="_blank" rel="noopener"><img class="preview" alt="${esc(
            a.data.name,
          )}" src="/hub/api/assets/${a.id}" loading="lazy"></a>
    <strong>${esc(a.data.name)}</strong><small>${
      a.id === b.data.logoId
        ? 'Logo ufficiale'
        : { cover: 'Copertina', photo: 'Immagine', logo: 'Logo' }[
            a.data.role
          ] || 'Materiale'
    }</small></div>`,
        )
        .join('') || '<span class="small">Nessun materiale privato.</span>'
    }</div></section>`;
        })
        .join('') ||
      nothing(
        'Nessun brand',
        'Crea un brand per raccogliere i materiali privati.',
        '<a class="text-link" href="#brands">I tuoi brand →</a>',
      );
    return;
  }
  const unassigned = mediaView === 'unassigned';
  container.innerHTML = `<div class="section-top"><input type="search" id="find-file" aria-label="Cerca file" placeholder="Cerca file">${
    selectedBrands
      ? '<button id="manage-media" class="text-link">Gestisci file per brand ↗</button>'
      : '<a class="text-link" href="/media?editor=1">Gestisci tutti i file ↗</a>'
  }</div><div id="files"></div>`;
  bind('manage-media', () =>
    chooseBrand('Gestisci file per brand', visibleBrands(), (b) =>
      location.assign('/media?brand=' + encodeURIComponent(b.id)),
    ),
  );
  let page = 1,
    request = 0,
    timer;
  async function refresh() {
    const token = ++request;
    const files = container.querySelector('#files');
    const query = scopedParams({
      page,
      search: container.querySelector('#find-file').value,
      unassigned: unassigned ? '1' : '0',
    });
    try {
      const data = await api('/library?' + query);
      if (!files.isConnected || request !== token) return;
      if (!data.results.length) {
        files.innerHTML = nothing(
          unassigned ? 'Nessun file da assegnare' : 'Nessun file trovato',
          unassigned
            ? 'Qui trovi i file che non hanno ancora un brand.'
            : 'Carica un’immagine o un video oppure verifica i filtri.',
        );
        return;
      }
      files.innerHTML =
        `<div class="library-grid">${data.results
          .map(fileCard)
          .join('')}</div>` +
        (data.pages > 1
          ? `<div class="inline pager"><button class="btn secondary" id="previous-page" ${
              page === 1 ? 'disabled' : ''
            }>Precedente</button>${page} / ${
              data.pages
            }<button id="next-page" class="btn secondary" ${
              page === data.pages ? 'disabled' : ''
            }>Successiva</button></div>`
          : '');
      bind('previous-page', () => {
        page--;
        return refresh();
      });
      bind('next-page', () => {
        page++;
        return refresh();
      });
      for (const [key, action] of [
        ['deleteFile', removeMedia],
        ['unassignFile', unassignMedia],
      ])
        files
          .querySelectorAll(`[data-${key === 'deleteFile' ? 'delete' : 'unassign'}-file]`)
          .forEach(
            (btn) =>
              (btn.onclick = () => {
                const media = data.results.find((m) => m.id === btn.dataset[key]);
                action(media, media.brandId, refresh).catch((e) => toast(e.message, true));
              }),
          );
      files.querySelectorAll('[data-assign-file]').forEach(
        (btn) =>
          (btn.onclick = () => {
            const media = data.results.find(
              (m) => m.id === btn.dataset.assignFile,
            );
            if (!state.brands.length) return createBrand();
            dialog(
              'Assegna file',
              `<form id="file-owner"><p>${esc(
                media.originalName || media.name,
              )}</p>${brandSelect(
                state.brands,
              )}<button class="btn" type="submit">Conferma associazione</button></form>`,
            );
            submitForm('#file-owner', async (form) => {
              await assignFile(form.get('brand'), media.id);
              $('#dialog').close();
              page = 1;
              await refresh();
            });
          }),
      );
    } catch (error) {
      if (token === request) showError(files, error, refresh);
    }
  }
  $('#find-file').oninput = () => {
    clearTimeout(timer);
    request++;
    page = 1;
    timer = setTimeout(refresh, 240);
  };
  refresh();
}
function fileCard(m) {
  const b = state.brands.find((item) => item.id === m.brandId);
  const url = safeExternal(m.path, location.origin);
  const kind = mediaKind(m);
  const preview =
    m.status === 'processing'
      ? 'Elaborazione…'
      : !url
        ? 'Anteprima non disponibile'
        : kind === 'unknown'
          ? `<a href="${url}" target="_blank" rel="noopener">Tipo di file da verificare</a>`
          : kind === 'video'
          ? `<video controls preload="metadata" playsinline class="preview" src="${url}"></video>`
          : `<a href="${url}" target="_blank" rel="noopener"><img loading="lazy" class="preview" src="${url}" alt="${esc(
              m.alt || m.originalName,
            )}"></a>`;
  return `<article class="card file-card">${preview}${brandLabel(
    b,
  )}<strong>${esc(m.originalName || m.name)}</strong>${mediaEpisodeLinks(m)}${
    b
      ? `<button class="text-link" data-unassign-file="${esc(m.id)}">Togli dal brand</button>`
      : m.brandArchived
        ? '<small>Il suo brand è archiviato</small>'
        : `<button class="text-link" data-assign-file="${esc(
            m.id,
          )}">Assegna al brand</button>`
  }${m.brandArchived ? '' : `<button class="text-link delete" data-delete-file="${esc(m.id)}">Elimina</button>`}</article>`;
}
function assignFile(brandId, mediaId) {
  return api('/library/assign', {
    method: 'POST',
    body: JSON.stringify({ mediaId, brandId }),
  });
}
function uploadMedia(b, kit) {
  dialog(
    `Carica per ${esc(b.data.name)}`,
    `<form id="file-upload">
 <div class="field"><label for="upload-media">File</label><input id="upload-media" required name="file" type="file" accept="${
   kit ? 'image/png,image/jpeg,image/webp' : 'image/*,video/mp4'
 }"></div>
 ${
   kit
     ? '<label class="field">Kit privato · massimo 10 MB<select name="role"><option value="photo">Immagine</option><option value="logo">Logo</option><option value="cover">Copertina</option></select></label>'
     : '<p class="small">File per i post. Chi ha il link al file può visualizzarlo. Per gli originali riservati usa il kit privato.</p>'
 }
 <button class="btn" type="submit">Carica file</button></form>`,
  );
  submitForm('#file-upload', async (form) => {
    const file = form.get('file');
    if (kit) {
      if (file.size > 10 * 1024 * 1024)
        throw Error('Massimo 10 MB per immagine.');
      await api('/brands/' + b.id + '/assets', { method: 'POST', body: form });
    } else {
      if (file.size > 1024 ** 3) throw Error('Massimo 1 GB per file.');
      const response = await fetch('/api/media/upload-server', {
        method: 'POST',
        body: form,
      });
      if (!response.ok)
        throw Error('Caricamento non riuscito. Controlla il formato del file.');
      const media = await response.json();
      try {
        await assignFile(b.id, media.id);
      } catch {
        $('#dialog').close();
        throw Error(
          'File caricato. Completa l’associazione in Media → Tutti i brand → Da assegnare.',
        );
      }
      mediaView = 'library';
    }
    $('#dialog').close();
    await load();
    toast('File caricato per ' + b.data.name + '.');
  });
}
const metricsLabels = {
  Views: 'Visualizzazioni',
  'Profile views': 'Visite al profilo',
  Likes: 'Mi piace',
  Comments: 'Commenti',
  Shares: 'Condivisioni',
  'Total Likes': 'Mi piace totali',
  Videos: 'Video',
  Following: 'Seguiti',
};
function metric(row, provider, publication = false) {
  const data = Array.isArray(row.data)
    ? row.data.filter(
        (p) =>
          p.total !== null &&
          p.total !== '' &&
          Number.isFinite(Number(p.total)),
      )
    : [];
  if (!data.length) return '';
  const label = String(row.label);
  const lifetime = label.startsWith('Public videos · lifetime ');
  const original = label
    .replace(/^Public videos · lifetime /, '')
    .replace(/ \(.+\)$/, '');
  const key = Object.keys(metricsLabels).find(
    (k) => k.toLowerCase() === original.toLowerCase(),
  );
  const title = key ? metricsLabels[key] : original;
  const daily =
    provider === 'tiktok-business' &&
    !lifetime &&
    ['Views', 'Profile views', 'Likes', 'Comments', 'Shares'].includes(
      original,
    );
  const value = daily
    ? data.reduce((sum, d) => sum + Number(d.total), 0)
    : Number(data[data.length - 1].total);
  const caption = lifetime
    ? 'Video pubblici · dall’inizio'
    : daily
      ? `${data.length} giorni disponibili su ${days}`
      : data.length === 1
        ? publication
          ? 'Dato della pubblicazione'
          : 'Dato del canale'
        : `Ultimo valore · ${data.length} rilevazioni`;
  const format = (x) => Number(x).toLocaleString('it-IT');
  return `<details class="metric-item"><summary><span>${esc(
    title,
  )}</span><strong>${format(value)}</strong><small>${esc(
    caption,
  )}</small></summary><div>${data
    .map(
      (d) =>
        `<div class="section-top"><small>${esc(d.date)}</small><b>${format(
          d.total,
        )}</b></div>`,
    )
    .join('')}</div></details>`;
}
function analytics(existingWeb = new Map()) {
  const selected = visibleBrands();
  const blocks = selected.map((b) => ({
    b,
    channels: state.channels.filter((c) => b.data.channelIds.includes(c.id)),
  }));
  const unassigned = state.channels.filter((c) => !channelOwner(c.id));
  if (!selectedBrands && unassigned.length)
    blocks.push({ b: null, channels: unassigned });
  $('#view').innerHTML = `<div class="section-top tools"><div class="web-social-days">Social ${switcher(
    { 7: '7 giorni', 30: '30 giorni', 60: '60 giorni' },
    days,
  )}</div><a class="text-link" href="/analytics?${esc(
    scopedParams({ editor: 1 }).toString(),
  )}">Grafici completi ↗</a></div>
 <div class="analysis">${
   blocks
     .map(
       ({ b, channels }) => `<section class="card">${brandLabel(b)}
 ${b?.data.website ? `<div data-web="${esc(b.id)}" class="web-analytics"></div>` : ''}
 ${
   channels
     .map(
       (
         c,
       ) => `<div class="channel-stats"><div class="section-top">${channelLabel(
         c,
       )}${
         !c.refreshNeeded
           ? ''
           : `<a class="text-link" href="${
               b ? '#' + b.id + '/overview' : '#brands'
             }">Verifica</a>`
       }</div>
 ${
   !c.refreshNeeded
     ? `<div data-metrics="${esc(
         c.id,
       )}"><span class="small">Caricamento…</span></div>`
     : ''
 }</div>`,
     )
     .join('') ||
   (b?.data.website ? '' : `<p class="small">Nessun canale collegato. <a class="text-link" href="#${b.id}/overview">Gestisci brand →</a></p>`)
 }</section>`,
     )
     .join('') ||
   nothing(
     'Nessun canale',
     'Aggiungi un canale per leggere le metriche.',
     '<a href="#brands" class="text-link">I tuoi brand →</a>',
   )
 }</div>`;
  onSwitch((next) => {
    days = Number(next);
    // Social period changes must preserve independent Search Console filters and cursors.
    analytics(new Map(Array.from(document.querySelectorAll('[data-web]'), el => [el.dataset.web, el])));
  });
  for (const el of document.querySelectorAll('[data-web]')) {
    const current = existingWeb.get(el.dataset.web);
    if (current) el.replaceWith(current);
    else webAnalytics(el, el.dataset.web);
  }
  const queue = [...document.querySelectorAll('[data-metrics]')];
  async function fetchChannel(el) {
    const id = el.dataset.metrics;
    const channel = state.channels.find((c) => c.id === id);
    try {
      const rows = await api(
        `/analytics/${encodeURIComponent(id)}?days=${days}`,
      );
      if (!el.isConnected) return;
      const cards = rows
        .map((row) => metric(row, channel.providerIdentifier))
        .join('');
      el.innerHTML = cards
        ? `<div class="metric-grid">${cards}</div>`
        : '<p class="small">Nessun dato disponibile per il periodo.</p>';
    } catch (err) {
      showError(el, err, () => fetchChannel(el));
    }
  }
  // Limit parallel provider calls, and stop queued work if the user leaves.
  async function worker() {
    while (queue.length) {
      const el = queue.shift();
      if (!el.isConnected) return;
      await fetchChannel(el);
    }
  }
  for (let i = 0; i < 3; i++) worker();
}
