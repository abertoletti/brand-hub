// Preserve report panels when moving between tabs of the same workspace.
const analyticsSections = {
  overview: ['Panoramica', 'brands'],
  social: ['Social', 'social'],
  search: ['Ricerca e SEO', 'search'],
  bing: ['Bing', 'search'],
  acquisition: ['Acquisizione', 'trend'],
  stores: ['Store e download', 'phone'],
  usage: ['Utenti attivi', 'trend'],
  features: ['Funzionalità', 'brands'],
  audience: ['Ritorno', 'trend'],
  realtime: ['Tempo reale', 'trend'],
  ga4: ['Dettagli web', 'search'],
};
const shortSections = {
  overview: 'Sintesi',
  social: 'Social',
  search: 'SEO',
  bing: 'Bing',
  acquisition: 'Acquisizione',
  stores: 'Store',
  usage: 'Attivi',
  features: 'Funzioni',
  audience: 'Ritorno',
  realtime: 'In diretta',
  ga4: 'Web',
};
const usageSections = ['usage', 'features', 'audience', 'realtime', 'ga4'];
const searchPages = {
  search: 'Rendimento',
  goals: 'Obiettivi SEO',
  index: 'Indicizzazione',
};
function analyticsStartup() {
  const [, route] = location.hash.split('/');
  const page =
    Object.hasOwn(analyticsSections, route) || Object.hasOwn(searchPages, route)
      ? route
      : 'overview';
  const kind = page === 'social' ? 'channel' : page;
  $('#app').innerHTML =
    `<h1>Analytics</h1><div class="card">${reportSkeleton(kind, { controls: true })}</div>`;
}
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
    view.innerHTML = `<nav id="analytics-nav" aria-label="Sezioni Analytics">
     <div class="analysis-modes"><a data-mode="overview">Crescita</a><a data-mode="usage">Utilizzo</a></div>
     <div class="analysis-tabs">${Object.entries(analyticsSections)
       .map(
         ([id, [label, icon]]) =>
           `<a href="#analytics/${id}" data-section="${id}">${uiIcon(icon)}<span class="tab-full">${label}</span><span class="tab-compact">${shortSections[id]}</span></a>`,
       )
       .join('')}</div></nav>
      <div id="analytics-head"></div><div class="analysis" id="reports"></div>`;
  }
  const inUsage = usageSections.includes(section);
  for (const a of view.querySelectorAll('[data-section]'))
    a.hidden = usageSections.includes(a.dataset.section) !== inUsage;
  for (const a of view.querySelectorAll('[data-mode]')) {
    if (inUsage === (a.dataset.mode === 'usage'))
      a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  }
  document.title = analyticsSections[section][0] + ' · Analytics · Brand Folio';
  const isReport = section !== 'overview';
  const reports = $('#reports');
  const head = $('#analytics-head');
  const link = head.querySelector('.growth-report')?.reportLink;
  reports.hidden = !isReport;
  function updateLinks(id) {
    const active = blocks.find((block) => block.id === id);
    for (const a of view.querySelectorAll('[data-mode]'))
      a.href =
        '#analytics/' + a.dataset.mode + (active?.b ? '/' + active.id : '');
    for (const link of view.querySelectorAll(
      '#analytics-nav [data-section], .report-tabs a',
    )) {
      const target = link.dataset.section || link.dataset.page;
      const current = link.dataset.section
        ? target === section
        : target === page;
      if (current) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
      const keep =
        active && target !== 'overview' && (active.b || target === 'social');
      link.href = current
        ? location.hash
        : '#analytics/' + target + (keep ? '/' + active.id : '');
    }
  }
  if (section === 'overview') {
    const brands = blocks.filter((x) => x.b);
    const block =
      brands.find((x) => x.id === focus) ||
      (!focus && brands.length === 1 ? brands[0] : null);
    updateLinks(block?.id);
    if (focus && !block) {
      head.innerHTML = nothing(
        'Brand fuori dalla selezione',
        'Verifica il filtro dei brand.',
        '<a class="text-link" href="#analytics">Torna ai brand →</a>',
      );
      return;
    }
    if (!block) return analyticsOverview(head, blocks);
    head.innerHTML =
      '<div class="card growth-report"></div><details class="all-sources"><summary>Fonti e collegamenti</summary><div></div></details>';
    growthPanel(head.firstElementChild, block);
    const more = head.lastElementChild;
    more.ontoggle = () => {
      if (more.open && !more.lastElementChild.children.length)
        analyticsOverview(more.lastElementChild, blocks);
    };
    return;
  }
  head.innerHTML =
    section === 'stores'
      ? `<h2 class="store-intro">Distribuzione delle app ${reportInfo('Acquisizioni', '<span>App Store Connect e Google Play Console misurano le acquisizioni in modo diverso. Confronta periodi completi per app e mercato.</span>')}</h2>`
      : search
        ? `<div class="section-top search-head"><h2>Google Search Console</h2>
       <nav class="report-tabs" aria-label="Rapporti di ricerca">${Object.entries(
         searchPages,
       )
         .map(([id, label]) => `<a data-page="${id}">${label}</a>`)
         .join('')}</nav></div>`
        : `<h2 class="report-heading">${analyticsSections[section][0]}</h2>`;
  const eligible = blocks.filter(({ b }) => b || section === 'social');
  updateLinks(focus);
  const first =
    eligible.find(({ id }) => id === focus) ||
    eligible.find(({ b, channels }) =>
      section === 'social'
        ? channels.length
        : section === 'stores' || b.data.website,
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
    // A KPI opens its matching period. Ordinary tab switches retain prior filters.
    const fromSummary =
      link?.hash === location.hash && link.brandId === block.id;
    if (fromSummary) {
      const old = panel.querySelector(`[data-area="${page}"]`);
      old?.stopAnalytics?.();
      old?.remove();
      if (['acquisition', 'usage', 'features'].includes(page))
        reportMemory.set(panel, {
          days: link.days,
          platform: 'all',
          compare: true,
        });
    }
    panel.hidden = !eligible.includes(block);
    panel.open = block === first;
    if (panel.open && panel !== reports.firstElementChild)
      reports.prepend(panel);
    for (const el of panel.querySelectorAll('[data-area]')) {
      el.hidden = el.dataset.area !== page;
      if (el.hidden || !panel.open) el.stopAnalytics?.();
    }
    const open = () => {
      const existing = panel.querySelector(`[data-area="${page}"]`);
      if (!panel.open) {
        existing?.stopAnalytics?.();
        return;
      }
      if (existing) {
        existing.refreshAnalytics?.();
        return;
      }
      const body = document.createElement('div');
      body.dataset.area = page;
      if (fromSummary) {
        body.initialDays = link.days;
        if (section === 'social') body.initialChannelId = link.channelId;
        if (section === 'stores')
          body.initialStore = { appId: link.appId };
      }
      body.className = section === 'social' ? 'social-report' : 'web-analytics';
      panel.append(body);
      if (section === 'social') socialPanel(body, block);
      else if (section === 'stores') storePanel(body, block.id);
      else if (!block.b.data.website)
        body.innerHTML = `<p>Salva il sito nella scheda del brand per collegare ${
          search ? 'Search Console' : section === 'bing' ? 'Bing Webmaster Tools' : 'Google Analytics 4'
        }.</p>
          <a class="text-link" href="#${esc(
            block.id,
          )}/overview">Gestisci brand →</a>`;
      else if (section === 'ga4') gaPanel(body, block.id);
      else if (section === 'bing') bingPanel(body, block.id);
      else if (search) webAnalytics(body, block.id, page);
      else productPanel(body, block.id, page);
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
    const web = b
      ? `<a href="#${esc(
          id,
        )}/overview" class="text-link">Aggiungi il sito →</a>`
      : '<small>Solo social</small>';
    return `<div class="source-row"><div>${brandLabel(b)}${
      b?.data.website ? `<small>${esc(b.data.website)}</small>` : ''
    }${b ? `<a class="text-link store-link" href="#analytics/overview/${esc(id)}">Crescita →</a> <a class="text-link store-link" href="#analytics/usage/${esc(id)}">Utilizzo →</a> <a class="text-link store-link" href="#analytics/stores/${esc(id)}">Store →</a>` : ''}</div>
      ${social}${
        b?.data.website
          ? `<div data-source="search"></div><div data-source="bing"></div><div data-source="ga4"></div>`
          : `<div class="source-empty">${web}</div>`
      }</div>`;
  };
  el.innerHTML = `<h2>Rendimento per brand</h2>
    <p>Apri Crescita o Utilizzo per vedere i dati del brand. Qui trovi lo stato dei collegamenti.</p>
    <div class="card source-list">
      <div class="source-row source-head"><strong>Brand</strong>
        <strong>Social<small>Attività dei profili</small></strong>
        <strong>Ricerca e SEO<small>Visibilità su Google</small></strong>
        <strong>Bing<small>Ricerca e indice</small></strong>
        <strong>Google Analytics<small>Sito e app</small></strong></div>
      ${blocks.map(row).join('')}
    </div>`;
  const list = el.querySelector('.source-list');
  const queue = [];
  el.querySelectorAll('.source-row:not(.source-head)').forEach((row, i) => {
    const brandId = blocks[i].id;
    for (const box of row.querySelectorAll('[data-source]')) {
      const area = box.dataset.source;
      const ga = area === 'ga4';
      const bing = area === 'bing';
      const pending = reportSkeleton('source', {
        label: bing ? 'Bing' : ga ? 'Google Analytics' : 'Search Console',
      });
      box.innerHTML = pending;
      const load = async () => {
        if (!box.querySelector('[data-skeleton]')) box.innerHTML = pending;
        try {
          const info = ga || bing
            ? await webCall(bing ? 'brandBingStatus' : 'brandAnalyticsStatus', {
                brandId,
                localOnly: true,
              })
            : await webCall('brandSeoGoalsList', { brandId });
          if (!box.isConnected) return;
          const connected = info.state === 'connected';
          const label =
            {
              connected: bing ? 'Bing' : ga ? 'GA4' : 'Search Console',
              select_site: 'Scegli sito',
              select_property: 'Scegli proprietà',
              select_stream: 'Scegli stream',
              website_changed: 'Sito modificato',
              disconnected: 'Da collegare',
              missing_website: 'Sito mancante',
            }[info.state] || 'Da verificare';
          const detail = bing ? (info.siteUrl || 'Bing Webmaster Tools') : !connected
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
          box.innerHTML = link(
            ga ? 'usage' : area,
            brandId,
            label,
            detail,
            !connected,
          );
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
