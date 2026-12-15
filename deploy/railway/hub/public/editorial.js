let selectedBrands = null;
const today = new Date();
const monday = new Date(
  today.getFullYear(),
  today.getMonth(),
  today.getDate() - ((today.getDay() + 6) % 7)
);
let weekOffset = 0,
  selectedDay = null,
  contentView = 'drafts',
  mediaView = 'library',
  days = 30;
function preferenceKey(key) {
  return `brandhub:${state.workspace}:${state.user.id}:${key}`;
}
function readPreference(key) {
  try {
    return JSON.parse(localStorage.getItem(preferenceKey(key)));
  } catch {
    return null;
  }
}
function savePreference(key, value) {
  try {
    localStorage.setItem(preferenceKey(key), JSON.stringify(value));
  } catch {}
}
function restoreSelection() {
  const ids = readPreference('brands');
  const available = new Set(state.brands.map((b) => b.id));
  const kept = Array.isArray(ids) ? ids.filter((id) => available.has(id)) : [];
  selectedBrands = kept.length ? new Set(kept) : null;
}
function setSelection(ids) {
  selectedBrands = ids.length ? new Set(ids) : null;
  savePreference('brands', selectedBrands ? [...selectedBrands] : null);
}
function includesBrand(id) {
  return !selectedBrands || selectedBrands.has(id);
}
function visibleBrands() {
  return state.brands.filter((b) => includesBrand(b.id));
}
function scopedParams(params) {
  const query = new URLSearchParams(params);
  if (selectedBrands) query.set('brands', [...selectedBrands].join(','));
  return query;
}
function picker() {
  const list = visibleBrands();
  const title = !selectedBrands
    ? 'Tutti i brand'
    : list.length === 1
    ? list[0].data.name
    : `${list.length} di ${state.brands.length} brand`;
  const icons = selectedBrands
    ? list.slice(0, 2).map(brandAvatar).join('')
    : uiIcon('brands');
  return `<div class="picker"><button class="btn secondary" id="scope" aria-haspopup="dialog" aria-expanded="false" aria-label="Filtra brand, ${esc(
    title
  )}"><span class="pile">${icons}</span><span class="sel-name">${esc(
    title
  )}</span>${uiIcon(
    'down'
  )}</button><div id="options" hidden role="dialog" aria-label="Selezione brand"></div></div>`;
}
function closePicker() {
  const box = $('#options');
  if (!box || box.hidden) return;
  box.hidden = true;
  box.replaceChildren();
  $('#scope').setAttribute('aria-expanded', 'false');
}
function openPicker() {
  const box = $('#options');
  if (!box.hidden) return closePicker();
  const pending = new Set(visibleBrands().map((b) => b.id));
  let all = !selectedBrands;
  box.innerHTML = `<div class="section-top"><h3>Filtra per brand</h3><button class="plain" id="cancel" aria-label="Chiudi">×</button></div>
 <input type="search" id="find-brand" aria-label="Cerca brand" placeholder="Cerca tra ${state.brands.length} brand">
 <div class="section-top"><label><input id="toggle-all" type="checkbox"> Tutti i brand</label><button class="text-link" id="clear">Deseleziona</button></div>
 <div id="choices"></div>
 <div class="section-top"><small id="selection-count" aria-live="polite"></small><button class="btn" id="apply-scope">Applica</button></div>`;
  box.hidden = false;
  $('#scope').setAttribute('aria-expanded', 'true');
  function update() {
    const n = pending.size;
    $('#toggle-all').checked = all;
    $('#toggle-all').indeterminate = n > 0 && !all;
    $('#selection-count').textContent =
      n === 1 ? '1 selezionato' : `${n} selezionati`;
    $('#apply-scope').disabled = n === 0;
    box
      .querySelectorAll('[data-choice]')
      .forEach((el) => (el.checked = pending.has(el.dataset.choice)));
  }
  function options() {
    const q = $('#find-brand').value.trim().toLocaleLowerCase();
    $('#choices').innerHTML =
      state.brands
        .filter((b) => b.data.name.toLocaleLowerCase().includes(q))
        .map(
          (b) =>
            `<div><label><input type="checkbox" data-choice="${
              b.id
            }">${brandLabel(b)}</label><button class="plain" data-only="${
              b.id
            }" aria-label="Solo ${esc(b.data.name)}">Solo</button></div>`
        )
        .join('') || '<p class="small">Nessun brand trovato.</p>';
    update();
  }
  $('#find-brand').oninput = options;
  $('#choices').onchange = (e) => {
    const el = e.target;
    all = false;
    pending[el.checked ? 'add' : 'delete'](el.dataset.choice);
    update();
  };
  $('#choices').onclick = (e) => {
    if (e.target.dataset.only) {
      all = false;
      pending.clear();
      pending.add(e.target.dataset.only);
      update();
    }
  };
  $('#toggle-all').onchange = (e) => {
    pending.clear();
    all = e.target.checked;
    if (all) state.brands.forEach((b) => pending.add(b.id));
    update();
  };
  $('#clear').onclick = () => {
    all = false;
    pending.clear();
    update();
  };
  $('#cancel').onclick = () => {
    closePicker();
    $('#scope').focus();
  };
  $('#apply-scope').onclick = () => {
    if (!pending.size) return;
    setSelection(all ? [] : [...pending]);
    if (selectedBrands && mediaView === 'unassigned') mediaView = 'library';
    render();
    $('#scope').focus();
  };
  options();
  $('#find-brand').focus();
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('.picker')) closePicker();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('#options:not([hidden])')) {
    closePicker();
    $('#scope').focus();
  }
});
function showError(container, error, retry) {
  if (!container.isConnected) return;
  container.innerHTML = `<div class="card problem"><p>${esc(
    error.message
  )}</p><button class="btn secondary">Riprova</button></div>`;
  container.querySelector('button').onclick = retry;
}
function nothing(title, detail, action = '') {
  return `<div class="card blank"><h3>${esc(title)}</h3><p>${esc(
    detail
  )}</p>${action}</div>`;
}
function renderEditorial(page) {
  $('#app').innerHTML = `<div class="section-top editorial-title"><h1>${
    screenNames[page]
  }</h1>${state.brands.length ? picker() : ''}</div><div id="view"></div>`;
  bind('scope', openPicker);
  if (page === 'calendar') calendar();
  else if (page === 'contents') editorialContents();
  else if (page === 'media') mediaLibrary();
  else analytics();
}
function switcher(tabs, selected) {
  return `<div class="segmented">${Object.entries(tabs)
    .map(
      ([k, label]) =>
        `<button data-switch="${k}" aria-pressed="${
          String(selected) === k
        }">${esc(label)}</button>`
    )
    .join('')}</div>`;
}
function onSwitch(fn) {
  document
    .querySelectorAll('[data-switch]')
    .forEach((el) => (el.onclick = () => fn(el.dataset.switch)));
}
function dateAt(i) {
  return new Date(
    monday.getFullYear(),
    monday.getMonth(),
    monday.getDate() + weekOffset * 7 + i
  );
}
function localDate(d) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}
function composerUrl(b, { draft, post } = {}) {
  const from = document.querySelector('#posts') ? 'calendar' : 'contents';
  const q = new URLSearchParams({ brand: b?.id || 'unassigned', from });
  if (from === 'calendar') {
    q.set('week', String(weekOffset));
    if (selectedDay !== null) q.set('selected', String(selectedDay));
    if (!post && (selectedDay !== null || weekOffset !== 0))
      q.set('day', localDate(dateAt(selectedDay ?? 0)));
  } else {
    const scoped = b && location.hash === '#' + b.id + '/contents';
    q.set('section', scoped ? 'brand' : contentView);
  }
  if (draft) q.set('draft', draft);
  if (post) q.set('post', post);
  return '/compose?' + q;
}
function restoreComposerView() {
  const url = new URL(location.href);
  const q = url.searchParams;
  if (!['week', 'section', 'saved'].some((key) => q.has(key))) return;
  const week = Number(q.get('week'));
  if (Number.isInteger(week) && Math.abs(week) < 5200) weekOffset = week;
  if (/^[0-6]$/.test(q.get('selected') || ''))
    selectedDay = Number(q.get('selected'));
  if (['drafts', 'recurring', 'published'].includes(q.get('section')))
    contentView = q.get('section');
  const message = new Map([
    ['draft', 'Bozza salvata nel calendario.'],
    ['deleted', 'Post rimosso dal calendario.'],
    ['schedule', 'Post salvato nel calendario.'],
    ['now', 'Invio richiesto. Verifica lo stato nel calendario.'],
    ['update', 'Post aggiornato.'],
  ]).get(q.get('saved'));
  for (const key of ['week', 'selected', 'section', 'saved']) q.delete(key);
  history.replaceState(null, '', url);
  if (message) toast(message);
}
function openEditor() {
  chooseBrand('Programma un post', visibleBrands(), (b) => {
    if (!b.data.channelIds.length) {
      dialog(
        esc(b.data.name),
        `<p>Collega un canale per programmare i post di questo brand.</p><a class="btn" href="#${b.id}/overview">Gestisci brand</a>`
      );
      return;
    }
    location.assign(composerUrl(b));
  });
}
function calendar() {
  const view = $('#view');
  const from = dateAt(0),
    to = dateAt(7);
  const month = dateAt(3).toLocaleDateString('it-IT', {
    month: 'long',
    year: 'numeric',
  });
  view.innerHTML = `<div class="section-top tools"><div class="inline"><h2 class="month">${month}</h2><button class="plain" id="prev" aria-label="Settimana precedente">${uiIcon(
    'prev'
  )}</button><button class="plain" id="next" aria-label="Settimana successiva">${uiIcon(
    'next'
  )}</button><button class="text-link" id="today">Oggi</button></div>
 <button id="open-editor" class="btn">${uiIcon(
   'plus'
 )} Programma post</button></div>
 <div class="week">${Array.from({ length: 7 }, (_, i) => {
   const d = dateAt(i);
   return `<button data-day="${i}" aria-pressed="${i === selectedDay}" class="${
     localDate(d) === localDate(today) ? 'today' : ''
   }"><span>${d.toLocaleDateString('it-IT', {
     weekday: 'short',
   })}</span><b>${d.getDate()}</b><span class="indicators"></span></button>`;
 }).join('')}</div>
 <div class="section-top agenda-info"><strong>${
   selectedDay === null
     ? 'Questa settimana'
     : dateAt(selectedDay).toLocaleDateString('it-IT', {
         weekday: 'long',
         day: 'numeric',
         month: 'long',
       })
 }</strong><span class="small">${esc(
    Intl.DateTimeFormat().resolvedOptions().timeZone
  )}</span></div>
 <div id="posts" aria-live="polite">Caricamento…</div>`;
  const change = (n) => {
    weekOffset = n;
    selectedDay = null;
    calendar();
  };
  bind('prev', () => change(weekOffset - 1));
  bind('next', () => change(weekOffset + 1));
  bind('today', () => change(0));
  bind('open-editor', openEditor);
  let rows = [];
  const container = $('#posts');
  function display() {
    const day = selectedDay === null ? null : localDate(dateAt(selectedDay));
    for (const el of view.querySelectorAll('[data-day]')) {
      const date = localDate(dateAt(+el.dataset.day));
      const owners = new Set(
        rows
          .filter((r) => localDate(new Date(r.publishDate)) === date)
          .map((p) => channelOwner(p.integrationId))
      );
      el.querySelector('.indicators').innerHTML = [...owners]
        .slice(0, 5)
        .map(
          (b) => `<i style="background:${esc(b?.data.color || '#81917f')}"></i>`
        )
        .join('');
    }
    const visible = rows.filter(
      (p) => !day || localDate(new Date(p.publishDate)) === day
    );
    container.innerHTML = visible.length
      ? postCards(visible)
      : nothing(
          'Nessuna uscita in queste date',
          'Puoi preparare una bozza o scegliere un’altra settimana.',
          `<a class="text-link" href="#contents">Vai ai contenuti →</a>`
        );
  }
  view.querySelectorAll('[data-day]').forEach(
    (el) =>
      (el.onclick = () => {
        selectedDay = selectedDay === +el.dataset.day ? null : +el.dataset.day;
        view
          .querySelectorAll('[data-day]')
          .forEach((btn) =>
            btn.setAttribute(
              'aria-pressed',
              String(+btn.dataset.day === selectedDay)
            )
          );
        view.querySelector('.agenda-info strong').textContent =
          selectedDay === null
            ? 'Questa settimana'
            : dateAt(selectedDay).toLocaleDateString('it-IT', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
              });
        if (loaded) display();
      })
  );
  let loaded = false;
  const params = scopedParams({
    from: from.toISOString(),
    to: to.toISOString(),
  });
  async function fetchWeek() {
    let page = 1,
      more;
    do {
      params.set('page', page++);
      const result = await api('/posts?' + params);
      if (!container.isConnected) return;
      rows.push(...result.results);
      more = result.more;
    } while (more);
    loaded = true;
    display();
  }
  fetchWeek().catch((e) => showError(container, e, calendar));
}
function safeExternal(url, base) {
  if (!url) return '';
  try {
    const parsed = new URL(url, base);
    return /^https?:$/.test(parsed.protocol) ? esc(parsed.href) : '';
  } catch {
    return '';
  }
}
function postCards(posts) {
  const groups = new Map();
  for (const post of posts) {
    const owner = channelOwner(post.integrationId);
    const id =
      post.batchId && owner
        ? `${owner.id}:${post.batchId}:${post.publishDate}:${post.state}`
        : post.id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(post);
  }
  return [...groups.values()]
    .map((group) => {
      const first = group[0],
        b = channelOwner(first.integrationId),
        d = new Date(first.publishDate);
      const status =
        {
          PUBLISHED: 'Pubblicato',
          DRAFT: 'Bozza',
          QUEUE: 'Programmato',
          ERROR: 'Errore',
        }[first.state] || first.state;
      const channel = (p) =>
        state.channels.find((c) => c.id === p.integrationId);
      const dt = d.toLocaleDateString('it-IT', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
      const title =
        first.title ||
        first.content
          .replace(/<[^>]*>/g, ' ')
          .trim()
          .slice(0, 110) ||
        'Post multimediale';
      return `<div class="agenda-row"><time datetime="${d.toISOString()}">${dt}<small>${d.toLocaleTimeString(
        'it-IT',
        { hour: '2-digit', minute: '2-digit' }
      )}</small></time>
  <details class="card entry"><summary><div>${brandLabel(b)}<h3>${esc(
        title
      )}</h3><div class="inline">${group
        .map(channel)
        .filter(Boolean)
        .map(platform)
        .join('')}${
        first.intervalInDays
          ? `<span class="small">Ogni ${Number(
              first.intervalInDays
            )} giorni</span>`
          : ''
      }</div></div><span class="badge ${
        first.state === 'ERROR' ? 'warning' : ''
      }">${esc(status)}</span>${uiIcon('down')}</summary>
  ${group
    .map(
      (p) =>
        `<div class="post-variant">${
          channel(p) ? channelLabel(channel(p)) : ''
        }<p>${esc(p.content)}</p>${
          safeExternal(p.releaseURL)
            ? `<a class="text-link" href="${safeExternal(
                p.releaseURL
              )}" target="_blank" rel="noopener">Vedi pubblicazione ↗</a>`
            : ''
        }</div>`
    )
    .join('')}
  <a class="text-link" href="${esc(
    composerUrl(b, { post: first.id })
  )}">Apri post →</a></details></div>`;
    })
    .join('');
}

function renderDraftsForBrand(b) {
  $('#app').innerHTML =
    `<a class="return-link" href="#${b.id}/overview">← ${esc(
      b.data.name
    )}</a>` +
    heading('Contenuti', esc(b.data.name)) +
    '<div id="view"></div>';
  editorialContents(b);
}
function editorialContents(single) {
  const list = single ? [single] : visibleBrands();
  const items = state.contents.filter((c) =>
    list.some((b) => b.id === c.data.brandId)
  );
  const series = state.series.filter((s) =>
    list.some((b) => b.id === s.data.brandId)
  );
  const mode = single ? 'drafts' : contentView;
  $('#view').innerHTML = `<div class="section-top tools">
 ${
   single
     ? '<h2>Bozze</h2>'
     : switcher(
         {
           drafts: 'Bozze',
           published: 'Pubblicati',
           recurring: 'Post ciclici',
         },
         mode
       )
 }
 <button class="btn" id="create-content">${uiIcon('plus')} ${
    mode === 'recurring' ? 'Nuova rubrica' : 'Nuovo contenuto'
  }</button></div><div id="editorial-items"></div>`;
  bind('create-content', () =>
    chooseBrand('Scegli il brand', list, (b) =>
      mode === 'recurring' ? editSeries(b) : editContent(null, b)
    )
  );
  onSwitch((next) => {
    contentView = next;
    editorialContents();
  });
  const target = $('#editorial-items');
  const owner = (item) => list.find((b) => b.id === item.data.brandId);
  const draft = (item) => {
    const b = owner(item);
    const link = state.linkedPosts?.find(
      (l) => l.draftId === item.id && l.brandId === b.id
    );
    return `<div class="line-item draft-entry"><div>${brandLabel(
      owner(item)
    )}<h3>${esc(item.data.title)}</h3><span class="small">${
      Object.keys(item.data.variants || {})
        .map((k) => esc(names[k] || k))
        .join(' · ') || 'Testo originale'
    }</span></div><div class="draft-actions">
      <button class="text-link" data-draft="${item.id}">Modifica</button>
      ${
        link
          ? `<a class="btn secondary" href="${esc(
              composerUrl(b, { post: link.postId })
            )}">${link.state === 'DRAFT' ? 'Riprendi post' : 'Apri post'}</a>`
          : ''
      }
      <a class="${link ? 'text-link' : 'btn secondary'}" data-compose="${
      item.id
    }" href="${esc(composerUrl(b, { draft: item.id }))}">${
      link ? 'Nuovo dalla bozza' : 'Componi post'
    } →</a>
    </div></div>`;
  };
  if (mode === 'drafts') {
    target.innerHTML = `<section class="card"><h2>Bozze editoriali</h2>${
      items.map(draft).join('') ||
      '<p class="small">Qui trovi i testi e le varianti da preparare prima di programmarli.</p>'
    }</section>`;
  } else if (mode === 'recurring') {
    target.innerHTML = `<div class="series-grid">${
      series
        .map((s) => {
          const episodes = items.filter((c) => c.data.seriesId === s.id);
          return `<section class="card">${brandLabel(
            owner(s)
          )}<div class="section-top"><h2>${esc(
            s.data.name
          )}</h2><span class="badge">${
            s.data.paused ? 'In pausa' : 'Attiva'
          }</span></div>
   <p class="small">${esc(s.data.cadence || 'Cadenza libera')} · ${
            episodes.length
          } episodi</p>
   <div class="inline"><button class="btn secondary" data-episode="${
     s.id
   }">Nuovo episodio</button><button class="text-link" data-series="${
            s.id
          }">Modifica rubrica</button></div>${episodes
            .map(draft)
            .join('')}</section>`;
        })
        .join('') ||
      nothing(
        'Nessuna rubrica',
        'Raggruppa episodi diversi con una cadenza indicativa. Ogni uscita si programma separatamente.'
      )
    }</div>`;
  }
  const find = (attr, rows, fn) =>
    target.querySelectorAll(`[data-${attr}]`).forEach((button) => {
      const item = rows.find((row) => row.id === button.dataset[attr]);
      button.onclick = () => fn(owner(item), item);
    });
  find('episode', series, (b, s) => editContent(null, b, s.id));
  find('series', series, editSeries);
  find('draft', items, (b, c) => editContent(c, b));
  if (single) return;
  target.insertAdjacentHTML(
    'beforeend',
    `<div class="section-top tools"><h2>${
      {
        drafts: 'Bozze nel calendario',
        published: 'Post pubblicati',
        recurring: 'Ripetizioni dello stesso post',
      }[mode]
    }</h2><button class="text-link" id="planner">Componi post →</button></div><div id="published"></div>`
  );
  bind('planner', openEditor);
  let page = 1;
  const results = $('#published');
  async function more() {
    const data = await api('/posts?' + scopedParams({ view: mode, page }));
    if (!results.isConnected) return;
    results.querySelector('#show-more')?.remove();
    results.insertAdjacentHTML(
      'beforeend',
      data.results.length
        ? postCards(data.results)
        : '<p class="small">Nessun post in questa sezione.</p>'
    );
    page++;
    if (data.more) {
      results.insertAdjacentHTML(
        'beforeend',
        '<button id="show-more" class="btn secondary">Carica altri</button>'
      );
      bind('show-more', more);
    }
  }
  more().catch((err) => showError(results, err, more));
}
function editSeries(b, s) {
  dialog(
    `${s ? 'Modifica rubrica' : 'Nuova rubrica'} · ${esc(b.data.name)}`,
    `<form id="series-form">
 ${field('name', 'Titolo', s?.data.name)}${field(
      'cadence',
      'Cadenza indicativa',
      s?.data.cadence,
      'text',
      'Per esempio, ogni martedì. Non crea pubblicazioni automatiche.'
    )}
 <label class="check"><input type="checkbox" name="paused" ${
   s?.data.paused ? 'checked' : ''
 }> In pausa</label>
 <button class="btn" type="submit">Salva rubrica</button></form>`
  );
  submitForm('#series-form', async (form) => {
    await api('/series', {
      method: 'POST',
      body: JSON.stringify({
        brandId: b.id,
        id: s?.id,
        version: s?.version,
        name: form.get('name'),
        cadence: form.get('cadence'),
        paused: form.has('paused'),
      }),
    });
    $('#dialog').close();
    await load();
  });
}
