// UI, MCP and CLI consume the same versioned, local snapshot.
const storeNames = { apple: 'App Store Connect', play: 'Google Play Console' };
const storeStates = {
  ready: 'Dati disponibili',
  pending: 'In attesa dei report',
  partial: 'Copertura parziale',
  provisional: 'Dati ancora provvisori',
  delayed: 'Aggiornamento in ritardo',
  empty: 'Nessun dato',
  disconnected: 'Da collegare',
  configuration: 'Configurazione da verificare',
  needs_request: 'Attiva i report su Apple',
  denied: 'Accesso negato',
  limited: 'Limite di richieste raggiunto',
  invalid_export: 'Formato del report inatteso',
  no_files: 'File non ancora disponibili',
  unavailable: 'Servizio non disponibile',
  error: 'Errore di sincronizzazione',
  suppressed: 'Dato protetto per privacy',
  zero_denominator: 'Nessun visitatore idoneo',
  previous_zero_denominator: 'Nessun visitatore idoneo nel periodo precedente',
  unsupported: 'Metrica non supportata',
};
const storeGroups = {
  day: 'Giorno',
  source: 'Origine',
  market: 'Mercato',
  term: 'Ricerca',
  campaign: 'Campagna UTM',
};
function storeCall(name, input) {
  const send = [
    'brandStoreApps',
    'brandStoreProjects',
    'brandStoreReport',
  ].includes(name)
    ? analyticsRead
    : api;
  return send('/stores/' + name, {
    method: 'POST',
    body: JSON.stringify(input),
  });
}
function storeValue(value, ratio = false, signed = false) {
  if (value == null) return '—';
  return (
    (value * (ratio ? 100 : 1)).toLocaleString('it-IT', {
      maximumFractionDigits: 2,
      signDisplay: signed ? 'exceptZero' : 'auto',
    }) + (ratio ? (signed ? ' pp' : '%') : '')
  );
}
function storeOptions(items, current) {
  return items
    .map(
      ([value, name]) =>
        `<option value="${esc(value)}"${value === current ? ' selected' : ''}>${esc(name)}</option>`,
    )
    .join('');
}
function storeEndDate(sources) {
  return sources
    .map((s) => s.completeThrough)
    .filter(Boolean)
    .sort()[0];
}
function storeSummary(source) {
  const name = storeNames[source.store];
  const updated = source.lastSuccess
    ? esc(new Date(source.lastSuccess).toLocaleString('it-IT'))
    : '—';
  return `<div class="store-heading"><h3>${name}${reportInfo(name, `<span>${esc(source.nativeId)} · ${esc(source.timeZone)}</span><span>Ultima sincronizzazione riuscita · ${updated}</span>`)}</h3><span class="badge ${source.state === 'ready' ? '' : 'muted'}">${esc(storeStates[source.state] || 'Verifica la fonte')}</span></div>
  <div class="web-meta">Completo fino al ${webDate(source.completeThrough)}</div>`;
}
function storeTrend(report, metric) {
  const values = report.rows.map((r) => r.current[metric.key]);
  const peak = Math.max(0, ...values.filter((v) => v != null));
  const top = Math.max(1, peak);
  return `<figure class="store-trend"><figcaption><span>${esc(metric.label)} · ${values.length} giorni</span><span>Max ${storeValue(peak)}</span></figcaption><div>
    ${values.map((v, i) => `<span title="${webDate(report.rows[i].key)} · ${storeValue(v)}" class="${v === null ? 'no-sample' : ''}" style="height:${v === null ? 100 : (100 * v) / top}%"></span>`).join('')}
    </div><figcaption><span>${webDate(report.dates.current.startDate)}</span><span>${webDate(report.dates.current.endDate)}</span></figcaption></figure>`;
}
function storeCards(report) {
  const main = report.store === 'apple' ? 'firstDownloads' : 'acquisitions';
  const primary = report.metrics.find((m) => m.key === main);
  return `<div class="store-kpis">${[
    primary,
    ...report.metrics.filter((m) => m !== primary),
  ]
    .map((m) => {
      const ratio = m.unit === 'ratio';
      return `<div><span class="stat-label">${esc(m.label)}</span><strong>${storeValue(m.current, ratio)}</strong>
        <small>${m.delta !== null ? storeValue(m.delta, ratio, true) : esc(storeStates[m.state]) + ' · ' + m.measured[0] + '/' + report.applied.days + ' giorni · prima ' + m.measured[1] + '/' + report.applied.days}</small>
        ${reportInfo(m.label, `<span>${esc(m.definition)}</span><span>${rangeLabel(report.dates.current)} <b>${storeValue(m.current, ratio)}</b></span><span>${rangeLabel(report.dates.previous)} <b>${storeValue(m.previous, ratio)}</b></span>`)}
      </div>`;
    })
    .join('')}</div>
  ${report.applied.group === 'day' && report.totalRows === report.rows.length && primary.current !== null ? storeTrend(report, primary) : ''}
  <details class="store-notes"><summary>Definizioni e copertura</summary>
   <p>${esc(report.attribution)} ${esc(report.note)}</p>
   ${report.metrics.map((m) => `<p><b>${esc(m.label)}</b> · ${esc(m.definition)} Giorni con dati · ${m.measured[0]} su ${report.applied.days}, prima ${m.measured[1]}.</p>`).join('')}
   <p>${report.store === 'play' ? 'Impressioni, clic e CTR non inclusi in questo export.' : 'Conversione nativa non disponibile in questo report.'} Attivazione e ritorno richiedono dati di utilizzo dell’app.</p>
   <small>Versione ${report.version} · ${esc(report.sourceId)}</small></details>`;
}
function storeTable(report) {
  const {
    metrics,
    rows,
    offset,
    nextOffset,
    totalRows,
    applied: { group },
  } = report;
  const title = (r) =>
    group === 'day'
      ? webDate(r.key) + ' / ' + webDate(r.prior)
      : group === 'campaign'
        ? JSON.parse(r.key)
            .map((s) => s || '—')
            .join(' / ')
        : r.key;
  return `<div class="store-scroll" tabindex="0" role="region" aria-label="Dettaglio ${storeNames[report.store]}">
  <table><caption>Periodo selezionato / precedente</caption>
    <thead><tr><th>${storeGroups[group]}</th>${metrics.map((m) => `<th>${esc(m.label)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr><th scope="row">${esc(title(r))}</th>${metrics.map((m) => `<td>${storeValue(r.current[m.key], m.unit === 'ratio')} <small>/ ${storeValue(r.previous[m.key], m.unit === 'ratio')}</small></td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>
  <div class="web-actions"><small>${totalRows ? `${offset + 1}–${offset + rows.length} di ${totalRows} · I totali includono tutte le pagine.` : 'Nessuna riga disponibile.'} Il trattino indica un dato assente.</small>
    ${offset ? '<button class="text-link" data-prev>← Precedenti</button>' : ''}
    ${nextOffset !== null ? '<button class="text-link" data-next>Successive →</button>' : ''}</div>`;
}
async function storePanel(el, brandId) {
  const title = `<div class="section-top"><h3>App collegate</h3><button class="text-link" data-refresh>Aggiorna stato</button></div>`;
  const names = Object.keys(storeNames);
  const empty = (
    key,
  ) => `<div><h3>${storeNames[key]}</h3><span class="badge muted">Da collegare</span>
      <p>${key === 'apple' ? 'Abilita i report Analytics per questa app e configura la chiave di lettura sul server.' : 'Autorizza l’account di servizio e configura il bucket dei report sul server.'}</p></div>`;
  let serial = 0,
    appId,
    active = 'both',
    days = el.initialDays || 28,
    market = '',
    end = '';
  const find = (s) => el.querySelector(s);
  async function load(refresh = false) {
    const keep = refresh === true && find('[data-refresh]');
    const done = keep && reportRefresh(keep);
    const n = keep ? serial : ++serial;
    if (!keep) el.innerHTML = reportSkeleton('stores', { controls: true });
    try {
      const data = await storeCall('brandStoreApps', { brandId });
      if (n !== serial) {
        if (done) done();
        return;
      }
      el.innerHTML =
        title +
        (state.canManageTeam
          ? '<details class="store-manage"><summary>Gestisci progetti</summary><div data-projects></div></details>'
          : '') +
        '<div data-setup></div>';
      find('[data-refresh]').onclick = () => load(true);
      const manage = find('.store-manage');
      if (manage)
        manage.ontoggle = () => {
          const target = manage.querySelector('[data-projects]');
          if (manage.open && !target.childNodes.length)
            manageStoreProjects(target, brandId, load);
        };
      if (!data.apps.length) {
        find('[data-setup]').innerHTML =
          `<div class="store-list">${names.map(empty).join('')}</div>`;
        return;
      }
      function selectApp(id) {
        const app = data.apps.find((a) => a.appId === id) || data.apps[0];
        if (appId !== app.appId) {
          market =
            !appId && el.initialStore
              ? el.initialStore.market
              : app.market || '';
          end = '';
          active = 'both';
        }
        appId = app.appId;
        if (!app.sources.some((s) => s.store === active)) active = 'both';
        const markets = new Set(app.sources.flatMap((s) => s.filters.markets));
        if (market) markets.add(market);
        find('[data-setup]').innerHTML = `${reportPeriod({
          days,
          custom: false,
          compare: false,
          leading: `<label class="inline-sort">App<select data-app>${storeOptions(
            data.apps.map((a) => [a.appId, a.name]),
            appId,
          )}</select></label><label class="inline-sort">Mercato<select data-market>${storeOptions([['', 'Tutti i mercati'], ...[...markets].sort().map((m) => [m, m === 'ZZ' ? 'Non attribuito' : m])], market)}</select></label>`,
        })}<div class="web-filters advanced-grid" data-advanced hidden>
          <label>Fine periodo<input data-end type="date" value="${esc(end)}"></label></div>
          <div class="web-actions store-switch">${[['both', 'Riepilogo'], ...app.sources.map((s) => [s.store, s.store === 'apple' ? 'App Store' : 'Google Play'])].map(([key, label]) => `<button type="button" class="btn secondary" data-store="${key}">${label}</button>`).join('')}</div>
          <div data-period class="web-meta"></div><div data-results aria-live="polite"></div>`;
        find('[data-app]').onchange = (e) => selectApp(e.target.value);
        find('[data-market]').onchange = (e) => {
          market = e.target.value;
          show();
        };
        const period = bindPeriod(find('[data-setup]'), {
          days,
          advanced: find('[data-advanced]'),
          onPeriod: (n) => {
            days = n;
            show();
          },
        });
        find('[data-end]').onchange = (e) => {
          end = e.target.value;
          show();
        };
        for (const btn of el.querySelectorAll('[data-store]'))
          btn.onclick = () => {
            active = btn.dataset.store;
            show();
          };
        function show(group = 'day', offset = 0) {
          const seq = ++serial;
          const both = active === 'both';
          const selected = app.sources.filter(
            (s) => both || s.store === active,
          );
          const endDate = end || storeEndDate(selected);
          find('[data-end]').value = endDate || '';
          for (const btn of el.querySelectorAll('[data-store]'))
            btn.setAttribute(
              'aria-pressed',
              String(btn.dataset.store === active),
            );
          const results = find('[data-results]');
          results.className = both ? 'store-list' : '';
          results.replaceChildren();
          const note = find('[data-period]');
          note.textContent = endDate
            ? (end ? 'Data scelta' : 'Ultima data completa') +
              ' · confronto con i ' +
              days +
              ' giorni precedenti'
            : 'Ultimo periodo disponibile per fonte';
          note.textContent += market
            ? ' · Mercato ' + market
            : ' · Tutti i mercati';
          const reset = (label, clear) => {
            const button = document.createElement('button');
            button.className = 'text-link';
            button.textContent = label;
            button.onclick = () => {
              clear();
              show();
            };
            note.append(' · ', button);
          };
          if (market)
            reset('Vedi tutti i mercati', () => {
              market = find('[data-market]').value = '';
            });
          if (end)
            reset('Usa data automatica', () => {
              end = '';
            });
          for (const key of both ? names : [active]) {
            const source = selected.find((s) => s.store === key);
            if (!source) {
              results.insertAdjacentHTML('beforeend', empty(key));
              continue;
            }
            const box = document.createElement('div');
            box.className = 'store-report';
            results.append(box);
            const enabled = source.filters.groups.filter(
              (g) =>
                !(
                  market &&
                  (g === 'market' || (source.store === 'play' && g !== 'day'))
                ),
            );
            box.innerHTML =
              storeSummary(source) +
              (!both
                ? `<div class="web-actions"><label>Dettaglio <select data-group>${storeOptions(
                    enabled.map((g) => [g, storeGroups[g]]),
                    group,
                  )}</select></label>
            ${state.canManageTeam ? '<button class="text-link" data-sync>Sincronizza ora</button>' : ''}</div>
            ${market && key === 'play' ? '<small>Seleziona tutti i mercati per vedere le origini di traffico.</small>' : ''}`
                : '') +
              '<div data-body></div>';
            const scope = {
              brandId,
              sourceId: source.sourceId,
              version: source.version,
            };
            const body = box.querySelector('[data-body]');
            const selector = box.querySelector('[data-group]');
            if (selector) selector.onchange = () => show(selector.value);
            const sync = box.querySelector('[data-sync]');
            if (sync)
              sync.onclick = async () => {
                sync.disabled = true;
                sync.textContent = 'Sincronizzazione…';
                try {
                  await storeCall('brandStoreSync', scope);
                  if (seq === serial) await load();
                } catch (e) {
                  if (seq === serial) {
                    sync.disabled = false;
                    sync.textContent = 'Sincronizza ora';
                    showError(
                      body,
                      ['SyntaxError', 'TypeError', 'AbortError'].includes(
                        e.name,
                      )
                        ? Error(
                            'Esito della sincronizzazione incerto. Aggiorna lo stato prima di riprovare.',
                          )
                        : e,
                      load,
                    );
                  }
                }
              };
            if (!source.lastSuccess) {
              body.textContent =
                'Nessun report importato. Controlla lo stato della fonte.';
              continue;
            }
            const limit = both ? days : 14;
            function readReport() {
              body.innerHTML = reportSkeleton('store', {
                label: storeNames[key],
                count: key === 'apple' ? 4 : 3,
                chart: group === 'day' && days <= limit,
                table: !both,
              });
              storeCall('brandStoreReport', {
                ...scope,
                days,
                endDate,
                market: market || undefined,
                group,
                limit,
                offset,
              })
                .then((report) => {
                  if (seq !== serial) return;
                  if (endDate) period.display(report.dates);
                  if (source.state === 'ready') {
                    const badge = box.querySelector('.store-heading .badge');
                    const empty = report.metrics.every(
                      (m) => m.current == null,
                    );
                    badge.textContent = empty
                      ? 'Nessun dato con questi filtri'
                      : storeStates.ready;
                    badge.classList.toggle('muted', empty);
                  }
                  body.innerHTML =
                    (endDate
                      ? ''
                      : `<p class="web-meta">${shortRange(report.dates.current)}</p>`) +
                    storeCards(report) +
                    (both ? '' : storeTable(report));
                  const prev = body.querySelector('[data-prev]'),
                    next = body.querySelector('[data-next]');
                  if (prev)
                    prev.onclick = () =>
                      show(group, Math.max(0, offset - limit));
                  if (next) next.onclick = () => show(group, report.nextOffset);
                })
                .catch((e) => {
                  if (seq === serial)
                    showError(
                      body,
                      e,
                      reportInvalidated(e) ? () => load() : readReport,
                    );
                });
            }
            readReport();
          }
        }
        show();
      }
      selectApp(appId || el.initialStore?.appId);
    } catch (e) {
      if (done && keep.isConnected && (n !== serial || !reportInvalidated(e)))
        done(n === serial ? e : null);
      else if (n === serial) showError(el, e, () => load());
    }
  }
  await load();
}

// The catalog is only available to administrators. Brand readers receive
// materialized reports and never see other brands' or unassigned projects.
async function manageStoreProjects(box, brandId, reload) {
  box.innerHTML = reportSkeleton('projects');
  const retry = () => manageStoreProjects(box, brandId, reload);
  let result;
  try {
    result = await storeCall('brandStoreProjects', { brandId });
  } catch (e) {
    return showError(box, e, retry);
  }
  const { projects, configured } = result;
  const brandName = (id) =>
    state.brands.find((b) => b.id === id)?.data.name || 'Brand archiviato';
  const available = projects.filter((p) => !p.brandId || p.brandId === brandId);
  const providers = Object.entries(storeNames)
    .map(
      ([k, name]) =>
        name + ' · ' + (configured[k] ? 'configurato' : 'da configurare'),
    )
    .join('   /   ');
  box.innerHTML = `<p class="web-meta">${esc(providers)}</p>
    <p>Le credenziali di lettura sono condivise nel workspace. Solo il brand collegato vede i report di un progetto.</p>
    <div data-project-list></div>
    <button class="text-link" type="button" data-new-project>+ Registra progetto</button>
    <div data-editor></div><div role="status" data-feedback></div>`;
  const editor = box.querySelector('[data-editor]');
  const feedback = box.querySelector('[data-feedback]');
  let busy = false;
  async function save(action, item, project) {
    if (busy) return;
    busy = true;
    feedback.textContent = 'Salvataggio…';
    try {
      await storeCall('brandStoreAssign', {
        brandId,
        action,
        appId: item?.appId,
        version: item?.version ?? 0,
        project,
        confirm: true,
      });
      await reload();
      toast(
        action === 'unlink'
          ? 'Progetto scollegato. Ora puoi assegnarlo a un altro brand.'
          : 'Progetto collegato a ' + brandName(brandId) + '.',
      );
    } catch (error) {
      showError(feedback, error, retry);
    } finally {
      busy = false;
    }
  }
  function edit(item) {
    const p = item?.project || {};
    editor.innerHTML = `<form class="store-editor">
      <strong>${item ? 'Modifica progetto' : 'Nuovo progetto'} · ${esc(brandName(brandId))}</strong>
      <div class="web-filters store-fields">
        <label>Nome progetto<input name="name" required maxlength="100" value="${esc(p.name || '')}"></label>
        <label>Mercato iniziale<input name="market" maxlength="2" placeholder="IT" value="${esc(p.market || '')}"></label>
        <label>ID Apple<input name="appleId" inputmode="numeric" placeholder="ID numerico" value="${esc(p.appleId || '')}"></label>
        <label>Pacchetto Android<input name="playId" placeholder="it.esempio.app" value="${esc(p.playId || '')}"></label>
      </div>
      <label>ID richieste Analytics Apple (facoltativi)<input name="requests" placeholder="ID ricorrente, ID storico" value="${esc((p.appleRequests || []).join(', '))}"></label>
      <small>Compila almeno uno dei due store. Usa solo identificativi pubblici dell’app e ID delle richieste. Le chiavi rimangono sul server.</small>
      <div class="web-actions"><button type="submit" class="btn">${item ? 'Salva modifiche' : 'Collega al brand'}</button>
      <button type="button" class="text-link" data-cancel>Annulla</button></div></form>`;
    const form = editor.querySelector('form');
    form.elements.namedItem('name').focus();
    form.querySelector('[data-cancel]').onclick = () =>
      editor.replaceChildren();
    form.onsubmit = (e) => {
      e.preventDefault();
      const value = (k) => form.elements.namedItem(k).value.trim() || undefined;
      const project = {
        name: value('name'),
        market: value('market')?.toUpperCase(),
        appleId: value('appleId'),
        playId: value('playId'),
        appleRequests: value('requests')
          ?.split(/[,\s]+/)
          .filter(Boolean),
      };
      if (!project.appleId && !project.playId) {
        feedback.textContent = 'Inserisci un ID Apple o un pacchetto Android.';
        return;
      }
      if (
        item &&
        (p.appleId !== project.appleId || p.playId !== project.playId) &&
        !confirm(
          'I report delle app sostituite non saranno più visibili. Salvare i nuovi ID?',
        )
      )
        return;
      save(item ? 'edit' : 'create', item, project);
    };
  }
  box.querySelector('[data-new-project]').onclick = () => edit();
  for (const item of available) {
    const p = item.project;
    const row = document.createElement('div');
    row.className = 'store-assignment';
    row.innerHTML = `<div><strong>${esc(p.name)}</strong> · ${item.brandId ? 'Collegato' : 'Disponibile'}<br>
      <small>${esc([p.appleId, p.playId].filter(Boolean).join(' · '))}</small></div>
      <div class="web-actions">${item.brandId ? '<button class="text-link" data-edit>Modifica</button><button class="text-link" data-unlink>Scollega</button>' : '<button class="text-link" data-link>Collega al brand</button>'}</div>`;
    if (item.brandId) {
      row.querySelector('[data-edit]').onclick = () => edit(item);
      row.querySelector('[data-unlink]').onclick = () => {
        if (
          confirm(
            'Scollegare ' +
              p.name +
              ' da ' +
              brandName(brandId) +
              '? I report verranno nascosti.',
          )
        )
          save('unlink', item);
      };
    } else row.querySelector('[data-link]').onclick = () => save('link', item);
    box.querySelector('[data-project-list]').append(row);
  }
  const elsewhere = projects.filter((p) => p.brandId && p.brandId !== brandId);
  if (elsewhere.length) {
    const info = document.createElement('p');
    info.className = 'web-meta';
    info.textContent =
      'Per spostare un progetto scollegalo prima dal brand attuale. ' +
      elsewhere
        .map((p) => p.project.name + ' → ' + brandName(p.brandId))
        .join(' · ');
    box.append(info);
  }
}
