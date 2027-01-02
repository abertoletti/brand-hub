const gaPlatforms = {
  all: 'Tutte',
  web: 'Web',
  ios: 'iOS',
  android: 'Android',
};
const gaMeasures = {
  activeUsers: 'Utenti attivi',
  totalUsers: 'Utenti distinti',
  eventCount: 'Eventi',
  activeShare: 'Quota sugli attivi',
  newUsers: 'Nuovi utenti',
  sessions: 'Sessioni',
  engagedSessions: 'Sessioni con interazione',
};
const featureNames = {
  station_opened: 'Apertura scheda distributore',
  filters_applied: 'Applicazione filtri',
  route_plan_completed: 'Calcolo percorso',
  route_plan_failed: 'Errore nel calcolo del percorso',
  review_prompt_requested: 'Richiesta recensione',
  review_store_opened: 'Apertura pagina recensioni',
  first_visit: 'Prima visita',
  first_open: 'Primo avvio',
  session_start: 'Inizio sessione',
  user_engagement: 'Interazione automatica',
  page_view: 'Pagina vista',
  screen_view: 'Schermata vista',
  app_update: 'Aggiornamento app',
  app_remove: 'Rimozione app',
  os_update: 'Aggiornamento sistema',
};
const reportMemory = new WeakMap();
// The open event belongs to one brand panel and survives a filter change.
const eventMemory = new WeakMap();
function featureLabel(key) {
  return Object.hasOwn(featureNames, key)
    ? featureNames[key]
    : key === '(not set)'
      ? 'Senza nome'
      : key?.replaceAll('_', ' ') || '—';
}
const gaNumber = (n) => webNumber('count', n);
const gaTime = (iso) =>
  new Date(iso).toLocaleString('it-IT', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
function gaRow(label, row, keys, dates, title, raw = '') {
  const values = keys.map((k) => {
    const kind = k === 'activeShare' ? 'ctr' : 'count',
      n = row.current?.[k],
      b = row.previous?.[k];
    const tone =
      n == null || b == null ? '' : n > b ? 'up' : n < b ? 'down' : '';
    const diff = dates.previous
      ? `<small class="${tone}">${compactChange(n, b, kind)}</small>`
      : '';
    return `<strong>${webNumber(kind, n)}</strong>${diff}`;
  });
  const comparison = dates.previous
    ? `<span>Prima · ${rangeLabel(dates.previous)}</span>${keys
        .map((k) => {
          const rate = k === 'activeShare',
            n = row.current?.[k],
            b = row.previous?.[k];
          return `<span>${gaMeasures[k]} <b>${webNumber(rate ? 'ctr' : 'count', b)}</b></span><span class="change-line">Variazione ${deltaLabel(n, b, rate)}</span>`;
        })
        .join('')}`
    : '';
  const info =
    raw || comparison
      ? reportInfo(title, (raw ? `<span>${esc(raw)}</span>` : '') + comparison)
      : '';
  return [`<span class="table-name">${label}${info}</span>`, ...values];
}
function reportNotes(d) {
  const parts = d.minutes
    ? [d.coverage]
    : [d.coverage.current, d.coverage.previous].filter(Boolean);
  const checks = {
    thresholding: 'Soglie di privacy applicate',
    sampled: 'Dati campionati',
    truncated: 'Risultati limitati alle prime 5.000 righe',
    restrictions: 'Accesso limitato',
    otherRow: 'Righe raggruppate da Google',
    webExcluded:
      'Sito escluso dal tempo reale. Verifica le autorizzazioni del flusso web.',
  };
  const warnings = Object.entries(checks)
    .filter(([k]) => parts.some((p) => p[k]))
    .map(([, label]) => label);
  if (d.coverage.failed?.length)
    warnings.push(
      'Dettagli temporaneamente non disponibili · ' +
        d.coverage.failed
          .map(
            (k) =>
              ({
                platform: 'piattaforme',
                eventName: 'eventi',
                country: 'paesi',
                minutesAgo: 'minuti',
              })[k],
          )
          .join(', '),
    );
  if (d.unavailableStreamIds?.length)
    warnings.push(
      'Alcune app non sono più disponibili. Verifica le piattaforme del brand.',
    );
  if (parts.some((p) => p.emptyReasons?.length))
    warnings.push('Google segnala un intervallo privo di dati.');
  for (const [which, period] of [
    ['Periodo', d.coverage.current],
    ['Precedente', d.coverage.previous],
  ]) {
    if (period?.reportedDays < period?.requestedDays)
      warnings.push(
        which +
          ' · ' +
          period.reportedDays +
          '/' +
          period.requestedDays +
          ' giorni con dati',
      );
  }
  if (d.coverage.current?.windowsUnavailable)
    warnings.push('Attivi a 1, 7 e 28 giorni non disponibili.');
  if (d.coverage.recentDataMayChange) warnings.push('Dati recenti provvisori.');
  const fresh = d.minutes
    ? `<div class="live-status"><span>Aggiornato ${new Date(d.fetchedAt).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}</span>${reportInfo('Tempo reale', '<span>Attività negli ultimi minuti, inclusi gli utenti già usciti. Aggiornamento ogni minuto mentre la scheda è visibile.</span><span>Primi 10 eventi e paesi. Per il sito viene considerato tutto il flusso autorizzato.</span>')}<button type="button" class="text-link" data-refresh>Aggiorna</button></div>`
    : '';
  return `${fresh}${warnings.length ? `<div class="data-note" role="status">${warnings.join(' · ')}</div>` : ''}`;
}
function reportSource(d) {
  return `<p>${d.dates ? rangeLabel(d.dates.current) + (d.dates.previous ? ' · confronto ' + rangeLabel(d.dates.previous) : '') + ' · ' : ''}${esc(d.timeZone)} · Aggiornato ${gaTime(d.fetchedAt)}</p>`;
}
function productTable(columns, rows) {
  if (!rows.length)
    return '<p class="small">Nessun dato per questi filtri. Un valore assente è indicato da —.</p>';
  return `<div class="web-scroll" tabindex="0"><table class="product-table"><thead><tr>${columns.map((x) => `<th scope="col">${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((v, i) => (i ? `<td data-label="${esc(columns[i])}">${v}</td>` : `<th class="web-key" scope="row">${v}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function productTrend(box, d, measure, mode, segment) {
  const sets = [];
  const add = (side, rows, label, prior = false) => {
    const values = new Map(rows.map((r) => [r.keys.date, r.values[measure]]));
    sets.push({
      label,
      prior,
      points: chartDates(d.dates[side]).map((date) => ({
        date,
        value: values.get(date),
      })),
    });
  };
  if (mode === 'platforms') {
    for (const p of new Set(d.selectedStreams.map((s) => s.platform)))
      add(
        'current',
        d.breakdown.filter((r) => r.keys.platform === p),
        gaPlatforms[p],
      );
  } else {
    for (const side of ['current', 'previous']) {
      if (!d.dates[side]) continue;
      const rows = d.trend[side].filter(
        (r) => !segment || r.keys.newVsReturning === segment,
      );
      add(side, rows, rangeLabel(d.dates[side]), side === 'previous');
    }
  }
  reportChart(box, {
    tools: segment
      ? reportInfo(
          'Utenti di ritorno',
          '<span>Google rileva una sessione successiva alla prima. La stessa persona può essere nuova e tornare nel periodo. Questo grafico misura gli utenti di ritorno, indipendentemente dalla data di acquisizione.</span>',
        )
      : new Set(d.selectedStreams.map((s) => s.platform)).size > 1
        ? '<div class="chart-mode" role="group" aria-label="Visualizzazione giornaliera"><button type="button" data-mode-chart="platforms">Per piattaforma</button><button type="button" data-mode-chart="total">Totale</button></div>'
        : '',
    title: (segment ? 'Di ritorno · ' : '') + gaMeasures[measure],
    series: sets,
  });
}
// Google omits rows without data. Name the platform where they are missing and
// never show the gap as a zero.
function eventCoverage(d, eventName) {
  const name = esc(featureLabel(eventName));
  const platforms = [...new Set(d.selectedStreams.map((s) => s.platform))];
  const list = (keys) => keys.map((p) => gaPlatforms[p]).join(', ');
  const note = (text) => `<div class="data-note" role="status">${text}</div>`;
  if (d.totals.current?.eventCount == null)
    return note(
      `Nessuna misurazione di «${name}» su ${list(platforms)} nel periodo ${rangeLabel(d.dates.current)} con questi filtri. GA4 non ha restituito dati: l’evento può non essere previsto in questa versione, non essere stato usato o essere nascosto dalle soglie di privacy. Non equivale a zero.`,
    );
  const missing = platforms.filter(
    (p) =>
      d.rows.find((r) => r.keys.platform === p)?.current?.eventCount == null,
  );
  return missing.length
    ? note(`Nessuna misurazione dell’evento su ${list(missing)} nel periodo.`)
    : '';
}
function activityView(box, d, feature) {
  const windows = d.activeWindows;
  const measures = d.filters.eventName
    ? ['activeUsers', 'totalUsers', 'eventCount']
    : ['activeUsers', 'sessions', 'newUsers', 'eventCount'];
  const platforms = new Set(d.selectedStreams.map((s) => s.platform));
  let metric = measures[0],
    mode = platforms.size > 1 ? 'platforms' : 'total';
  const definitions = {
    activeUsers:
      'Utenti distinti attivi nel periodo secondo GA4. Una persona può usare più piattaforme e viene conteggiata una sola volta nel totale se Google la riconosce.',
    totalUsers: 'Utenti distinti che hanno generato l’evento nel periodo.',
    sessions: 'Sessioni iniziate sul sito o nelle app selezionate.',
    newUsers:
      'Utenti con una prima visita al sito o un primo avvio dell’app nel periodo.',
    eventCount:
      'Numero di volte in cui è stato registrato un evento, incluse le ripetizioni.',
  };
  const periods = windows
    ? `<span class="active-windows">Attivi al ${webDate(windows.endDate)}${[1, 7, 28].map((n) => `<span>${n === 1 ? 'Nel giorno' : 'Ultimi ' + n + ' giorni'} <b>${gaNumber(windows['active' + n + 'DayUsers'])}</b></span>`).join('')}</span>`
    : '';
  box.innerHTML = `<div class="metric-grid product-kpis">${measures
    .map((k) =>
      metricCard({
        label: gaMeasures[k],
        description: definitions[k],
        button: `data-stat="${k}"`,
        value: d.totals.current?.[k],
        before: d.totals.previous?.[k],
        dates: d.dates,
        extra: k === 'activeUsers' ? periods : '',
      }),
    )
    .join('')}${
    feature?.current?.activeShare != null
      ? metricCard({
          label: gaMeasures.activeShare,
          description:
            'Utenti attivi che hanno generato l’evento / utenti attivi nel periodo filtrato.',
          value: feature.current.activeShare,
          before: feature.previous?.activeShare,
          dates: d.dates,
          kind: 'ctr',
        })
      : ''
  }</div>
  <div data-series></div>
  <details class="report-breakdown"><summary>Dati per piattaforma</summary>
 ${productTable(
   ['Piattaforma', ...measures.map((k) => gaMeasures[k])],
   [...platforms].map((p) => {
     const row = d.rows.find((r) => r.keys.platform === p) || {};
     return gaRow(gaPlatforms[p], row, measures, d.dates, gaPlatforms[p]);
   }),
 )}</details>`;
  const plot = () => {
    productTrend(box.querySelector('[data-series]'), d, metric, mode);
    for (const button of box.querySelectorAll(
      '[data-stat],[data-mode-chart]',
    )) {
      const stat = button.dataset.stat;
      button.setAttribute(
        'aria-pressed',
        String(stat ? stat === metric : button.dataset.modeChart === mode),
      );
      button.onclick = () => {
        if (stat) metric = stat;
        else mode = button.dataset.modeChart;
        plot();
        if (!stat)
          box
            .querySelector('[data-mode-chart="' + mode + '"]')
            ?.focus({ preventScroll: true });
      };
    }
  };
  plot();
}
function eventView(box, d, drill, rerank) {
  box.innerHTML = `<div class="report-tools event-sort"><div class="period-pills" role="group" aria-label="Tipo di evento">
 <button data-kind="actions" aria-pressed="true">Azioni</button><button data-kind="all" aria-pressed="false">Tutti gli eventi</button></div>
 ${reportInfo('Utilizzo delle funzionalità', `<span>Le azioni escludono gli eventi automatici noti. Seleziona un evento per aprire il dettaglio giornaliero.</span><span>Gli utenti distinti includono anche chi non rientra tra gli attivi.</span><span>Quota sugli attivi = utenti attivi che hanno generato l’evento / ${gaNumber(d.totals.current?.activeUsers)} attivi nel periodo filtrato.</span><span>Adozione non definita.</span>`)}
 <label class="inline-sort">Ordina per <select><option value="totalUsers">Utenti distinti</option><option value="eventCount">Utilizzi</option></select></label></div>
 <div data-ranking></div>
 <div data-drill></div>`;
  const all = d.filters.eventKind === 'all';
  const select = box.querySelector('select'),
    ranking = box.querySelector('[data-ranking]');
  function list() {
    const rows = d.rows;
    ranking.innerHTML = productTable(
      ['Evento', 'Utenti distinti', 'Utilizzi', 'Quota sugli attivi'],
      rows.map((r, i) => {
        const name = r.keys.eventName;
        return gaRow(
          `<button type="button" class="text-link" data-event="${i}" data-name="${esc(name)}">${esc(featureLabel(name))}</button>`,
          r,
          ['totalUsers', 'eventCount', 'activeShare'],
          d.dates,
          featureLabel(name),
          name,
        );
      }),
    );
    if (!rows.length && !all)
      ranking.textContent =
        'Nessuna azione in questa pagina. Prova “Tutti gli eventi”.';
    for (const b of ranking.querySelectorAll('[data-event]'))
      b.onclick = () =>
        drill(
          rows[+b.dataset.event].keys.eventName,
          box.querySelector('[data-drill]'),
        );
  }
  select.value = d.filters.rankBy || 'totalUsers';
  select.onchange = () => rerank({ rankBy: select.value });
  for (const b of box.querySelectorAll('[data-kind]')) {
    const checked = (b.dataset.kind === 'all') === all;
    b.setAttribute('aria-pressed', String(checked));
    b.onclick = () => {
      if (!checked) rerank({ eventKind: b.dataset.kind });
    };
  }
  list();
}
function reportBreakdown(box, d) {
  const audience = d.group === 'audience',
    starts = d.group === 'starts',
    versions = d.group === 'versions';
  const keys =
    starts || versions
      ? ['totalUsers', 'eventCount']
      : audience
        ? ['activeUsers', 'sessions', 'engagedSessions']
        : ['sessions', 'newUsers', 'engagedSessions'];
  const label = ({ keys: k }) =>
    audience
      ? { new: 'Nuovi', returning: 'Di ritorno' }[k.newVsReturning] ||
        'Non attribuiti'
      : starts
        ? gaPlatforms[k.platform] + ' · ' + featureLabel(k.eventName)
        : versions
          ? gaPlatforms[k.platform] + ' · ' + k.appVersion + ' · ' + k.streamId
          : k.sessionDefaultChannelGroup + ' · ' + k.sessionSourceMedium;
  box.innerHTML =
    (audience ? '<div data-series></div>' : '') +
    productTable(
      [
        audience
          ? 'Pubblico'
          : starts
            ? 'Primo accesso'
            : versions
              ? 'Piattaforma · versione · flusso'
              : 'Canale · sorgente / mezzo',
        ...keys.map((k) => gaMeasures[k]),
      ],
      d.rows.map((r) => gaRow(esc(label(r)), r, keys, d.dates, label(r))),
    );
  if (audience)
    productTrend(
      box.querySelector('[data-series]'),
      d,
      'activeUsers',
      'total',
      'returning',
    );
}
function liveView(box, d) {
  const table = (title, rows, key, label = (x) => x) =>
    !rows.length
      ? ''
      : productTable(
          [title, 'Attivi', 'Eventi'],
          rows.map((r) => [
            esc(label(r.keys[key])),
            gaNumber(r.values.activeUsers),
            gaNumber(r.values.eventCount),
          ]),
        );
  if (
    !d.platforms.length &&
    !d.events.length &&
    !d.countries.length &&
    !d.trend.length &&
    !d.totals
  ) {
    box.innerHTML =
      '<p class="small">Nessun dato disponibile nella finestra selezionata.</p>';
    return;
  }
  box.innerHTML = `<div class="metric-grid product-kpis"><div class="metric-item">Utenti attivi<strong>${gaNumber(d.totals?.activeUsers)}</strong></div><div class="metric-item">Eventi<strong>${gaNumber(d.totals?.eventCount)}</strong></div></div>
 <div data-series></div>${table('Piattaforma', d.platforms, 'platform', (x) => gaPlatforms[x] || x)}
 <div class="live-columns"><div>${
   !d.events.length
     ? ''
     : productTable(
         ['Azione', 'Eventi'],
         d.events
           .slice(0, 10)
           .map((r) => [
             esc(featureLabel(r.keys.eventName)),
             gaNumber(r.values.eventCount),
           ]),
       )
 }</div><div>${table('Paese', d.countries.slice(0, 10), 'country')}</div></div>
`;
  const points = Array.from({ length: d.minutes }, (_, i) => {
    const n = d.minutes - 1 - i;
    return {
      date: n ? n + ' min fa' : 'Ora',
      value: d.trend.find((r) => +r.keys.minutesAgo === n)?.values.activeUsers,
    };
  });
  if (d.trend.length)
    reportChart(box.querySelector('[data-series]'), {
      title: 'Attivi per minuto',
      series: [{ label: 'Attivi', points }],
      minute: true,
    });
}

async function productPanel(el, brandId, page) {
  const live = page === 'realtime',
    parent = el.parentElement;
  const status = () => productPanel(el, brandId, page);
  el.innerHTML = reportSkeleton(page, { controls: true });
  let site;
  try {
    site = await webCall('brandAnalyticsStatus', { brandId });
  } catch (e) {
    return showError(el, e, status);
  }
  if (!el.isConnected) return;
  if (site.state !== 'connected') {
    el.innerHTML = sourceSetup(site, brandId, 'Google Analytics 4');
    return;
  }
  const apps = site.appStreams || [],
    streams = [
      { platform: 'web', streamId: site.streamId, streamName: site.host },
      ...apps,
    ];
  const supported = streams.filter(
    (s) => !live || site.realtimeWeb || s.platform !== 'web',
  );
  const manage = `<a class="text-link" href="#${esc(brandId)}/overview">Gestisci piattaforme →</a>`;
  if (!supported.length) {
    el.innerHTML =
      '<p>Per il tempo reale collega le app o abilita il flusso web dedicato al brand.</p>' +
      manage;
    return;
  }
  const platforms = [...new Set(supported.map((s) => s.platform))];
  const choices = platforms.length > 1 ? ['all', ...platforms] : platforms;
  let saved = reportMemory.get(parent) || {
    days: 28,
    compare: true,
    platform: 'all',
  };
  let current = { ...saved },
    minutes = 5,
    serial = 0,
    detailId = 0,
    timer;
  let group = page;
  const ranking = { eventKind: 'actions', rankBy: 'totalUsers' };
  const find = (sel) => el.querySelector(sel);
  const platformButtons = choices
    .map(
      (k) =>
        `<button type="button" data-platform="${k}">${gaPlatforms[k]}</button>`,
    )
    .join('');
  const selector = `<div class="platform-switch" role="group" aria-label="Piattaforma">${platformButtons}</div>`;
  el.innerHTML = `<form class="product-controls">
    ${live ? `<div class="report-bar">${selector}<div class="period-pills" role="group" aria-label="Finestra"><button type="button" data-min="5">5 minuti</button><button type="button" data-min="30">30 minuti</button></div>${reportFilterButton()}</div>` : reportPeriod({ days: current.days, leading: selector })}
    ${site.environment === 'test' ? '<b class="data-note">Ambiente di test</b>' : ''}
    ${!apps.length ? `<div class="data-note">Solo sito. ${manage}</div>` : ''}
 <div data-advanced class="web-filters advanced-grid" hidden>
 <label>Paese · 2 lettere<input name="countryId" pattern="[A-Za-z]{2}" maxlength="2" placeholder="Es. IT"></label>
 <label>Dispositivo<select name="device">${webOptions({ '': 'Tutti', mobile: 'Mobile', desktop: 'Computer', tablet: 'Tablet' })}</select></label>
 <label>Flusso<select name="streamId">${webOptions({ '': 'Tutti i flussi', ...Object.fromEntries(supported.map((s) => [s.streamId, gaPlatforms[s.platform] + ' · ' + s.streamName + ' · ' + s.streamId])) })}</select></label>
 ${apps.length ? '<label>Versione app<input name="appVersion" maxlength="100" placeholder="Es. 1.2.0"></label>' : ''}
 <div class="web-actions"><button class="btn" type="submit">Applica filtri</button><button type="button" class="text-link" data-reset>Azzera filtri</button></div></div></form>
 <div data-applied class="web-meta"></div>
 <div data-output aria-live="polite"></div>
 <details class="report-info"><summary>Fonte e copertura</summary><div data-updated></div>${manage}<p>Google Analytics 4 · ${esc(site.propertyName)}. I dati dipendono dal consenso e dalla versione installata. Il browser su telefono rientra in Web. — indica un dato non disponibile.</p>
 ${supported.map((s) => `<p>${gaPlatforms[s.platform]} · ${esc(s.appId || site.host)} · ${esc(s.streamId)}</p>`).join('')}</details>`;
  const form = find('form'),
    result = find('[data-output]'),
    advanced = find('[data-advanced]');
  const filters = ['countryId', 'streamId', 'appVersion', 'device'];
  const onShow = () =>
    !el.hidden &&
    el.isConnected &&
    parent.open &&
    !parent.hidden &&
    !parent.parentElement.hidden &&
    !document.hidden;
  const controls = bindPeriod(form, {
    advanced,
    onCompare: (compare) => change({ ...current, compare }),
    onPeriod: (days) =>
      change({ ...current, days, startDate: undefined, endDate: undefined }),
  });
  function sync() {
    const platform = choices.includes(current.platform)
      ? current.platform
      : choices[0];
    current.platform = platform;
    if (
      current.streamId &&
      !supported.some(
        (s) =>
          s.streamId === current.streamId &&
          (platform === 'all' || platform === s.platform),
      )
    )
      delete current.streamId;
    if (platform === 'web') delete current.appVersion;
    if (form.elements.appVersion)
      form.elements.appVersion.disabled = platform === 'web';
    for (const option of form.elements.streamId.options)
      option.disabled =
        !!option.value &&
        platform !== 'all' &&
        !supported.some(
          (s) => s.streamId === option.value && s.platform === platform,
        );
    for (const k of filters)
      if (form.elements[k]) form.elements[k].value = current[k] || '';
    for (const b of el.querySelectorAll('[data-platform]'))
      b.setAttribute('aria-pressed', String(platform === b.dataset.platform));
    for (const b of el.querySelectorAll('[data-min]'))
      b.setAttribute('aria-pressed', String(minutes === +b.dataset.min));
    if (!live) {
      controls.active(current.days);
      find('[data-compare]').checked = current.compare;
      for (const k of ['startDate', 'endDate'])
        form.elements[k].value = current[k] || '';
    }
    const labels = {
      countryId: 'Paese',
      device: 'Dispositivo',
      streamId: 'Flusso',
      appVersion: 'Solo app · versione',
    };
    find('[data-applied]').textContent = filters
      .filter((k) => current[k])
      .map((k) => labels[k] + ' ' + current[k])
      .join(' · ');
  }
  function change(next) {
    current = next;
    sync();
    saved = { ...current };
    reportMemory.set(parent, saved);
    controls.close();
    load();
  }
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
    const next = { ...current };
    if (!live && !find('[data-dates]').hidden) {
      const { startDate, endDate } = form.elements;
      if (
        !startDate.value ||
        !endDate.value ||
        startDate.value > endDate.value
      ) {
        toast('Indica entrambe le date in ordine.', true);
        return;
      }
      Object.assign(next, {
        days: undefined,
        startDate: startDate.value,
        endDate: endDate.value,
      });
    }
    if (!advanced.hidden)
      for (const k of filters)
        next[k] = form.elements[k]?.value.trim() || undefined;
    change(next);
  };
  find('[data-reset]').onclick = () => {
    const next = { ...current };
    for (const k of filters) delete next[k];
    change(next);
  };
  for (const b of el.querySelectorAll('[data-platform]'))
    b.onclick = () =>
      change({ ...current, platform: b.dataset.platform, streamId: undefined });
  for (const b of el.querySelectorAll('[data-min]'))
    b.onclick = () => {
      minutes = Number(b.dataset.min);
      sync();
      load();
    };

  function request(g, params = {}) {
    const { startDate, endDate, compare, days, ...common } = current;
    return webCall('brandAnalyticsReport', {
      brandId,
      version: site.version,
      group: g,
      ...(g === 'features' ? ranking : {}),
      ...common,
      ...(live ? { minutes } : { startDate, endDate, compare, days }),
      ...params,
    });
  }
  async function load(offset = 0, background = false) {
    clearTimeout(timer);
    const id = ++serial;
    detailId++;
    const refresh = background && live && find('[data-refresh]');
    const stale = refresh && reportRefresh(refresh);
    if (!refresh) {
      find('[data-updated]').replaceChildren();
      result.innerHTML = reportSkeleton(group);
    }
    try {
      const d = await request(group, offset ? { offset } : {});
      if (!el.isConnected || id !== serial) return;
      if (!live)
        for (const k of ['startDate', 'endDate'])
          form.elements[k].value = d.dates.current[k];
      controls.display(d.dates);
      find('[data-updated]').innerHTML = reportSource(d);
      result.innerHTML =
        reportNotes(d) +
        '<div data-main></div><div class="web-actions" data-pager></div>';
      const box = find('[data-main]');
      if (live) {
        liveView(box, d);
        find('[data-refresh]').onclick = () => load(0, true);
      } else if (group === 'usage') activityView(box, d);
      else if (group === 'features') {
        const mark = (eventName) => {
          for (const b of box.querySelectorAll('[data-event]'))
            b.setAttribute(
              'aria-pressed',
              String(b.dataset.name === eventName),
            );
        };
        async function drill(eventName, target, restored = false) {
          const n = ++detailId;
          eventMemory.set(parent, eventName);
          mark(eventName);
          target.innerHTML = reportSkeleton('usage', {
            label: featureLabel(eventName),
            count: 3,
          });
          if (!restored) target.scrollIntoView?.({ block: 'nearest' });
          try {
            const detail = await request('usage', { eventName });
            if (!target.isConnected || detailId !== n) return;
            target.innerHTML = `<div class="report-tools"><h3>${esc(featureLabel(eventName))}</h3><button type="button" class="text-link" data-close-event>Chiudi dettaglio</button></div>${reportNotes(detail)}${eventCoverage(detail, eventName)}<div></div>`;
            if (detail.totals.current?.eventCount != null)
              activityView(
                target.lastElementChild,
                detail,
                d.rows.find((r) => r.keys.eventName === eventName),
              );
            target.querySelector('[data-close-event]').onclick = () => {
              eventMemory.delete(parent);
              mark();
              target.replaceChildren();
              box
                .querySelector('[data-event],[data-kind]')
                .focus({ preventScroll: true });
            };
            if (restored) return;
            target.tabIndex = -1;
            target.focus({ preventScroll: true });
            target.scrollIntoView?.({ block: 'nearest' });
          } catch (e) {
            if (detailId === n && target.isConnected)
              showError(target, e, () => drill(eventName, target));
          }
        }
        eventView(box, d, drill, (params) => {
          Object.assign(ranking, params);
          load();
        });
        const selected = eventMemory.get(parent);
        if (selected) drill(selected, box.querySelector('[data-drill]'), true);
      } else reportBreakdown(box, d);
      const pager = find('[data-pager]');
      for (const [k, text] of [
        ['previousOffset', '← Precedenti'],
        ['nextOffset', 'Successive →'],
      ]) {
        if (d[k] == null) continue;
        const btn = document.createElement('button');
        btn.className = 'btn secondary';
        btn.textContent = text;
        btn.onclick = () => load(d[k]);
        pager.append(btn);
      }
      if ((page === 'usage' && apps.length) || page === 'acquisition') {
        const other = page === 'usage' ? 'versions' : 'starts';
        const b = document.createElement('button');
        b.className = 'text-link';
        b.textContent =
          group !== page
            ? '← Torna al riepilogo'
            : other === 'versions'
              ? 'Dettaglio versioni e flussi →'
              : 'Prime visite e primi avvii →';
        b.onclick = () => {
          group = group === page ? other : page;
          load();
        };
        pager.append(b);
      }
    } catch (e) {
      if (id === serial && el.isConnected) {
        if (stale && !reportInvalidated(e)) stale(e);
        else showError(result, e, status);
      }
    } finally {
      if (live && id === serial && el.isConnected)
        timer = setTimeout(() => {
          if (onShow()) load(0, true);
        }, 60000);
    }
  }
  el.refreshAnalytics = () => {
    const stored = reportMemory.get(parent);
    if (stored && stored !== saved) {
      saved = stored;
      current = { ...saved };
      sync();
      load();
    } else if (
      live &&
      onShow() &&
      !result.querySelector('[data-skeleton], .report-refresh[data-updating]')
    )
      load(0, true);
  };
  el.stopAnalytics = () => clearTimeout(timer);
  if (!reportMemory.has(parent)) reportMemory.set(parent, saved);
  sync();
  await load();
}

// Browsers can suspend timers in background tabs. Only the open report resumes.
document.addEventListener('visibilitychange', () => {
  for (const panel of document.querySelectorAll(
    '#reports:not([hidden]) .report-brand[open]:not([hidden]) [data-area="realtime"]:not([hidden])',
  )) {
    if (document.hidden) panel.stopAnalytics?.();
    else panel.refreshAnalytics?.();
  }
});
function growthPanel(el, { id: brandId, b, channels }) {
  let days = 28;
  el.innerHTML = `${reportPeriod({ custom: false, advanced: false, compare: false, leading: brandLabel(b) })}
 <div data-sources></div>`;
  const main = el.querySelector('[data-sources]');
  main.onclick = (e) => {
    const link = e.target.closest('a');
    if (link?.hash.startsWith('#analytics/'))
      el.reportLink = {
        hash: link.hash,
        brandId,
        days,
        channelId: link.closest('[data-channel-id]')?.dataset.channelId,
        appId: link.closest('[data-store-app]')?.dataset.storeApp,
      };
  };
  const href = (area) => `#analytics/${area}/${esc(brandId)}`;
  function load() {
    const span = days;
    main.innerHTML = [
      ['seo', 'Visibilità su Google', 'search'],
      ['bing', 'Visibilità su Bing', 'bing'],
      ['ga', 'Acquisizione e utilizzo', 'usage'],
      ['stores', 'Acquisizioni dagli store', 'stores'],
      ['social', 'Pubblico social', 'social'],
    ]
      .map(
        ([key, title, area]) =>
          `<section class="summary-block"><div class="report-tools"><h3>${title}</h3><a class="text-link" href="${href(area)}">${analyticsSections[area][0]} →</a></div><div data-source-box="${key}"></div></section>`,
      )
      .join('');
    const part = (k) => main.querySelector('[data-source-box="' + k + '"]');
    const stat = (
      label,
      current,
      previous,
      area,
      note = '',
      dates,
      description = '',
    ) =>
      metricCard({
        label,
        value: current,
        before: previous,
        href: href(area),
        dates,
        note,
        description,
      });
    const grid = (s) => `<div class="metric-grid product-kpis">${s}</div>`;
    const dateLine = (d, source) =>
      `<div class="summary-context">${shortRange(d.dates.current)} ${reportInfo(source, `<span>${esc(d.timeZone || 'Ora del Pacifico')}</span><span>Aggiornato ${gaTime(d.fetchedAt)}</span><span>Confronto ${rangeLabel(d.dates.previous)}</span>`)}</div>`;
    function fill(box, label, count, fn) {
      const read = async () => {
        if (!box.querySelector('[data-skeleton]'))
          box.innerHTML = reportSkeleton(count === 1 ? 'tile' : 'summary', {
            label,
            count,
          });
        try {
          const html = await fn();
          if (!box.isConnected || html === undefined) return;
          if (!html) box.remove();
          else box.innerHTML = html;
        } catch (e) {
          showError(box, e, count === 1 && reportInvalidated(e) ? load : read);
        }
      };
      return read();
    }
    // Populate queued cards too. A slow store or profile must not hide a ready neighbour.
    function tiles(container, items, render) {
      container.innerHTML = grid(
        items
          .map(
            (item) =>
              '<div>' +
              reportSkeleton('tile', { label: item.label }) +
              '</div>',
          )
          .join(''),
      );
      const queue = [...container.querySelector('.metric-grid').children];
      let next = 0;
      async function worker() {
        while (container.isConnected && next < queue.length) {
          const index = next++,
            item = items[index];
          // Keep the identity attached to the tile even when requests finish out of order.
          if (item.c) queue[index].dataset.channelId = item.c.id;
          if (item.app) queue[index].dataset.storeApp = item.app.appId;
          await fill(queue[index], item.label, 1, () => render(item));
        }
      }
      worker();
      worker();
    }
    fill(part('seo'), 'Search Console', 2, async () => {
      const site = await webCall('brandWebsiteList', { brandId });
      if (site.state !== 'connected')
        return sourceSetup(site, brandId, 'Search Console');
      const d = await webCall('brandSearchAnalytics', {
        brandId,
        version: site.version,
        days: span,
      });
      const top = d.rows.filter((r) => r.current?.clicks > 0).slice(0, 3);
      return (
        dateLine(d, 'Search Console') +
        grid(
          ['impressions', 'clicks']
            .map((k) =>
              stat(
                webLabels[k],
                d.totals.current?.[k],
                d.totals.previous?.[k],
                'search',
                '',
                d.dates,
              ),
            )
            .join(''),
        ) +
        (top.length
          ? `<p class="top-terms">Ricerche principali · ${top.map((r) => `<a href="${href('search')}">${esc(r.keys.query)} (${gaNumber(r.current.clicks)})</a>`).join(' · ')}</p>`
          : '') +
        (d.coverage.partial ? '<small>Consolidamento incompleto.</small>' : '')
      );
    });
    const bingBox = part('bing');
    let statusRequest;
    function analyticsSite() {
      return (statusRequest ||= webCall('brandAnalyticsStatus', {
        brandId,
      }).catch((error) => {
        statusRequest = null;
        throw error;
      }));
    }
    fill(bingBox, 'Bing Webmaster Tools', 4, async () => {
      const site = await webCall('brandBingStatus', {
        brandId,
        localOnly: true,
      });
      if (site.state !== 'connected')
        return sourceSetup(site, brandId, 'Bing Webmaster Tools');
      const d = await webCall('brandBingReport', {
        brandId,
        version: site.version,
        group: 'daily',
        days: span,
      });
      if (!bingBox.isConnected) return;
      bingBox.innerHTML =
        dateLine(d, 'Bing · tutte le superfici') +
        bingWarning(d) +
        grid(
          ['impressions', 'clicks', 'ctr']
            .map((k) =>
              metricCard({
                label: webLabels[k],
                value: d.totals.current?.[k],
                kind: k,
                href: href('bing'),
                before: d.coverage.partial ? null : d.totals.previous?.[k],
                dates: d.dates,
              })
            )
            .join('') + '<div data-bing-visits></div>'
        ) +
        '<small>Tutte le superfici Bing, inclusa la chat.</small>';
      fill(
        bingBox.querySelector('[data-bing-visits]'),
        'GA4 · Bing organico',
        1,
        async () => {
          const gaSite = await analyticsSite();
          if (gaSite.state !== 'connected')
            return sourceSetup(gaSite, brandId, 'GA4');
          const visits = await webCall('brandAnalyticsReport', {
            brandId,
            version: gaSite.version,
            group: 'daily',
            traffic: 'bingOrganic',
            ...d.dates.current,
          });
          const c = visits.coverage.current;
          const note =
            c.thresholding || c.sampled || c.restrictions
              ? 'Copertura limitata'
              : visits.totals.current?.sessions == null
              ? 'Dati insufficienti'
              : visits.timeZone;
          return stat(
            'Sessioni GA4 · Bing organico',
            visits.totals.current?.sessions,
            visits.totals.previous?.sessions,
            'bing',
            note,
            visits.dates,
            'Sessioni web da bing / organic.'
          );
        }
      );
    });
    const ga = part('ga');
    fill(ga, 'Google Analytics', 4, async () => {
      const site = await analyticsSite();
      if (site.state !== 'connected')
        return sourceSetup(site, brandId, 'Google Analytics 4');
      const get = (group) =>
        webCall('brandAnalyticsReport', {
          brandId,
          version: site.version,
          days: span,
          ...(group === 'features' ? { eventKind: 'actions' } : {}),
          group,
        });
      const d = await get('usage');
      if (!ga.isConnected) return;
      const web = d.rows.find((r) => r.keys.platform === 'web');
      ga.innerHTML =
        `<div class="summary-scope">${dateLine(d, 'Google Analytics 4')}<small>${site.environment === 'test' ? 'Test · ' : ''}${[...new Set(d.selectedStreams.map((s) => gaPlatforms[s.platform]))].join(' · ')}</small></div>` +
        reportNotes(d) +
        grid(
          stat(
            'Sessioni web',
            web?.current?.sessions,
            web?.previous?.sessions,
            'ga4',
            '',
            d.dates,
          ) +
            stat(
              'Nuovi utenti',
              d.totals.current?.newUsers,
              d.totals.previous?.newUsers,
              'acquisition',
              '',
              d.dates,
            ) +
            stat(
              'Utenti attivi',
              d.totals.current?.activeUsers,
              d.totals.previous?.activeUsers,
              'usage',
              '',
              d.dates,
            ) +
            '<div data-feature-card></div>',
        );
      fill(ga.querySelector('[data-feature-card]'), 'azioni', 1, async () => {
        const events = await get('features');
        const focus = events.rows.find((r) => r.current);
        return focus
          ? stat(
              featureLabel(focus.keys.eventName),
              focus.current.totalUsers,
              focus.previous?.totalUsers,
              'features',
              '',
              events.dates,
              'Utenti distinti che hanno compiuto l’azione più diffusa.',
            )
          : '';
      });
    });
    const stores = part('stores');
    fill(stores, 'store', 2, async () => {
      const { apps } = await storeCall('brandStoreApps', { brandId });
      if (!stores.isConnected) return;
      const items = apps.flatMap((app) =>
        app.sources.map((source) => ({
          app,
          source,
          label: source.store === 'apple' ? 'App Store' : 'Google Play',
        })),
      );
      if (!items.length) return '<small>Nessuna app collegata.</small>';
      tiles(stores, items, async ({ app, source }) => {
        const apple = source.store === 'apple';
        const name =
          app.name +
          ' · ' +
          (apple ? 'Primi download Apple' : 'Acquisizioni Play');
        if (!source.lastSuccess)
          return stat(
            name,
            null,
            null,
            'stores',
            storeStates[source.state] || 'Dati in attesa',
          );
        const d = await storeCall('brandStoreReport', {
          brandId,
          sourceId: source.sourceId,
          version: source.version,
          days: span,
          endDate: storeEndDate(app.sources),
          group: 'day',
          limit: 1,
        });
        const m = d.metrics.find(
          (m) => m.key === (apple ? 'firstDownloads' : 'acquisitions'),
        );
        return stat(
          name,
          m.current,
          m.previous,
          'stores',
          shortRange(d.dates.current),
          d.dates,
          source.timeZone + ' · ' + (storeStates[m.state] || m.state),
        );
      });
      stores.insertAdjacentHTML(
        'beforeend',
        '<small>Tutti i mercati · Le acquisizioni degli store non sono attribuite alle singole campagne.</small>',
      );
    });
    const social = part('social');
    if (!channels.length) {
      social.innerHTML = '<small>Nessun canale collegato.</small>';
      return;
    }
    // Each network has its own supported windows and metric definitions.
    const socialDays = span === 7 ? 7 : 30;
    social.innerHTML = `<small>Ultimi ${socialDays} giorni · finestre disponibili per canale</small><div data-profiles></div>`;
    tiles(
      social.querySelector('[data-profiles]'),
      channels.map((c) => ({ c, label: providerName(c) })),
      async ({ c }) => {
        const name = providerName(c) + ' · ' + (c.customName || c.name);
        if (c.providerIdentifier === 'x')
          return stat(name, null, null, 'social', 'Apri il report del canale');
        if (c.refreshNeeded || c.disabled)
          return stat(name, null, null, 'social', 'Verifica collegamento');
        const qs = new URLSearchParams({
          brandId,
          days: socialDays,
          view: 'overview',
        });
        const d = await analyticsRead(
          '/analytics/' + encodeURIComponent(c.id) + '?' + qs,
        );
        const m =
          d.metrics?.find((m) =>
            ['Followers', 'Subscribers'].includes(m.original),
          ) ||
          d.metrics?.find(
            (m) => m.aggregation === 'sum' && m.group === 'visibility',
          );
        return stat(
          name,
          m?.value,
          d.audienceChange != null &&
            m &&
            ['Followers', 'Subscribers'].includes(m.original)
            ? m.value - d.audienceChange
            : null,
          'social',
          m ? m.title + ' · ' + socialPeriod(m) : 'Metrica non disponibile',
        );
      },
    );
  }
  bindPeriod(el, {
    onPeriod: (n) => {
      days = n;
      load();
    },
  });
  load();
}
