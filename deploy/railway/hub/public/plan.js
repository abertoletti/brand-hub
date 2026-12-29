// Content routes use shareable hashes. Keep channel selection while switching
// between an episode's deliverables and publication history.
const episodeFilters = new Map();
let resultsWindow;
const planDate = (date) =>
  new Date(date).toLocaleString('it-IT', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
const planPost = (path, data) =>
  api('/' + path, { method: 'POST', body: JSON.stringify(data) });
function plannedLabel(plannedFor) {
  const time = plannedFor.slice(11);
  return (
    plannedTime(plannedFor).toLocaleDateString('it-IT', {
      dateStyle: 'medium',
    }) + (time ? ', ' + time : '')
  );
}
function plannedFields(plannedFor = '') {
  return `<div class="pair">${field('plannedDay', 'Data prevista', plannedFor.slice(0, 10), 'date')}${field('plannedTime', 'Orario facoltativo', plannedFor.slice(11), 'time')}</div>`;
}
function plannedValue(f) {
  const day = f.get('plannedDay'),
    time = f.get('plannedTime');
  if (time && !day) throw Error('Scegli anche il giorno.');
  return day ? day + (time ? 'T' + time : '') : null;
}
function plannedForm(b, row) {
  dialog(
    'Data prevista',
    `<form id="planned-form"><p>${esc(b.data.name)} · ${esc(row.data.title)}</p>
    ${plannedFields(row.data.plannedFor)}
    <p>L’episodio compare in calendario come cosa da fare. La data non programma né pubblica nulla. Lascia vuoto il giorno per toglierla.</p>
    <button type="submit" class="btn">Salva data</button></form>`,
  );
  submitForm('#planned-form', async (f) => {
    const plannedFor = plannedValue(f);
    await planPost('plan', {
      brandId: b.id,
      items: [{ id: row.id, version: row.version, plannedFor }],
    });
    $('#dialog').close();
    await load();
    toast(plannedFor ? 'Data prevista salvata.' : 'Data prevista tolta.');
  });
}
// Open or close the results of one published post under its button.
async function postResults(el, box, { brandId, postId, provider }) {
  if (!box.hidden) {
    box.hidden = true;
    el.setAttribute('aria-expanded', 'false');
    return;
  }
  el.setAttribute('aria-expanded', 'true');
  box.hidden = false;
  if (box.dataset.loaded || box.querySelector('[data-skeleton]')) return;
  async function read() {
    box.innerHTML = reportSkeleton('publication');
    try {
      const rows = await analyticsRead(
        '/publications/' +
          encodeURIComponent(postId) +
          '/analytics?brandId=' +
          brandId,
      );
      const output = rows
        .map((row) => publicationMetric(row, provider))
        .join('');
      box.innerHTML = output
        ? `<div class="metric-grid">${output}</div>`
        : '<p class="small">Nessun risultato disponibile per questo post.</p>';
      box.dataset.loaded = '1';
    } catch (error) {
      showError(box, error, read);
    }
  }
  return read();
}
const deleteLabels = {
  episode: ['episodio', 'episodi'],
  edition: ['contenuto', 'contenuti'],
  series: ['rubrica', 'rubriche'],
  draft: ['bozza', 'bozze'],
  asset: ['materiale', 'materiali'],
};
// The server decides what can be deleted. Show its answer for the exact
// versions on screen, then repeat the same request with the confirmation.
async function deleteRecords(b, kind, rows, destination) {
  const request = {
    brandId: b.id,
    kind,
    items: rows.map(({ id, version }) => ({ id, version })),
  };
  const check = await planPost('delete', { ...request, dryRun: true });
  const what =
    rows.length + ' ' + deleteLabels[kind][rows.length === 1 ? 0 : 1];
  dialog(
    check.deletable ? 'Elimina ' + what : 'Eliminazione non disponibile',
    `<form id="delete-records"><p>${esc(b.data.name)} · ${what}</p>
    <ul>${check.items
      .map(
        (i) =>
          `<li>${esc(i.title || i.id)} · v${i.version}${i.blockers.map((r) => '<br><small class="delete-block">' + esc(r.message) + (r.count > 1 ? ' (' + r.count + ')' : '') + '</small>').join('')}</li>`,
      )
      .join('')}</ul>
    ${
      check.deletable
        ? `<p>Post, media e altri elementi restano invariati.${kind === 'episode' ? ' Gli altri episodi mantengono il loro numero.' : ''} Puoi ripristinare dal Cestino.</p><button type="submit" class="btn delete">Elimina ${what}</button>`
        : `<p>Nessun elemento è stato eliminato. ${check.blocked} su ${check.total} ${check.blocked === 1 ? 'è bloccato' : 'sono bloccati'}.</p>`
    }</form>`,
  );
  if (!check.deletable) return;
  submitForm('#delete-records', async () => {
    const result = await planPost('delete', { ...request, confirm: true });
    $('#dialog').close();
    await load();
    if (destination) navigate(destination);
    toast(
      result.deleted === 1
        ? 'Elemento eliminato.'
        : result.deleted + ' elementi eliminati.',
    );
  });
}
function postEpisode(id) {
  const link = state.linkedPosts.find((x) => x.postId === id);
  const item =
    link &&
    state.contents.find((c) => c.id === link.episodeId && c.data.seriesId);
  return item && { link, item };
}
function postEdition(id) {
  const link = state.linkedPosts.find((x) => x.postId === id);
  return link && state.editions.find((x) => x.id === link.editionId);
}
function mediaEpisodeLinks(m) {
  const items = state.editions.filter(
    (x) => x.data.brandId === m.brandId && x.data.mediaIds.includes(m.id),
  );
  // Two episodes can share a title. Only the ID says they are the same.
  return [...new Set(items.map((x) => x.data.episodeId))]
    .map((id) => {
      const e = state.contents.find((c) => c.id === id);
      if (!e) return '';
      const href = `#${m.brandId}/contents/episode/${e.id}/media`;
      const channels = items
        .filter((x) => x.data.episodeId === id)
        .map(({ data }) => {
          const label = esc(
            [
              names[data.provider] || data.provider,
              data.format,
              data.account,
              e.data.title,
            ]
              .filter(Boolean)
              .join(' · '),
          );
          return `<a href="${href}" aria-label="${label}" title="${label}">${platform({ providerIdentifier: data.provider })}</a>`;
        })
        .join('');
      return `<div class="file-episode"><a class="text-link" href="${href}">${esc(e.data.title)}</a><div class="inline">${channels}</div></div>`;
    })
    .join('');
}
function editorialContents(single) {
  const brands = single ? [single] : visibleBrands(),
    model = editorialModel(state, brands);
  const base = single ? single.id + '/contents' : 'contents';
  const [page = 'series', id, tab] = location.hash
    .slice(1)
    .split('/')
    .slice(single ? 2 : 1);
  const root = $('#view');
  const action = (key, title, css = 'text-link', attrs = '') =>
    `<button type="button" class="${css}" data-plan="${esc(key)}" ${attrs}>${title}</button>`;
  const link = (to, label, css = 'text-link') =>
    `<a href="#${base}${to ? '/' + to : ''}" class="${css}">${label}</a>`;
  const epUrl = (e, t = 'idea') => 'episode/' + e.row.id + '/' + t;
  const badge = (row) =>
    `<span class="plan-state ${row.data.approved ? 'accepted' : 'draft'}">${row.data.approved ? 'Approvato' : 'Bozza'}</span>`;
  const mediaName = (m) => esc(m.originalName || m.name || 'Media');
  const groups = model.groups,
    group = groups.find((g) => g.series.id === id);
  const entry = model.byEpisode.get(id);
  const sections = [
    ['series', 'Rubriche'],
    ['episodes', 'Episodi'],
    ['todo', 'Da fare'],
    ['archive', 'Post e archivio'],
  ];
  const actions = new Map();
  function button(label, fn, css, attrs) {
    const key = String(actions.size + 1);
    actions.set(key, fn);
    return action(key, label, css, attrs);
  }
  root.onclick = async (ev) => {
    const el = ev.target.closest('[data-plan]');
    if (!el || el.disabled) return;
    el.disabled = true;
    try {
      await actions.get(el.dataset.plan)(el);
    } catch (error) {
      toast(error.message, true);
    } finally {
      el.disabled = false;
    }
  };
  function nav(links, selected) {
    return (
      '<nav class="plan-tabs">' +
      links
        .map(
          ([key, title, n, target]) =>
            `<a href="#${base}/${target || key}" ${key === selected ? 'aria-current="page"' : ''}>${esc(title)}${n == null ? '' : ' <span>' + n + '</span>'}</a>`,
        )
        .join('') +
      '</nav>'
    );
  }
  function renderBody(html) {
    root.innerHTML = '<div class="plan">' + html + '</div>';
  }
  function groupHeader(g, detail = false) {
    const s = g.series.data;
    return `<div class="section-top plan-heading"><div>${brandLabel(g.brand)}
    <h2>${detail ? esc(s.name) : link('series/' + g.series.id, esc(s.name), 'plan-title')}</h2>
    ${s.description ? '<p>' + esc(s.description) + '</p>' : ''}
    ${s.cadence ? '<small>' + esc(s.cadence) + '</small>' : ''}</div>
    <div class="inline">${s.paused ? '<span class="badge muted">In pausa</span>' : ''}
    ${detail && !g.episodes.length && !s.source ? button('Elimina rubrica', () => deleteRecords(g.brand, 'series', [g.series], base + '/series'), 'text-link delete') : ''}
    ${detail && (g.episodes.length > 1 || groups.some((x) => x !== g && x.brand.id === g.brand.id && x.episodes.length)) ? button('Ordina episodi', () => arrangeSeries(g, groups, saved), 'btn secondary') : ''}
    ${detail ? button('Modifica rubrica', () => seriesForm(g.brand, g.series), 'btn secondary') : link('series/' + g.series.id, 'Apri rubrica →')}</div></div>`;
  }
  function progress(g) {
    const n = g.episodes.filter((e) => e.row.data.approved).length;
    return `<div class="plan-progress"><span><strong>${n} / ${g.episodes.length}</strong> approvati</span><div class="plan-dots">${g.episodes
      .map((e) => {
        const [cls, label] = episodeIndicator(e);
        const t = [e.row.data.title, label, episodeDate(e)]
          .filter(Boolean)
          .join(' · ');
        return `<a href="#${base}/${epUrl(e)}" aria-label="${esc(t)}" title="${esc(t)}" class="${cls}"><i></i></a>`;
      })
      .join('')}</div></div>`;
  }
  function episodeDate(e) {
    const { last, next } = publicationStats(e.posts);
    const { plannedFor } = e.row.data;
    return [
      last && 'Ultima uscita ' + planDate(last.publishDate),
      next && 'Prossima ' + planDate(next.publishDate),
      plannedFor && plannedStep(e) && 'Prevista ' + plannedLabel(plannedFor),
    ]
      .filter(Boolean)
      .join(' · ');
  }
  // The calendar decides the status. Approval stays visible when it differs.
  function episodeState(e) {
    const [cls, label] = episodeIndicator(e);
    const reopened = !e.row.data.approved && cls !== 'draft';
    return `<span class="plan-state ${cls}">${label}</span>${reopened ? '<span class="plan-state draft">Idea in bozza</span>' : ''}`;
  }
  function inlineStats(e) {
    const { published, scheduled, errors } = publicationStats(e.posts);
    return `<div class="plan-summary">${published.length ? link(epUrl(e, 'publications'), published.length + (published.length === 1 ? ' uscita' : ' uscite'), 'plan-state live') : ''}${scheduled.length ? link(epUrl(e, 'publications'), scheduled.length + ' in calendario', 'plan-state planned') : ''}${errors.length ? link(epUrl(e, 'publications'), errors.length + ' con errori', 'plan-state failed') : ''}</div>`;
  }
  function episodeRows(g, entries, selectable = false, verbose = false) {
    const drafts = entries.filter((e) => !e.row.data.approved),
      num = drafts.length;
    const bulk =
      selectable && num
        ? `<div class="plan-bulk"><label class="inline"><input type="checkbox" data-plan-all> Seleziona tutte le bozze (${num})</label><div class="inline">${button(
            'Elimina',
            (el) => {
              const chosen = [
                ...el
                  .closest('.plan-list')
                  .querySelectorAll('[data-plan-check]:checked'),
              ].map((c) => c.value);
              return deleteRecords(
                g.brand,
                'episode',
                drafts
                  .filter((e) => chosen.includes(e.row.id))
                  .map((e) => e.row),
              );
            },
            'text-link delete',
            'data-plan-delete hidden',
          )}${button(
            num === 1 ? 'Approva idea' : 'Approva tutte le idee',
            (el) => {
              const chosen = [
                ...el
                  .closest('.plan-list')
                  .querySelectorAll('[data-plan-check]:checked'),
              ].map((c) => c.value);
              const set = chosen.length
                ? drafts.filter((e) => chosen.includes(e.row.id))
                : drafts;
              review(
                g.brand,
                'episode',
                set.map((e) => e.row),
                true,
              );
            },
            'btn',
            'data-plan-bulk',
          )}</div></div>`
        : '';
    return `<div class="plan-list">${bulk}${entries
      .map((e) => {
        const d = e.row.data;
        return `<div class="plan-line">
      ${selectable ? (!d.approved ? `<input type="checkbox" data-plan-check value="${e.row.id}" aria-label="Seleziona ${esc(d.title)}">` : '<span></span>') : ''}
      <a class="plan-grow" href="#${base}/${epUrl(e)}"><span>${esc(d.title)}
      <small>${esc(episodeDate(e) || 'Nessuna uscita in calendario')}</small>
      ${verbose && d.body ? '<small>' + esc(d.body) + '</small>' : ''}
      ${d.feedback ? '<small class="plan-feedback">' + esc(d.feedback) + '</small>' : ''}</span></a>
      <div class="inline">${episodeState(e)}${inlineStats(e)}${link(epUrl(e, e.editions.length ? 'channels' : 'idea'), 'Apri ' + uiIcon('next'), 'plan-open')}</div>
     </div>`;
      })
      .join('')}</div>`;
  }
  root.onchange = (ev) => {
    const el = ev.target;
    if (!el.matches('[data-plan-all],[data-plan-check]')) return;
    const list = el.closest('.plan-list'),
      all = list.querySelector('[data-plan-all]'),
      checks = [...list.querySelectorAll('[data-plan-check]')];
    if (el === all) checks.forEach((c) => (c.checked = el.checked));
    const n = checks.filter((c) => c.checked).length;
    all.checked = n === checks.length;
    all.indeterminate = n > 0 && n < checks.length;
    const remove = list.querySelector('[data-plan-delete]');
    remove.hidden = !n;
    remove.textContent = 'Elimina ' + n + (n === 1 ? ' bozza' : ' bozze');
    list.querySelector('[data-plan-bulk]').textContent = n
      ? 'Approva ' + n + (n === 1 ? ' idea' : ' idee')
      : checks.length > 1
        ? 'Approva tutte le idee'
        : 'Approva idea';
  };
  const legend =
    '<div class="plan-legend">' +
    [
      ['draft', 'Bozza'],
      ['accepted', 'Approvato'],
      ['planned', 'Programmato'],
      ['live', 'Pubblicato'],
      ['both', 'Pubblicato e programmato'],
    ]
      .map(([cls, t]) => `<span class="${cls}"><i></i>${t}</span>`)
      .join('') +
    '</div>';
  function groupDetail(g) {
    const d = g.series.data;
    return `<div>${link('series', '← Rubriche')}</div><section class="card plan-block">${groupHeader(g, true)}${progress(g)}${legend}
    ${d.source ? `<details><summary>Proposta originale · ${esc(d.source.title)}</summary><p class="plan-copy">${esc(d.source.body)}</p></details>` : ''}</section>
   <div class="section-top"><h2>Episodi · ${g.episodes.length}</h2>${button(uiIcon('plus') + ' Nuovo episodio', () => episodeForm(g), 'btn')}</div>
   ${g.episodes.length ? '<section class="card">' + episodeRows(g, g.episodes, true) + '</section>' : nothing('Nessun episodio', 'Aggiungi la prima idea della rubrica.')}`;
  }
  function todo() {
    const pending =
      model.pending
        .map((post) => {
          const owner = channelOwner(post.integrationId);
          return `<div class="plan-line">${brandLabel(owner)}<span class="plan-grow">${post.state === 'ERROR' ? 'Correggi' : 'Completa'} · ${esc(post.title || planDate(post.publishDate))}</span>${editPost(owner, { postId: post.id })}</div>`;
        })
        .join('') +
      (model.legacy.length
        ? link(
            'archive',
            'Assegna le bozze a una rubrica (' + model.legacy.length + ')',
          )
        : '');
    const tasks = Object.entries(editorialTaskLabels)
      .map(([key, title]) => {
        const category = model.grouped.get(key);
        if (!category) return '';
        const blocks = [...category]
          .map(([g, items]) => {
            const rows = ['ideas', 'reviseIdeas'].includes(key)
              ? episodeRows(
                  g,
                  items.map((x) => x.entry),
                  true,
                  true,
                )
              : items
                  .map(({ entry: e, edition: c, post }) => {
                    const d = c?.row.data;
                    const caption =
                      esc(e.row.data.title) +
                      (d
                        ? ' · ' +
                          esc(names[d.provider] || d.provider) +
                          ' · ' +
                          esc(d.account) +
                          ' · ' +
                          esc(d.format)
                        : '');
                    const act = post
                      ? editPost(g.brand, post, 'Apri post')
                      : key === 'channels'
                        ? `<a class="text-link" href="#${g.brand.id}/overview">Gestisci canali</a>`
                        : key === 'schedule'
                          ? compose(e, c, 'Programma')
                          : key === 'produce'
                            ? link(epUrl(e, 'channels'), 'Prepara →')
                            : button(
                                key === 'review' ? 'Rivedi' : 'Modifica',
                                () => editionForm(e, c),
                              );
                    return `<div class="plan-line">${link(epUrl(e, 'channels'), caption, 'plan-grow')}${act}</div>`;
                  })
                  .join('');
            return `<div class="card plan-block"><div class="plan-context">${brandLabel(g.brand)} ${link('series/' + g.series.id, esc(g.series.data.name))}</div>${rows}</div>`;
          })
          .join('');
        return `<section class="plan-bucket"><h2>${title} <small>${[...category.values()].reduce((s, a) => s + a.length, 0)}</small></h2>${blocks}</section>`;
      })
      .join('');
    return (
      tasks +
        (pending
          ? '<section class="card plan-block"><h2>Senza rubrica</h2>' +
            pending +
            '</section>'
          : '') ||
      nothing(
        'Nessuna attività nelle rubriche attive',
        'Le attività si aggiornano con le decisioni e il calendario.',
      )
    );
  }
  function tabsHome() {
    const isList = page === 'episodes';
    const head = `<div class="section-top">${nav(
      sections.map(([k, t]) => [k, t, k === 'todo' ? model.count : null]),
      page,
    )}
   ${page === 'series' ? button(uiIcon('plus') + ' Nuova rubrica', () => chooseBrand('Brand della rubrica', brands, (b) => seriesForm(b)), 'btn') : ''}</div>`;
    if (page === 'todo') return head + todo();
    if (page === 'archive') return head + archive();
    const list = groups
      .map(
        (g) =>
          `<section class="card plan-block">${groupHeader(g)}${progress(g)}${isList ? episodeRows(g, g.episodes, true) : ''}</section>`,
      )
      .join('');
    return (
      head +
      (model.legacy.length
        ? '<div>' +
          link('archive', model.legacy.length + ' bozze senza rubrica →') +
          '</div>'
        : '') +
      (groups.length
        ? legend +
          `<div class="${isList ? 'plan-sections' : 'plan-grid'}">${list}</div>`
        : nothing(
            'Nessuna rubrica',
            'Crea una rubrica per raccogliere le prime idee.',
          ))
    );
  }
  function archive() {
    const drafts = model.legacy
      .map((c) => {
        const b = brands.find((b) => b.id === c.data.brandId);
        const available = groups.filter((g) => g.brand.id === b.id);
        return `<div class="plan-line">${brandLabel(b)}<strong class="plan-grow">${esc(c.data.title)}</strong>
       ${button('Apri bozza', () => editContent(c, b))}
       ${state.linkedPosts.some((p) => p.draftId === c.id) ? '' : button('Elimina bozza', () => deleteRecords(b, 'draft', [c]), 'text-link delete')}
       ${available.length ? button('Assegna a rubrica', () => episodeForm(available[0], c, available)) : ''}
       ${state.linkedPosts
         .filter((p) => p.draftId === c.id)
         .map((p) => editPost(b, p, 'Apri post'))
         .join('')}</div>`;
      })
      .join('');
    return (
      (drafts
        ? `<section class="card plan-block"><h2>Bozze senza rubrica</h2>${drafts}</section>`
        : '') +
      `<div class="section-top">${switcher({ drafts: 'Bozze nel calendario', published: 'Pubblicati', recurring: 'Ripetizioni' }, contentView)}${button('Componi post', openEditor, 'btn secondary')}</div><div id="published"></div>`
    );
  }
  function loadArchive() {
    onSwitch((value) => {
      contentView = value;
      editorialContents(single);
    });
    const results = $('#published');
    let current = 1;
    async function fetchMore() {
      const q = scopedParams({ view: contentView, page: current });
      if (single) q.set('brands', single.id);
      const data = await api('/posts?' + q);
      if (!results.isConnected) return;
      current++;
      results.querySelector('#show-more')?.remove();
      results.insertAdjacentHTML(
        'beforeend',
        data.results.length
          ? postCards(data.results)
          : '<p>Nessun post in questa sezione.</p>',
      );
      loadPostMedia(results);
      if (data.more) {
        results.insertAdjacentHTML(
          'beforeend',
          '<button id="show-more" class="btn secondary">Carica altri</button>',
        );
        bind('show-more', fetchMore);
      }
    }
    fetchMore().catch((err) => showError(results, err, fetchMore));
  }
  async function saved(message, destination) {
    $('#dialog').close();
    await load();
    if (destination) navigate(base + '/' + destination);
    toast(message);
  }
  function seriesForm(b, row) {
    const d = row?.data || {};
    dialog(
      (row ? 'Modifica rubrica' : 'Nuova rubrica') + ' · ' + esc(b.data.name),
      `<form id="series-form">
  ${field('name', 'Titolo', d.name)}${field('description', 'Descrizione e linea editoriale', d.description, 'textarea')}
  ${field('cadence', 'Cadenza indicativa', d.cadence, 'text', 'La cadenza non programma i post.')}
  <label class="check"><input name="paused" type="checkbox" ${d.paused ? 'checked' : ''}> In pausa</label>
  <button type="submit" class="btn">Salva rubrica</button></form>`,
    );
    submitForm('#series-form', async (f) => {
      const result = await planPost('series', {
        brandId: b.id,
        id: row?.id,
        version: row?.version,
        name: f.get('name'),
        description: f.get('description'),
        cadence: f.get('cadence'),
        paused: f.has('paused'),
      });
      await saved('Rubrica salvata.', 'series/' + result.id);
    });
  }
  function episodeForm(g, row, available) {
    const d = row?.data || {};
    dialog(
      row ? 'Modifica episodio' : 'Nuovo episodio',
      `<form id="episode-form">
    ${available ? `<label class="field">Rubrica<select name="series">${available.map((item) => `<option value="${item.series.id}">${esc(item.series.data.name)}</option>`).join('')}</select></label>` : `<p>${esc(g.series.data.name)}</p>`}
    ${field('title', 'Titolo dell’idea', d.title)}${field('body', 'Idea', d.body, 'textarea')}
    ${field('motion', 'Spunto visivo', d.motion, 'textarea')}${field('sources', 'Fonti e verifiche', d.sources, 'textarea')}
    ${row ? '' : plannedFields()}
    ${d.approved ? '<p>La modifica riapre l’idea in bozza. Le uscite in calendario restano invariate.</p>' : ''}
    <button class="btn" type="submit">Salva bozza</button></form>`,
    );
    submitForm('#episode-form', async (f) => {
      const result = await planPost('episodes', {
        ...Object.fromEntries(f),
        ...(!row && { plannedFor: plannedValue(f) }),
        brandId: g.brand.id,
        seriesId: f.get('series') || g.series.id,
        id: row?.id,
        version: row?.version,
      });
      await saved('Episodio salvato.', 'episode/' + result.id + '/idea');
    });
  }
  function review(b, kind, rows, approved) {
    const what =
      kind === 'episode' ? (rows.length === 1 ? 'idea' : 'idee') : 'contenuto';
    dialog(
      approved
        ? 'Approva ' + (rows.length === 1 ? '' : rows.length + ' ') + what
        : 'Richiedi modifiche',
      `<form id="plan-review">
   <p>${esc(b.data.name)} · ${rows.length} ${what}</p>
   <ul>${rows.map((r) => '<li>' + esc(kind === 'episode' ? r.data.title : r.data.account + ' · ' + r.data.format) + ' · v' + r.version + '</li>').join('')}</ul>
    ${approved ? '<p>L’approvazione non programma né pubblica post.</p>' : field('feedback', 'Indicazioni per la modifica', rows[0].data.feedback, 'textarea')}
    <button type="submit" class="btn">${approved ? 'Conferma approvazione' : 'Salva indicazioni'}</button></form>`,
    );
    submitForm('#plan-review', async (f) => {
      if (!approved && !f.get('feedback')?.trim())
        throw Error('Indica cosa deve cambiare.');
      await planPost('review', {
        brandId: b.id,
        kind,
        items: rows.map(({ id, version }) => ({ id, version })),
        approved,
        feedback: f.get('feedback') || '',
      });
      await saved(
        approved ? 'Approvazione registrata.' : 'Indicazioni salvate.',
      );
    });
  }
  function editPost(b, p, what = 'Apri post') {
    return `<a class="text-link" href="${esc(composerUrl(b, { post: p.postId }))}">${what} →</a>`;
  }
  function compose(e, c, label) {
    const { plannedFor } = e.row.data;
    const next = !c.posts.length && plannedFor && plannedTime(plannedFor) > new Date();
    return `<a class="btn secondary" href="${esc(composerUrl(e.group.brand, { draft: c.row.id, plannedFor: next ? plannedFor : '' }))}">${label} →</a>`;
  }
  function account(c) {
    const d = c.row.data;
    return `<div class="plan-account">${platform({ providerIdentifier: d.provider })}<div><strong>${esc(names[d.provider] || d.provider)} · ${esc(d.format)}</strong><small>${esc(c.channel?.customName || c.channel?.name || d.account)} · v${c.row.version}</small></div></div>`;
  }
  function output(e, c) {
    const d = c.row.data;
    const { published, last, next, drafts, errors } = publicationStats(c.posts);
    const actionsForRow = [
      button('Apri', () => editionForm(e, c), 'btn secondary'),
    ];
    if (!c.channel || c.channel.disabled || c.channel.refreshNeeded)
      actionsForRow.push(
        `<a class="text-link" href="#${e.group.brand.id}/overview">Verifica canale</a>`,
      );
    else if (drafts.length || errors.length)
      actionsForRow.push(
        editPost(e.group.brand, drafts[0] || errors[0], 'Riprendi'),
      );
    else if (d.approved && e.row.data.approved)
      actionsForRow.push(
        compose(e, c, last || next ? 'Nuova uscita' : 'Programma'),
      );
    return `<div class="plan-output">${account(c)}${badge(c.row)}
     <div><small class="only-narrow">Pubblicazioni</small>${last ? link(epUrl(e, 'publications'), published.length + (published.length === 1 ? ' volta' : ' volte')) + '<small>Ultima · ' + planDate(last.publishDate) + '</small>' : 'Nessuna'}</div>
     <div><small class="only-narrow">Prossima</small>${next ? link(epUrl(e, 'publications'), planDate(next.publishDate)) : '—'}</div><div class="inline">${actionsForRow.join('')}</div>
     ${d.feedback ? '<p class="plan-feedback">' + esc(d.feedback) + '</p>' : ''}</div>`;
  }
  function channelPanel(e, editions) {
    return `<div class="plan-block">${e.row.data.approved ? '<div class="section-top"><h3>Contenuti per canale</h3>' + button(uiIcon('plus') + ' Contenuto', () => editionForm(e), 'btn') + '</div>' : '<p class="note">Approva l’idea prima di preparare i contenuti. ' + link(epUrl(e), 'Apri idea →') + '</p>'}
    ${editions.length ? `<section class="card plan-table"><div class="plan-output plan-labels"><span>Canale e formato</span><span>Stato</span><span>Pubblicazioni</span><span>Prossima</span><span></span></div>${editions.map((c) => output(e, c)).join('')}</section>` : nothing('Nessun contenuto', 'Qui troverai le singole versioni per account e formato.')}</div>`;
  }
  function filterOptions(e) {
    const opts = new Map();
    for (const c of e.editions) {
      const d = c.row.data;
      opts.set(d.channelId, {
        name: c.channel?.customName || c.channel?.name || d.account,
        provider: names[d.provider] || d.provider,
      });
    }
    for (const p of e.posts)
      if (!opts.has(p.channelId)) {
        const c = state.channels.find((c) => c.id === p.channelId);
        if (c)
          opts.set(p.channelId, {
            name: c.customName || c.name,
            provider: providerName(c),
          });
      }
    return opts;
  }
  function chooseChannels(e, options, current) {
    const networks = new Map();
    for (const [id, c] of options) {
      if (!networks.has(c.provider)) networks.set(c.provider, []);
      networks.get(c.provider).push([id, c.name]);
    }
    dialog(
      'Filtra per social e canali',
      `<form id="plan-filter"><div class="section-top"><button type="button" class="text-link" id="all-social">Tutti</button><button type="button" class="text-link" id="none-social">Deseleziona</button></div>
    ${[...networks]
      .map(
        ([
          provider,
          items,
        ]) => `<fieldset class="plan-network"><label class="inline"><input type="checkbox" data-network><strong>${esc(provider)}</strong></label>
    ${items.map(([id, n]) => `<label class="inline"><input type="checkbox" name="channel" value="${esc(id)}" ${current.has(id) ? 'checked' : ''}>${esc(n)}</label>`).join('')}</fieldset>`,
      )
      .join('')}
    <div class="section-top"><span id="filter-count" aria-live="polite"></span><button type="submit" class="btn">Applica</button></div></form>`,
    );
    const form = $('#plan-filter'),
      boxes = [...form.querySelectorAll('[name=channel]')];
    function update() {
      form.querySelectorAll('fieldset').forEach((field) => {
        const net = field.querySelector('[data-network]'),
          set = [...field.querySelectorAll('[name=channel]')];
        net.checked = set.every((c) => c.checked);
        net.indeterminate = !net.checked && set.some((c) => c.checked);
      });
      const n = boxes.filter((c) => c.checked).length;
      $('#filter-count').textContent = n + (n === 1 ? ' canale' : ' canali');
      form.querySelector('[type=submit]').disabled = !n;
    }
    form.onchange = (ev) => {
      if (ev.target.hasAttribute('data-network'))
        ev.target
          .closest('fieldset')
          .querySelectorAll('[name=channel]')
          .forEach((c) => (c.checked = ev.target.checked));
      update();
    };
    for (const key of ['all', 'none'])
      bind(key + '-social', () => {
        boxes.forEach((c) => (c.checked = key === 'all'));
        update();
      });
    update();
    submitForm('#plan-filter', (f) => {
      const chosen = f.getAll('channel');
      if (!chosen.length) return;
      if (chosen.length === boxes.length) episodeFilters.delete(e.row.id);
      else episodeFilters.set(e.row.id, new Set(chosen));
      $('#dialog').close();
      render();
    });
  }
  function episodeDetail(e) {
    const g = e.group,
      d = e.row.data;
    const opts = filterOptions(e),
      chosen = episodeFilters.get(e.row.id) || new Set(opts.keys());
    const all = !episodeFilters.has(e.row.id);
    const matches = (key) => all || chosen.has(key);
    const editions = e.editions.filter((c) => matches(c.row.data.channelId)),
      posts = e.posts.filter((p) => matches(p.channelId));
    const section = tab || 'idea';
    const toolbar =
      ['channels', 'publications'].includes(section) && opts.size
        ? `<div class="section-top plan-filter"><span class="small">${chosen.size} di ${opts.size} canali</span><div class="inline">${
            all
              ? ''
              : button('Mostra tutti', () => {
                  episodeFilters.delete(e.row.id);
                  render();
                })
          }${button((all ? 'Tutti i canali' : esc([...new Set([...chosen].map((k) => opts.get(k)?.provider).filter(Boolean))].join(', ') || 'Scegli canali')) + uiIcon('down'), () => chooseChannels(e, opts, chosen), 'btn secondary')}</div></div>`
        : '';
    const body =
      section === 'channels'
        ? channelPanel(e, editions)
        : section === 'publications'
          ? publicationPanel(e, posts, editions)
          : section === 'media'
            ? '<div id="episode-files" class="library-grid"></div>'
            : `<div class="card plan-block"><h3>Idea</h3><p class="plan-copy">${esc(d.body || 'Nessuna descrizione.')}</p>
    ${[
      ['motion', 'Spunto visivo'],
      ['sources', 'Fonti e verifiche'],
      ['feedback', 'Indicazioni per le modifiche'],
    ]
      .filter(([key]) => d[key])
      .map(
        ([key, title]) =>
          `<div><h3>${title}</h3><p class="plan-copy">${esc(d[key])}</p></div>`,
      )
      .join('')}
    ${
      Object.keys(d.variants || {}).length
        ? `<details><summary>Testi precedenti</summary>${Object.entries(
            d.variants,
          )
            .map(
              ([k, v]) =>
                `<h3>${esc(names[k] || k)}</h3><p class="plan-copy">${esc(v.title)}<br>${esc(v.text)}</p>`,
            )
            .join('')}</details>`
        : ''
    }
    <div class="inline">${!d.approved ? button('Approva idea', () => review(g.brand, 'episode', [e.row], true), 'btn') : link(epUrl(e, 'channels'), 'Contenuti per canale →', 'btn')}${button('Modifica idea', () => episodeForm(g, e.row), 'btn secondary')}${button('Richiedi modifiche', () => review(g.brand, 'episode', [e.row], false))}${!d.approved && !e.editions.length && !e.posts.length ? button('Elimina episodio', () => deleteRecords(g.brand, 'episode', [e.row], base + '/series/' + g.series.id), 'text-link delete') : ''}</div></div>`;
    return `<div class="plan-context">${brandLabel(g.brand)} ${link('series/' + g.series.id, '← ' + esc(g.series.data.name))} ${link('todo', 'Da fare')}</div>
    <div class="plan-head"><h2>${esc(d.title)}</h2>
    <div class="inline">${episodeState(e)}${inlineStats(e)}<small>${esc(episodeDate(e) || 'Nessuna uscita in calendario')}</small>${plannedStep(e) ? button(d.plannedFor ? 'Cambia data' : 'Imposta data prevista', () => plannedForm(g.brand, e.row)) : ''}</div>
    <details><summary>Riferimenti dell’episodio</summary><p>Numero stabile nella rubrica · ${e.number}<br>ID · ${esc(e.row.id)}<br>Revisione · v${e.row.version}</p>
    <p>Il numero è assegnato dal sistema e può differire da quello scritto nel titolo.</p></details></div>
    ${nav(
      [
        ['idea', 'Idea'],
        ['channels', 'Contenuti per canale', editions.length],
        ['publications', 'Pubblicazioni', posts.length],
        [
          'media',
          'Media',
          new Set(e.editions.flatMap((c) => c.row.data.mediaIds)).size,
        ],
      ].map(([k, t, n]) => [k, t, n, epUrl(e, k)]),
      section,
    )}
    ${toolbar}${body}`;
  }
  function publicationPanel(e, posts, editions) {
    const channels = new Map();
    for (const x of editions)
      channels.set(
        x.row.data.channelId,
        names[x.row.data.provider] || x.row.data.provider,
      );
    for (const post of posts)
      if (!channels.has(post.channelId)) {
        const c = state.channels.find((x) => x.id === post.channelId);
        if (c) channels.set(c.id, providerName(c));
      }
    const networks = [...new Set(channels.values())];
    const totals = networks
      .map((name) => {
        const { published, last, next } = publicationStats(
          posts.filter((p) => channels.get(p.channelId) === name),
        );
        return `<div class="plan-line"><strong class="plan-grow">${esc(name)}</strong><span>${published.length} ${published.length === 1 ? 'uscita' : 'uscite'}</span><small>${last ? 'Ultima · ' + planDate(last.publishDate) : 'Mai pubblicato'}</small><small>${next ? 'Prossima · ' + planDate(next.publishDate) : 'Nessuna programmata'}</small></div>`;
      })
      .join('');
    const { published, scheduled, drafts, errors } = publicationStats(posts);
    const history = [
      [errors, 'Da correggere'],
      [drafts, 'Bozze nel calendario'],
      [scheduled, 'In calendario'],
      [published, 'Storico'],
    ]
      .filter(([list]) => list.length)
      .map(
        ([list, title]) =>
          `<section class="card plan-block"><h3>${title} · ${list.length}</h3>${list
            .map((post) => {
              const c = model.byEdition.get(post.editionId);
              const ch = state.channels.find((x) => x.id === post.channelId);
              return `<div class="plan-event"><div class="plan-line"><div class="plan-grow">${ch ? channelLabel(ch) : ''}<span>${esc(c?.row.data.format || 'Post')} · v${post.version}<small>${planDate(post.publishDate)}</small></span></div>
       ${post.state === 'PUBLISHED' ? (safeExternal(post.releaseURL) ? `<a class="text-link" href="${safeExternal(post.releaseURL)}" target="_blank" rel="noopener">Vedi post ↗</a>` : '') + button('Risultati', (el) => results(e, post, el), 'btn secondary', 'aria-expanded="false"') : editPost(e.group.brand, post)}
     </div><div class="plan-results" hidden></div></div>`;
            })
            .join('')}</section>`,
      )
      .join('');
    return (
      (totals
        ? '<section class="card plan-block" id="episode-results"><div class="section-top"><h3>Risultati dell’episodio</h3><div data-window></div></div><div data-comparison aria-live="polite"></div><details><summary>Uscite per social</summary>' +
          totals +
          '</details></section>'
        : '') +
      (history ||
        nothing(
          'Nessuna uscita',
          'Il calendario e lo storico si aggiornano con i post associati.',
        ))
    );
  }
  // Compare the posts in one window. Reading again discards older answers.
  function episodeResults(e) {
    const box = $('#episode-results');
    if (!box) return;
    const filter = episodeFilters.get(e.row.id);
    const output = box.querySelector('[data-comparison]'),
      windows = box.querySelector('[data-window]');
    const labels = { '24h': 'Prime 24 ore', '7d': '7 giorni', now: 'Attuali' };
    let requestId = 0,
      shown = resultsWindow || '24h',
      report;
    windows.innerHTML = switcher(labels, shown);
    function show(key) {
      shown = key;
      for (const tab of windows.querySelectorAll('button'))
        tab.setAttribute('aria-pressed', String(tab.dataset.switch === key));
      return read();
    }
    for (const tab of windows.querySelectorAll('button'))
      tab.onclick = () => {
        if (shown === tab.dataset.switch) return;
        resultsWindow = tab.dataset.switch;
        show(resultsWindow);
      };
    async function read(page = 1) {
      const id = ++requestId;
      const more = output.querySelector('[data-next]');
      if (page === 1) output.innerHTML = reportSkeleton('publication');
      else more.disabled = true;
      try {
        const next = await analyticsRead(
          '/episodes/' +
            encodeURIComponent(e.row.id) +
            '/results?' +
            new URLSearchParams({
              brandId: e.group.brand.id,
              episodeVersion: e.row.version,
              window: shown,
              page,
              ...(filter && { channels: [...filter].join(',') }),
            }),
        );
        if (id !== requestId || !output.isConnected) return;
        // Without a chosen window, start from current values until the first
        // saved reading is available.
        if (
          !resultsWindow &&
          shown === '24h' &&
          next.publications.length &&
          !next.publications.some((p) => p.state === 'measured')
        )
          return show('now');
        if (page > 1) {
          next.publications = report.publications.concat(next.publications);
          next.unpublished = report.unpublished;
        }
        report = next;
        output.innerHTML = comparison(report);
        const following = output.querySelector('[data-next]');
        if (following) following.onclick = () => read(report.nextPage);
        const again = output.querySelector('[data-refresh]');
        if (again) again.onclick = () => read();
      } catch (error) {
        if (id !== requestId || !output.isConnected) return;
        // A newer revision needs the whole episode, not just another reading.
        if (page === 1 || reportInvalidated(error))
          return showError(
            output,
            error,
            reportInvalidated(error)
              ? () => load().catch((err) => toast(err.message, true))
              : () => read(),
          );
        more.disabled = false;
        toast(error.message, true);
      }
    }
    read();
  }
  function comparison(report) {
    const current = report.window === 'now';
    const name = (p) =>
      esc(
        providerName({ providerIdentifier: p.provider }) +
          ' · ' +
          (p.format || 'Post'),
      );
    // Narrow screens stack the cells. The explicit roles keep it a table there.
    const cell = (m, label) =>
      `<td role="cell" data-label="${label}">${m ? `<strong>${socialNumber(m.value)}</strong>` : '<span role="img" aria-label="Non disponibile">—</span>'}</td>`;
    function row(p, detail, status, info = '') {
      return `<tr role="row"><th scope="row" role="rowheader"><div>${platform({ providerIdentifier: p.provider })}<span>${name(p)}${info}<small>${esc([p.account, ...detail].filter(Boolean).join(' · '))}</small></span></div></th>${
        status
          ? `<td role="cell" colspan="2">${status}</td>`
          : cell(p.views, 'Visualizzazioni') + cell(p.likes, 'Mi piace')
      }</tr>`;
    }
    // The reading time comes from the server. The clock on this device can differ.
    const readAt = Date.parse(report.readAt) || Date.now();
    const published = report.publications
      .slice()
      .sort((a, b) => (b.views?.value ?? -1) - (a.views?.value ?? -1))
      .map((p) => {
        const hours = Math.max(
          0,
          Math.floor((readAt - new Date(p.publishedAt)) / 3600000),
        );
        const age =
          hours < 48
            ? hours + (hours === 1 ? ' ora' : ' ore')
            : Math.floor(hours / 24) + ' giorni';
        const repeated =
          p.occurrences > 1 &&
          (p.republication ? 'Ripubblicazione · ' : '') +
            `uscita ${p.occurrence} di ${p.occurrences}`;
        const status =
          p.state === 'measured'
            ? ''
            : resultStates[p.state] +
              (p.state === 'pending' ? ` · uscito da ${age}` : '') +
              (p.state === 'onRequest'
                ? '<small>Usa Risultati nello storico.</small>'
                : '');
        // Name the provider's own measures instead of placing them in a column
        // that promises views or likes.
        const others = (p.metrics || [])
          .filter((m) =>
            [
              ...(p.views ? [] : ['Plays', 'Impressions', 'Reach']),
              ...(p.likes ? [] : ['Reactions']),
            ].includes(m.original),
          )
          .map((m) => m.title + ' ' + socialNumber(m.value));
        const info =
          p.state === 'measured'
            ? reportInfo(
                name(p),
                `<span>${p.metricWindow === 'sincePublication' ? 'Contatori cumulativi dall’uscita alla lettura.' : 'Finestra di 30 giorni richiesta alla piattaforma.'}</span>
                <span>Ogni misura segue la definizione della piattaforma.</span>
                <span>Letti il ${planDate(p.observedAt)}</span>`,
              )
            : '';
        return row(
          p,
          [planDate(p.publishedAt), repeated, ...others],
          status,
          info,
        );
      });
    const waiting = report.unpublished.map((p) =>
      row(
        p,
        [
          p.publishDate && planDate(p.publishDate),
          p.count > 1 && p.count + ' uscite',
        ],
        resultStates[p.state],
      ),
    );
    if (!published.length && !waiting.length)
      return '<p class="small">Nessuna pubblicazione per i canali scelti.</p>';
    const medians = report.comparable.map(
      (g) =>
        `<div class="section-top"><span>${name(g)} · ${esc(g.title)} <small>· ${g.count} pubblicazioni</small></span> <b>${socialNumber(g.median)}</b></div>`,
    );
    return `<table class="plan-results-table" role="table"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Pubblicazione</th><th scope="col" role="columnheader">Visualizzazioni</th><th scope="col" role="columnheader">Mi piace</th></tr></thead>
      <tbody role="rowgroup">${published.join('')}${waiting.join('')}</tbody></table>
      ${report.nextPage ? `<button type="button" class="btn secondary" data-next>Altre pubblicazioni · ${report.publications.length} di ${report.total}</button>` : ''}
      <p>${current ? 'Età diverse: i post usciti prima hanno avuto più tempo.' : 'Letture salvate a parità di età, entro due ore dalla scadenza.'} Ogni social conta le visualizzazioni a modo suo. Il confronto è indicativo, senza somme fra canali.${current ? ' <button type="button" class="text-link" data-refresh>Rileggi</button>' : ''}</p>
      ${medians.length ? `<details class="social-values"><summary>Mediane per formato</summary><div>${medians.join('')}</div></details>` : ''}`;
  }
  function results(e, post, el) {
    return postResults(el, el.closest('.plan-event').querySelector('.plan-results'), {
      brandId: e.group.brand.id,
      postId: post.postId,
      provider:
        state.channels.find((c) => c.id === post.channelId)
          ?.providerIdentifier ||
        model.byEdition.get(post.editionId)?.row.data.provider,
    });
  }
  async function episodeFiles(e) {
    const box = $('#episode-files'),
      ids = [...new Set(e.editions.flatMap((x) => x.row.data.mediaIds))];
    if (!ids.length) {
      box.innerHTML = nothing(
        'Nessun file',
        'I media collegati ai contenuti compariranno qui.',
      );
      return;
    }
    try {
      const files = [];
      for (let i = 0; i < ids.length; i += 30)
        files.push(
          ...(await planPost('mediaSelection', {
            brandId: e.group.brand.id,
            mediaIds: ids.slice(i, i + 30),
          })),
        );
      box.innerHTML = files
        .map((f) => fileCard({ ...f, brandId: e.group.brand.id }))
        .join('');
      loadFrames(box);
    } catch (error) {
      showError(box, error, () => episodeFiles(e));
    }
  }
  function editionForm(e, c) {
    const b = e.group.brand,
      d = c?.row.data || {},
      fixed = !!c;
    const channels = state.channels.filter((x) =>
      b.data.channelIds.includes(x.id),
    );
    if (!channels.length || (fixed && !c.channel)) {
      dialog(
        'Canale non disponibile',
        `<a class="btn" href="#${b.id}/overview">Gestisci i canali di ${esc(b.data.name)}</a>`,
      );
      return;
    }
    const opts = channels
      .map(
        (x) =>
          `<option value="${esc(x.id)}" ${d.channelId === x.id ? 'selected' : ''}>${esc(providerName(x))} · ${esc(x.customName || x.name)}</option>`,
      )
      .join('');
    dialog(
      fixed ? 'Contenuto per canale' : 'Nuovo contenuto',
      `<form id="plan-edition"><div class="plan-block"><p>${esc(e.row.data.title)}</p>
     ${fixed ? account(c) + badge(c.row) : ''}
     ${d.feedback ? '<p class="plan-feedback">' + esc(d.feedback) + '</p>' : ''}
     <div class="pair" ${fixed ? 'hidden' : ''}><label class="field">Canale<select name="channelId" required><option value="">Scegli account…</option>${opts}</select></label>
     <label class="field">Formato<select name="format" required></select></label></div>
     <div>${field('title', 'Titolo del contenuto', d.title)}${field('text', 'Testo per il canale', d.text, 'textarea')}</div>
     <h3>Media del brand</h3><div id="picked-files" class="plan-picked"></div>
     <details id="plan-files"><summary>Seleziona dalla libreria</summary><div id="plan-choices" class="plan-picked"></div></details>
     <div id="plan-decide" class="inline"></div>
     <div class="inline"><button type="submit" class="btn secondary">Salva in bozza</button><small id="editor-notice"></small></div>
     </div></form>`,
    );
    const form = $('#plan-edition'),
      channel = form.elements.channelId,
      format = form.elements.format;
    function formats() {
      const provider = channels
        .find((x) => x.id === channel.value)
        ?.providerIdentifier.split('-')[0];
      const available = state.formats[provider] || state.formats.default;
      format.innerHTML =
        '<option value="">Scegli formato…</option>' +
        available
          .map(
            (v) =>
              `<option ${d.format === v ? 'selected' : ''}>${esc(v)}</option>`,
          )
          .join('');
    }
    formats();
    channel.onchange = formats;
    const chosen = new Map((d.mediaIds || []).map((id) => [id, null]));
    const picked = form.querySelector('#picked-files'),
      library = form.querySelector('#plan-choices');
    const decide = form.querySelector('#plan-decide');
    const change = () => {
      decide.replaceChildren();
      if (fixed)
        form.querySelector('#editor-notice').textContent =
          'Salva le modifiche prima di approvare la nuova versione.';
    };
    form.addEventListener('input', change);
    function renderSelected() {
      picked.innerHTML =
        [...chosen]
          .map(([id, f], i) => {
            const path = f && safeExternal(f.path, location.origin);
            const kind = f && mediaKind(f);
            return `<div class="plan-asset">${path && kind !== 'unknown' ? (kind === 'video' ? `<video src="${path}" preload="metadata" playsinline controls></video>` : `<img src="${path}" alt="${esc(f.alt || f.originalName)}">`) : ''}
       <div class="section-top"><small>${f ? mediaName(f) + (kind === 'unknown' ? ' · tipo da verificare' : '') : 'Media non disponibile'}</small><button class="text-link" type="button" data-remove="${i}">Rimuovi</button></div></div>`;
          })
          .join('') || '<small>Nessun file selezionato.</small>';
      picked.querySelectorAll('[data-remove]').forEach(
        (el) =>
          (el.onclick = () => {
            chosen.delete([...chosen.keys()][Number(el.dataset.remove)]);
            dialogDirty = true;
            change();
            renderSelected();
            renderChoices();
          }),
      );
    }
    const choices = [];
    let page = 1,
      more = true;
    function renderChoices() {
      library.innerHTML =
        choices
          .map(
            (f, i) =>
              `<button type="button" data-pick="${i}" class="btn secondary" ${chosen.has(f.id) ? 'disabled' : ''}>${mediaName(f)}${chosen.has(f.id) ? ' · selezionato' : ''}</button>`,
          )
          .join('') ||
        '<small>Nessun altro file disponibile. Carica i file nella pagina Media.</small>';
      library.querySelectorAll('[data-pick]').forEach(
        (el) =>
          (el.onclick = () => {
            const f = choices[Number(el.dataset.pick)];
            chosen.set(f.id, f);
            dialogDirty = true;
            change();
            renderSelected();
            renderChoices();
          }),
      );
      if (more) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'text-link';
        btn.textContent = 'Carica altri';
        btn.onclick = () => loadChoices();
        library.append(btn);
      }
    }
    let loading = false;
    async function loadChoices() {
      if (loading || !more) return;
      loading = true;
      try {
        const r = await api(
          '/library?' + new URLSearchParams({ brands: b.id, page, ready: '1' }),
        );
        choices.push(...r.results);
        more = page < r.pages;
        page++;
        renderChoices();
      } catch (err) {
        showError(library, err, loadChoices);
      } finally {
        loading = false;
      }
    }
    $('#plan-files').ontoggle = (ev) => {
      if (ev.target.open && page === 1) loadChoices();
    };
    const submit = form.querySelector('[type=submit]');
    if (fixed) {
      if (
        !d.approved &&
        e.row.data.approved &&
        Boolean(d.text || chosen.size)
      ) {
        const approve = document.createElement('button');
        approve.type = 'button';
        approve.className = 'btn';
        approve.textContent = 'Approva contenuto';
        approve.onclick = () => review(b, 'edition', [c.row], true);
        decide.append(approve);
      }
      const changes = document.createElement('button');
      changes.type = 'button';
      changes.className = 'text-link';
      changes.textContent = 'Richiedi modifiche';
      changes.onclick = () => review(b, 'edition', [c.row], false);
      decide.append(changes);
      if (!d.approved && !c.posts.length) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'text-link delete';
        remove.textContent = 'Elimina contenuto';
        remove.onclick = () =>
          deleteRecords(b, 'edition', [c.row]).catch((error) =>
            toast(error.message, true),
          );
        decide.append(remove);
      }
      if (!e.row.data.approved) submit.disabled = true;
      if (d.approved)
        form.querySelector('#editor-notice').textContent =
          'Il salvataggio riapre la bozza. Le uscite esistenti restano invariate.';
    }
    if (chosen.size) {
      picked.textContent = 'Caricamento anteprime…';
      planPost('mediaSelection', {
        brandId: b.id,
        mediaIds: [...chosen.keys()],
      })
        .then((files) => {
          for (const f of files) if (chosen.has(f.id)) chosen.set(f.id, f);
          renderSelected();
        })
        .catch(() => {
          renderSelected();
          change();
        });
    } else renderSelected();
    submitForm('#plan-edition', async (f) => {
      const edition = await planPost('editions', {
        ...Object.fromEntries(f),
        brandId: b.id,
        episodeId: e.row.id,
        id: c?.row.id,
        version: c?.row.version,
        mediaIds: [...chosen.keys()],
      });
      if (!episodeFilters.get(e.row.id)?.has(edition.data.channelId))
        episodeFilters.delete(e.row.id);
      await saved('Contenuto salvato in bozza.', epUrl(e, 'channels'));
    });
  }
  if (page === 'series' && id && group) renderBody(groupDetail(group));
  else if (page === 'episode' && entry) {
    renderBody(episodeDetail(entry));
    if (tab === 'media') episodeFiles(entry);
    if (tab === 'publications') episodeResults(entry);
  } else if (!id && sections.some(([key]) => key === page)) {
    renderBody(tabsHome());
    if (page === 'archive') loadArchive();
  } else
    renderBody(
      nothing(
        'Elemento non disponibile',
        'Controlla i brand selezionati.',
        link('series', 'Torna alle rubriche'),
      ),
    );
}
