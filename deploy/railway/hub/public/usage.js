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
function gaChange(row, key, compare, rate = false) {
  const n = row.current?.[key],
    b = row.previous?.[key];
  const format = (x) => (rate ? webNumber('ctr', x) : gaNumber(x));
  if (compare && (n == null || b == null))
    return `<strong>${format(n)}</strong><small>Prima ${format(b)}</small>`;
  return `<strong>${format(n)}</strong>${compare ? `<small>Prima ${format(b)} <span class="${n == null || b == null ? '' : n > b ? 'up' : n < b ? 'down' : ''}">${deltaLabel(n, b, rate)}</span></small>` : ''}`;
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
  if (d.coverage.recentDataMayChange)
    warnings.push('I giorni più recenti possono cambiare.');
  return `<div class="web-meta">${d.minutes ? `Ultimi ${d.minutes} minuti` : rangeLabel(d.dates.current) + (d.dates.previous ? ' · confronto ' + rangeLabel(d.dates.previous) : '')} · ${esc(d.timeZone)} · Aggiornato ${gaTime(d.fetchedAt)}</div>
 ${warnings.length ? `<p class="data-note">${warnings.join(' · ')}</p>` : ''}`;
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
    title: (segment ? 'Di ritorno · ' : '') + gaMeasures[measure],
    series: sets,
  });
}
function activityView(box, d) {
  const compare = !!d.dates.previous;
  const windows = d.activeWindows;
  const measures = d.filters.eventName
    ? ['activeUsers', 'totalUsers', 'eventCount']
    : ['activeUsers', 'sessions', 'newUsers', 'eventCount'];
  const platforms = new Set(d.selectedStreams.map((s) => s.platform));
  let metric = measures[0],
    mode = platforms.size > 1 ? 'platforms' : 'total';
  box.innerHTML = `${windows ? `<div class="active-windows"><small>Attivi al ${webDate(windows.endDate)}</small>${[1, 7, 28].map((n) => `<span>${n === 1 ? 'Nel giorno' : n + ' giorni'} <b>${gaNumber(windows['active' + n + 'DayUsers'])}</b></span>`).join('')}</div>` : ''}<div class="metric-grid product-kpis">${measures.map((k) => `<button type="button" class="metric-item" data-stat="${k}">${gaMeasures[k]}${gaChange(d.totals, k, compare)}</button>`).join('')}</div>
 ${platforms.size > 1 ? '<div class="period-pills" role="group" aria-label="Visualizzazione giornaliera"><button data-mode-chart="platforms">Per piattaforma</button><button data-mode-chart="total">Totale nel tempo</button></div>' : ''}
 <div data-series></div><p class="small">I totali degli utenti sono calcolati da Google sull’intero periodo. Uno stesso utente può apparire in più righe.</p>
 ${productTable(
   ['Piattaforma', ...measures.map((k) => gaMeasures[k])],
   [...platforms].map((p) => {
     const row = d.rows.find((r) => r.keys.platform === p) || {};
     return [gaPlatforms[p], ...measures.map((k) => gaChange(row, k, compare))];
   }),
 )}`;
  const plot = () => {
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
      };
    }
    productTrend(box.querySelector('[data-series]'), d, metric, mode);
  };
  plot();
}
function eventView(box, d, drill, rerank) {
  const compare = !!d.dates.previous;
  box.innerHTML = `<div class="report-tools"><div class="period-pills" role="group" aria-label="Tipo di evento">
 <button data-kind="actions" aria-pressed="true">Azioni</button><button data-kind="all" aria-pressed="false">Tutti gli eventi</button></div>
 <label class="inline-sort">Ordina per <select><option value="totalUsers">Utenti distinti</option><option value="eventCount">Utilizzi</option></select></label></div>
 <div data-ranking></div>
 <p class="small">Quota sugli attivi = utenti attivi che hanno generato l’evento / ${gaNumber(d.totals.current?.activeUsers)} attivi nel periodo filtrato. Gli utenti distinti includono anche chi non rientra tra gli attivi. Adozione non definita.</p>
 <p class="small">Le azioni escludono gli eventi automatici noti. Seleziona un evento per vedere giorni e piattaforme.</p><div data-drill></div>`;
  const all = d.filters.eventKind === 'all';
  const select = box.querySelector('select'),
    ranking = box.querySelector('[data-ranking]');
  function list() {
    const rows = d.rows;
    ranking.innerHTML = productTable(
      ['Evento', 'Utenti distinti', 'Utilizzi', 'Quota sugli attivi'],
      rows.map((r, i) => {
        const name = r.keys.eventName;
        return [
          `<button type="button" class="text-link" data-event="${i}">${esc(featureLabel(name))}</button><small>${esc(name)}</small>`,
          gaChange(r, 'totalUsers', compare),
          gaChange(r, 'eventCount', compare),
          gaChange(r, 'activeShare', compare, true),
        ];
      }),
    );
    if (!rows.length && !all)
      ranking.textContent =
        'Nessuna azione in questa pagina. Prova “Tutti gli eventi”.';
    for (const b of ranking.querySelectorAll('button'))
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
  const compare = !!d.dates.previous;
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
    (audience
      ? '<div data-series></div><p class="small">Di ritorno indica una sessione successiva alla prima secondo Google. Una persona può essere nuova e tornare nello stesso periodo. Non è una percentuale di fidelizzazione per coorte.</p>'
      : '') +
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
      d.rows.map((r) => [
        esc(label(r)),
        ...keys.map((k) => gaChange(r, k, compare)),
      ]),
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
    productTable(
      [title, 'Attivi', 'Eventi'],
      rows.map((r) => [
        esc(label(r.keys[key])),
        gaNumber(r.values.activeUsers),
        gaNumber(r.values.eventCount),
      ]),
    );
  box.innerHTML = `<div class="metric-grid product-kpis"><div class="metric-item">Utenti attivi<strong>${gaNumber(d.totals?.activeUsers)}</strong></div><div class="metric-item">Eventi<strong>${gaNumber(d.totals?.eventCount)}</strong></div></div>
 <div data-series></div>${table('Piattaforma', d.platforms, 'platform', (x) => gaPlatforms[x] || x)}
 <div class="live-columns"><div>${productTable(
   ['Azione', 'Eventi'],
   d.events
     .slice(0, 10)
     .map((r) => [
       esc(featureLabel(r.keys.eventName)),
       gaNumber(r.values.eventCount),
     ]),
 )}</div><div>${table('Paese', d.countries.slice(0, 10), 'country')}</div></div>
 <small>Aggiornamento ogni minuto mentre la scheda è visibile · Primi 10 eventi e paesi. Per il sito il tempo reale copre tutto il flusso autorizzato.</small>`;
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
  el.textContent = 'Verifica delle piattaforme…';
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
  el.innerHTML = `<div class="report-tools"><div class="period-pills" role="group" aria-label="Piattaforma">${platformButtons}</div>
 <small>${site.environment === 'test' ? '<b>Ambiente di test</b> · ' : ''}<span class="desktop-source">${esc(site.propertyName)} · ${manage}</span></small></div>
 ${!apps.length ? '<p class="data-note">Solo sito. Le app native non sono incluse. Per aggiungerle seleziona i flussi nella scheda del brand.</p>' : ''}
 <form class="product-controls">
 ${live ? `<div class="report-tools"><div class="period-pills" role="group" aria-label="Finestra"><button type="button" data-min="5">5 minuti</button><button type="button" data-min="30">30 minuti</button></div><button type="button" class="filter-toggle" data-more aria-expanded="false">Filtri avanzati</button><button type="button" class="text-link" data-refresh>Aggiorna</button></div>` : reportPeriod({ days: current.days })}
 <div data-advanced class="web-filters advanced-grid" hidden>
 <label>Paese · 2 lettere<input name="countryId" pattern="[A-Za-z]{2}" maxlength="2" placeholder="Es. IT"></label>
 <label>Dispositivo<select name="device">${webOptions({ '': 'Tutti', mobile: 'Mobile', desktop: 'Computer', tablet: 'Tablet' })}</select></label>
 <label>Flusso<select name="streamId">${webOptions({ '': 'Tutti i flussi', ...Object.fromEntries(supported.map((s) => [s.streamId, gaPlatforms[s.platform] + ' · ' + s.streamName + ' · ' + s.streamId])) })}</select></label>
 ${apps.length ? '<label>Versione app<input name="appVersion" maxlength="100" placeholder="Es. 1.2.0"></label>' : ''}
 <div class="web-actions"><button class="btn" type="submit">Applica filtri</button><button type="button" class="text-link" data-reset>Azzera filtri</button></div></div></form>
 <div data-applied class="web-meta"></div>
 <div data-output aria-live="polite"></div>
 <details class="report-info"><summary>Fonte e copertura</summary>${manage}<p>Google Analytics 4 · ${esc(site.propertyName)} · ${esc(site.timeZone)}. I dati dipendono dal consenso e dalla versione installata. Il browser su telefono rientra in Web. — indica un dato non disponibile.</p>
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
  if (live) find('[data-refresh]').onclick = () => load();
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
    if (!background)
      result.innerHTML = '<p role="status">Lettura di Google Analytics…</p>';
    try {
      const d = await request(group, offset ? { offset } : {});
      if (!el.isConnected || id !== serial) return;
      if (!live)
        for (const k of ['startDate', 'endDate'])
          form.elements[k].value = d.dates.current[k];
      result.innerHTML =
        reportNotes(d) +
        '<div data-main></div><div class="web-actions" data-pager></div>';
      const box = find('[data-main]');
      if (live) liveView(box, d);
      else if (group === 'usage') activityView(box, d);
      else if (group === 'features')
        eventView(
          box,
          d,
          async (eventName, target) => {
            const n = ++detailId;
            target.innerHTML = '<p>Caricamento…</p>';
            try {
              const detail = await request('usage', { eventName });
              if (!target.isConnected || detailId !== n) return;
              target.innerHTML = `<h3>${esc(featureLabel(eventName))}</h3>${reportNotes(detail)}<div></div>`;
              activityView(target.lastElementChild, detail);
              target.tabIndex = -1;
              target.focus({ preventScroll: true });
              target.scrollIntoView?.({ block: 'nearest' });
            } catch (e) {
              if (detailId === n) showError(target, e, () => load(offset));
            }
          },
          (params) => {
            Object.assign(ranking, params);
            load();
          },
        );
      else reportBreakdown(box, d);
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
      if (page === 'usage') {
        const extra = document.createElement('div');
        extra.className = 'report-tools shortcuts-usage';
        extra.innerHTML = `<a class="text-link" href="#analytics/features/${esc(brandId)}">Funzioni più usate →</a><a class="text-link" href="#analytics/realtime/${esc(brandId)}">Tempo reale →</a>`;
        pager.append(extra);
      }
    } catch (e) {
      if (id === serial) showError(result, e, status);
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
    } else if (live && onShow() && !result.querySelector('[role=status]'))
      load();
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
  el.innerHTML = `<div class="report-tools">${brandLabel(b)}${reportPeriod({ custom: false, advanced: false, compare: false })}</div>
 <small>Finestre diverse per fonte · Date indicate in ogni sezione</small>
 <div data-sources></div>`;
  const main = el.querySelector('[data-sources]');
  main.onclick = (e) => {
    const link = e.target.closest('a');
    if (link?.hash.startsWith('#analytics/'))
      el.reportLink = { hash: link.hash, brandId, days };
  };
  const href = (area) => `#analytics/${area}/${esc(brandId)}`;
  function load() {
    const span = days;
    main.innerHTML = [
      ['seo', 'Visibilità su Google', 'search'],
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
    const stat = (label, current, previous, area, note = '') =>
      `<a class="metric-item" href="${href(area)}">${esc(label)}${gaChange({ current: { n: current }, previous: { n: previous } }, 'n', previous != null)}${note ? `<small>${esc(note)}</small>` : ''}</a>`;
    const grid = (s) => `<div class="metric-grid product-kpis">${s}</div>`;
    const dateLine = (d) =>
      `<small>${rangeLabel(d.dates.current)} · prima ${rangeLabel(d.dates.previous)} · ${esc(d.timeZone || 'ora del Pacifico')}</small>`;
    function fill(box, fn) {
      const read = async () => {
        box.innerHTML = '<small>Lettura…</small>';
        try {
          const html = await fn();
          if (box.isConnected) box.innerHTML = html;
        } catch (e) {
          showError(box, e, read);
        }
      };
      return read();
    }
    fill(part('seo'), async () => {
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
        dateLine(d) +
        grid(
          ['impressions', 'clicks']
            .map((k) =>
              stat(
                webLabels[k],
                d.totals.current?.[k],
                d.totals.previous?.[k],
                'search',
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
    fill(part('ga'), async () => {
      const site = await webCall('brandAnalyticsStatus', { brandId });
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
      if (!main.isConnected) return '';
      const [events] = await Promise.allSettled([get('features')]);
      const focus = events.value?.rows.find((r) => r.current);
      const web = d.rows.find((r) => r.keys.platform === 'web');
      return (
        `<small>${site.environment === 'test' ? 'Test · ' : ''}${[...new Set(d.selectedStreams.map((s) => gaPlatforms[s.platform]))].join(' · ')}</small>` +
        reportNotes(d) +
        grid(
          stat(
            'Sessioni web',
            web?.current?.sessions,
            web?.previous?.sessions,
            'ga4',
          ) +
            stat(
              'Nuovi utenti',
              d.totals.current?.newUsers,
              d.totals.previous?.newUsers,
              'acquisition',
            ) +
            stat(
              'Utenti attivi',
              d.totals.current?.activeUsers,
              d.totals.previous?.activeUsers,
              'usage',
            ) +
            (focus
              ? stat(
                  featureLabel(focus.keys.eventName),
                  focus.current.totalUsers,
                  focus.previous?.totalUsers,
                  'features',
                  'Utenti distinti · azione più diffusa',
                )
              : ''),
        ) +
        (events.status === 'rejected'
          ? '<small>Dettaglio azioni non disponibile.</small>'
          : '')
      );
    });
    const stores = part('stores');
    fill(stores, async () => {
      const { apps } = await storeCall('brandStoreApps', { brandId });
      if (!apps.length) return '<small>Nessuna app collegata.</small>';
      const cards = [];
      for (const app of apps)
        for (const source of app.sources) {
          if (!stores.isConnected) return '';
          const apple = source.store === 'apple',
            name =
              app.name +
              ' · ' +
              (apple ? 'Primi download Apple' : 'Acquisizioni Play');
          if (!source.lastSuccess) {
            cards.push(
              stat(
                name,
                null,
                null,
                'stores',
                storeStates[source.state] || 'Dati in attesa',
              ),
            );
            continue;
          }
          try {
            const d = await storeCall('brandStoreReport', {
              brandId,
              sourceId: source.sourceId,
              version: source.version,
              days: span,
              group: 'day',
              limit: 1,
            });
            const m = d.metrics.find(
              (m) => m.key === (apple ? 'firstDownloads' : 'acquisitions'),
            );
            cards.push(
              stat(
                name,
                m.current,
                m.previous,
                'stores',
                rangeLabel(d.dates.current) +
                  ' · ' +
                  source.timeZone +
                  ' · ' +
                  (storeStates[m.state] || m.state),
              ),
            );
          } catch {
            cards.push(stat(name, null, null, 'stores', 'Verifica la fonte'));
          }
        }
      return (
        grid(cards.join('')) +
        '<small>Le acquisizioni degli store non sono attribuite alle singole campagne.</small>'
      );
    });
    const social = part('social');
    if (!channels.length) {
      social.innerHTML = '<small>Nessun canale collegato.</small>';
      return;
    }
    // Each network has its own supported windows and metric definitions.
    const socialDays = span === 7 ? 7 : 30;
    social.innerHTML = `<small>Ultimi ${socialDays} giorni · finestre disponibili per canale</small><div class="metric-grid product-kpis">${channels.map(() => '<div></div>').join('')}</div>`;
    const queue = [...social.querySelector('.metric-grid').children].map(
      (box, i) => () =>
        fill(box, async () => {
          const c = channels[i],
            name = providerName(c) + ' · ' + (c.customName || c.name);
          if (c.providerIdentifier === 'x')
            return stat(
              name,
              null,
              null,
              'social',
              'Apri il report del canale',
            );
          if (c.refreshNeeded || c.disabled)
            return stat(name, null, null, 'social', 'Verifica collegamento');
          const qs = new URLSearchParams({
            brandId,
            days: socialDays,
            view: 'overview',
          });
          const d = await api(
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
            m ? m.title + ' · ' + m.caption : 'Metrica non disponibile',
          );
        }),
    );
    async function worker() {
      while (social.isConnected && queue.length) await queue.shift()();
    }
    worker();
    worker();
  }
  bindPeriod(el, {
    onPeriod: (n) => {
      days = n;
      load();
    },
  });
  load();
}
