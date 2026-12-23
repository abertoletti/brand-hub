function indexPanel(el, brandId, site) {
  el.innerHTML = `<form class="web-filters"><label class="web-wide">URL della proprietà<input required name="url" type="url" maxlength="2048" placeholder="${esc(
    site.website || 'https://',
  )}"></label><button class="btn">Controlla URL</button></form>
 <small>Stato dell’ultima versione nota a Google. Il controllo non avvia una scansione.</small><div data-check aria-live="polite"></div>`;
  const form = el.querySelector('form');
  form.onsubmit = (e) => {
    e.preventDefault();
    inspectPage(
      el.querySelector('[data-check]'),
      brandId,
      site.version,
      form.elements.url.value,
    );
  };
}
async function inspectPage(el, brandId, version, url) {
  const run = document.createElement('div');
  el.replaceChildren(run);
  run.textContent = 'Verifica dell’indice Google…';
  try {
    const { index: r } = await webCall('brandUrlInspection', {
      brandId,
      version,
      url,
    });
    const labels = {
      coverageState: 'Copertura',
      verdict: 'Esito Google',
      lastCrawlTime: 'Ultima scansione',
      robotsTxtState: 'Robots.txt',
      indexingState: 'Indicizzazione',
      pageFetchState: 'Recupero pagina',
      userCanonical: 'Canonica dichiarata',
      googleCanonical: 'Canonica scelta da Google',
      crawledAs: 'Scansione da',
    };
    run.innerHTML = `<dl class="web-facts">${Object.entries(labels)
      .map(
        ([k, label]) =>
          `<dt>${label}</dt><dd>${esc(
            k === 'lastCrawlTime' && r[k]
              ? new Date(r[k]).toLocaleString('it-IT')
              : (r[k] ?? '—'),
          )}</dd>`,
      )
      .join('')}</dl>`;
  } catch (e) {
    showError(run, e, () => inspectPage(el, brandId, version, url));
  }
}
async function seoGoals(el, brandId) {
  el.textContent = 'Lettura degli obiettivi…';
  let data;
  try {
    data = await webCall('brandSeoGoalsList', { brandId });
  } catch (e) {
    return showError(el, e, () => seoGoals(el, brandId));
  }
  if (data.state !== 'connected') {
    el.textContent = 'Collega Search Console nella scheda del brand.';
    return;
  }
  const { goals, version, brandVersion } = data;
  const scope = { brandId, version, brandVersion };
  el.innerHTML = `<p class="web-meta">${
    goals.length
      ? 'Ultimi 28 giorni consolidati rispetto ai 28 precedenti.'
      : 'Nessun obiettivo attivo per questa proprietà.'
  }</p>
 <button class="btn secondary" data-create>Nuovo obiettivo</button><div data-editor></div>`;
  const editor = el.querySelector('[data-editor]');
  function edit(g = {}) {
    const field = (name, label, attrs = '') =>
      `<label>${label}<input name="${name}" value="${esc(
        g[name] ?? '',
      )}" ${attrs}></label>`;
    editor.innerHTML = `<form class="web-filters web-editor">
    ${field('intent', 'Intento', 'required maxlength="120"')}
    ${field(
      'country',
      'Paese · 3 lettere',
      'required placeholder="ITA" pattern="[A-Za-z]{3}"',
    )}
    <label>Dispositivo<select name="device">${webOptions(
      { ALL: 'Tutti', MOBILE: 'Mobile', DESKTOP: 'Desktop', TABLET: 'Tablet' },
      g.device,
    )}</select></label>
    ${field('queryRegex', 'Ricerche · regex RE2', 'required maxlength="4096"')}
    ${field(
      'excludeBrandRegex',
      'Escludi marchio · regex facoltativa',
      'maxlength="4096"',
    )}
    ${field(
      'expectedUrl',
      'Pagina attesa',
      'type="url" required maxlength="2048"',
    )}
    <label>Metrica<select name="metric">${webOptions(
      webLabels,
      g.metric,
    )}</select></label>
    ${field(
      'baseline',
      'Valore iniziale',
      'type="number" step="any" min="0" required',
    )}
    ${field('target', 'Traguardo', 'type="number" step="any" min="0" required')}
    ${field('deadline', 'Scadenza', 'type="date" required')}
    <small class="web-wide">Per il CTR usa una percentuale, ad esempio 2,5 per il 2,5%. Per la posizione scegli un numero più basso.</small>
    <div class="web-actions"><button class="btn">Salva obiettivo</button><button type="button" class="text-link">Annulla</button></div>
    </form>`;
    const form = editor.querySelector('form');
    if (g.metric === 'ctr')
      for (const k of ['baseline', 'target'])
        form.elements[k].value = Number((100 * g[k]).toFixed(8));
    form.querySelector('[type=button]').onclick = () =>
      editor.replaceChildren();
    form.elements.intent.focus();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const goal = Object.fromEntries(new FormData(form));
      for (const k of ['baseline', 'target'])
        goal[k] = Number(goal[k]) / (goal.metric === 'ctr' ? 100 : 1);
      goal.country = goal.country.toUpperCase();
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        await webCall('brandSeoGoalSave', {
          ...scope,
          goalId: g.goalId,
          goalVersion: g.goalVersion || 0,
          goal,
        });
        await seoGoals(el, brandId);
      } catch (e) {
        toast(e.message, true);
        button.disabled = false;
      }
    };
  }
  el.querySelector('[data-create]').onclick = () => edit();
  for (const g of goals) {
    const item = document.createElement('article');
    item.className = 'web-goal';
    const metric = g.metric;
    item.innerHTML = `<h4>${esc(g.intent)}</h4><small>${esc(g.country)} · ${esc(
      g.device,
    )} · entro il ${webDate(g.deadline)}</small>
    <p>${webLabels[metric]} · ${webNumber(
      metric,
      g.baseline,
    )} → <strong>${webNumber(metric, g.target)}</strong></p>
    <small>Pagina attesa · ${esc(g.expectedUrl)}</small>
    <div class="web-actions"><button class="btn secondary" data-check>Misura</button>
    <button class="text-link" data-inspect>Verifica indice</button><button class="text-link" data-edit>Modifica</button><button class="text-link" data-archive>Archivia</button></div>
    <div data-progress aria-live="polite"></div><div data-inspection aria-live="polite"></div>`;
    el.append(item);
    const record = {
      brandId,
      version,
      goalId: g.goalId,
      goalVersion: g.goalVersion,
    };
    item.querySelector('[data-edit]').onclick = () => edit(g);
    item.querySelector('[data-archive]').onclick = async () => {
      if (!confirm('Archiviare l’obiettivo “' + g.intent + '”?')) return;
      try {
        await webCall('brandSeoGoalArchive', {
          ...record,
          brandVersion,
          confirm: true,
        });
        await seoGoals(el, brandId);
      } catch (e) {
        toast(e.message, true);
      }
    };
    item.querySelector('[data-inspect]').onclick = () =>
      inspectPage(
        item.querySelector('[data-inspection]'),
        brandId,
        version,
        g.expectedUrl,
      );
    const measure = item.querySelector('[data-check]');
    measure.onclick = async () => {
      const dest = item.querySelector('[data-progress]');
      dest.textContent = 'Lettura da Search Console…';
      measure.disabled = true;
      try {
        const d = await webCall('brandSeoGoalReport', record);
        const p = d.progress;
        dest.innerHTML = `<p>${webValue(d.totals, metric)} · ${
          p.reached == null
            ? 'Dati insufficienti'
            : p.reached
              ? 'Traguardo raggiunto'
              : 'Traguardo da raggiungere'
        }</p>
         <small>${webDate(d.dates.current.startDate)} – ${webDate(
           d.dates.current.endDate,
         )} · Prima pagina per impressioni · ${esc(p.leadingPage || '—')}</small>
         <p>${
           p.expectedPage?.current
             ? 'Pagina attesa · ' +
               webNumber('impressions', p.expectedPage.current.impressions) +
               ' impressioni'
             : 'Pagina attesa assente dalle righe disponibili per il periodo.'
         }</p>
         <small>Le query anonime sono escluse. ${
           d.nextCursor || d.coverage.truncated.current
             ? 'Sono mostrate solo le prime pagine.'
             : ''
         }</small>`;
      } catch (e) {
        showError(dest, e, measure.onclick);
      } finally {
        measure.disabled = false;
      }
    };
  }
}
async function gaSettings(el, brandId, guarded) {
  const title = '<h2>Google Analytics 4</h2>';
  const here = new URL(location.href);
  if (here.searchParams.has('ga4')) {
    const result = here.searchParams.get('ga4');
    here.searchParams.delete('ga4');
    history.replaceState(null, '', here);
    const messages = {
      select: 'Scegli lo stream web da associare.',
      cancelled: 'Collegamento annullato.',
      unavailable:
        'Nessuno stream web con lo stesso hostname del sito. Verifica gli indirizzi in GA4 e Brand Hub.',
      expired: 'Richiesta scaduta. Ricarica e riprova.',
      denied:
        'Verifica i permessi sulla proprietà e le API Analytics Admin e Data.',
      missing: 'Verifica l’ID della proprietà GA4.',
    };
    toast(
      Object.hasOwn(messages, result)
        ? messages[result]
        : 'Collegamento GA4 non riuscito.',
      result !== 'select',
    );
  }
  el.innerHTML = title + '<p class="small">Verifica GA4…</p>';
  try {
    let data, linkError;
    try {
      data = await webCall(
        state.canManageTeam ? 'brandAnalyticsStreams' : 'brandAnalyticsStatus',
        { brandId },
      );
    } catch (error) {
      // A revoked grant must not hide reconnect and disconnect controls.
      if (!state.canManageTeam) throw error;
      linkError = error;
      data = await webCall('brandAnalyticsStatus', {
        brandId,
        localOnly: true,
      });
    }
    if (!el.isConnected) return;
    const { version, brandVersion, pending } = data;
    const scope = { brandId, version, brandVersion };
    const env = { production: 'Produzione', test: 'Test' };
    const live = data.state === 'connected';
    el.innerHTML =
      title +
      `<p class="small">${
        live
          ? 'Proprietà ' +
            esc(data.propertyId) +
            ' · ' +
            env[data.environment] +
            ' · Stream ' +
            esc(data.streamId)
          : !data.website
            ? 'Salva prima il sito del brand.'
            : data.state === 'website_changed'
              ? 'Sito modificato. Ricollega lo stream.'
              : 'Collega sito e app per misurare acquisizione e utilizzo.'
      }</p>`;
    if (live) {
      el.insertAdjacentHTML(
        'beforeend',
        '<button class="text-link" data-open>Apri Utilizzo →</button>',
      );
      el.querySelector('[data-open]').onclick = guarded(() => {
        setSelection([brandId]);
        navigate('analytics/usage');
      });
    }
    if (!state.canManageTeam) return;
    if (linkError)
      el.insertAdjacentHTML(
        'beforeend',
        `<p role="alert">${esc(linkError.message)} Verifica le autorizzazioni e ricollega Google.</p>`,
      );
    if (pending)
      el.insertAdjacentHTML(
        'beforeend',
        `
    <p>${esc(pending.propertyName)} · ${env[pending.environment]} · ${esc(
      pending.timeZone,
    )}</p>
    <div class="web-filters"><label>Stream web<select data-stream><option value="">Scegli stream…</option>${webOptions(
      Object.fromEntries(
        pending.streams.map((s) => [
          s.streamId,
          s.streamName + ' · ' + s.host + ' · ' + s.streamId,
        ]),
      ),
    )}</select></label>
    </div>`,
      );
    if (pending || (live && !linkError)) {
      const apps = pending?.appStreams || data.availableApps || [];
      const selected = new Set(
        pending ? [] : (data.appStreams || []).map((s) => s.streamId),
      );
      el.insertAdjacentHTML(
        'beforeend',
        `<fieldset class="ga-streams"><legend>Piattaforme del brand</legend>
        <p>Seleziona solo le app di questo brand e di questo ambiente. Controlla gli identificativi ed escludi i flussi di prova.</p>
        ${apps.map((s) => `<label><input type="checkbox" data-native value="${esc(s.streamId)}" ${selected.has(s.streamId) ? 'checked' : ''}><span><b>${s.platform === 'ios' ? 'iOS' : 'Android'} · ${esc(s.streamName)}</b><small>${esc(s.appId)} · ID ${esc(s.streamId)}</small></span></label>`).join('') || '<small>Nessuna app in questa proprietà.</small>'}
        <label><input type="checkbox" data-live-web ${!pending && data.realtimeWeb ? 'checked' : ''}><span>Includi il sito nel tempo reale<small>Google restituisce l’intero flusso web senza filtro sul dominio. Attiva solo se è dedicato al brand.</small></span></label>
        ${!pending ? '<button class="btn secondary" data-save-platforms>Salva piattaforme</button>' : '<button class="btn" data-link>Associa piattaforme</button>'}</fieldset>`,
      );
    }
    if (data.website && data.configured)
      el.insertAdjacentHTML(
        'beforeend',
        `<details ${!live && !pending ? 'open' : ''}><summary>${
          live || pending ? 'Cambia connessione' : 'Collega GA4'
        }</summary>
    <form class="web-filters"><label>ID proprietà GA4<input required pattern="[1-9][0-9]{0,19}" name="propertyId" inputmode="numeric" placeholder="123456789"></label>
    <label>Ambiente<select required name="environment"><option value="">Scegli…</option>${webOptions(
      env,
    )}</select></label>
    <button class="btn secondary">Autorizza Google ↗</button></form>
    <small>Usa l’ID numerico della proprietà. Lo stream web deve avere lo stesso dominio, incluso l’eventuale www.</small></details>`,
      );
    else if (data.website)
      el.insertAdjacentHTML(
        'beforeend',
        '<small>Configura il client Google sul server.</small>',
      );
    if (data.propertyId || pending)
      el.insertAdjacentHTML(
        'beforeend',
        '<button class="text-link" data-unlink>Scollega GA4</button>',
      );
    const form = el.querySelector('form');
    if (form)
      form.onsubmit = (e) => {
        e.preventDefault();
        guarded(async () => {
          try {
            location.assign(
              (
                await webCall('analytics-start', {
                  ...scope,
                  ...Object.fromEntries(new FormData(form)),
                })
              ).url,
            );
          } catch (e) {
            toast(e.message, true);
          }
        })();
      };
    const bind = (sel, fn) => {
      const btn = el.querySelector(sel);
      if (btn) btn.onclick = guarded(fn);
    };
    const apply = async (streamId) => {
      try {
        const selection = streamId
          ? {
              appStreamIds: [
                ...el.querySelectorAll('[data-native]:checked'),
              ].map((e) => e.value),
              realtimeWeb: el.querySelector('[data-live-web]').checked,
            }
          : {};
        await webCall('brandAnalyticsConnect', {
          ...scope,
          streamId,
          ...selection,
        });
        await gaSettings(el, brandId, guarded);
        toast(streamId ? 'GA4 collegato.' : 'GA4 scollegato.');
      } catch (e) {
        toast(e.message, true);
      }
    };
    bind('[data-save-platforms]', () => apply(data.streamId));
    bind('[data-link]', () => {
      const id = el.querySelector('[data-stream]').value;
      return id ? apply(id) : toast('Scegli uno stream.', true);
    });
    bind('[data-unlink]', () => {
      if (confirm('Rimuovere il collegamento GA4 da Brand Hub?'))
        return apply(null);
    });
  } catch (e) {
    showError(el, e, () => gaSettings(el, brandId, guarded));
  }
}

function gaResults(d) {
  const { coverage: c, dates } = d;
  const notes = new Set();
  if (c.recentDataMayChange) notes.add('I dati recenti possono cambiare.');
  for (const period of [c.current, c.previous]) {
    if (period.thresholding) notes.add('Google applica soglie di privacy.');
    if (period.sampled) notes.add('Dati campionati.');
    if (period.otherRow) notes.add('Alcune righe sono raggruppate da Google.');
    if (period.restrictions) notes.add('Alcune metriche sono limitate.');
    if (period.truncated) notes.add('Limite di 5.000 righe per periodo.');
    if (period.emptyReasons?.length)
      notes.add('Google segnala un periodo senza dati.');
  }
  const names = {
    sessions: 'Sessioni',
    totalUsers: 'Utenti',
    engagedSessions: 'Con coinvolgimento',
    keyEvents: 'Eventi chiave totali',
    eventCount: 'Eventi',
    sessionKeyEventRate: 'Tasso evento scelto',
    estimatedSessionsWithKeyEvent: 'Sessioni stimate con evento',
  };
  const columns =
    d.group === 'events'
      ? ['eventCount', 'totalUsers', 'keyEvents']
      : [
          'sessions',
          'engagedSessions',
          'totalUsers',
          'keyEvents',
          ...(d.keyEvent
            ? ['sessionKeyEventRate', 'estimatedSessionsWithKeyEvent']
            : []),
        ];
  const label = {
    events: 'Evento',
    landing: 'Ingresso · dispositivo',
    sources: 'Sorgente / mezzo · canale',
    daily: 'Giorno · precedente',
  };
  function summary(k) {
    const current = d.totals.current?.[k];
    const previous = d.totals.previous?.[k];
    const rate = k === 'sessionKeyEventRate';
    const key = rate ? 'ctr' : k;
    const delta =
      current == null || previous == null
        ? null
        : (current - previous) * (rate ? 100 : 1);
    return `<div class="metric-item">${names[k]}
      <strong>${webNumber(key, current)}</strong>
      <small>da ${webNumber(key, previous)}${
        delta == null ? '' : ' (' + webNumber(key, delta, true) + ')'
      }</small></div>`;
  }
  function row(entry, title) {
    return `<tr><th scope="row" class="web-key">${esc(title)}</th>${columns
      .map((k) => {
        const format = (v) =>
          webNumber(k === 'sessionKeyEventRate' ? 'ctr' : k, v);
        return `<td><strong>${format(
          entry.current?.[k],
        )}</strong><br><small>${format(entry.previous?.[k])}</small></td>`;
      })
      .join('')}</tr>`;
  }
  const range = (r) => webDate(r.startDate) + ' – ' + webDate(r.endDate);
  return `<p class="web-meta"><strong>${range(
    dates.current,
  )}</strong> rispetto a ${range(dates.previous)} · ${esc(d.timeZone)}</p>
  <p class="web-meta">${[
    d.fetchedAt &&
      'Aggiornato il ' + new Date(d.fetchedAt).toLocaleString('it-IT'),
    d.traffic === 'googleOrganic' ? 'Google / organico' : 'Tutto il traffico',
    d.filters?.countryId,
    d.filters?.deviceCategory,
  ]
    .filter(Boolean)
    .map(esc)
    .join(' · ')}</p>
 ${notes.size ? '<p class="web-warning">' + [...notes].join(' ') + '</p>' : ''}
 <div class="metric-grid" aria-label="Totali">${columns
   .map(summary)
   .join('')}</div>
 <small>Il secondo valore in ogni cella si riferisce al periodo precedente.</small>
 <div class="web-scroll" tabindex="0"><table><thead><tr><th>${
   label[d.group]
 }</th>${columns
   .map((k) => '<th>' + names[k] + '</th>')
   .join('')}</tr></thead><tbody>
 ${d.rows
   .map((r) => row(r, gaRowLabel(d.group, r.keys)))
   .join('')}</tbody></table></div>
 <div class="web-actions"><small>${
   d.rowCount
     ? d.offset + 1 + '–' + (d.offset + d.rows.length) + ' di ' + d.rowCount
     : 'Nessuna riga disponibile'
 }</small>
 ${
   d.previousOffset != null
     ? '<button class="text-link" data-prev>← Precedenti</button>'
     : ''
 }
 ${
   d.nextOffset != null
     ? '<button class="text-link" data-next>Successive →</button>'
     : ''
 }</div>
 ${
   d.keyEvent
     ? `<small>Evento scelto · ${esc(
         d.keyEvent,
       )}. Il tasso è la quota di sessioni con almeno un evento scelto. La variazione è in punti percentuali. Il conteggio delle sessioni con evento è stimato dal tasso GA4.</small>`
     : ''
 }
 <small>GA4 calcola i totali separatamente. Uno stesso utente può comparire in più righe. Il trattino indica un dato assente.</small>`;
}
function gaRowLabel(group, keys) {
  if (group === 'events') return keys.eventName;
  if (group === 'daily')
    return [keys.currentDate, keys.previousDate]
      .map((d) => (d ? d.replace(/^(....)(..)(..)$/, '$3/$2/$1') : '—'))
      .join(' · ');
  return Object.values(keys).join(' · ');
}

async function gaPanel(el, brandId) {
  el.textContent = 'Verifica Google Analytics…';
  let site;
  try {
    site = await webCall('brandAnalyticsStatus', { brandId });
  } catch (e) {
    return showError(el, e, () => gaPanel(el, brandId));
  }
  if (!el.isConnected) return;
  if (site.state !== 'connected') {
    el.innerHTML = sourceSetup(site, brandId, 'Google Analytics 4');
    return;
  }
  const events = site.keyEvents || [];
  el.innerHTML = `<div class="section-top"><div><span class="badge">${
    site.environment === 'test' ? 'Test' : 'Produzione'
  }</span> ${esc(site.propertyName)} · ${esc(site.streamName)} · ${esc(
    site.host,
  )}</div><a class="text-link" href="#${esc(
    brandId,
  )}/overview">Gestisci →</a></div>
 <form>
 ${reportPeriod({ custom: false, compare: false, advanced: false })}
 <div class="section-top ga-toolbar">
 <label>Rapporto<select name="group">${webOptions({
   events: 'Eventi ricevuti',
   landing: 'Pagine di ingresso',
   sources: 'Sorgenti',
   daily: 'Giorni',
 })}</select></label>
 <div class="inline"><button class="text-link" type="button" data-match-dates hidden>Usa date Search Console</button>
 <button type="button" class="btn secondary" data-filters aria-expanded="false">Filtri avanzati</button></div></div>
 <div data-options hidden>
 <small>Eventi chiave configurati · ${esc(
   events.join(', ') || 'Nessuno',
 )}. Dati del sito, senza attribuzione alle singole ricerche.</small>
 <div class="web-filters">
 <label>Traffico<select name="traffic">${webOptions({
   all: 'Tutto',
   googleOrganic: 'Google / organico',
 })}</select></label>
 <label>Paese · 2 lettere<input name="countryId" placeholder="IT" pattern="[A-Za-z]{2}"></label>
 <label>Dispositivo<select name="device">${webOptions({
   '': 'Tutti',
   mobile: 'Mobile',
   desktop: 'Desktop',
   tablet: 'Tablet',
 })}</select></label>
 <label>Evento per sessione<select name="keyEvent" disabled><option value="">Nessuno</option>${webOptions(
   Object.fromEntries(events.map((e) => [e, e])),
 )}</select></label>
 <label>Dal<input name="startDate" type="date"></label><label>Al<input name="endDate" type="date"></label>
 <button class="btn">Applica</button><button type="reset" class="text-link">Azzera filtri</button></div>
 <small>Con le date vuote confronti gli ultimi 28 giorni terminati con i 28 precedenti, nel fuso GA4. Le stesse date in Search Console seguono l’ora del Pacifico.</small></div></form><div data-report aria-live="polite"></div>`;
  const form = el.querySelector('form'),
    result = el.querySelector('[data-report]');
  const filters = form.querySelector('[data-filters]');
  const options = form.querySelector('[data-options]');
  let quickDays;
  const period = bindPeriod(form, {
    onPeriod: (n) => {
      quickDays = n;
      form.elements.startDate.value = form.elements.endDate.value = '';
      form.requestSubmit();
    },
  });
  function toggleFilters(open) {
    filters.setAttribute('aria-expanded', String(open));
    options.hidden = !open;
  }
  filters.onclick = () => {
    if (options.hidden) toggleFilters(true);
    else form.requestSubmit();
  };
  form.addEventListener('invalid', () => toggleFilters(true), true);
  form.onreset = () => {
    form.elements.keyEvent.disabled = true;
    quickDays = undefined;
    period.active(28);
    run({});
  };
  const matchDates = form.querySelector('[data-match-dates]');
  const insights = el.parentElement;
  matchDates.hidden = !insights.dataset.startDate;
  matchDates.onclick = () => {
    form.elements.startDate.value = insights.dataset.startDate;
    form.elements.endDate.value = insights.dataset.endDate;
    form.requestSubmit();
  };
  form.elements.group.onchange = () => {
    form.elements.keyEvent.disabled =
      !events.length || form.elements.group.value === 'events';
    if (options.hidden) form.requestSubmit();
  };
  let serial = 0;
  async function run(params) {
    const n = ++serial;
    result.textContent = 'Lettura di Google Analytics…';
    try {
      const d = await webCall('brandAnalyticsReport', {
        brandId,
        version: site.version,
        ...params,
      });
      if (n !== serial) return;
      result.innerHTML = gaResults(d);
      for (const [sel, offset] of [
        ['[data-prev]', d.previousOffset],
        ['[data-next]', d.nextOffset],
      ]) {
        const btn = result.querySelector(sel);
        if (btn) btn.onclick = () => run({ ...params, offset });
      }
    } catch (e) {
      if (n === serial) showError(result, e, () => run(params));
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!options.hidden) {
      toggleFilters(false);
      filters.focus({ preventScroll: true });
    }
    const params = Object.fromEntries(
      [...new FormData(form)].filter(([, v]) => v),
    );
    if (params.startDate || params.endDate) {
      quickDays = undefined;
      period.active(0);
    }
    if (quickDays) params.days = quickDays;
    run(params);
  };
  if (el.initialDays) {
    quickDays = el.initialDays;
    period.active(quickDays);
  }
  await run(quickDays ? { days: quickDays } : {});
}
