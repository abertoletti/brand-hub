// The overview reads local connection state. Reports load only when opened.
const analyticsSections = {
  overview: ['Panoramica', 'brands'],
  social: ['Social', 'social'],
  search: ['Ricerca e SEO', 'search'],
  ga4: ['Traffico ed eventi', 'trend'],
  stores: ['Store app', 'phone'],
};
const searchPages = {
  search: 'Rendimento',
  goals: 'Obiettivi SEO',
  index: 'Indicizzazione',
};
function analytics() {
  const view = $('#view');
  const [, route, focus] = location.hash.split('/');
  const search = Object.hasOwn(searchPages, route);
  const section = search
    ? 'search'
    : Object.hasOwn(analyticsSections, route)
    ? route
    : 'overview';
  const page = search ? route : section;
  const blocks = visibleBrands().map((b) => ({
    id: b.id,
    b,
    channels: state.channels.filter((c) => b.data.channelIds.includes(c.id)),
  }));
  if (!selectedBrands) {
    const channels = state.channels.filter((c) => !channelOwner(c.id));
    if (channels.length) blocks.push({ id: 'unassigned', b: null, channels });
  }
  if (!$('#analytics-nav')) {
    view.innerHTML = `<nav id="analytics-nav" aria-label="Sezioni Analytics">${Object.entries(
      analyticsSections,
    )
      .map(
        ([id, [label, icon]]) =>
          `<a href="#analytics/${id}" data-section="${id}">${uiIcon(
            icon,
          )}${label}</a>`,
      )
      .join('')}</nav>
      <div id="analytics-head"></div><div class="analysis" id="reports"></div>`;
  }
  document.title = analyticsSections[section][0] + ' · Analytics · Brand Hub';
  const isReport = !['overview', 'stores'].includes(section);
  const reports = $('#reports');
  const head = $('#analytics-head');
  reports.hidden = !isReport;
  function updateLinks(id) {
    const active = blocks.find((block) => block.id === id);
    for (const link of view.querySelectorAll(
      '#analytics-nav a, .report-tabs a',
    )) {
      const target = link.dataset.section || link.dataset.page;
      const current = link.dataset.section
        ? target === section
        : target === page;
      if (current) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
      const keep =
        active &&
        !['overview', 'stores'].includes(target) &&
        (active.b || target === 'social');
      link.href = current
        ? location.hash
        : '#analytics/' + target + (keep ? '/' + active.id : '');
    }
  }
  if (!isReport) updateLinks(reports.dataset.focus);
  if (section === 'overview') return analyticsOverview(head, blocks);
  if (section === 'stores') {
    head.innerHTML = `<h2>Distribuzione delle app</h2>
      <p>Le integrazioni con gli store non sono ancora disponibili. Un clic dal sito verso uno store non conferma un download.</p>
      <div class="card store-list">
        <div><h3>App Store</h3><span class="badge muted">Non disponibile</span><p>App Store Connect · Impressioni, visite alla scheda e primi download su iOS.</p></div>
        <div><h3>Google Play</h3><span class="badge muted">Non disponibile</span><p>Google Play Console · Visitatori della scheda e acquisizioni su Android.</p></div>
      </div>`;
    return;
  }
  head.innerHTML = search
    ? `<div class="section-top"><h2>Google Search Console</h2>
       <nav class="report-tabs" aria-label="Rapporti di ricerca">${Object.entries(
         searchPages,
       )
         .map(([id, label]) => `<a data-page="${id}">${label}</a>`)
         .join('')}</nav></div>
       <p>${
         {
           search:
             'Scopri quali ricerche e pagine portano clic dai risultati di Google.',
           goals:
             'Confronta i risultati di un gruppo di ricerche con il traguardo e la pagina attesa.',
           index:
             'Controlla se Google ha indicizzato un URL e quale versione ha scelto.',
         }[page]
       }</p>`
    : section === 'social'
    ? '<h2>Canali social</h2><p>Seleziona un canale per vedere le metriche disponibili e confrontare le rilevazioni nel tempo.</p>'
    : '<h2>Google Analytics 4</h2><p>Scopri da dove arrivano le visite al sito, su quali pagine iniziano e quali eventi generano.</p>';
  const eligible = blocks.filter(({ b }) => b || section === 'social');
  updateLinks(focus);
  const first =
    eligible.find(({ id }) => id === focus) ||
    eligible.find(({ b, channels }) =>
      section === 'social' ? channels.length : b.data.website,
    ) ||
    eligible[0];
  if (!first || (focus && focus !== first.id)) {
    reports.hidden = true;
    head.innerHTML += first
      ? nothing(
          'Brand fuori dalla selezione',
          'Verifica il filtro dei brand.',
          `<a class="text-link" href="#analytics/${page}">Mostra i brand selezionati</a>`,
        )
      : noAnalyticsBrands();
    return;
  }
  // Each brand keeps its own Search dates, GA4 filters and paginated results.
  if (!reports.children.length) {
    reports.innerHTML = blocks
      .map(
        ({ b, id }) =>
          `<details class="card report-brand" data-report-brand="${esc(id)}">
        <summary>${brandLabel(b)}${uiIcon('down')}</summary></details>`,
      )
      .join('');
  }
  const byId = new Map(blocks.map((b) => [b.id, b]));
  reports.dataset.focus = focus || '';
  // Keep the last brand the user opened or interacted with, even when several
  // panels are open. Automatic toggles during rendering must not steal focus.
  reports.onclick = reports.onchange = (event) => {
    // Period buttons replace themselves before this event reaches the parent.
    const panel = event
      .composedPath()
      .find((node) => node.classList?.contains('report-brand'));
    if (!panel || panel.hidden || reports.hidden) return;
    if (
      event.target.closest('summary') === panel.firstElementChild &&
      panel.open
    )
      return;
    const id = panel.dataset.reportBrand;
    if (id === reports.dataset.focus || !byId.has(id)) return;
    reports.dataset.focus = id;
    history.replaceState(history.state, '', '#analytics/' + page + '/' + id);
    updateLinks(id);
  };
  for (const panel of [...reports.children]) {
    const block = byId.get(panel.dataset.reportBrand);
    panel.hidden = !eligible.includes(block);
    panel.open = block === first;
    if (panel.open && panel !== reports.firstElementChild)
      reports.prepend(panel);
    for (const el of panel.querySelectorAll('[data-area]'))
      el.hidden = el.dataset.area !== page;
    const open = () => {
      if (!panel.open || panel.querySelector(`[data-area="${page}"]`)) return;
      const body = document.createElement('div');
      body.dataset.area = page;
      body.className = section === 'social' ? 'social-report' : 'web-analytics';
      panel.append(body);
      if (section === 'social') socialPanel(body, block);
      else if (!block.b.data.website)
        body.innerHTML = `<p>Salva il sito nella scheda del brand per collegare ${
          search ? 'Search Console' : 'Google Analytics 4'
        }.</p>
          <a class="text-link" href="#${esc(
            block.id,
          )}/overview">Gestisci brand →</a>`;
      else if (section === 'ga4') gaPanel(body, block.id);
      else webAnalytics(body, block.id, page);
    };
    panel.ontoggle = open;
    open();
  }
}
function noAnalyticsBrands() {
  return nothing(
    'Nessun brand',
    'Aggiungi un brand per collegare le fonti dei report.',
    '<a class="text-link" href="#brands">I tuoi brand →</a>',
  );
}
function analyticsOverview(el, blocks) {
  if (!blocks.length) {
    el.innerHTML = noAnalyticsBrands();
    return;
  }
  const link = (area, id, label, detail, warning = false) =>
    `<a class="source-link" href="#analytics/${area}/${esc(id)}">
      <span class="source-label">${analyticsSections[area][0]}</span>
      <strong${warning ? ' class="needs-attention"' : ''}>${esc(label)}</strong>
      <small>${esc(detail)}</small>${uiIcon('next')}</a>`;
  const row = ({ id, b, channels }) => {
    const unlinked = channels.filter((c) => c.refreshNeeded).length;
    const names = [...new Set(channels.map(providerName))];
    const social = link(
      'social',
      id,
      !channels.length
        ? 'Nessun canale'
        : channels.length === 1
        ? '1 canale'
        : channels.length + ' canali',
      unlinked
        ? unlinked + ' da ricollegare'
        : names.join(', ') || 'Collega un profilo',
      !!unlinked,
    );
    const web = b?.data.website
      ? '<small>Verifica…</small>'
      : b
      ? `<a href="#${esc(
          id,
        )}/overview" class="text-link">Aggiungi il sito →</a>`
      : '<small>Solo social</small>';
    return `<div class="source-row"><div>${brandLabel(b)}${
      b?.data.website ? `<small>${esc(b.data.website)}</small>` : ''
    }</div>
      ${social}${
      b?.data.website
        ? `<div data-source="search">${web}</div><div data-source="ga4">${web}</div>`
        : `<div class="source-empty">${web}</div>`
    }</div>`;
  };
  el.innerHTML = `<h2>Fonti per brand</h2>
    <p>Apri un report per leggere i dati aggiornati. Qui vedi i collegamenti salvati in Brand Hub.</p>
    <div class="card source-list">
      <div class="source-row source-head"><strong>Brand</strong>
        <strong>Social<small>Attività dei profili</small></strong>
        <strong>Ricerca e SEO<small>Visibilità su Google</small></strong>
        <strong>Traffico ed eventi<small>Visite e azioni sul sito</small></strong></div>
      ${blocks.map(row).join('')}
    </div>`;
  const list = el.querySelector('.source-list');
  const queue = [];
  el.querySelectorAll('.source-row:not(.source-head)').forEach((row, i) => {
    const brandId = blocks[i].id;
    for (const box of row.querySelectorAll('[data-source]')) {
      const area = box.dataset.source;
      const ga = area === 'ga4';
      const load = async () => {
        box.innerHTML = '<small>Verifica…</small>';
        try {
          const info = ga
            ? await webCall('brandAnalyticsStatus', {
                brandId,
                localOnly: true,
              })
            : await webCall('brandSeoGoalsList', { brandId });
          if (!box.isConnected) return;
          const connected = info.state === 'connected';
          const label =
            {
              connected: ga ? 'GA4' : 'Search Console',
              select_property: 'Scegli proprietà',
              select_stream: 'Scegli stream',
              website_changed: 'Sito modificato',
              disconnected: 'Da collegare',
              missing_website: 'Sito mancante',
            }[info.state] || 'Da verificare';
          const detail = !connected
            ? ga
              ? 'Google Analytics 4'
              : 'Search Console'
            : ga
            ? (info.environment === 'test' ? 'Test' : 'Produzione') +
              ' · ' +
              info.propertyId
            : info.goals.length === 1
            ? '1 obiettivo SEO'
            : info.goals.length + ' obiettivi SEO';
          box.innerHTML = link(area, brandId, label, detail, !connected);
        } catch (e) {
          showError(box, e, load);
        }
      };
      queue.push(load);
    }
  });
  async function worker() {
    while (queue.length && list.isConnected) await queue.shift()();
  }
  for (let i = 0; i < 3; i++) worker();
}
