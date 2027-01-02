// View helpers keep social accounts separate from the credentials that grant access.
function providerName(channel) {
  return names[channel.providerIdentifier] || channel.providerIdentifier;
}
function platform(channel) {
  const key = channel.providerIdentifier;
  return Object.hasOwn(names, key)
    ? `<img class="network" width="21" height="21" src="/icons/platforms/${key}.png" alt="${esc(
        providerName(channel)
      )}" title="${esc(providerName(channel))}">`
    : uiIcon('channel');
}
function channelOwner(id) {
  return state.brands.find((b) => b.data.channelIds.includes(id));
}
function brandLabel(b) {
  return b
    ? `<span class="by-brand">${brandAvatar(b)}<strong>${esc(
        b.data.name
      )}</strong></span>`
    : '<span class="badge muted">Senza brand</span>';
}
function channelLabel(c) {
  return `<div class="channel-name">${platform(c)}<div><strong>${esc(
    c.customName || c.name
  )}</strong><small>${esc(providerName(c))} · ${channelStatus(
    c
  )}</small></div></div>`;
}
function brandSelect(brands, label = 'Seleziona un brand') {
  return `<label class="field">${esc(
    label
  )}<select required name="brand"><option value="">Scegli…</option>${brands
    .map((b) => `<option value="${b.id}">${esc(b.data.name)}</option>`)
    .join('')}</select></label>`;
}
function chooseBrand(title, brands, onPick) {
  if (!brands.length) {
    dialog(
      title,
      '<p>Crea un brand prima di continuare.</p><button class="btn" id="create-first">Nuovo brand</button>'
    );
    bind('create-first', createBrand);
    return;
  }
  if (brands.length === 1) return onPick(brands[0]);
  dialog(
    title,
    `<form id="pick-owner">${brandSelect(
      brands
    )}<button class="btn">Continua</button></form>`
  );
  $('#pick-owner').onsubmit = (e) => {
    e.preventDefault();
    const b = brands.find((b) => b.id === e.target.elements.brand.value);
    if (!b) return;
    $('#dialog').close();
    onPick(b);
  };
}
function home() {
  const unassigned = state.channels.filter((c) => !channelOwner(c.id));
  const root = $('#app');
  root.innerHTML =
    heading(
      'I tuoi brand',
      `${state.brands.length} brand · ${
        state.channels.length - unassigned.length
      } canali associati`,
      `<button class="btn" id="create-brand">${uiIcon(
        'plus'
      )} Nuovo brand</button>`
    ) +
    `<div class="brand-toolbar"><input aria-label="Cerca brand" type="search" id="search-brands" placeholder="Cerca per nome o descrizione"><button class="btn secondary" id="layout"></button></div><div id="brand-list"></div>
 <section class="card unassigned"><div class="section-top"><h2>Canali senza brand <span class="badge">${
   unassigned.length
 }</span></h2><button class="btn secondary" id="add-channel">${uiIcon(
      'plus'
    )} Collega canale</button></div>
 ${
   unassigned
     .map(
       (c) =>
         `<div class="line-item">${channelLabel(
           c
         )}<div class="inline"><button class="btn secondary" data-assign="${esc(
           c.id
         )}">Assegna</button><button class="text-link" data-retire="${esc(
           c.id
         )}">Gestisci</button></div></div>`
     )
     .join('') || '<p class="small">Nessun canale da assegnare.</p>'
 }</section>`;
  bind('create-brand', createBrand);
  bind('add-channel', () => addChannel());
  let list = readPreference('layout') === 'list';
  function cards() {
    const q = $('#search-brands').value.trim().toLocaleLowerCase();
    const shown = state.brands.filter(({ data: b }) =>
      [b.name, b.tagline, b.description].some((v) =>
        v?.toLocaleLowerCase().includes(q)
      )
    );
    $('#layout').innerHTML = list
      ? uiIcon('brands') + ' Schede'
      : uiIcon('list') + ' Elenco';
    const container = $('#brand-list');
    container.className = list ? 'directory card' : 'brand-grid';
    container.innerHTML =
      shown
        .map((b) => {
          const linked = state.channels.filter((c) =>
            b.data.channelIds.includes(c.id)
          );
          const problems = linked.filter((c) => c.refreshNeeded || c.disabled);
          const body =
            b.data.tagline ||
            b.data.description ||
            'Completa la descrizione del brand';
          return `<a class="brand-tile" href="#${
            b.id
          }/overview" style="--brand:${esc(b.data.color)};--accent:${esc(
            b.data.accent
          )}">
    <div class="brand-band"></div>${brandAvatar(b)}
    <div class="tile-name"><h2>${esc(b.data.name)}</h2><p>${esc(body)}</p></div>
    <div class="tile-channels">${
      linked.slice(0, 6).map(platform).join('') ||
      '<span class="small">Nessun canale</span>'
    }${linked.length > 6 ? '+' + (linked.length - 6) : ''}
    ${
      problems.length
        ? `<span class="warning">${problems.length} da verificare</span>`
        : ''
    }${uiIcon('next')}</div></a>`;
        })
        .join('') ||
      `<p>${
        q ? 'Nessun risultato.' : 'Crea il tuo primo brand per iniziare.'
      }</p>`;
  }
  $('#layout').onclick = () => {
    list = !list;
    savePreference('layout', list ? 'list' : 'grid');
    cards();
  };
  $('#search-brands').oninput = cards;
  cards();
  document
    .querySelectorAll('[data-retire]')
    .forEach(
      (button) =>
        (button.onclick = () =>
          manageChannel(
            unassigned.find((c) => c.id === button.dataset.retire),
          ).catch((err) => toast(err.message, true)))
    );
  document.querySelectorAll('[data-assign]').forEach(
    (button) =>
      (button.onclick = () => {
        const c = unassigned.find((c) => c.id === button.dataset.assign);
        if (!state.brands.length) return createBrand();
        dialog(
          'Assegna canale',
          `${channelLabel(c)}<form id="assign">${brandSelect(
            state.brands
          )}<button class="btn">Conferma associazione</button></form>`
        );
        submitForm('#assign', async (fd) => {
          await api('/channels/assign', {
            method: 'POST',
            body: JSON.stringify({ channelId: c.id, brandId: fd.get('brand') }),
          });
          $('#dialog').close();
          await load();
          toast('Canale associato.');
        });
      })
  );
}
function submitForm(selector, action) {
  const form = $(selector);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = e.submitter || form.querySelector('button[type=submit]');
    if (button.disabled) return;
    button.disabled = true;
    try {
      await action(new FormData(form));
      dialogDirty = false;
    } catch (err) {
      toast(err.message, true);
    } finally {
      button.disabled = false;
    }
  };
}
// The same renewal used by the publishing calendar, which also asks for the
// details of accounts without a consent page.
async function reconnectChannel(c) {
  const response = await fetch(
    `/api/integrations/social/${encodeURIComponent(c.providerIdentifier)}?refresh=${encodeURIComponent(c.internalId)}`,
  );
  const { url, err } = await response.json().catch(() => ({}));
  if (!url?.startsWith('https://'))
    throw Error(
      err
        ? 'Il social non risponde. Riprova tra poco.'
        : 'Per rinnovare questo account collegalo di nuovo da Aggiungi credenziale › Altri social.',
    );
  location.assign(url);
}
function addChannel(b) {
  dialog(
    'Aggiungi canale',
    `<div class="stacked-links">
 ${
   b
     ? '<button class="btn" id="associate-existing">Associa canali già collegati</button>'
     : ''
 }
 <a class="btn secondary" href="#connections">Usa un accesso Google, Meta o LinkedIn</a>
 <a class="btn secondary" href="#connections/add">Collega una Pagina o un profilo LinkedIn</a>
 <a class="btn secondary" href="/connect">Aggiungi un accesso social</a>
 <p class="small">Dopo il collegamento puoi assegnare il canale nella sezione Brand.</p>
 <a class="text-link" href="https://www.youtube.com/channel_switcher" target="_blank" rel="noopener">Crea un canale su YouTube ↗</a></div>`
  );
  bind('associate-existing', () => manageAssociations(b));
}
function renderBrand() {
  const b = brand.data;
  const linked = brandChannels();
  $(
    '#app'
  ).innerHTML = `<a href="#brands" class="return-link">← I tuoi brand</a>
 <div class="profile-layout"><form id="identity-form" class="card">
 <div class="profile-title">${brandAvatar(brand)}<div><h1>${esc(
    b.name
  )}</h1><label class="text-link upload-logo">Cambia icona<input type="file" id="logo-upload" accept="image/png,image/jpeg,image/webp"></label></div></div>
 ${field('name', 'Nome', b.name)}${field(
    'tagline',
    'Messaggio principale',
    b.tagline
  )}
 ${field('description', 'Descrizione', b.description, 'textarea')}${field(
    'website',
    'Sito web',
    b.website,
    'text',
    'Dominio o URL. Per i domini usiamo https://.'
  )}
 <details class="fold"><summary>Voce, pubblico e colori</summary>${field(
   'tone',
   'Tono di voce',
   b.tone
 )}${field('audience', 'A chi ti rivolgi', b.audience, 'textarea')}${field(
    'cta',
    'Invito all’azione',
    b.cta
  )}${field('keywords', 'Parole e temi', b.keywords)}
 <div class="pair">${field('color', 'Principale', b.color, 'color')}${field(
    'accent',
    'Accento',
    b.accent,
    'color'
  )}</div></details>
 <button type="submit" class="btn">Salva modifiche</button></form>
 <div><section class="card"><div class="section-top"><h2>Canali <span class="badge">${
   linked.length
 }</span></h2><button id="add-channel" class="btn secondary">${uiIcon(
    'plus'
  )} Aggiungi</button></div>
 ${
   linked
     .map(
       (c) =>
         `<div class="line-item">${channelLabel(c)}${
           c.refreshNeeded
             ? `<button type="button" class="btn" id="reconnect-${esc(c.id)}">Ricollega</button>`
             : c.providerIdentifier === 'youtube'
             ? `<a href="#${brand.id}/youtube" class="text-link">Personalizza</a>`
             : ''
         }<button type="button" class="text-link" id="retire-${esc(c.id)}" aria-label="Gestisci ${esc(c.customName || c.name)}">Gestisci</button></div>`
     )
     .join('') || '<p>Nessun canale collegato.</p>'
 }
 <button id="manage" class="text-link">Gestisci associazioni</button></section>
 <section id="web-site" class="card web-site" aria-label="Web"></section>
 <section id="ga-site" class="card web-site" aria-label="Google Analytics"></section>
 <section id="bing-site" class="card web-site" aria-label="Bing Webmaster Tools"></section>
 <div class="card shortcuts"><a href="#${brand.id}/profiles">Profili social ${uiIcon(
    'next'
  )}</a>
 <a href="#${brand.id}/assets">Materiali privati ${uiIcon('next')}</a>
 <button id="view-calendar">Calendario del brand ${uiIcon('next')}</button>
 <button id="view-contents">Contenuti del brand ${uiIcon(
   'next'
 )}</button>
 <button id="stale-links">Collegamenti da sistemare ${uiIcon('next')}</button>
 <button id="archive-brand">Archivia brand ${uiIcon('next')}</button></div></div></div>`;
  $('#identity-form').oninput = () => (dirty = true);
  $('#logo-upload').onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const avatar = $('.profile-title .avatar'),
      img = document.createElement('img');
    img.alt = 'Anteprima icona';
    img.className = 'avatar';
    img.onload = img.onerror = () => URL.revokeObjectURL(img.src);
    img.src = URL.createObjectURL(file);
    avatar.replaceWith(img);
    dirty = true;
  };
  const guarded = (fn) => () => {
    if (dirty)
      return toast('Salva le modifiche al brand prima di continuare.', true);
    return fn();
  };
  bind('manage', guarded(() => manageAssociations(brand)));
  for (const c of linked) {
    bind('retire-' + c.id, guarded(() => manageChannel(c)));
    bind('reconnect-' + c.id, guarded(() => reconnectChannel(c)));
  }
  bind('stale-links', guarded(() => staleLinks(brand)));
  bind('archive-brand', guarded(() => archiveBrand(brand)));
  webSettings($('#web-site'),brand,guarded);
  gaSettings($('#ga-site'),brand.id,guarded);
  bingSettings($('#bing-site'),brand.id,guarded);
  bind(
    'add-channel',
    guarded(() => addChannel(brand))
  );
  for (const dest of ['contents', 'calendar'])
    bind(
      'view-' + dest,
      guarded(() => {
        setSelection([brand.id]);
        navigate(dest);
      })
    );
  submitForm('#identity-form', async (form) => {
    const file = $('#logo-upload').files[0],
      patch = Object.fromEntries(form);
    if (file) {
      if (file.size > 10 * 1024 * 1024)
        throw Error('Massimo 10 MB per immagine.');
      const body = new FormData();
      body.set('file', file);
      body.set('role', 'logo');
      const asset = await api('/brands/' + brand.id + '/assets', {
        method: 'POST',
        body,
      });
      patch.logoId = asset.id;
    }
    await updateBrand(patch);
    dirty = false;
    await load();
    toast('Modifiche salvate.');
  });
}
