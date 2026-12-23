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
function composerUrl(b, { draft, post } = {}) {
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
    if (!post && (selectedDay !== null || +start !== +current))
      q.set('day', localDate(shiftDay(start, selectedDay ?? 0)));
  } else {
    const scoped = b && location.hash.startsWith('#' + b.id + '/contents');
    q.set('section', scoped ? 'brand' : contentView);
  }
  const episode = location.hash.match(/\/episode\/([a-f0-9-]{36})(?:\/|$)/);
  if (episode) q.set('episode', episode[1]);
  if (draft) q.set('draft', draft);
  if (post) q.set('post', post);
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
              d.toLocaleDateString('it-IT', { weekday: 'short' }) +
              '</span>'
        }
        <b>${d.getDate()}</b><span class="indicators"></span></button>`;
    },
  ).join('')}</div>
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
  const byDay = new Map();
  function display() {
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
    const visible = date ? byDay.get(localDate(date)) || [] : groups;
    container.innerHTML = visible.length
      ? visible.map(postCard).join('')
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
  }
  for (const btn of buttons)
    btn.onclick = () => {
      selectedDay = selectedDay === +btn.dataset.day ? null : +btn.dataset.day;
      display();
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
    groups = groupPosts(rows);
    for (const group of groups) {
      const key = localDate(new Date(group[0].publishDate));
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(group);
    }
    for (const btn of buttons) {
      const date = dateAt(+btn.dataset.day);
      const entries = byDay.get(localDate(date)) || [];
      const count =
        entries.length === 1 ? '1 uscita' : entries.length + ' uscite';
      btn.setAttribute('aria-label', fullDate(date) + ', ' + count);
      const owners = new Set(
        entries.map(([p]) => channelOwner(p.integrationId)),
      );
      btn.querySelector('.indicators').innerHTML = [...owners]
        .slice(0, 5)
        .map(
          (b) =>
            `<i style="background:${esc(b?.data.color || '#81917f')}"></i>`,
        )
        .join('');
      if (!monthly || !entries.length) continue;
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
        <span class="month-preview">${time} ${esc(postTitle(first))}</span>`,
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
  return groupPosts(posts).map(postCard).join('');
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
function postCard(group) {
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
  const channel = (p) => state.channels.find((c) => c.id === p.integrationId);
  const dt = d.toLocaleDateString('it-IT', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const title = postTitle(first);
  return `<div class="agenda-row"><time datetime="${d.toISOString()}">${dt}<small>${d.toLocaleTimeString(
    'it-IT',
    { hour: '2-digit', minute: '2-digit' },
  )}</small></time>
  <details class="card entry"><summary><div>${brandLabel(b)}<h3>${esc(
    title,
  )}</h3><div class="inline">${group
    .map(channel)
    .filter(Boolean)
    .map(platform)
    .join('')}${
    first.intervalInDays
      ? `<span class="small">Ogni ${Number(first.intervalInDays)} giorni</span>`
      : ''
  }</div></div><span class="badge ${
    first.state === 'ERROR' ? 'warning' : ''
  }">${esc(status)}</span>${uiIcon('down')}</summary>
  ${group
    .map(
      (p) =>
        `<div class="post-variant">${
          channel(p) ? channelLabel(channel(p)) : ''
        }${episodePostLink(p.id)}<p>${esc(postText(p.content))}</p>${
          safeExternal(p.releaseURL)
            ? `<a class="text-link" href="${safeExternal(
                p.releaseURL,
              )}" target="_blank" rel="noopener">Vedi pubblicazione ↗</a>`
            : ''
        }</div>`,
    )
    .join('')}
  <a class="text-link" href="${esc(
    composerUrl(b, { post: first.id }),
  )}">Apri post →</a></details></div>`;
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
