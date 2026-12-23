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
    if (value === mediaView) return;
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
  // Back from an episode should reopen the same search in this history entry.
  const scope = preferenceKey(scopedParams({ view: mediaView }).toString());
  const saved = history.state?.library;
  const input = container.querySelector('#find-file');
  let page = 1,
    request = 0,
    timer;
  if (saved?.scope === scope) {
    input.value = saved.search;
    page = saved.page;
  }
  async function refresh() {
    if (!container.isConnected) return;
    const search = input.value;
    history.replaceState(
      { ...history.state, library: { scope, search, page } },
      '',
    );
    const token = ++request;
    const files = container.querySelector('#files');
    const query = scopedParams({
      page,
      search,
      unassigned: unassigned ? '1' : '0',
    });
    try {
      const data = await api('/library?' + query);
      if (!files.isConnected || request !== token) return;
      if (page > 1 && !data.results.length) {
        page = Math.max(1, Math.min(page - 1, data.pages || 1));
        return refresh();
      }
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
          .map((file) => fileCard(file, true))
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
      loadFrames(files);
      for (const menu of files.querySelectorAll('.file-menu'))
        menu.onkeydown = (e) => {
          if (e.key !== 'Escape' || !menu.open) return;
          menu.open = false;
          menu.querySelector('summary').focus();
        };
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
  input.oninput = () => {
    clearTimeout(timer);
    request++;
    page = 1;
    timer = setTimeout(refresh, 240);
  };
  refresh();
}
// Episode previews have no editable media revision and the library owns the actions.
function fileCard(m, manage = false) {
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
          ? `<video controls preload="none" playsinline class="preview" aria-label="${esc(m.originalName || m.name)}" data-frame="${url}" data-poster="${safeExternal(m.thumbnail, location.origin)}"></video>`
          : `<a href="${url}" target="_blank" rel="noopener"><img loading="lazy" class="preview" src="${url}" alt="${esc(
              m.alt || m.originalName,
            )}"></a>`;
  return `<article class="card file-card">${preview}${brandLabel(
    b,
  )}<strong>${esc(m.originalName || m.name)}</strong>${mediaEpisodeLinks(m)}${manage ? fileActions(m, b) : ''}</article>`;
}
// Load one frame only when the card is near the screen. A saved thumbnail avoids
// opening the video. Otherwise the browser reads its metadata and first frame.
function loadFrames(container) {
  function start(video) {
    const { frame, poster } = video.dataset;
    // Later pages of the same list must not start it twice.
    if (!frame) return;
    video.removeAttribute('data-frame');
    const metadata = () => {
      video.removeAttribute('poster');
      video.preload = 'metadata';
      video.src = frame + '#t=0.1';
    };
    video.onerror = () => {
      if (video.closest('summary')) return video.remove();
      const link = document.createElement('a');
      link.href = frame;
      link.target = '_blank';
      link.rel = 'noopener';
      link.className = 'preview no-frame';
      link.textContent = 'Anteprima non disponibile. Apri il file';
      video.replaceWith(link);
    };
    if (!poster) return metadata();
    const image = new Image();
    image.onerror = metadata;
    image.onload = () => {
      video.poster = poster;
      video.src = frame;
    };
    image.src = poster;
  }
  const videos = container.querySelectorAll('video[data-frame]');
  if (!window.IntersectionObserver) return videos.forEach(start);
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        observer.unobserve(target);
        start(target);
      }
    },
    { rootMargin: '200px' },
  );
  videos.forEach((video) => observer.observe(video));
}
function fileActions(m, b) {
  return `${
    b
      ? `<button class="text-link" data-unassign-file="${esc(m.id)}">Togli dal brand</button>`
      : m.brandArchived
        ? '<small>Il suo brand è archiviato</small>'
        : `<button class="text-link" data-assign-file="${esc(
            m.id,
          )}">Assegna al brand</button>`
  }${m.brandArchived ? '' : `<details class="file-menu"><summary aria-label="Altre azioni per ${esc(m.originalName || m.name)}">${uiIcon('more')}</summary><button class="text-link delete" data-delete-file="${esc(m.id)}">Elimina</button></details>`}`;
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
