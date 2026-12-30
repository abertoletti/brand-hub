let selectedBrands = null;
let calendarMode,
  calendarAnchor = new Date(),
  selectedDay = null,
  contentView = 'drafts',
  mediaView = 'library';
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
    title,
  )}"><span class="pile">${icons}</span><span class="sel-name">${esc(
    title,
  )}</span>${uiIcon(
    'down',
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
            }" aria-label="Solo ${esc(b.data.name)}">Solo</button></div>`,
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
    if ($('#analytics-nav'))
      history.replaceState(
        null,
        '',
        location.hash.split('/').slice(0, 2).join('/'),
      );
    if (selectedBrands && mediaView === 'unassigned') mediaView = 'library';
    // An episode or series of another brand has nothing to show here.
    const [page, , id] = location.hash.slice(1).split('/');
    const open =
      page === 'contents' &&
      [...state.series, ...state.contents].find((row) => row.id === id);
    if (open && !includesBrand(open.data.brandId))
      return navigate('contents/series');
    render();
    $('#scope').focus();
  };
  options();
  $('#find-brand').focus();
}
document.addEventListener('click', (e) => {
  if (!e.target.closest('.picker')) closePicker();
  for (const menu of document.querySelectorAll('.file-menu[open]'))
    if (!menu.contains(e.target)) menu.open = false;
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
    error.message,
  )}</p><button class="btn secondary">Riprova</button></div>`;
  container.querySelector('button').onclick = retry;
}
function nothing(title, detail, action = '') {
  return `<div class="card blank"><h3>${esc(title)}</h3><p>${esc(
    detail,
  )}</p>${action}</div>`;
}
function renderEditorial(page) {
  $('#app').innerHTML = `<div class="section-top editorial-title"><h1>${
    screenNames[page]
  }</h1>${state.brands.length ? picker() : ''}</div><div id="view"></div>`;
  bind('scope', openPicker);
  if (page === 'calendar') {
    restoreCalendar();
    calendar();
  } else if (page === 'contents') editorialContents();
  else if (page === 'media') mediaLibrary();
  else analytics();
}
function switcher(tabs, selected) {
  return `<div class="segmented">${Object.entries(tabs)
    .map(
      ([k, label]) =>
        `<button data-switch="${k}" aria-pressed="${
          String(selected) === k
        }">${esc(label)}</button>`,
    )
    .join('')}</div>`;
}
function onSwitch(fn) {
  document
    .querySelectorAll('[data-switch]')
    .forEach((el) => (el.onclick = () => fn(el.dataset.switch)));
}
// Work in local calendar dates. Adding 24 hours skips or repeats dates at DST.
function shiftDay(date, n) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
}
function weekStart(date) {
  return shiftDay(date, -((date.getDay() + 6) % 7));
}
function monthStart(date, offset = 0) {
  return new Date(date.getFullYear(), date.getMonth() + offset, 1);
}
function calendarStart() {
  return calendarMode === 'month'
    ? monthStart(calendarAnchor)
    : weekStart(calendarAnchor);
}
function localDate(d) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}
// Back from the composer or an episode should reopen the same dates in this
// history entry. The current period has no date, so a reload follows today.
function saveCalendar(current) {
  history.replaceState(
    {
      ...history.state,
      calendar: {
        mode: calendarMode,
        selected: selectedDay,
        date:
          current && selectedDay === null ? null : localDate(calendarAnchor),
      },
    },
    '',
  );
}
function restoreCalendar() {
  const saved = history.state?.calendar;
  if (!saved) return;
  calendarMode = saved.mode;
  selectedDay = saved.selected;
  calendarAnchor = saved.date ? new Date(saved.date + 'T00:00:00') : new Date();
}
function composerUrl(b, { draft, post, copy, plannedFor } = {}) {
  const from = document.querySelector('#posts') ? 'calendar' : 'contents';
  const q = new URLSearchParams({ brand: b?.id || 'unassigned', from });
  if (from === 'calendar') {
    const start = calendarStart();
    const now = new Date();
    const monthly = calendarMode === 'month';
    const current = monthly ? monthStart(now) : weekStart(now);
    if (monthly) q.set('month', localDate(start).slice(0, 7));
    else q.set('week', String(Math.round((start - current) / 604800000)));
    if (selectedDay !== null) q.set('selected', String(selectedDay));
    if (!post && !copy && (selectedDay !== null || +start !== +current))
      q.set('day', localDate(shiftDay(start, selectedDay ?? 0)));
  } else {
    const scoped = b && location.hash.startsWith('#' + b.id + '/contents');
    q.set('section', scoped ? 'brand' : contentView);
  }
  const episode = location.hash.match(/\/episode\/([a-f0-9-]{36})(?:\/|$)/);
  if (episode) q.set('episode', episode[1]);
  if (draft) q.set('draft', draft);
  if (plannedFor) {
    q.set('day', plannedFor.slice(0, 10));
    if (plannedFor.includes('T'))
      q.set('at', plannedTime(plannedFor).toISOString());
  }
  if (post) q.set('post', post);
  if (copy) q.set('copy', copy);
  return '/compose?' + q;
}
function restoreComposerView() {
  const url = new URL(location.href);
  const q = url.searchParams;
  if (!['week', 'month', 'section', 'saved'].some((key) => q.has(key))) return;
  const month = q.get('month');
  const week = Number(q.get('week'));
  if (/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) {
    calendarMode = 'month';
    calendarAnchor = new Date(month + '-01T00:00:00');
  } else if (q.has('week') && Number.isInteger(week) && Math.abs(week) < 5200) {
    calendarMode = 'week';
    calendarAnchor = shiftDay(new Date(), week * 7);
  }
  if (calendarMode && q.has('selected')) {
    const n = Number(q.get('selected'));
    const end =
      calendarMode === 'month'
        ? monthStart(calendarAnchor, 1)
        : shiftDay(calendarStart(), 7);
    if (
      Number.isInteger(n) &&
      n >= 0 &&
      n < 31 &&
      shiftDay(calendarStart(), n) < end
    )
      selectedDay = n;
  }
  if (['drafts', 'recurring', 'published'].includes(q.get('section')))
    contentView = q.get('section');
  const message = new Map([
    ['draft', 'Bozza salvata nel calendario.'],
    ['deleted', 'Post rimosso dal calendario.'],
    ['schedule', 'Post salvato nel calendario.'],
    ['now', 'Invio richiesto. Verifica lo stato nel calendario.'],
    ['update', 'Post aggiornato.'],
  ]).get(q.get('saved'));
  for (const key of ['week', 'month', 'selected', 'section', 'saved'])
    q.delete(key);
  history.replaceState(null, '', url);
  if (message) toast(message);
}
// One selected brand without channels cannot publish yet. Only a workspace
// administrator can open the connection flow from here.
function unconnectedBrand() {
  const [b, ...others] = visibleBrands();
  return selectedBrands && b && !others.length && !b.data.channelIds.length
    ? b
    : null;
}
function openEditor() {
  chooseBrand('Programma un post', visibleBrands(), (b) => {
    if (!b.data.channelIds.length) {
      dialog(
        esc(b.data.name),
        `<p>Collega un canale per programmare i post di questo brand.</p><a class="btn" href="#${b.id}/overview">Gestisci brand</a>`,
      );
      return;
    }
    location.assign(composerUrl(b));
  });
}
// Status and channel only narrow what is on screen, within the chosen brands.
function calendarFilter() {
  const saved = readPreference('calendarFilter') || {};
  const channels = state.channels.filter(
    (c) =>
      !selectedBrands ||
      visibleBrands().some((b) => b.data.channelIds.includes(c.id)),
  );
  return {
    channels,
    status:
      saved.status === 'TODO' || Object.hasOwn(postStates, saved.status || '')
        ? saved.status
        : '',
    channel: channels.some((c) => c.id === saved.channel) ? saved.channel : '',
  };
}
function moveForm(group) {
  const [first] = group;
  const date = new Date(first.publishDate);
  const channels = group
    .map((p) => state.channels.find((c) => c.id === p.integrationId))
    .filter(Boolean);
  dialog(
    'Sposta post',
    `<form id="move-form"><p>${esc(groupTitle(group))}</p>
    <div class="inline">${channels.map(platform).join('')}</div>
    <div class="pair">${field('moveDay', 'Giorno', localDate(date), 'date')}${field(
      'moveTime',
      'Orario',
      date.toTimeString().slice(0, 5),
      'time',
    )}</div>
    <p>${
      first.state === 'DRAFT'
        ? 'Resta una bozza: non esce finché non la programmi.'
        : 'Resta programmato ed esce alla nuova data.'
    }${first.intervalInDays ? ' Anche le ripetizioni partono da lì.' : ''}</p>
    <button type="submit" class="btn">Sposta</button></form>`,
  );
  submitForm('#move-form', async (f) => {
    const when = new Date(f.get('moveDay') + 'T' + f.get('moveTime'));
    if (isNaN(when)) throw Error('Scegli il giorno e l’orario.');
    await planPost('posts/move', {
      items: group.map((p) => ({ id: p.id, updatedAt: p.updatedAt })),
      date: when.toISOString(),
    });
    $('#dialog').close();
    await load();
    toast('Post spostato a ' + planDate(when) + '.');
  });
}
// A published post changes on the social network itself, through the posts API.
async function release(post, path, method = 'GET', body) {
  const response = await fetch(
    `/api/posts/${encodeURIComponent(post.id)}/${path}`,
    {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    },
  );
  if (!response.ok)
    throw Error(
      response.status === 400
        ? `${releaseNetwork(post)} non ha accettato la richiesta. Controlla che il post ci sia ancora e che il canale sia collegato, poi riprova.`
        : `Esito incerto. Controlla il post su ${releaseNetwork(post)} prima di riprovare.`,
    );
  return response.json();
}
function releaseNetwork(post) {
  return providerName(state.channels.find((c) => c.id === post.integrationId));
}
// Read the text from the network first: someone may have changed it there.
async function editRelease(post) {
  const network = esc(releaseNetwork(post));
  const { text } = await release(post, 'release-text');
  dialog(
    'Modifica su ' + network,
    `<form id="release-form">${field(
      'releaseText',
      'Testo del post',
      text,
      'textarea',
      `È il testo che si legge ora su ${network}. Immagini, data e commenti restano uguali.${
        post.intervalInDays
          ? ' Anche le prossime ripetizioni escono con questo testo.'
          : ''
      }`,
    )}
    <button type="submit" class="btn">Salva su ${network}</button></form>`,
  );
  submitForm('#release-form', async (f) => {
    const lines = f.get('releaseText').trim().split(/\r?\n/);
    if (!lines.join('')) throw Error('Scrivi il testo del post.');
    // The calendar keeps the paragraphs of the publication editor.
    await release(post, 'release-text', 'PUT', {
      content: lines.map((line) => `<p>${esc(line)}</p>`).join(''),
    });
    $('#dialog').close();
    await load();
    toast('Testo aggiornato su ' + releaseNetwork(post) + '.');
  });
}
function deleteRelease(post) {
  const network = esc(releaseNetwork(post));
  dialog(
    'Elimina da ' + network,
    `<form id="release-delete"><p>${esc(postTitle(post))}</p>
    <p class="warning">Il post sparisce da ${network} con commenti, reazioni e risultati. Non puoi annullare.</p>
    <p>In Brand Folio resta una copia nel Cestino, come bozza.${
      post.intervalInDays
        ? ' Le prossime ripetizioni non escono. Le uscite precedenti restano online.'
        : ''
    }</p>
    <button type="submit" class="btn delete">Elimina da ${network}</button></form>`,
  );
  submitForm('#release-delete', async () => {
    await release(post, 'release', 'DELETE');
    $('#dialog').close();
    await load();
    toast('Post eliminato da ' + releaseNetwork(post) + '.');
  });
}
function calendar() {
  calendarMode ??=
    readPreference('calendarMode') === 'month' ? 'month' : 'week';
  const view = $('#view');
  const monthly = calendarMode === 'month';
  const unconnected = unconnectedBrand();
  const from = calendarStart();
  const to = monthly ? monthStart(from, 1) : shiftDay(from, 7);
  const length = monthly ? shiftDay(to, -1).getDate() : 7;
  const dateAt = (i) => shiftDay(from, i);
  const today = new Date();
  const heading = dateAt(monthly ? 0 : 3).toLocaleDateString('it-IT', {
    month: 'long',
    year: 'numeric',
  });
  const fullDate = (d) => d.toLocaleDateString('it-IT', { dateStyle: 'full' });
  const period = monthly ? 'Mese' : 'Settimana';
  const allDays = monthly ? 'Tutto il mese' : 'Tutta la settimana';
  const { channels, status, channel } = calendarFilter();
  const filtered = !!(status || channel);
  const option = (value, label, selected) =>
    `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`;
  const weekdays = monthly
    ? ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom']
        .map((label) => `<span aria-hidden="true">${label}</span>`)
        .join('')
    : '';
  view.innerHTML = `<div class="section-top tools calendar-tools">
    <div class="inline"><h2 class="month" aria-live="polite">${heading}</h2>
      <button class="plain" id="prev" aria-label="${period} precedente">${uiIcon(
    'prev',
  )}</button>
      <button class="plain" id="next" aria-label="${
        monthly ? 'Mese successivo' : 'Settimana successiva'
      }">${uiIcon('next')}</button>
      <button class="text-link" id="today">Oggi</button></div>
    ${switcher({ week: 'Settimana', month: 'Mese' }, calendarMode)}
    ${
      !unconnected
        ? `<button id="open-editor" class="btn">${uiIcon('plus')} Programma post</button>`
        : state.canManageTeam
          ? `<button id="connect-channel" class="btn">${uiIcon('plus')} Collega un canale</button>`
          : ''
    }</div>
    <div class="week${
      monthly ? ' month-grid' : ''
    }" role="group" aria-label="${heading}">${weekdays}${Array.from(
    { length },
    (_, i) => {
      const d = dateAt(i);
      const isToday = localDate(d) === localDate(today);
      const start =
        monthly && !i
          ? `style="grid-column-start:${((d.getDay() + 6) % 7) + 1}"`
          : '';
      return `<button data-day="${i}" ${start} aria-label="${fullDate(
        d,
      )}" aria-pressed="${i === selectedDay}" ${
        isToday ? 'class="today" aria-current="date"' : ''
      }>
        ${
          monthly
            ? ''
            : '<span>' +
              (isToday
                ? 'oggi'
                : d.toLocaleDateString('it-IT', { weekday: 'short' })) +
              '</span>'
        }
        <b>${d.getDate()}${monthly && isToday ? ' <small>oggi</small>' : ''}</b><span class="indicators"></span></button>`;
    },
  ).join('')}</div>
    <div class="inline calendar-filters">
      <select id="filter-status" aria-label="Filtra per stato">${[
        ['', 'Tutti gli stati'],
        ['TODO', 'Da fare'],
        ...Object.entries(postStates),
      ]
        .map(([value, label]) => option(value, label, status))
        .join('')}</select>
      <select id="filter-channel" aria-label="Filtra per canale">${option('', 'Tutti i canali', channel)}${channels
        .map((c) =>
          option(c.id, providerName(c) + ' · ' + (c.customName || c.name), channel),
        )
        .join('')}</select>
      ${filtered ? '<button type="button" class="text-link" id="clear-filters">Togli filtri</button>' : ''}
    </div>
    <div class="section-top agenda-info">
      <div class="inline"><strong></strong><button class="text-link" id="all-days">${allDays}</button></div>
      <span class="small">${esc(
        Intl.DateTimeFormat().resolvedOptions().timeZone,
      )}</span>
    </div>
    <div id="posts" aria-live="polite">Caricamento…</div>`;
  function move(date, focus) {
    calendarAnchor = date;
    selectedDay = null;
    calendar();
    $(focus).focus({ preventScroll: true });
  }
  // Thursday determines the month in the week heading.
  const adjacent = (n) => (monthly ? monthStart(from, n) : dateAt(n * 7 + 3));
  bind('prev', () => move(adjacent(-1), '#prev'));
  bind('next', () => move(adjacent(1), '#next'));
  bind('today', () => move(new Date(), '#today'));
  bind('open-editor', openEditor);
  bind('connect-channel', () => addChannel(unconnected));
  function applyFilter(value, focus) {
    savePreference('calendarFilter', value);
    calendar();
    $(focus).focus({ preventScroll: true });
  }
  for (const id of ['#filter-status', '#filter-channel'])
    $(id).onchange = () =>
      applyFilter(
        {
          status: $('#filter-status').value,
          channel: $('#filter-channel').value,
        },
        id,
      );
  bind('clear-filters', () => applyFilter(null, '#filter-status'));
  onSwitch((mode) => {
    if (mode === calendarMode) return;
    if (selectedDay !== null) calendarAnchor = dateAt(selectedDay);
    else if (today >= from && today < to && +calendarAnchor === +from)
      calendarAnchor = today;
    calendarMode = mode;
    if (selectedDay !== null)
      selectedDay =
        mode === 'month'
          ? calendarAnchor.getDate() - 1
          : (calendarAnchor.getDay() + 6) % 7;
    savePreference('calendarMode', mode);
    calendar();
    $(`[data-switch="${mode}"]`).focus({ preventScroll: true });
  });

  const container = $('#posts');
  const buttons = [...view.querySelectorAll('[data-day]')];
  let groups;
  const byDay = new Map(),
    files = new Map();
  const planned =
    status && status !== 'TODO'
      ? []
      : plannedEpisodes(editorialModel(state, visibleBrands()), {
          from: localDate(from),
          to: localDate(to),
        }).filter(
          ({ entry }) =>
            !channel || entry.editions.some((e) => e.channel?.id === channel),
        );
  // Planned episodes without a time come first. One that already has posts on
  // the same day only adds what is left to its card.
  function dayCards(date) {
    const day = localDate(date);
    const todo = new Map(
      planned
        .filter((item) => item.plannedFor.startsWith(day))
        .map((item) => [item.entry.row.id, item]),
    );
    const cards = groupEpisodes(byDay.get(day) || []).map((group) => {
      const id = group.map(groupEpisode).find(Boolean)?.item.id;
      const item = todo.get(id);
      todo.delete(id);
      return [new Date(group[0][0].publishDate), postCard(group, item, true)];
    });
    for (const item of todo.values())
      cards.push([plannedTime(item.plannedFor), plannedCard(item)]);
    return cards.sort((a, b) => a[0] - b[0]).map(([, html]) => html);
  }
  function display() {
    saveCalendar(today >= from && today < to);
    for (const btn of buttons)
      btn.setAttribute(
        'aria-pressed',
        String(+btn.dataset.day === selectedDay),
      );
    const date = selectedDay === null ? null : dateAt(selectedDay);
    view.querySelector('.agenda-info strong').textContent = date
      ? fullDate(date)
      : allDays;
    $('#all-days').hidden = !date;
    if (!groups) return;
    const visible = date
      ? dayCards(date)
      : Array.from({ length }, (_, i) => dayCards(dateAt(i))).flat();
    container.innerHTML = visible.length
      ? visible.join('')
      : filtered
        ? nothing(
            'Nessuna uscita con questi filtri',
            'Cambia stato o canale, oppure togli i filtri.',
          )
      : unconnected
        ? nothing(
            'Nessun canale collegato',
            state.canManageTeam
              ? `Collega un canale a ${unconnected.data.name} per programmare i post. Il collegamento non pubblica nulla.`
              : `Per programmare i post di ${unconnected.data.name} chiedi a chi amministra il workspace di collegare un canale.`,
            '<a class="text-link" href="#contents">Vai ai contenuti →</a>',
          )
        : nothing(
          'Nessuna uscita in queste date',
          'Puoi preparare una bozza o scegliere un altro periodo.',
          '<a class="text-link" href="#contents">Vai ai contenuti →</a>',
        );
    loadPostMedia(container, files);
  }
  for (const btn of buttons)
    btn.onclick = () => {
      selectedDay = selectedDay === +btn.dataset.day ? null : +btn.dataset.day;
      display();
    };
  container.onclick = (e) => {
    const id = e.target.closest('[data-planned]')?.dataset.planned;
    const item = planned.find((p) => p.entry.row.id === id);
    if (item) plannedForm(item.entry.group.brand, item.entry.row);
    const move = e.target.closest('[data-move]')?.dataset.move;
    if (move) moveForm(groups.find((group) => group[0].id === move));
    const out = e.target.closest('[data-release]');
    if (out) {
      const post = groups.flat().find((p) => p.id === out.dataset.release);
      if (out.dataset.action === 'delete') deleteRelease(post);
      else {
        out.disabled = true;
        editRelease(post)
          .catch((error) => toast(error.message, true))
          .finally(() => (out.disabled = false));
      }
    }
    const button = e.target.closest('[data-results]');
    if (button)
      postResults(
        button,
        button.closest('.post-variant').querySelector('.plan-results'),
        {
          brandId: button.dataset.brand,
          postId: button.dataset.results,
          provider: button.dataset.provider,
        },
      );
  };
  bind('all-days', () => {
    buttons[selectedDay].focus({ preventScroll: true });
    selectedDay = null;
    display();
  });
  display();
  const params = scopedParams({
    from: from.toISOString(),
    to: to.toISOString(),
  });
  async function fetchPeriod() {
    const rows = [];
    for (let page = 1; ; page++) {
      params.set('page', page);
      const result = await api('/posts?' + params);
      if (!container.isConnected) return;
      rows.push(...result.results);
      if (!result.more) break;
    }
    // A post for several channels stays whole: moving it moves all of them.
    groups = groupPosts(rows).filter((group) =>
      group.some(
        (p) =>
          (!status || p.state === status) &&
          (!channel || p.integrationId === channel),
      ),
    );
    for (const group of groups) {
      const key = localDate(new Date(group[0].publishDate));
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(group);
    }
    for (const btn of buttons) {
      const date = dateAt(+btn.dataset.day);
      const entries = byDay.get(localDate(date)) || [];
      const todo = planned.filter((p) =>
        p.plannedFor.startsWith(localDate(date)),
      );
      const count =
        entries.length === 1 ? '1 uscita' : entries.length + ' uscite';
      btn.setAttribute(
        'aria-label',
        fullDate(date) +
          ', ' +
          count +
          (todo.length ? ', ' + todo.length + ' da fare' : ''),
      );
      const owners = new Set(
        entries.map(([p]) => channelOwner(p.integrationId)),
      );
      btn.querySelector('.indicators').innerHTML = [...owners]
        .slice(0, 5)
        .map(
          (b) =>
            `<i style="background:${esc(b?.data.color || '#81917f')}"></i>`,
        )
        .concat(todo.length ? '<i class="todo"></i>' : [])
        .join('');
      if (!monthly) continue;
      if (todo.length)
        btn.insertAdjacentHTML(
          'beforeend',
          `<span class="month-count todo">${todo.length}<span> da fare</span></span>${
            entries.length
              ? ''
              : `<span class="month-preview">${esc(todo[0].entry.row.data.title)}</span>`
          }`,
        );
      if (!entries.length) continue;
      const first = entries[0][0];
      const time = new Date(first.publishDate).toLocaleTimeString('it-IT', {
        hour: '2-digit',
        minute: '2-digit',
      });
      btn.insertAdjacentHTML(
        'beforeend',
        `<span class="month-count">${entries.length}<span> ${
          entries.length === 1 ? 'uscita' : 'uscite'
        }</span></span>
        <span class="month-preview">${time} ${esc(groupTitle(entries[0]))}</span>`,
      );
    }
    display();
  }
  fetchPeriod().catch((e) => showError(container, e, calendar));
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
  return groupPosts(posts)
    .map((group) => postCard([group]))
    .join('');
}
function groupPosts(posts) {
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
  return [...groups.values()];
}
function groupEpisode(group) {
  return group.map((p) => postEpisode(p.id)).find(Boolean);
}
function groupTitle(group) {
  return groupEpisode(group)?.item.data.title || postTitle(group[0]);
}
// One card for each episode of the day. Its outings keep their own time,
// status and text.
function groupEpisodes(groups) {
  const cards = new Map();
  for (const group of groups) {
    const id = groupEpisode(group)?.item.id || group[0].id;
    if (!cards.has(id)) cards.set(id, []);
    cards.get(id).push(group);
  }
  return [...cards.values()];
}
// The editor stores rich text. Parse it in an inert template and render only
// escaped text, preserving paragraph breaks even in the expanded archive.
function postText(content) {
  const template = document.createElement('template');
  template.innerHTML = content || '';
  const fragment = template.content;
  for (const el of fragment.querySelectorAll('script,style,template,noscript'))
    el.remove();
  for (const br of fragment.querySelectorAll('br')) br.replaceWith('\n');
  for (const block of fragment.querySelectorAll(
    'p,div,li,blockquote,h1,h2,h3,h4,h5,h6',
  ))
    block.append('\n');
  return fragment.textContent.replaceAll('\u00a0', ' ').trim();
}
function postTitle(post) {
  if (post.title?.trim()) return post.title;
  const text = postText(post.content).replace(/\s+/g, ' ');
  if (!text) return 'Post multimediale';
  const chars = Array.from(text);
  if (chars.length <= 110) return text;
  const start = chars.slice(0, 110).join('');
  const lastWord = start.lastIndexOf(' ');
  return (
    (lastWord > 0 && chars[110] !== ' '
      ? start.slice(0, lastWord)
      : start
    ).trimEnd() + '…'
  );
}
const postStates = {
  PUBLISHED: 'Pubblicato',
  DRAFT: 'Bozza',
  QUEUE: 'Programmato',
  ERROR: 'Errore',
};
function stateBadge(value, count = 0) {
  return `<span class="badge ${
    { ERROR: 'warning', DRAFT: 'todo' }[value] || ''
  }">${esc(
    postStates[value] || value,
  )}${count ? ' · ' + count : ''}</span>`;
}
// The server repeats this check when the post moves.
function canMove(post) {
  return (
    post.state === 'DRAFT' ||
    (post.state === 'QUEUE' &&
      new Date(post.publishDate) > Date.now() + 60_000)
  );
}
function agendaDate(d) {
  const near = ['ieri', 'oggi', 'domani'].find(
    (_, i) => localDate(shiftDay(new Date(), i - 1)) === localDate(d),
  );
  return (
    (near ? near + ' ' : '') +
    d.toLocaleDateString('it-IT', {
      day: 'numeric',
      month: 'short',
      ...(!near && { weekday: 'short', year: 'numeric' }),
    })
  );
}
function plannedTime(plannedFor) {
  return new Date(
    plannedFor.includes('T') ? plannedFor : plannedFor + 'T00:00:00',
  );
}
function plannedBadge({ plannedFor, step }) {
  const late = plannedFor.slice(0, 10) < localDate(new Date());
  return `${late ? '<span class="badge warning">In ritardo</span>' : ''}<span class="badge todo">Da fare · ${esc(plannedStepLabels[step])}</span>`;
}
// An episode with a planned date and no posts yet. Nothing goes out from here.
function plannedCard(item) {
  const { row, group, editions } = item.entry;
  const d = plannedTime(item.plannedFor);
  const channels = [
    ...new Set(editions.map((e) => e.channel).filter(Boolean)),
  ];
  return `<div class="agenda-row"><time datetime="${esc(
    item.plannedFor,
  )}">${agendaDate(d)}<small>${
    item.plannedFor.slice(11) || 'orario da definire'
  }</small></time>
  <details class="card entry planned"><summary><div class="entry-main"><div>${brandLabel(
    group.brand,
  )}<h3>${esc(row.data.title)}</h3><div class="inline">${channels
    .map(platform)
    .join('')}<span class="small">${esc(
    group.series.data.name,
  )}</span></div></div></div><div class="inline entry-states">${plannedBadge(
    item,
  )}</div>${uiIcon('down')}</summary>
  <div class="post-variant"><p>${esc(
    row.data.body || 'Nessuna descrizione.',
  )}</p><p class="small">Data prevista. Non esce nulla finché i contenuti non sono approvati e programmati.</p></div>
  <div class="inline"><a class="text-link" href="#${
    group.brand.id
  }/contents/episode/${row.id}/${
    editions.length ? 'channels' : 'idea'
  }">Apri episodio →</a><button type="button" class="text-link" data-planned="${esc(
    row.id,
  )}">Cambia data</button></div></details></div>`;
}
function postCard(groups, plan, actions) {
  const posts = groups.flat(),
    first = posts[0],
    b = channelOwner(first.integrationId),
    d = new Date(first.publishDate);
  const channel = (p) => state.channels.find((c) => c.id === p.integrationId);
  const clock = (p) =>
    new Date(p.publishDate).toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
    });
  const several = groups.length > 1;
  const times = [...new Set([clock(first), clock(posts.at(-1))])].join('–');
  const episode = groups.map(groupEpisode).find(Boolean);
  const states = [...new Set(groups.map(([p]) => p.state))];
  const media = [
    ...new Set(
      posts.map((p) => postEdition(p.id)?.data.mediaIds[0]).filter(Boolean),
    ),
  ];
  return `<div class="agenda-row"><time datetime="${d.toISOString()}">${agendaDate(d)}<small>${times}</small></time>
  <details class="card entry"><summary><div class="entry-main">${
    media.length
      ? `<span class="entry-media" data-brand="${esc(b?.id)}" data-media="${esc(
          media.join(','),
        )}"></span>`
      : ''
  }<div>${brandLabel(b)}<h3>${esc(
    episode?.item.data.title || postTitle(first),
  )}</h3><div class="inline">${[...new Set(posts.map(channel))]
    .filter(Boolean)
    .map(platform)
    .join('')}${
    several ? `<span class="small">${groups.length} uscite</span>` : ''
  }${
    !several && first.intervalInDays
      ? `<span class="small">Ogni ${Number(first.intervalInDays)} giorni</span>`
      : ''
  }</div></div></div><div class="inline entry-states">${states
    .map((value) =>
      stateBadge(
        value,
        states.length > 1 && groups.filter(([p]) => p.state === value).length,
      ),
    )
    .join('')}${plan ? plannedBadge(plan) : ''}</div>${uiIcon('down')}</summary>
  ${
    episode
      ? `<a class="text-link" href="#${episode.link.brandId}/contents/episode/${episode.item.id}/publications">Apri episodio →</a>`
      : ''
  }
  ${groups
    .map(
      (group) =>
        group
          .map((p) => {
            const format = postEdition(p.id)?.data.format;
            return `<div class="post-variant"><div class="section-top">${
              channel(p) ? channelLabel(channel(p)) : ''
            }<div class="inline"><span class="small">${[
              several && clock(p),
              format && esc(format),
              several &&
                p.intervalInDays &&
                `Ogni ${Number(p.intervalInDays)} giorni`,
            ]
              .filter(Boolean)
              .join(' · ')}</span>${
              several ? stateBadge(p.state) : ''
            }</div></div><p>${esc(postText(p.content))}</p>${
              safeExternal(p.releaseURL)
                ? `<a class="text-link" href="${safeExternal(
                    p.releaseURL,
                  )}" target="_blank" rel="noopener">Vedi pubblicazione ↗</a>`
                : ''
            }${
              actions && b && channel(p) && p.state === 'PUBLISHED'
                ? ` <button type="button" class="text-link" data-results="${esc(p.id)}" data-brand="${esc(b.id)}" data-provider="${esc(
                    channel(p).providerIdentifier,
                  )}" aria-expanded="false">Risultati</button>${
                    p.editable
                      ? [
                          ['edit', 'Modifica su '],
                          ...(state.canManageTeam
                            ? [['delete', 'Elimina da ']]
                            : []),
                        ]
                          .map(
                            ([action, label]) =>
                              ` <button type="button" class="text-link" data-release="${esc(p.id)}" data-action="${action}">${label}${esc(providerName(channel(p)))}</button>`,
                          )
                          .join('')
                      : ''
                  }<div class="plan-results" hidden></div>`
                : ''
            }</div>`;
          })
          .join('') +
        `<div class="inline post-actions"><a class="text-link" href="${esc(
          composerUrl(b, { post: group[0].id }),
        )}">Apri post →</a>${
          actions && canMove(group[0])
            ? `<button type="button" class="text-link" data-move="${esc(group[0].id)}">Sposta</button>`
            : ''
        }<a class="text-link" href="${esc(
          composerUrl(b, { copy: group[0].id }),
        )}">Duplica</a></div>`,
    )
    .join('')}</details></div>`;
}
// The cards already say what goes out. A missing preview never blocks them.
async function loadPostMedia(container, files = new Map()) {
  const boxes = [...container.querySelectorAll('[data-media]:empty')];
  const wanted = new Map();
  for (const { dataset } of boxes) {
    if (!wanted.has(dataset.brand)) wanted.set(dataset.brand, new Set());
    for (const id of dataset.media.split(','))
      if (!files.has(id)) wanted.get(dataset.brand).add(id);
  }
  async function read(brandId, mediaIds) {
    try {
      return await planPost('mediaSelection', { brandId, mediaIds });
    } catch {
      // One unavailable file rejects the whole selection.
      if (mediaIds.length < 2) return [];
      return (
        await Promise.all(mediaIds.map((id) => read(brandId, [id])))
      ).flat();
    }
  }
  for (const [brandId, set] of wanted) {
    const ids = [...set];
    for (let i = 0; i < ids.length; i += 30)
      for (const f of await read(brandId, ids.slice(i, i + 30)))
        files.set(f.id, f);
    // Unavailable files are not requested again.
    for (const id of ids) if (!files.has(id)) files.set(id, null);
  }
  for (const box of boxes) {
    if (!box.isConnected) return;
    const own = box.dataset.media.split(',').map((id) => files.get(id));
    const image = own.find((f) => f && mediaKind(f) === 'image');
    const video = own.find((f) => f && mediaKind(f) === 'video');
    const still = safeExternal(image?.path || video?.thumbnail, location.origin);
    const frame = safeExternal(video?.path, location.origin);
    if (still) box.innerHTML = `<img src="${still}" alt="" loading="lazy">`;
    else if (frame)
      box.innerHTML = `<video muted playsinline preload="none" tabindex="-1" aria-hidden="true" data-frame="${frame}" data-poster=""></video>`;
  }
  loadFrames(container);
}

function renderDraftsForBrand(b) {
  $('#app').innerHTML =
    `<a class="return-link" href="#${b.id}/overview">← ${esc(
      b.data.name,
    )}</a>` +
    heading('Contenuti', esc(b.data.name)) +
    '<div id="view"></div>';
  editorialContents(b);
}
