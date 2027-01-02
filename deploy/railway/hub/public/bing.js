// The site grant belongs to the brand. Interactive consent stays in the owner UI.
async function bingSettings(el, brandId, guarded, choose = false) {
  const title = '<h2>Bing Webmaster Tools</h2>';
  const url = new URL(location.href),
    outcome = url.searchParams.get('bing');
  if (outcome) {
    url.searchParams.delete('bing');
    history.replaceState(null, '', url);
    const message = {
      cancelled: 'Collegamento Bing annullato.',
      unavailable:
        'Bing non ha restituito siti verificati per questo brand. Controlla dominio e account.',
      expired:
        'Autorizzazione scaduta o sito modificato. Ripeti il collegamento.',
      failed: 'Collegamento non riuscito. Verifica consenso e client Bing.',
      select: 'Accesso confermato. Scegli il sito Bing da collegare.',
    }[outcome];
    if (typeof message === 'string') toast(message, outcome !== 'select');
  }
  el.innerHTML = title + reportSkeleton('source', { label: 'Bing' });
  const refresh = (pick = false) => bingSettings(el, brandId, guarded, pick);
  try {
    const site = await webCall('brandBingStatus', { brandId, localOnly: true });
    if (!el.isConnected) return;
    const connected = site.state === 'connected',
      owner = state.canManageTeam;
    const snapshot = site.snapshots?.find((row) => row.group === 'daily');
    const failure = site.snapshots?.find((row) => row.error);
    const current = {
      brandId,
      version: site.version,
      brandVersion: site.brandVersion,
    };
    el.innerHTML = `<div class="section-top">${title}<span class="badge">Sola lettura</span></div>
     <strong>${esc(
       site.siteUrl || site.website || 'Sito da configurare'
     )}</strong>
     <p class="small">${
       !site.website
         ? 'Salva il sito web del brand per attivare i report.'
         : connected
         ? 'Sito collegato. I report di base si aggiornano ogni sei ore.'
         : site.state === 'website_changed'
         ? 'Il sito è cambiato. Verifica il nuovo indirizzo prima di ricollegare Bing.'
         : 'Collega un sito verificato per seguire visibilità, indicizzazione e link.'
     }</p>
     ${
       connected && snapshot?.latest
         ? `<p class="web-meta">Ultimo giorno Bing · ${esc(
             webDate(snapshot.latest)
           )}</p>`
         : ''
     }
     ${
       failure ? `<p class="web-warning">${esc(failure.error.message)}</p>` : ''
     }
     <div data-choice></div>
     <div class="web-actions">
     ${
       connected
         ? `<a class="btn secondary" href="#analytics/bing/${esc(
             brandId
           )}">Apri Bing e GA4</a>`
         : ''
     }
     ${
       owner && site.website
         ? site.configured
           ? `<button class="text-link" data-authorize>${
               site.siteId ? 'Ricollega' : 'Collega'
             } Bing ↗</button>`
           : '<span class="small">Client OAuth Bing da configurare sul server.</span>'
         : ''
     }
     ${
       owner && connected && !site.selectSite && site.configured
         ? '<button class="text-link" data-sites>Scegli sito</button>'
         : ''
     }
     ${
       owner && (site.siteId || site.selectSite)
         ? '<button class="text-link" data-disconnect>Scollega</button>'
         : ''
     }
     ${
       !owner && !connected
         ? '<span class="small">Chiedi a un amministratore di collegare Bing.</span>'
         : ''
     }</div>`;
    if (!owner) return;
    if (outcome === 'select') el.scrollIntoView?.({ block: 'center' });
    function bind(selector, fn) {
      const button = el.querySelector(selector);
      if (button)
        button.onclick = guarded(async () => {
          button.disabled = true;
          try {
            await fn();
          } catch (e) {
            toast(e.message, true);
          } finally {
            button.disabled = false;
          }
        });
    }
    bind('[data-authorize]', async () =>
      location.assign((await webCall('bing-start', current)).url)
    );
    bind('[data-sites]', () => refresh(true));
    bind('[data-disconnect]', async () => {
      if (
        !confirm(
          'Scollegare Bing ed eliminare lo storico e i file Bing del brand da Brand Folio?'
        )
      )
        return;
      await webCall('brandBingConnect', {
        ...current,
        siteUrl: null,
        confirm: true,
      });
      await refresh();
    });
    if (!choose && !site.selectSite) return;
    const box = el.querySelector('[data-choice]');
    box.innerHTML = reportSkeleton('source', { label: 'Siti verificati' });
    try {
      const d = await webCall('brandBingSites', { brandId });
      if (!d.sites.length) {
        box.textContent =
          'Nessun sito verificato disponibile. Rinnova il consenso.';
        return;
      }
      box.innerHTML = `<label class="field">Sito verificato<select required><option value="">Scegli sito…</option>${d.sites
        .map((s) => `<option value="${esc(s)}">${esc(s)}</option>`)
        .join('')}</select></label>
       <button class="btn" data-associate>Associa sito</button>`;
      bind('[data-associate]', async () => {
        const siteUrl = box.querySelector('select').value;
        if (!siteUrl) return toast('Scegli un sito.', true);
        const change =
          !!d.siteId && (d.siteUrl !== siteUrl || d.state !== 'connected');
        if (
          change &&
          !confirm(
            'Cambiare sito ed eliminare lo storico Bing e i file importati per il sito precedente?'
          )
        )
          return;
        await webCall('brandBingConnect', {
          brandId,
          brandVersion: d.brandVersion,
          version: d.version,
          siteUrl,
          source: d.source,
          confirm: change,
        });
        await refresh();
      });
    } catch (e) {
      showError(box, e, () => refresh(true));
    }
  } catch (e) {
    showError(el, e, () => refresh());
  }
}

const bingLabels = {
  date: 'Giorno',
  previousDate: 'Giorno precedente',
  query: 'Ricerca',
  page: 'Pagina',
  impressions: 'Impressioni',
  clicks: 'Clic',
  ctr: 'CTR',
  position: 'Posizione impressioni',
  clickPosition: 'Posizione clic',
  labels: 'Date Bing',
  inIndex: 'Pagine in indice',
  crawledPages: 'Pagine scansionate',
  crawlErrors: 'Errori di scansione',
  blockedByRobotsTxt: 'Bloccate da robots.txt',
  containsMalware: 'Con malware',
  allOtherCodes: 'Altri codici',
  inLinks: 'Link in entrata',
  httpCode: 'HTTP',
  httpStatus: 'Stato HTTP',
  issues: 'Problemi',
  url: 'URL',
  status: 'Stato',
  type: 'Tipo',
  urlCount: 'URL rilevati',
  fileSize: 'Byte',
  compressed: 'Compresso',
  lastCrawled: 'Ultima scansione',
  submitted: 'Invio',
  count: 'Link',
  anchorText: 'Testo del link',
  anchorCount: 'Ancore',
  isPage: 'Pagina',
  documentSize: 'Byte',
  totalChildUrlCount: 'URL figli',
  discoveryDate: 'Scoperta',
  country: 'Paese',
  language: 'Lingua',
  sessions: 'Sessioni',
  engagedSessions: 'Con coinvolgimento',
  keyEvents: 'Eventi chiave',
  sessionKeyEventRate: 'Sessioni con evento',
  broadImpressions: 'Impressioni estese',
};
function bingWarning(d) {
  const c = d.coverage || {},
    messages = [];
  if (d.error)
    messages.push(
      'Aggiornamento non riuscito. Sono visibili gli ultimi dati salvati. ' +
        d.error.message
    );
  if (d.emptyResponse)
    messages.push(
      'L’ultima risposta Bing era vuota. Eventuali dati visibili provengono dallo storico.'
    );
  if (c.truncated) messages.push('Storico troncato.');
  if (c.labelsOnly) {
    messages.push(
      'Solo le principali righe web. Le date indicano i blocchi settimanali restituiti da Bing. I dettagli possono coprire solo parte del traffico.'
    );
    if (c.current.incompleteWeeks || c.previous?.incompleteWeeks)
      messages.push('Periodo o copertura settimanale incompleti.');
  }
  if (c.export)
    messages.push(
      'Esportazione manuale. Colonne e valori sono quelli del file. Il periodo è dichiarato da chi lo ha importato.'
    );
  for (const [key, text] of [
    ['current', 'Periodo scelto'],
    ['previous', 'Periodo precedente'],
  ]) {
    const n = c[key]?.missing?.length;
    if (n)
      messages.push(
        text +
          ' con ' +
          n +
          ' giorni mancanti. I totali includono solo i dati disponibili.'
      );
  }
  return messages.length
    ? `<p class="web-warning">${esc(messages.join(' '))}</p>`
    : '';
}
function bingMeta(d) {
  const dates = d.dates;
  return `<p class="web-meta">${esc(
    [
      dates && rangeLabel(dates.current),
      dates?.previous && 'precedente ' + rangeLabel(dates.previous),
      d.timeZone,
      d.fetchedAt &&
        'Rilevazione ' + new Date(d.fetchedAt).toLocaleString('it-IT'),
    ]
      .filter(Boolean)
      .join(' · ')
  )}</p>`;
}
function bingCards(d, keys) {
  return (
    '<div class="metric-grid">' +
    keys
      .map((k) =>
        metricCard({
          label: bingLabels[k],
          value: d.totals.current?.[k],
          before:
            d.coverage.partial || !d.dates.previous
              ? null
              : d.totals.previous?.[k],
          kind: k === 'sessionKeyEventRate' ? 'ctr' : k,
          dates: d.dates,
        })
      )
      .join('') +
    '</div>'
  );
}
function bingTable(columns, rows) {
  if (!rows.length)
    return '<p class="small">Dati insufficienti per questo rapporto.</p>';
  return `<div class="web-scroll" tabindex="0"><table><thead><tr>${columns
    .map((c) => `<th scope="col">${esc(c)}</th>`)
    .join('')}</tr></thead><tbody>${rows
    .map(
      (cells) =>
        `<tr>${cells
          .map((v, i) =>
            i ? `<td>${v}</td>` : `<th scope="row" class="web-key">${v}</th>`
          )
          .join('')}</tr>`
    )
    .join('')}</tbody></table></div>`;
}
function bingCell(k, v) {
  if (v == null || v === '') return '—';
  if (Array.isArray(v)) return esc(v.map(webDate).join(' · '));
  if (typeof v === 'number') return esc(webNumber(k, v));
  if (typeof v === 'boolean') return v ? 'Sì' : 'No';
  return esc(v);
}
function bingValues(d) {
  if (d.columns)
    return bingTable(
      d.columns,
      d.rows.map((r) => r.map((v) => bingCell('', v)))
    );
  const nested = !!d.totals;
  const keys = nested
    ? d.granularity === 'weekly'
      ? [d.group]
      : ['date']
    : Object.keys(d.rows[0] || {});
  const metrics = !nested
    ? []
    : d.group === 'crawl'
    ? Object.keys(
        d.rows.find((r) => r.current || r.previous)?.current ||
          d.rows.find((r) => r.previous)?.previous ||
          {}
      ).filter((k) => k !== 'date')
    : [
        'impressions',
        'clicks',
        'ctr',
        ...(d.granularity === 'weekly'
          ? [
              'labels',
              ...(d.group === 'position' ? [] : ['position', 'clickPosition']),
            ]
          : []),
      ];
  const columns = [...keys, ...metrics].map((k) =>
    d.group === 'position' && k === 'position'
      ? 'Posizione'
      : bingLabels[k] || k.replace(/^code/, 'HTTP ')
  );
  const pair = (current, previous) =>
    current + (d.dates?.previous ? `<br><small>${previous}</small>` : '');
  return (
    (d.dates?.previous
      ? '<small>Periodo scelto e, sotto, periodo precedente. Il trattino indica un dato assente.</small>'
      : '') +
    bingTable(
      columns,
      d.rows.map((r, i) => [
        ...keys.map((k) => {
          if (!nested) return bingCell(k, r[k]);
          if (k === 'date')
            return pair(webDate(r.keys.date), webDate(r.keys.previousDate));
          const label = bingCell(k, r.keys[k]);
          return k === 'position'
            ? label
            : `<button type="button" class="text-link" data-pivot="${i}">${label}</button>`;
        }),
        ...metrics.map((k) =>
          pair(bingCell(k, r.current?.[k]), bingCell(k, r.previous?.[k]))
        ),
      ])
    )
  );
}
function bingPager(box, d, read) {
  const buttons = [
    ['previousOffset', '← Righe precedenti'],
    ['nextOffset', 'Righe successive →'],
    ['previousProviderPage', '← Pagina Bing'],
    ['nextProviderPage', 'Pagina Bing →'],
  ];
  const page = d.coverage?.providerPage;
  const offsets = {
    ...d,
    previousProviderPage: page > 0 ? page - 1 : null,
    nextProviderPage: d.coverage?.nextProviderPage,
  };
  box.innerHTML = `<div class="web-actions"><small>${
    page != null ? 'Pagina Bing ' + (page + 1) + ' · ' : ''
  }</small></div>`;
  const actions = box.firstElementChild;
  if (d.rowCount)
    actions.querySelector('small').textContent +=
      d.offset + 1 + '–' + (d.offset + d.rows.length) + ' di ' + d.rowCount;
  for (const [key, label] of buttons) {
    if (offsets[key] == null) continue;
    const btn = document.createElement('button');
    btn.className = 'text-link';
    btn.textContent = label;
    btn.type = 'button';
    btn.onclick = () =>
      read(
        key.endsWith('Offset')
          ? { offset: offsets[key], reportId: d.reportId }
          : { providerPage: offsets[key] }
      );
    actions.append(btn);
  }
}

async function bingGaPanel(box, brandId, dates, keyEvent, linked) {
  box.innerHTML = reportSkeleton('source', { label: 'GA4' });
  try {
    const site = await webCall('brandAnalyticsStatus', {
      brandId,
      localOnly: true,
    });
    if (!box.isConnected) return;
    if (site.state !== 'connected') {
      box.innerHTML = sourceSetup(site, brandId, 'GA4');
      return;
    }
    const input = {
      brandId,
      version: site.version,
      group: 'daily',
      traffic: 'bingOrganic',
      keyEvent,
      ...dates.current,
    };
    const d = await webCall('brandAnalyticsReport', input);
    if (!box.isConnected) return;
    if (d.nextOffset != null) {
      const next = await webCall('brandAnalyticsReport', {
        ...input,
        offset: d.nextOffset,
      });
      d.rows.push(...next.rows);
    }
    if (!dates.previous) d.dates.previous = null;
    const series = Object.keys(d.dates)
      .filter((key) => d.dates[key])
      .map((side) => {
        const counts = new Map(
          d.rows.map((row) => [row.keys[side + 'Date'], row[side]?.sessions])
        );
        return {
          label: rangeLabel(d.dates[side]),
          prior: side === 'previous',
          points: chartDates(d.dates[side]).map((date) => ({
            date,
            value: counts.get(date.replaceAll('-', '')) ?? null,
          })),
        };
      });
    const uncertain = Object.values(d.coverage).some(
      (p) =>
        p?.thresholding ||
        p?.sampled ||
        p?.restrictions ||
        p?.otherRow ||
        p?.truncated
    );
    const empty = !d.rows.some((row) => row.current);
    const events = d.keyEvents || [];
    box.innerHTML =
      (d.environment === 'test'
        ? '<div class="data-note">Ambiente di test</div>'
        : '') +
      bingMeta(d) +
      (uncertain
        ? '<p class="web-warning">Google segnala soglie, campionamento o righe limitate.</p>'
        : '') +
      (empty
        ? '<p class="web-warning">Dati insufficienti. Nessuna riga Bing per il periodo. Consenso e soglie possono incidere sulla misurazione.</p>'
        : '') +
      bingCards(d, [
        'sessions',
        'engagedSessions',
        keyEvent ? 'sessionKeyEventRate' : 'keyEvents',
      ]) +
      '<div data-chart></div>' +
      (events.length
        ? `<div class="web-filters"><label>Evento chiave GA4<select name="keyEvent"><option value="">Tutti gli eventi chiave</option>${events
            .map(
              (e) =>
                `<option value="${esc(e)}" ${
                  e === keyEvent ? 'selected' : ''
                }>${esc(e)}</option>`
            )
            .join('')}</select></label></div>${
            keyEvent
              ? '<small>Quota delle sessioni con almeno un evento selezionato.</small>'
              : ''
          }`
        : '');
    if (events.length)
      box.querySelector('select').onchange = (e) =>
        bingGaPanel(box, brandId, dates, e.target.value || undefined, linked);
    reportChart(box.querySelector('[data-chart]'), {
      title: 'Sessioni da Bing organico',
      series,
    });
    if (linked?.box.isConnected) {
      const sessions = new Map(series[0].points.map((r) => [r.date, r.value]));
      linked.box.innerHTML = bingTable(
        [
          'Giorno',
          'Impressioni Bing',
          'Clic Bing',
          'CTR Bing',
          'Sessioni GA4 · Bing organico',
        ],
        linked.trend.map((r) => [
          webDate(r.date),
          ...['impressions', 'clicks', 'ctr'].map((k) =>
            bingCell(k, r.metrics?.[k])
          ),
          bingCell('sessions', sessions.get(r.date)),
        ])
      );
    }
  } catch (e) {
    showError(box, e, () =>
      bingGaPanel(box, brandId, dates, undefined, linked)
    );
  }
}
const bingReports = {
  daily: { daily: 'Visibilità e visite' },
  query: {
    query: 'Ricerche',
    page: 'Pagine',
    position: 'Posizioni per pagina e ricerca',
  },
  crawl: {
    crawl: 'Indice e scansione',
    issues: 'Problemi di scansione',
    sitemaps: 'Sitemap',
    links: 'Link in entrata',
    url: 'Ispeziona URL',
    traffic: 'Traffico URL',
    children: 'URL figli',
  },
  keywords: {
    keywords: 'Volume di ricerca',
    history: 'Storico disponibile',
    related: 'Ricerche correlate',
  },
};
async function bingPanel(el, brandId) {
  el.innerHTML = reportSkeleton('bing', { controls: true });
  try {
    const site = await webCall('brandBingStatus', { brandId, localOnly: true });
    if (!el.isConnected) return;
    if (site.state !== 'connected') {
      el.innerHTML = sourceSetup(site, brandId, 'Bing Webmaster Tools');
      return;
    }
    const base = { brandId, version: site.version };
    const tabs = {
      daily: 'Bing e GA4',
      query: 'Pagine e ricerche',
      crawl: 'Indice e link',
      keywords: 'Parole chiave',
      files: 'Citazioni AI e file',
    };
    el.innerHTML = `<div class="section-top"><strong>${esc(
      site.siteUrl
    )}</strong><a class="text-link" href="#${esc(
      brandId
    )}/overview">Gestisci Bing</a></div>
    <div class="bing-tabs" role="group" aria-label="Report Bing">${Object.entries(
      tabs
    )
      .map(
        ([k, label]) =>
          `<button type="button" data-bing-tab="${k}">${label}</button>`
      )
      .join('')}</div>
    <div data-bing-body></div>`;
    const body = el.querySelector('[data-bing-body]');
    const choices = el.querySelectorAll('[data-bing-tab]');
    let period = { days: el.initialDays || 28 },
      compare = true;
    function select(tab, group = tab, prefill = {}) {
      for (const b of choices)
        b.setAttribute('aria-pressed', String(b.dataset.bingTab === tab));
      body.replaceChildren();
      const area = document.createElement('div');
      body.append(area);
      if (tab === 'files') {
        bingFiles(area, base, site.siteUrl);
        return;
      }
      const daily = group === 'daily',
        research = tab === 'keywords';
      const timed =
        daily ||
        tab === 'query' ||
        group === 'crawl' ||
        (research && group !== 'history');
      const url = [
        'query',
        'position',
        'sitemaps',
        'links',
        'url',
        'traffic',
        'children',
      ].includes(group);
      const required = ['url', 'position', 'traffic', 'children'].includes(
        group
      );
      const query = research || ['position', 'page'].includes(group);
      const hint = {
        daily:
          'I clic includono tutte le superfici Bing, anche la chat. GA4 misura le sessioni web da bing / organic. Le fonti possono usare fusi diversi.',
        query:
          'Seleziona una ricerca o una pagina per esplorare i risultati collegati. Le posizioni medie sono ponderate per impressioni o clic.',
        crawl:
          'Segui l’indicizzazione nel tempo e controlla i problemi segnalati da Bing. I dettagli URL e link mostrano lo stato restituito al momento della lettura. I link possono essere parziali.',
        keywords:
          'Stima della domanda nel mercato scelto. Questi volumi riguardano il mercato nel suo insieme.',
      }[tab];
      area.innerHTML = `<p class="small">${hint}</p><form>
      ${
        timed
          ? reportPeriod({
              days: period.days || 0,
              advanced: false,
              compare: !research,
            })
          : ''
      }
      <div class="web-filters">
      ${
        daily
          ? ''
          : `<label>Rapporto<select name="group">${webOptions(
              bingReports[tab],
              group
            )}</select></label>`
      }
      ${
        url
          ? `<label>${group === 'sitemaps' ? 'URL sitemap' : 'URL'}${
              required ? '' : ' (facoltativo)'
            }<input type="url" name="url" ${
              required ? 'required' : ''
            } value="${esc(prefill.url || '')}" placeholder="${esc(
              site.siteUrl
            )}"></label>`
          : ''
      }
      ${
        query
          ? `<label>Ricerca${
              group === 'page' ? ' (facoltativa)' : ''
            }<input name="query" ${
              group === 'page' ? '' : 'required'
            } value="${esc(prefill.query || '')}"></label>`
          : ''
      }
      ${
        research
          ? '<label>Paese<input name="country" required maxlength="2" value="IT"></label><label>Lingua<input name="language" required maxlength="5" value="it-IT"></label>'
          : ''
      }
      ${!daily ? '<button class="btn" type="submit">Mostra</button>' : ''}
      </div></form><div data-output aria-live="polite"></div>`;
      const form = area.querySelector('form'),
        out = area.querySelector('[data-output]');
      if (!daily)
        form.elements.group.onchange = () =>
          select(tab, form.elements.group.value);
      const toggle = form.querySelector('[data-compare]');
      if (toggle) toggle.checked = compare;
      const controls = timed
        ? bindPeriod(form, {
            days: period.days || 0,
            onPeriod(days) {
              period = { days };
              submit();
            },
            onCompare(checked) {
              compare = checked;
              submit();
            },
          })
        : null;
      if (controls && !period.days) controls.display({ current: period });
      form.onsubmit = (e) => {
        e.preventDefault();
        if (form.querySelector('[data-dates]:not([hidden])')) {
          const { startDate, endDate } = form.elements;
          if (!startDate.value || !endDate.value)
            return toast('Seleziona entrambe le date.', true);
          period = { startDate: startDate.value, endDate: endDate.value };
          controls.close();
          controls.active(0);
        }
        submit();
      };
      function submit() {
        if (!form.checkValidity()) return;
        const args = {
          ...base,
          group: group === 'history' ? 'keywords' : group,
          ...(timed ? period : {}),
          ...(timed && !research ? { compare } : {}),
        };
        for (const field of ['url', 'query', 'country', 'language']) {
          const value = form.elements.namedItem(field)?.value.trim();
          if (value) args[field] = value;
        }
        render(args);
      }
      async function render(args) {
        const result = document.createElement('div');
        out.replaceChildren(result);
        result.innerHTML = reportSkeleton('source', { label: 'Bing' });
        try {
          const d = await webCall('brandBingReport', args);
          if (!result.isConnected) return;
          controls?.display(d.dates);
          const head = bingMeta(d) + bingWarning(d);
          const column = `<h3>Bing Webmaster Tools</h3>${head}${
            daily ? bingCards(d, ['impressions', 'clicks', 'ctr']) : ''
          }<div data-bing-chart></div>`;
          if (daily) {
            const panel = el.parentElement;
            panel.dataset.bingStart = d.dates.current.startDate;
            panel.dataset.bingEnd = d.dates.current.endDate;
            const match = panel.querySelector('[data-match-bing]');
            if (match) match.hidden = false;
            result.innerHTML = `<div class="bing-columns"><section>${column}</section><section><div class="section-top"><h3>GA4 · Bing organico</h3><a class="text-link" href="#analytics/ga4/${esc(
              brandId
            )}">Dettagli web →</a></div><div data-ga></div></section></div>
          <details class="web-detail"><summary>Confronta i valori giornalieri</summary>
            <div data-daily>${bingTable(
              ['Giorno', 'Impressioni Bing', 'Clic Bing', 'CTR Bing'],
              d.trend.current.map((r) => [
                webDate(r.date),
                ...['impressions', 'clicks', 'ctr'].map((k) =>
                  bingCell(k, r.metrics?.[k])
                ),
              ])
            )}</div>
          </details><details class="web-detail"><summary>Dettaglio Bing per periodo</summary>${bingValues(
            d
          )}<div data-pager></div></details>`;
            bingGaPanel(
              result.querySelector('[data-ga]'),
              brandId,
              d.dates,
              undefined,
              {
                box: result.querySelector('[data-daily]'),
                trend: d.trend.current,
              }
            );
            webChart(
              result.querySelector('[data-bing-chart]'),
              d,
              'clicks',
              compare
            );
          } else {
            result.innerHTML =
              head +
              (group === 'crawl'
                ? bingCards(d, [
                    'inIndex',
                    'crawledPages',
                    'crawlErrors',
                    'inLinks',
                  ])
                : '') +
              bingValues(d) +
              '<div data-pager></div>';
            for (const btn of result.querySelectorAll('[data-pivot]'))
              btn.onclick = () => {
                const key = d.rows[Number(btn.dataset.pivot)].keys[group];
                if (args.url || args.query)
                  select('query', 'position', {
                    query: args.query || key,
                    url: args.url || key,
                  });
                else
                  select(
                    'query',
                    group === 'query' ? 'page' : 'query',
                    group === 'query' ? { query: key } : { url: key }
                  );
              };
          }
          bingPager(result.querySelector('[data-pager]'), d, (page) => {
            const { offset, reportId, ...filters } = args;
            render({ ...filters, ...page });
          });
        } catch (e) {
          if (!result.isConnected) return;
          showError(result, e, () =>
            e.status === 409 ? bingPanel(el, brandId) : submit()
          );
          if (daily) {
            const alternate = document.createElement('div');
            result.append(alternate);
            alternate.innerHTML = `<h3>GA4 · Bing organico</h3><p class="small">Bing non disponibile. GA4 usa il proprio periodo di riferimento.</p><div></div>`;
            bingGaPanel(alternate.lastElementChild, brandId, {
              current: period,
              previous: compare,
            });
          }
        }
      }
      if (!form.checkValidity())
        out.innerHTML =
          '<p class="small">Compila i campi richiesti per leggere il rapporto.</p>';
      else submit();
    }
    choices.forEach(
      (button) => (button.onclick = () => select(button.dataset.bingTab))
    );
    select('daily');
  } catch (e) {
    showError(el, e, () => bingPanel(el, brandId));
  }
}

const bingFileTypes = {
  ai: 'Citazioni AI e Copilot',
  search: 'Rendimento',
  backlinks: 'Backlink',
  siteScan: 'Analisi del sito',
  recommendations: 'Consigli',
  indexNow: 'IndexNow',
};
function bingFileSummary(d) {
  const s = d.summary;
  if (!s) return '';
  if (s.kind === 'daily') {
    return (
      '<div class="metric-grid">' +
      metricCard({
        label: 'Citazioni nei giorni rilevati',
        value: s.citations,
      }) +
      metricCard({
        label: 'Pagine citate al giorno',
        value: s.averageCitedPages,
      }) +
      metricCard({ label: 'Giorni nel file', value: s.days }) +
      '</div>'
    );
  }
  const page = s.kind === 'page';
  return (
    '<h4>' +
    (page ? 'Pagine più citate' : 'Ricerche usate come fonti') +
    '</h4>' +
    bingTable(
      [page ? 'Pagina' : 'Ricerca', 'Citazioni'],
      s.top.map((r) => [esc(r.label), webNumber('count', r.citations)])
    ) +
    '<h4>Righe del file</h4>'
  );
}
async function bingFiles(area, base, siteUrl) {
  const owner = state.canManageTeam;
  area.innerHTML = `<p>Consulta citazioni, pagine citate e ricerche usate dalle risposte AI nelle esportazioni di Bing Webmaster Tools.</p>
   <p class="small">Le citazioni misurano la presenza nelle risposte AI. Le ricerche usate per trovare fonti possono differire dalle domande degli utenti. I campioni dei file restano separati dalle visite e dai clic.</p>
   ${
     owner
       ? `<details class="web-detail"><summary>Importa un’esportazione Bing</summary>
     <p class="small">Usa un CSV UTF-8 o un foglio XLSX con intestazioni, fino a 10 MB. Rimuovi dati personali e colonne private. Controlla sito e periodo prima di salvare.</p>
     <form class="web-filters">
      <label>Rapporto<select name="type">${webOptions(
        bingFileTypes,
        'ai'
      )}</select></label>
      <label>File<input name="file" type="file" accept=".csv,.xlsx" required></label>
      <label>Foglio XLSX<input name="sheet" type="number" min="1" max="100" value="1" required></label>
      <label>Dal<input name="startDate" type="date" required></label><label>Al<input name="endDate" type="date" required></label>
      <label>Data esportazione (facoltativa)<input name="exportedOn" type="date"></label>
      <button class="btn" type="submit">Anteprima</button>
     </form><div data-preview aria-live="polite"></div></details>`
       : ''
   }
   <div data-archive></div><div data-file></div>`;
  const archive = area.querySelector('[data-archive]'),
    output = area.querySelector('[data-file]');
  function display(item, page = {}) {
    const box = document.createElement('div');
    output.replaceChildren(box);
    box.innerHTML = reportSkeleton('source', { label: 'File Bing' });
    webCall('brandBingReport', {
      ...base,
      group: 'import',
      importId: item.importId,
      ...page,
    })
      .then((d) => {
        if (!box.isConnected) return;
        box.innerHTML = `<h3>${esc(bingFileTypes[item.type])}</h3>
       <p class="web-meta">${esc(rangeLabel(item))} · Esportazione ${esc(
          webDate(d.exportedOn)
        )} · Importazione ${esc(
          new Date(item.importedAt).toLocaleString('it-IT')
        )}</p>
       ${bingWarning(d)}${bingFileSummary(d)}${bingValues(
          d
        )}<div data-pager></div>`;
        bingPager(box.querySelector('[data-pager]'), d, (next) =>
          display(item, next)
        );
      })
      .catch((e) => showError(box, e, () => display(item)));
  }
  async function list(id) {
    const box = document.createElement('div');
    archive.replaceChildren(box);
    output.replaceChildren();
    box.innerHTML = reportSkeleton('source', { label: 'Esportazioni Bing' });
    try {
      const { items } = await webCall('brandBingImports', base);
      if (!box.isConnected) return;
      if (!items.length) {
        box.innerHTML =
          '<p class="small">Nessun file importato per questo sito.</p>';
        return;
      }
      const selected =
        items.find((r) => r.importId === id) ||
        items.find((r) => r.type === 'ai') ||
        items[0];
      const options = Object.fromEntries(
        items.map((r) => [
          r.importId,
          bingFileTypes[r.type] +
            ' · ' +
            rangeLabel(r) +
            ' · ' +
            r.rowCount +
            ' righe · ' +
            new Date(r.importedAt).toLocaleString('it-IT'),
        ])
      );
      box.innerHTML = `<div class="web-filters"><label>Esportazioni salvate<select>${webOptions(
        options,
        selected.importId
      )}</select></label>${
        owner
          ? '<button class="btn secondary" type="button">Rimuovi file</button>'
          : ''
      }</div>`;
      const select = box.querySelector('select'),
        current = () => items.find((r) => r.importId === select.value);
      select.onchange = () => display(current());
      if (owner)
        box.querySelector('button').onclick = async () => {
          const { importId, importVersion } = current();
          if (
            !confirm(
              'Eliminare da Brand Folio il file ' + options[importId] + '?'
            )
          )
            return;
          try {
            await webCall('brandBingImportRemove', {
              ...base,
              importId,
              importVersion,
              confirm: true,
            });
            await list();
          } catch (e) {
            toast(e.message, true);
          }
        };
      display(selected);
    } catch (e) {
      showError(box, e, () => list());
    }
  }
  if (owner) {
    const form = area.querySelector('form'),
      preview = area.querySelector('[data-preview]');
    const reset = () => preview.replaceChildren();
    form.oninput = reset;
    form.onchange = reset;
    form.onsubmit = async (e) => {
      e.preventDefault();
      const data = new FormData(form);
      if (!data.get('exportedOn')) data.delete('exportedOn');
      data.set('version', String(base.version));
      const send = () =>
        api('/web/bing-import/' + base.brandId, { method: 'POST', body: data });
      const box = document.createElement('div');
      preview.replaceChildren(box);
      box.innerHTML = reportSkeleton('source', { label: 'Anteprima' });
      try {
        const d = await send();
        if (!box.isConnected) return;
        box.innerHTML = `<p><strong>${esc(siteUrl)}</strong> · ${esc(
          bingFileTypes[d.type]
        )} · ${esc(rangeLabel(d))} · Esportazione ${esc(
          webDate(d.exportedOn)
        )} · ${d.rowCount} righe</p>
      ${bingValues({
        ...d,
        rows: d.preview,
      })}<button class="btn" type="button">Conferma sito, periodo e importazione</button>`;
        box.querySelector('button').onclick = async (event) => {
          event.target.disabled = true;
          data.set('confirm', d.digest);
          try {
            const saved = await send();
            if (!box.isConnected) return;
            reset();
            form.reset();
            form.closest('details').open = false;
            toast(
              saved.duplicate ? 'File già presente.' : 'Importazione salvata.'
            );
            await list(saved.importId);
          } catch (err) {
            toast(err.message, true);
            event.target.disabled = false;
          }
        };
      } catch (err) {
        box.textContent = err.message;
      }
    };
  }
  await list();
}
