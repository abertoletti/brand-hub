/* Brand Folio: no brand-specific defaults. All workspace data comes from the API. */
const $ = (s) => document.querySelector(s),
  esc = (s) =>
    String(s ?? '').replace(
      /[&<>"']/g,
      (c) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        }[c])
    );
const names = {
  'tiktok-business': 'TikTok Business',
  'instagram-standalone': 'Instagram',
  'linkedin-page': 'LinkedIn · Pagina aziendale',
  youtube: 'YouTube',
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  linkedin: 'LinkedIn · Profilo personale',
  x: 'X',
};
let state,
  brand,
  tab = 'overview',
  dirty = false,
  dialogDirty = false,
  toastTimer,
  youtubeReview;
$('#dialog').addEventListener('close', () => {
  if (!$('#dialog').open) $('#dialog').replaceChildren();
});
// Only typed text needs a warning. Filters and choices are quick to repeat.
$('#dialog').addEventListener('input', (e) => {
  if (e.target.matches('textarea, input:not([type]), input[type=text]'))
    dialogDirty = true;
});
$('#dialog').addEventListener('cancel', (e) => {
  if (!canCloseDialog()) e.preventDefault();
});
function canCloseDialog() {
  return (
    !dialogDirty ||
    confirm('Hai modifiche non salvate. Vuoi chiudere senza salvarle?')
  );
}
function unsaved() {
  return dirty || ($('#dialog').open && dialogDirty);
}
function canLeavePage() {
  return (
    !unsaved() ||
    confirm('Hai modifiche non salvate. Vuoi lasciarle e cambiare pagina?')
  );
}
async function api(route, options = {}) {
  const response = await fetch('/hub/api' + route, {
    ...options,
    headers:
      options.body instanceof FormData
        ? {}
        : { 'Content-Type': 'application/json', ...options.headers },
  });
  const data = await response.json();
  if (!response.ok)
    throw Object.assign(Error(data.error || 'Operazione non riuscita.'), {
      status: response.status,
    });
  return data;
}
function toast(message, error = false) {
  const el = $('#toast');
  if ($('#dialog').open && error) {
    const d = $('#dialog');
    let msg = d.querySelector('[role=alert]');
    if (!msg) {
      msg = document.createElement('p');
      msg.setAttribute('role', 'alert');
      msg.className = 'warning';
      d.append(msg);
    }
    msg.textContent = message;
    msg.scrollIntoView({ block: 'nearest' });
    return;
  }
  el.textContent = message;
  el.className = error ? 'error' : '';
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.style.display = 'none'), 5000);
}
function bind(id, fn) {
  const el = document.getElementById(id);
  if (el)
    el.addEventListener('click', async (event) => {
      if (el.dataset.busy) return;
      el.dataset.busy = '1';
      el.disabled = true;
      try {
        await fn(event);
      } catch (error) {
        toast(error.message, true);
      } finally {
        delete el.dataset.busy;
        el.disabled = false;
      }
    });
}
function field(key, label, value = '', type = 'text', hint = '') {
  return `<div class="field"><label for="${key}">${label}</label>${
    type === 'textarea'
      ? `<textarea id="${key}" name="${key}" rows="4">${esc(value)}</textarea>`
      : `<input id="${key}" name="${key}" type="${type}" value="${esc(
          value
        )}" ${key === 'name' ? 'required maxlength="100"' : ''}>`
  }${hint ? `<small>${hint}</small>` : ''}</div>`;
}
function brandAvatar(b) {
  return b.data.logoId
    ? `<img class="avatar" src="/hub/api/assets/${esc(
        b.data.logoId
      )}" alt="Logo ${esc(b.data.name)}">`
    : `<div class="avatar" style="background:${esc(b.data.color)}">${esc(
        b.data.name.slice(0, 2).toUpperCase()
      )}</div>`;
}
function brandAssets() {
  return state.assets.filter((a) => a.data.brandId === brand.id);
}
function brandChannels() {
  return state.channels.filter((c) => brand.data.channelIds.includes(c.id));
}
function art(kind) {
  return `/hub/api/brands/${brand.id}/artwork/${kind}?v=${brand.version}`;
}
function heading(title, subtitle, action = '') {
  return `<div class="heading"><div><h1>${esc(
    title
  )}</h1><p>${subtitle}</p></div>${action}</div>`;
}
function dialog(title, body) {
  $(
    '#dialog'
  ).innerHTML = `<div class="dialog-head"><h2>${title}</h2><button class="close" id="close-dialog" aria-label="Chiudi">×</button></div>${body}`;
  dialogDirty = false;
  $('#dialog').showModal();
  bind('close-dialog', () => {
    if (canCloseDialog()) $('#dialog').close();
  });
}
async function load() {
  state = await api('/state');
  $('#user').textContent = state.user.email;
  restoreSelection();
  // Resolve the explicit scope carried by old social chart bookmarks only
  // against this workspace. Never fall back to all channels for a stale link.
  const url = new URL(location.href);
  if (url.hash === '#analytics/social' && url.searchParams.has('brands')) {
    const ids = url.searchParams.get('brands').split(',');
    url.searchParams.delete('brands');
    history.replaceState(null, '', url);
    if (!ids.every((id) => state.brands.some((b) => b.id === id))) {
      $('#app').innerHTML = nothing(
        'Selezione non disponibile',
        'Uno dei brand del collegamento non è disponibile in questo workspace.',
        '<a class="text-link" href="/hub/#analytics">Apri la panoramica</a>'
      );
      return;
    }
    setSelection(ids);
  }
  render();
}
function navigate(hash) {
  // Selecting the current report must not rebuild its forms or refetch data.
  if ($('#analytics-nav') && location.hash === '#' + hash) return;
  if (!canLeavePage()) return;
  dirty = dialogDirty = false;
  if (location.hash === '#' + hash) render();
  else location.hash = hash;
}
function createBrand() {
  dialog(
    'Nuovo brand',
    `<p>Parti dalle informazioni essenziali. Puoi completare tutto in seguito.</p><form id="create-form">${field(
      'name',
      'Nome del brand'
    )}${field('tagline', 'Una frase che lo racconta')}${field(
      'website',
      'Sito web',
      '',
      'text',
      'Dominio o URL, ad esempio www.example.com.'
    )}<button class="btn" type="submit">Crea brand →</button></form>`
  );
  $('#create-form').onsubmit = async (e) => {
    e.preventDefault();
    const button = e.target.querySelector('button');
    button.disabled = true;
    try {
      const b = await api('/brands', {
        method: 'POST',
        body: JSON.stringify(Object.fromEntries(new FormData(e.target))),
      });
      $('#dialog').close();
      await load();
      navigate(b.id + '/overview');
      toast('Brand creato. Ora rendilo tuo.');
    } catch (err) {
      toast(err.message, true);
    } finally {
      button.disabled = false;
    }
  };
}
function channelStatus(c) {
  return c.refreshNeeded
    ? 'Da ricollegare'
    : c.disabled
    ? 'Disattivato'
    : 'Collegato';
}

async function updateBrand(data, b = brand) {
  return api('/brands/' + b.id, {
    method: 'PUT',
    body: JSON.stringify({ version: b.version, data }),
  });
}
function assets() {
  $(
    '#view'
  ).innerHTML = `<div class="heading"><div><h2>Materiali del brand</h2><p class="small">Loghi, immagini e copertine. Materiali riutilizzabili, sempre nel brand giusto.</p></div><button class="btn" id="upload-open">↑ Carica immagine</button></div>${
    brandAssets().length
      ? `<div class="grid">${brandAssets()
          .map(
            (a) =>
              `<div class="card"><img class="asset-img" src="/hub/api/assets/${
                a.id
              }" alt="${esc(a.data.name)}"><div class="asset-title">${esc(
                a.data.name
              )}</div><div class="actions"><span class="badge">${
                a.id === brand.data.logoId
                  ? 'Logo ufficiale'
                  : a.data.role === 'logo'
                  ? 'Logo'
                  : a.data.role === 'cover'
                  ? 'Copertina'
                  : 'Immagine'
              }</span>${
                a.id !== brand.data.logoId
                  ? `<button class="btn secondary" data-logo="${a.id}">Usa come logo</button><button class="text-link delete" data-delete="${a.id}">Elimina</button>`
                  : ''
              }</div></div>`
          )
          .join('')}</div>`
      : `<div class="empty"><div class="empty-mark">▧</div><h3>Il tuo logo è il punto di partenza.</h3><p>Carica un PNG, JPEG o WebP. Un logo con sfondo trasparente funziona bene nei banner.</p></div>`
  }<div class="note">Conserva qui gli originali approvati. Le esportazioni per i canali vengono preparate separatamente.</div>`;
  bind('upload-open', () => {
    dialog(
      'Aggiungi un materiale',
      `<form id="upload-form"><div class="field"><label for="file">Immagine</label><input required type="file" id="file" name="file" accept="image/png,image/jpeg,image/webp"><small>PNG, JPEG o WebP · massimo 10 MB.</small></div><div class="field"><label for="role">Utilizzo</label><select id="role" name="role"><option value="logo">Logo</option><option value="photo">Immagine del brand</option><option value="cover">Copertina</option></select></div><button class="btn" type="submit">Carica materiale</button></form>`
    );
    $('#upload-form').onsubmit = async (e) => {
      e.preventDefault();
      const button = e.target.querySelector('button');
      button.disabled = true;
      try {
        const form = new FormData(e.target);
        const file = form.get('file');
        if (file.size > 10 * 1024 * 1024)
          throw Error('Massimo 10 MB per immagine.');
        const asset = await api('/brands/' + brand.id + '/assets', {
          method: 'POST',
          body: form,
        });
        if (form.get('role') === 'logo' && !brand.data.logoId)
          await updateBrand({ ...brand.data, logoId: asset.id });
        $('#dialog').close();
        await load();
        toast('Materiale salvato.');
      } catch (err) {
        toast(err.message, true);
      } finally {
        button.disabled = false;
      }
    };
  });
  document.querySelectorAll('[data-delete]').forEach(
    (el) =>
      (el.onclick = async () => {
        try {
          const row = brandAssets().find((a) => a.id === el.dataset.delete);
          await deleteRecords(brand, 'asset', [row]);
        } catch (error) {
          toast(error.message, true);
        }
      })
  );
  document.querySelectorAll('[data-logo]').forEach(
    (el) =>
      (el.onclick = async () => {
        try {
          await updateBrand({ ...brand.data, logoId: el.dataset.logo });
          await load();
          toast('Logo ufficiale aggiornato.');
        } catch (error) {
          toast(error.message, true);
        }
      })
  );
}
function manageAssociations(b) {
  dialog(
    'Associazioni di ' + esc(b.data.name),
    `<p>Seleziona gli account di questo brand. Togliere una selezione rimuove solo l’associazione al brand: l’account resta collegato al workspace.</p><form id="channels-form">${
      state.channels
        .map((c) => {
          const other = state.brands.find(
            (x) => x.id !== b.id && x.data.channelIds.includes(c.id)
          );
          return `<label class="check"><input type="checkbox" name="channel" value="${esc(
            c.id
          )}" ${b.data.channelIds.includes(c.id) ? 'checked' : ''} ${
            other ? 'disabled' : ''
          }><span>${esc(c.customName || c.name)}<br><small class="muted">${esc(
            names[c.providerIdentifier] || c.providerIdentifier
          )}${
            other ? ' · ' + esc(other.data.name) : ''
          }</small></span></label>`;
        })
        .join('') ||
      '<p>Nessun account disponibile. Aggiungilo da Collegamenti.</p>'
    }<button class="btn" type="submit">Salva associazioni</button></form>`
  );
  $('#channels-form').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await updateBrand({
        ...b.data,
        channelIds: new FormData(e.target).getAll('channel'),
      }, b);
      $('#dialog').close();
      await load();
      toast('Associazioni aggiornate.');
    } catch (error) {
      toast(error.message, true);
    }
  };
}

async function connect(platform) {
  if (!['youtube', 'facebook', 'instagram'].includes(platform)) {
    toast('Questo provider non è ancora abilitato nel workspace.');
    return;
  }
  return startConnection(platform === 'youtube' ? 'google' : 'meta');
}
function youtube() {
  youtubeReview = null;
  const b = brand.data,
    available = brandChannels().filter(
      (c) => c.providerIdentifier === 'youtube'
    );
  $(
    '#view'
  ).innerHTML = `<div class="heading"><div><h2>Da un canale vuoto alla tua identità.</h2><p class="small">Prepara i materiali, collega il canale e applica il branding approvato.</p></div><span class="platform-icon youtube">▶</span></div><div class="two-col"><section class="card"><div class="step"><div class="step-num">1</div><div><h3>Crea il canale, se non esiste.</h3><p>Dall’elenco dei canali scegli Crea un canale per aggiungere un canale brand separato. Imposta solo nome e handle, poi torna qui per i materiali.</p><a class="btn secondary" href="https://www.youtube.com/channel_switcher" target="_blank" rel="noopener">Apri creazione YouTube ↗</a></div></div><div class="step"><div class="step-num">2</div><div><h3>Collega e associa il canale.</h3><p>Autorizza l’accesso, seleziona il canale corretto e associalo al brand nella sezione Canali.</p><div class="actions"><button class="btn secondary" id="connect-youtube">Collega YouTube ↗</button><a class="text-link small" href="#${
    brand.id
  }/channels">Associa un account esistente</a></div></div></div><div class="step"><div class="step-num">3</div><div style="min-width:0"><h3>Prepara la descrizione.</h3><p>Il testo parte dalle informazioni del brand. Puoi personalizzarlo per YouTube e salvarlo prima di applicarlo.</p><div class="field"><label for="youtube-description">Descrizione del canale</label><textarea id="youtube-description" maxlength="1000" rows="8">${esc(
    b.youtubeDescription ||
      [b.description, b.cta, b.website]
        .filter(Boolean)
        .join('\n\n')
        .slice(0, 1000)
  )}</textarea><small>Massimo 1.000 caratteri. Il sito viene incluso nel testo; i link dedicati si gestiscono in Studio.</small></div><div class="actions"><button class="btn secondary" id="save-youtube-description">Salva descrizione</button><button class="btn ghost" id="copy-description">Copia testo</button></div></div></div><div class="step"><div class="step-num">4</div><div><h3>Confronta e applica.</h3><p>Descrizione e banner possono essere applicati tramite API. Vedrai prima il canale di destinazione e la descrizione attuale.</p>${
    available.length
      ? `<div class="field"><label for="youtube-channel">Canale di destinazione</label><select id="youtube-channel">${available
          .map(
            (c) =>
              `<option value="${c.id}">${esc(c.name)} · ${esc(
                c.internalId
              )}</option>`
          )
          .join(
            ''
          )}</select></div><button class="btn" id="review-youtube">Controlla il canale →</button>`
      : `<div class="note">Collega e associa un canale YouTube per applicare il branding. Nel frattempo puoi scaricare i materiali.</div>`
  }</div></div><div id="youtube-review"></div></section><aside class="sticky"><div class="card"><h3>Copertina del canale</h3><div class="banner-wrap"><img class="preview" src="${art(
    'banner'
  )}" alt="Banner del brand"><div class="safe-area"></div></div><p class="hint">2560 × 1440 px. Il riquadro indica la zona centrale visibile sui dispositivi più piccoli; non appare nel file esportato.</p><a class="btn secondary" href="${art(
    'banner'
  )}&download=1">↓ Scarica banner PNG</a><h3 style="margin-top:30px">Immagine profilo</h3>${
    b.logoId
      ? `<img class="preview-avatar" src="${art(
          'avatar'
        )}" alt="Anteprima avatar"><br><a class="btn secondary" href="${art(
          'avatar'
        )}&download=1">↓ Scarica avatar PNG</a>`
      : `<p class="small">Scegli un logo ufficiale per preparare l’avatar.</p><a class="btn secondary" href="#${brand.id}/assets">Aggiungi il logo →</a>`
  }<div class="note">Avatar, nome e handle si completano in YouTube Studio. I file sono già pronti: non serve ricrearli.</div><a class="text-link small" href="https://studio.youtube.com/" target="_blank" rel="noopener">Apri YouTube Studio ↗</a></div></aside></div>`;
  $('#youtube-description').oninput = () => (dirty = true);
  bind('connect-youtube', () => connect('youtube'));
  bind('copy-description', async () => {
    await navigator.clipboard.writeText($('#youtube-description').value);
    toast('Descrizione copiata.');
  });
  bind('save-youtube-description', async () => {
    await updateBrand({
      ...b,
      youtubeDescription: $('#youtube-description').value,
    });
    dirty = false;
    await load();
    toast('Descrizione salvata nel brand.');
  });
  bind('review-youtube', async () => {
    if (dirty)
      throw Error('Salva la descrizione prima di confrontarla con YouTube.');
    const channelId = $('#youtube-channel').value;
    youtubeReview = await api(
      '/brands/' +
        brand.id +
        '/youtube?channelId=' +
        encodeURIComponent(channelId)
    );
    youtubeReview.channelId = channelId;
    const r = youtubeReview;
    $(
      '#youtube-review'
    ).innerHTML = `<div class="note"><strong>Destinazione: ${esc(
      r.title
    )}</strong><br>Canale ${esc(
      r.id
    )}</div><div class="comparison"><div><h3>Attuale</h3><pre>${esc(
      r.description || 'Nessuna descrizione'
    )}</pre></div><div><h3>Dal brand</h3><pre>${esc(
      r.proposedDescription ||
        'Nessuna descrizione: completala prima di applicare.'
    )}</pre></div></div><label class="check"><input type="checkbox" id="apply-description" ${
      r.proposedDescription ? 'checked' : 'disabled'
    }>Aggiorna la descrizione</label><label class="check"><input type="checkbox" id="apply-banner" checked>Sostituisci il banner con l’anteprima del brand</label><label class="check"><input type="checkbox" id="confirm-youtube">Confermo che questo è il canale corretto e approvo le modifiche selezionate, visibili pubblicamente su YouTube.</label><button class="btn" id="apply-youtube">Applica al canale YouTube</button>`;
    bind('apply-youtube', async () => {
      if (!$('#confirm-youtube').checked)
        throw Error('Conferma il canale e le modifiche prima di applicare.');
      if (dirty) throw Error('Salva le modifiche e ricarica il confronto.');
      const response = await api('/brands/' + brand.id + '/youtube/apply', {
        method: 'POST',
        body: JSON.stringify({
          ...youtubeReview,
          confirm: true,
          description: $('#apply-description').checked,
          banner: $('#apply-banner').checked,
        }),
      });
      $(
        '#youtube-review'
      ).innerHTML = `<div class="note"><strong>Branding applicato.</strong><br>YouTube potrebbe impiegare qualche minuto per mostrare il banner aggiornato.</div><a class="btn secondary" href="${esc(
        response.url
      )}" target="_blank" rel="noopener">Apri il canale ↗</a><p class="small" style="margin-top:15px">Completa l’immagine profilo in YouTube Studio usando l’avatar scaricato.</p>`;
      toast('Configurazione YouTube aggiornata.');
    });
  });
}
function editContent(row, brand, seriesId) {
  const c = row?.data || { title: '', body: '', variants: {} };
  const variants = structuredClone(c.variants);
  dialog(
    (row ? 'Modifica contenuto' : 'Nuovo contenuto') +
      ' · ' +
      esc(brand.data.name),
    `<form id="content-form">${field(
      'content-title',
      'Titolo interno',
      c.title
    )}${field(
      'content-body',
      'Messaggio originale',
      c.body,
      'textarea'
    )}<div class="field"><label for="variant-platform">Variante per</label><select id="variant-platform">${Object.entries(
      names
    )
      .filter(([k]) => !k.includes('-'))
      .map(([k, n]) => `<option value="${k}">${k === 'linkedin' ? 'LinkedIn' : n}</option>`)
      .join(
        ''
      )}</select></div><button type="button" class="btn secondary" id="prepare-variant">Prepara dal messaggio originale</button><p class="hint" style="margin:12px 0">Il modello riutilizza messaggio e invito all’azione. Rivedi il testo per il pubblico di ciascun social.</p>${field(
      'variant-title',
      'Titolo della variante',
      '',
      'text'
    )}${field(
      'variant-text',
      'Testo della variante',
      '',
      'textarea'
    )}<div class="actions"><button class="btn" type="submit">Salva bozza e varianti</button><button class="btn secondary" id="copy-variant" type="button">Copia variante</button><button class="btn secondary" type="submit" id="compose-draft">Salva e componi post →</button></div></form>`
  );
  let selected = 'youtube';
  let variantEdited = false;
  function stash() {
    if (variantEdited || variants[selected])
      variants[selected] = {
        title: $('#variant-title').value,
        text: $('#variant-text').value,
      };
  }
  function show() {
    const v = variants[selected] || { title: '', text: '' };
    $('#variant-title').value = v.title;
    $('#variant-text').value = v.text;
    variantEdited = false;
  }
  show();
  $('#variant-title').oninput = $('#variant-text').oninput = () =>
    (variantEdited = true);
  $('#variant-platform').onchange = () => {
    stash();
    selected = $('#variant-platform').value;
    show();
  };
  bind('prepare-variant', () => {
    if (
      $('#variant-text').value &&
      !confirm('Sostituire questa variante con un nuovo testo di partenza?')
    )
      return;
    const title = $('#content-title').value,
      body = $('#content-body').value;
    $('#variant-title').value =
      selected === 'youtube' ? title.slice(0, 100) : title;
    $('#variant-text').value = [
      body,
      brand.data.cta,
      selected === 'linkedin' ||
      selected === 'facebook' ||
      selected === 'youtube'
        ? brand.data.website
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    dialogDirty = true;
    variantEdited = true;
  });
  bind('copy-variant', async () => {
    await navigator.clipboard.writeText($('#variant-text').value);
    toast('Variante copiata.');
  });
  $('#content-form').onsubmit = async (e) => {
    e.preventDefault();
    const compose = e.submitter?.id === 'compose-draft';
    const actions = e.target.querySelectorAll('button[type=submit]');
    if (actions[0].disabled) return;
    actions.forEach((button) => (button.disabled = true));
    try {
      stash();
      const saved = await api('/contents', {
        method: 'POST',
        body: JSON.stringify({
          id: row?.id,
          version: row?.version,
          brandId: brand.id,
          seriesId,
          title: $('#content-title').value,
          body: $('#content-body').value,
          variants,
        }),
      });
      $('#dialog').close();
      if (compose) {
        location.assign(composerUrl(brand, { draft: saved.id }));
        return;
      }
      await load();
      toast('Bozza salvata.');
    } catch (error) {
      toast(error.message, true);
    } finally {
      actions.forEach((button) => (button.disabled = false));
    }
  };
}

const screenNames = {
  brands: 'Brand',
  calendar: 'Calendario',
  contents: 'Contenuti',
  media: 'Media',
  analytics: 'Analytics',
  settings: 'Impostazioni',
  agents: 'Agenti e API',
  connections: 'Accessi social',
  trash: 'Cestino',
};
const side = $('brand-navigation');
function toggleNav(open) {
  $('#menu').setAttribute('aria-expanded', String(open));
  $('.workspace').classList.toggle('open-nav', open);
  if (open) side.shadowRoot?.querySelector('[aria-current]')?.focus();
  else if (matchMedia('(max-width:1025px)').matches) $('#menu').focus();
}
$('#menu').onclick = () => toggleNav(true);
$('#backdrop').onclick = () => toggleNav(false);
side.addEventListener('dismiss', () => toggleNav(false));
function render() {
  const parts = location.hash.slice(1).split('/');
  brand = state.brands.find((b) => b.id === parts[0]);
  tab = parts[1] || 'overview';
  const page = brand
    ? 'brands'
    : !parts[0]
    ? 'calendar'
    : Object.hasOwn(screenNames, parts[0])
    ? parts[0]
    : 'brands';
  const setting = ['agents', 'connections', 'settings', 'trash'].includes(page);
  const section = brand && tab === 'contents' ? 'contents' : page;
  side.setAttribute('current', setting ? 'settings' : section);
  document.title = `${brand?.data.name || screenNames[page]} · Brand Folio`;
  $('#breadcrumb').textContent = brand?.data.name || screenNames[page];
  const app = $('#app');
  app.replaceChildren();
  if (brand) {
    if (tab === 'contents') return renderDraftsForBrand(brand);
    if (['assets', 'youtube', 'profiles'].includes(tab)) {
      const review = tab === 'profiles' && parts[2];
      app.innerHTML = `<a class="return-link" href="#${brand.id}/${
        review ? 'profiles' : 'overview'
      }">← ${
        review ? 'Profili social' : esc(brand.data.name)
      }</a><div id="view"></div>`;
      if (tab === 'profiles') return renderProfiles(parts[2]);
      return tab === 'assets' ? assets() : youtube();
    }
    return renderBrand();
  }
  if (page === 'brands') return home();
  if (setting) {
    if (page === 'settings') return settings();
    if (page === 'agents') renderAgents(parts[1]);
    else if (page === 'trash') renderTrash(parts[1]);
    else connections();
    app.insertAdjacentHTML(
      'afterbegin',
      '<a class="return-link" href="#settings">← Impostazioni</a>'
    );
    return;
  }
  renderEditorial(page);
}
function settings() {
  const sections = [
    [
      'Profilo e preferenze',
      'Account, autenticazione e notifiche',
      '/settings?tab=global_settings',
      'brands',
    ],
    [
      'Team e permessi',
      'Membri e ruoli del workspace',
      '/settings?tab=teams',
      'channel',
    ],
    [
      'Accessi social',
      'Autorizzazioni e riconnessioni',
      '#connections',
      'connections',
    ],
    ['Agenti e API', 'MCP, chiavi, skill e CLI', '#agents', 'code'],
    [
      'App e automazioni',
      'App collegate e webhook',
      '/settings?tab=apps',
      'calendar',
    ],
    ['Cestino', 'Ripristina o elimina per sempre', '#trash', 'trash'],
  ];
  $('#app').innerHTML =
    heading(
      'Impostazioni',
      `${esc(
        state.user.name || state.user.email
      )} · <a class="text-link" href="/auth/logout">Esci</a>`
    ) +
    `<div class="card setting-list">${sections
      .filter(([, , url]) => !url.endsWith('teams') || state.canManageTeam)
      .map(
        ([title, sub, url, icon]) =>
          `<a href="${url}"><span class="setting-icon">${uiIcon(
            icon
          )}</span><div><h3>${title}</h3><span class="small">${sub}</span></div>${uiIcon(
            'next'
          )}</a>`
      )
      .join('')}</div>`;
}
document.addEventListener('click', (e) => {
  const anchor = e
    .composedPath()
    .find((node) => node instanceof HTMLAnchorElement);
  if (
    !anchor ||
    e.ctrlKey ||
    e.metaKey ||
    e.shiftKey ||
    e.altKey ||
    anchor.target === '_blank'
  )
    return;
  const href = anchor.getAttribute('href');
  if (href === '#app') {
    e.preventDefault();
    $('#app').focus();
    return;
  }
  if (href?.startsWith('#') || href?.startsWith('/hub/#')) {
    e.preventDefault();
    navigate(anchor.hash.slice(1));
  }
});
window.addEventListener('hashchange', (event) => {
  if (!state) return;
  // Back has already changed the address. Restore it to stay on this page.
  if (!canLeavePage()) return history.pushState(null, '', event.oldURL);
  dirty = dialogDirty = false;
  if ($('#dialog').open) $('#dialog').close();
  // Keep independent reports and in-progress filters while navigating Analytics.
  if ($('#analytics-nav') && /^#analytics(?:\/|$)/.test(location.hash))
    analytics();
  else render();
  $('#app').focus({ preventScroll: true });
  window.scrollTo(0, 0);
});
window.addEventListener('beforeunload', (event) => {
  if (unsaved()) {
    event.preventDefault();
    event.returnValue = '';
  }
});
document.addEventListener('keydown', (e) => {
  // Browsers close the dialog after repeated Escapes, even if cancel is prevented.
  if (e.key === 'Escape' && !e.isComposing && $('#dialog').open) {
    e.preventDefault();
    if (canCloseDialog()) $('#dialog').close();
    return;
  }
  if (e.key === 'Escape' && $('.workspace').classList.contains('open-nav'))
    toggleNav(false);
});
restoreComposerView();
if (/^#analytics(?:\/|$)/.test(location.hash)) analyticsStartup();
load().catch((error) => {
  $(
    '#app'
  ).innerHTML = `<div class="empty"><h2>Non riusciamo ad aprire il workspace.</h2><p>${esc(
    error.message
  )}</p><a class="btn" href="/auth/login">Accedi</a><button class="btn secondary" id="retry-load">Riprova</button></div>`;
  bind('retry-load', load);
});
