function webCall(name, data) {
  const send = [
    'brandWebsiteList',
    'brandSearchProperties',
    'brandSearchAnalytics',
    'brandSeoGoalsList',
    'brandSeoGoalReport',
    'brandUrlInspection',
    'brandAnalyticsStatus',
    'brandAnalyticsProperties',
    'brandAnalyticsStreams',
    'brandAnalyticsReport',
    'brandBingStatus',
    'brandBingSites',
    'brandBingReport',
    'brandBingImports',
  ].includes(name)
    ? analyticsRead
    : api;
  return send('/web/' + name, { method: 'POST', body: JSON.stringify(data) });
}
function sourceSetup(site, brandId, source) {
  const message = {
    website_changed: 'Il sito è cambiato. Controlla il collegamento.',
    missing_website: 'Salva il sito nella scheda del brand.',
    select_property: 'Scegli la proprietà da associare al sito.',
    select_stream: 'Scegli lo stream web da associare al sito.',
    select_site: 'Scegli il sito verificato da associare.',
    disconnected: source + ' non è collegato a questo brand.',
  }[site.state];
  return `<p>${esc(message || 'Verifica il collegamento.')}</p>
    <a class="text-link" href="#${esc(brandId)}/overview">Configura ${esc(
      source,
    )} →</a>`;
}
function webScope(site) {
  if (!site.property) return '';
  return site.scope === 'domain'
    ? 'Dominio e sottodomini · ' + site.property.slice(10)
    : 'Prefisso URL · ' + site.property;
}

async function webSettings(el, b, guarded) {
  const brandId = b.id;
  const title = '<h2>Web</h2>';
  const url = new URL(location.href);
  const outcome = url.searchParams.get('web');
  if (outcome) {
    url.searchParams.delete('web');
    history.replaceState(null, '', url);
    const message = {
      cancelled: 'Collegamento annullato.',
      unavailable:
        'Google non ha restituito proprietà accessibili per questo sito. Controlla la verifica del dominio e l’account scelto.',
      expired: 'Autorizzazione scaduta. Riprova.',
      failed:
        'Collegamento non riuscito. Verifica il consenso, l’API Search Console e il client Google.',
      select: 'Accesso confermato. Scegli la proprietà da collegare.',
    }[outcome];
    if (typeof message === 'string') toast(message, outcome !== 'select');
  }
  el.innerHTML = title + reportSkeleton('source', { label: 'Search Console' });
  try {
    const site = await webCall(
      state.canManageTeam ? 'brandSearchProperties' : 'brandWebsiteList',
      { brandId },
    );
    if (!el.isConnected) return;
    if (!site.website && !site.property) {
      el.innerHTML =
        title +
        '<p class="small">Salva il sito web del brand per collegare Google Search Console.</p>';
      return;
    }
    const linked = site.state === 'connected';
    const choose = site.properties?.length;
    el.innerHTML = `<div class="section-top">${title}<span class="badge">Google Search Console</span></div>
      <strong>${esc(site.website || webScope(site))}</strong>
      <p class="small">${
        linked
          ? esc(webScope(site))
          : !site.website
            ? 'Sito rimosso. I report sono sospesi. Puoi scollegare Google o ripristinare il sito.'
            : site.state === 'website_changed'
              ? 'Il sito è cambiato. Collega una proprietà che lo comprenda.'
              : 'Collega la proprietà verificata per misurare la visibilità nella ricerca Google.'
      }</p>
      ${
        choose
          ? `<div class="field"><label for="web-property">Proprietà disponibile per il sito</label>
        <select id="web-property"><option value="">Scegli proprietà…</option>${site.properties
          .map((p) => `<option value="${esc(p)}">${esc(p)}</option>`)
          .join('')}</select>
        <small>Una proprietà dominio include anche i sottodomini. La scelta vale per tutto il brand.</small></div>
        <button id="web-link" class="btn">Associa proprietà</button>`
          : ''
      }
      <div class="web-actions">
      ${
        linked
          ? '<button id="web-open" class="btn secondary">Apri Ricerca e SEO</button>'
          : ''
      }
      ${
        !state.canManageTeam
          ? linked
            ? ''
            : '<span class="small">Chiedi a un amministratore di collegare Google.</span>'
          : (!site.website
              ? ''
              : site.configured
                ? `<button class="text-link" id="web-google">${
                    site.property || choose ? 'Ricollega' : 'Collega'
                  } Google ↗</button>`
                : '<span class="small">Client Google da configurare sul server.</span>') +
            (site.property || choose
              ? '<button class="text-link" id="web-disconnect">Scollega</button>'
              : '')
      }
      </div>`;
    const args = {
      brandId,
      brandVersion: site.brandVersion,
      version: site.version,
    };
    bind(
      'web-open',
      guarded(() => {
        setSelection([brandId]);
        navigate('analytics/search');
      }),
    );
    bind(
      'web-google',
      guarded(async () => {
        location.assign((await webCall('start', args)).url);
      }),
    );
    const apply = async (property) => {
      await webCall('brandSearchConnect', { ...args, property });
      await webSettings(el, b, guarded);
      toast(
        property
          ? 'Search Console collegata.'
          : 'Collegamento rimosso da Brand Folio.',
      );
    };
    bind(
      'web-link',
      guarded(() => {
        const value = $('#web-property').value;
        if (!value) throw Error('Scegli una proprietà.');
        return apply(value);
      }),
    );
    bind(
      'web-disconnect',
      guarded(() => {
        if (
          confirm(
            'Rimuovere il collegamento e il riepilogo salvato da Brand Folio? Il sito e la proprietà Google resteranno invariati.',
          )
        )
          return apply(null);
      }),
    );
  } catch (e) {
    if (el.isConnected)
      el.innerHTML = title + `<p role="alert">${esc(e.message)}</p>`;
  }
}

const webLabels = {
  clicks: 'Clic',
  impressions: 'Impressioni',
  ctr: 'CTR',
  position: 'Posizione media',
};
const webGroups = {
  query: 'Ricerche',
  page: 'Pagine',
  queryPage: 'Ricerca × pagina',
  country: 'Paesi',
  device: 'Dispositivi',
};
const webKeys = {
  query: 'Ricerca',
  page: 'Pagina',
  device: 'Dispositivo',
  country: 'Paese',
};
function webNumber(key, n, delta = false) {
  if (n == null) return '—';
  const unit = key === 'ctr' ? (delta ? ' pp' : '%') : '';
  const value = unit === '%' ? n * 100 : n;
  return (
    (delta && value > 0 ? '+' : '') +
    value.toLocaleString('it-IT', { maximumFractionDigits: 2 }) +
    unit
  );
}
function webValue(row, key) {
  const change = row.delta[key === 'ctr' ? 'ctrPoints' : key];
  const sign = key === 'position' ? -change : change;
  const tone = sign > 0 ? 'up' : sign < 0 ? 'down' : '';
  return `<strong>${webNumber(key, row.current?.[key])}</strong>
    <small class="metric-comparison">da ${webNumber(
      key,
      row.previous?.[key],
    )} <span class="${tone}">(${webNumber(key, change, true)})</span></small>`;
}
const webDate = (d) => (d ? d.split('-').reverse().join('/') : '—');
function webChart(box, data, key, compare) {
  const series = (compare ? ['current', 'previous'] : ['current']).map(
    (side) => ({
      label: rangeLabel(data.dates[side]),
      prior: side === 'previous',
      points: data.trend[side].map((p) => ({
        date: p.date,
        value: p.metrics?.[key],
        // A rate needs its volume. Without impressions there is no rate.
        note:
          key === 'ctr' && p.metrics && p.metrics.ctr == null
            ? '(CTR non disponibile)'
            : '',
        detail:
          key === 'ctr' && p.metrics
            ? `${webNumber('clicks', p.metrics.clicks)} clic · ${webNumber('impressions', p.metrics.impressions)} impressioni`
            : '',
      })),
    }),
  );
  reportChart(box, {
    title: webLabels[key],
    series,
    format: (v) => webNumber(key, v),
    reverse: key === 'position',
    ratio: key === 'ctr',
  });
}
function webOptions(items, selected) {
  return Object.entries(items)
    .map(
      ([v, label]) =>
        `<option value="${esc(v)}" ${selected === v ? 'selected' : ''}>${esc(
          label,
        )}</option>`,
    )
    .join('');
}
const webOperators = {
  contains: 'Contiene',
  notContains: 'Esclude',
  equals: 'Corrisponde a',
  includingRegex: 'Regex inclusa',
  excludingRegex: 'Regex esclusa',
};
function webFilters(site) {
  const match = (
    key,
  ) => `<label>${webKeys[key]} · regola<select name="${key}Op">${webOptions(webOperators)}</select></label>
    <label>${webKeys[key]} · testo<input name="${key}" maxlength="4096"></label>`;
  return `<form class="seo-controls">
    ${reportPeriod({ leading: `<strong>${esc(site.property?.replace(/^sc-domain:/, '') || site.website)}</strong>` })}
    <div data-advanced hidden class="web-filters advanced-grid">
      <label>Paese · 3 lettere<input name="country" pattern="[a-zA-Z]{3}" maxlength="3" placeholder="Es. ITA"></label>
      <label>Dispositivo<select name="device">${webOptions({ '': 'Tutti', MOBILE: 'Mobile', DESKTOP: 'Computer', TABLET: 'Tablet' })}</select></label>
      ${match('query')}${match('page')}
      <div class="web-actions"><button class="btn" type="submit">Applica filtri</button><button class="text-link" type="button" data-reset-advanced>Azzera filtri</button></div>
    </div>
    <div data-summary aria-live="polite"></div>
    <section class="web-detail">
      <div class="report-tools"><div role="group" class="period-pills" aria-label="Analizza per">
      ${Object.entries(webGroups)
        .map(
          ([k, label]) =>
            `<button type="button" data-breakdown="${k}">${label}</button>`,
        )
        .join('')}</div>
      <input type="hidden" name="group" value="query">
      <label class="inline-sort">Ordina per <select name="sort">${webOptions({ ...webLabels, clickLoss: 'Clic persi' })}</select></label></div>
      <div class="quick-search"><input type="search" aria-label="Cerca tra le righe" maxlength="4096" data-search-text><button type="submit" class="btn secondary">Cerca</button><button class="text-link" type="button" data-clear-search>Azzera filtri</button></div>
      <div data-results></div>
    </section>
  </form>`;
}

function webTable(d) {
  const { truncated, rowLimitPerPeriod } = d.coverage;
  const warning =
    truncated.current || truncated.previous
      ? `<p class="note warning">Elenco limitato alle prime ${rowLimitPerPeriod} righe per periodo. Restringi i filtri.</p>`
      : '';
  if (!d.rows.length)
    return warning + '<p>Nessun dettaglio disponibile per questi filtri.</p>';
  const keys = Object.keys(d.rows[0].keys);
  const cell = (key, value, i) =>
    ['query', 'page'].includes(key)
      ? `<button type="button" class="text-link" data-key="${key}" data-row="${i}" title="${
          key === 'query' ? 'Vedi le pagine' : 'Vedi le ricerche'
        }">${esc(value)}</button>`
      : esc(value);
  return `${warning}<div class="section-top"><h3>${webGroups[d.group]} ${reportInfo('Dettaglio delle ricerche', '<span>Seleziona una ricerca per vedere le pagine corrispondenti o una pagina per vedere le ricerche.</span><span>Google omette le ricerche anonime e mostra le righe principali. Una ricerca può comparire per più pagine. La somma può differire dai totali.</span>')} · ${
    d.offset + 1
  }–${d.offset + d.rows.length} di ${d.rowCount}</h3>
    <button type="button" class="text-link" data-csv>CSV di questa pagina ↓</button></div>
    <div class="web-scroll" tabindex="0"><table><thead><tr>${keys
      .map((k) => `<th>${webKeys[k]}</th>`)
      .join('')}
    ${Object.values(webLabels)
      .map((label) => `<th>${label}</th>`)
      .join('')}</tr></thead><tbody>
    ${d.rows
      .map(
        (r, i) => `<tr>${keys
          .map((k) => `<td class="web-key">${cell(k, r.keys[k], i)}</td>`)
          .join('')}
      ${Object.keys(webLabels)
        .map((k) => `<td>${webValue(r, k)}</td>`)
        .join('')}</tr>`,
      )
      .join('')}
    </tbody></table></div>
    <div class="web-actions">
    ${
      d.previousCursor
        ? '<button type="button" class="btn secondary" data-back>← Precedenti</button>'
        : ''
    }
    ${
      d.nextCursor
        ? '<button type="button" class="btn secondary" data-next>Successive →</button>'
        : ''
    }</div>`;
}
async function webAnalytics(el, brandId, page = 'search') {
  const find = (s) => search.querySelector(s);
  el.innerHTML = reportSkeleton(page, { controls: true });
  let site;
  try {
    site = await webCall('brandWebsiteList', { brandId });
  } catch (e) {
    return showError(el, e, () => webAnalytics(el, brandId, page));
  }
  if (!el.isConnected) return;
  if (site.state !== 'connected') {
    el.innerHTML = sourceSetup(site, brandId, 'Search Console');
    return;
  }
  const source = `<div class="section-top"><strong>${esc(webScope(site))}</strong>
    <a class="text-link" href="#${esc(brandId)}/overview">Gestisci →</a></div>`;
  el.innerHTML = page === 'search' ? '' : source;
  const search = document.createElement('div');
  el.append(search);
  if (page === 'index') return indexPanel(search, brandId, site);
  if (page === 'goals') return seoGoals(search, brandId);
  const insights = el.parentElement;
  search.innerHTML = webFilters(site);
  const form = find('form'),
    summary = find('[data-summary]'),
    results = find('[data-results]');
  let selected = 'clicks',
    serial = 0,
    compare = true,
    currentReport,
    detailInput;
  const scope = { brandId, version: site.version };
  const quick = find('[data-search-text]'),
    advanced = find('[data-advanced]');
  const quickField = () =>
    form.elements.group.value === 'page' ? 'page' : 'query';
  const resetAdvanced = () => {
    for (const input of advanced.querySelectorAll('input,select'))
      input.value = input.tagName === 'SELECT' ? input.options[0].value : '';
    quick.value = '';
  };
  const controls = bindPeriod(form, {
    advanced,
    onCompare: (checked) => {
      compare = checked;
      form.classList.toggle('without-comparison', !checked);
      if (currentReport) {
        controls.display(currentReport.dates);
        webChart(find('[data-chart]'), currentReport, selected, compare);
      }
    },
    onPeriod: (days) => {
      form.elements.startDate.value = form.elements.endDate.value = '';
      submit(days);
    },
  });
  function setGroup(group) {
    form.elements.group.value = group;
    for (const btn of form.querySelectorAll('[data-breakdown]'))
      btn.setAttribute('aria-pressed', String(btn.dataset.breakdown === group));
    quick.parentElement.hidden = !['query', 'page', 'queryPage'].includes(
      group,
    );
    quick.placeholder =
      group === 'page' ? 'Cerca una pagina…' : 'Cerca una parola o una frase…';
  }
  for (const btn of form.querySelectorAll('[data-breakdown]'))
    btn.onclick = () => {
      if (form.elements.group.value === btn.dataset.breakdown) return;
      setGroup(btn.dataset.breakdown);
      quick.value = '';
      loadDetails();
    };
  form.elements.sort.onchange = () => loadDetails();
  find('[data-reset-advanced]').onclick = find('[data-clear-search]').onclick =
    () => {
      resetAdvanced();
      form.requestSubmit();
    };
  form.addEventListener(
    'invalid',
    (e) => {
      if (advanced.contains(e.target) && advanced.hidden)
        find('[data-more]').click();
    },
    true,
  );
  form.onsubmit = (e) => {
    e.preventDefault();
    if (quick.value.trim()) {
      const field = quickField();
      form.elements[field].value = quick.value.trim();
      form.elements[field + 'Op'].value = 'contains';
      quick.value = '';
    }
    if (!find('[data-dates]').hidden) controls.active(0);
    submit();
  };
  function submit(days) {
    const params = days ? { days } : {};
    const values = Object.fromEntries(new FormData(form));
    for (const k of [
      'startDate',
      'endDate',
      'group',
      'sort',
      'country',
      'device',
    ])
      if (values[k]) params[k] = values[k];
    for (const k of ['query', 'page'])
      if (values[k])
        params[k] = { operator: values[k + 'Op'], expression: values[k] };
    run(params);
  }
  form.onreset = () => {
    controls.active(28);
    compare = true;
    form.classList.remove('without-comparison');
    run({});
  };
  function loadingRows() {
    const group = form.elements.group.value;
    results.innerHTML = reportSkeleton('searchRows', {
      label: webGroups[group].toLowerCase(),
      count: group === 'queryPage' ? 6 : 5,
    });
  }
  async function loadDetails(cursor) {
    // Let an in-flight full request establish the dates before changing the breakdown.
    if (!currentReport) {
      if (results.querySelector('[data-skeleton]')) loadingRows();
      return;
    }
    const n = ++serial;
    const params = cursor
      ? { cursor }
      : {
          ...detailInput,
          group: form.elements.group.value,
          sort: form.elements.sort.value,
        };
    // Avoid a scroll jump when replacing a tall table with a shorter skeleton.
    results.style.minHeight = results.getBoundingClientRect().height + 'px';
    loadingRows();
    let d;
    try {
      d = await webCall('brandSearchAnalytics', { ...scope, ...params });
      if (n !== serial || !search.isConnected) return;
      if (d.reportId !== currentReport.reportId)
        throw Error('Il dettaglio non corrisponde al riepilogo.');
    } catch (e) {
      if (n !== serial || !search.isConnected) return;
      results.style.minHeight = '';
      return showError(results, e, () =>
        loadDetails(e.status === 409 ? undefined : cursor),
      );
    }
    renderRows(d);
  }
  async function run(params) {
    const n = ++serial;
    controls.close();
    currentReport = null;
    setGroup(params.group || 'query');
    summary.innerHTML = reportSkeleton('search');
    results.style.minHeight = '';
    if (params.saved) results.replaceChildren();
    else loadingRows();
    let d;
    try {
      d = await webCall('brandSearchAnalytics', { ...scope, ...params });
    } catch (e) {
      if (n !== serial || !search.isConnected) return;
      results.replaceChildren();
      showError(summary, e, () => run(params));
      if (!params.saved) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'text-link';
        button.textContent = 'Prova ad aprire l’ultimo riepilogo salvato';
        button.onclick = () => run({ saved: true });
        summary.append(button);
      }
      return;
    }
    if (n !== serial || !search.isConnected) return;
    currentReport = d;
    renderSummary(d);
    if (d.saved) return;
    // Keep applied filters independent of edits still in the form.
    detailInput = {
      ...params,
      days: undefined,
      ...d.dates.current,
      reportId: d.reportId,
    };
    if (
      form.elements.group.value !== d.group ||
      form.elements.sort.value !== d.sort
    )
      return loadDetails();
    renderRows(d);
  }
  function renderSummary(d) {
    find('.web-detail').hidden = !!d.saved;
    insights.dataset.startDate = d.dates.current.startDate;
    insights.dataset.endDate = d.dates.current.endDate;
    const matchDates = insights.querySelector('[data-match-dates]');
    if (matchDates) matchDates.hidden = false;
    const { coverage: c } = d;
    const missing = c.missingDays.current + c.missingDays.previous;
    const warnings = [
      c.partial
        ? 'Periodo non interamente consolidato. Sono inclusi solo dati definitivi.'
        : '',
      missing
        ? 'Alcuni giorni sono privi di dati. Il trattino indica un dato non disponibile.'
        : '',
    ].filter(Boolean);
    const description = d.filters
      .map(
        (f) =>
          `${webKeys[f.dimension]} · ${webOperators[
            f.operator
          ].toLowerCase()} “${esc(f.expression)}”`,
      )
      .join(' · ');
    controls.display(d.dates);
    const explanations = {
      clicks: 'Clic sui risultati di ricerca che portano al sito.',
      impressions: 'Quante volte il sito è apparso nei risultati di ricerca.',
      ctr: 'Percentuale di impressioni che hanno generato un clic. La variazione è in punti percentuali.',
      position:
        'Posizione media del risultato più in alto. Un numero più basso indica una posizione migliore.',
    };
    summary.innerHTML = `${d.saved ? '<b>Riepilogo salvato · senza filtri</b>' : ''}
      ${description ? `<div class="web-meta">${description}</div>` : ''}
      ${
        warnings.length
          ? `<p class="note warning">${warnings.join(' ')}</p>`
          : ''
      }
      <div class="metric-grid product-kpis">${Object.entries(webLabels)
        .map(([k, label]) =>
          metricCard({
            label,
            description: explanations[k],
            button: `data-measure="${k}"`,
            value: d.totals.current?.[k],
            before: d.totals.previous?.[k],
            dates: d.dates,
            kind: k,
          }),
        )
        .join('')}</div>
      <div data-chart></div>
      <details class="report-info"><summary>Fonte e copertura</summary>${source}
      <p>Ultimo dato consolidato ${webDate(d.lastFinalDate)} · Ora del Pacifico · Aggiornato ${new Date(d.fetchedAt).toLocaleString('it-IT')}</p>
      <p>Totali per ${d.totalAggregation === 'byPage' ? 'pagina' : 'proprietà'}</p></details>
      ${
        d.saved
          ? '<button type="button" class="text-link" data-live>Ricarica da Google</button>'
          : ''
      }`;
    const plot = () => {
      for (const btn of el.querySelectorAll('[data-measure]')) {
        btn.setAttribute(
          'aria-pressed',
          String(btn.dataset.measure === selected),
        );
        btn.onclick = () => {
          selected = btn.dataset.measure;
          plot();
        };
      }
      webChart(find('[data-chart]'), d, selected, compare);
    };
    plot();
    if (d.saved) find('[data-live]').onclick = () => form.reset();
  }
  function renderRows(d) {
    results.style.minHeight = '';
    results.innerHTML = webTable(d);
    for (const btn of results.querySelectorAll('[data-key]'))
      btn.onclick = () => {
        const k = btn.dataset.key;
        form.elements[k].value = d.rows[Number(btn.dataset.row)].keys[k];
        form.elements[k + 'Op'].value = 'equals';
        if (!form.reportValidity()) return;
        quick.value = '';
        form.elements.group.value = k === 'query' ? 'page' : 'query';
        form.requestSubmit();
      };
    if (d.nextCursor)
      find('[data-next]').onclick = () => loadDetails(d.nextCursor);
    if (d.previousCursor)
      find('[data-back]').onclick = () => loadDetails(d.previousCursor);
    const download = find('[data-csv]');
    if (download)
      download.onclick = () => {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(
          new Blob(['\ufeff', csvPage(d, d.rows)], {
            type: 'text/csv;charset=utf-8',
          }),
        );
        link.download = `google-${d.group}-${d.dates.current.endDate}-${
          d.offset + 1
        }.csv`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      };
  }
  if (el.initialDays) controls.active(el.initialDays);
  await run(el.initialDays ? { days: el.initialDays } : {});
}
