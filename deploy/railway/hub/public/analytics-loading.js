// These placeholders contain no sample measurements or interactive controls.
// Reuse the report grids so that the same breakpoints apply while loading.
function reportSkeleton(
  kind,
  { label, controls = false, count, chart = false, table = false } = {},
) {
  const labels = {
    usage: 'utenti attivi',
    features: 'funzionalità',
    audience: 'utenti di ritorno',
    acquisition: 'acquisizione',
    versions: 'versioni e flussi',
    starts: 'primi accessi',
    realtime: 'attività in tempo reale',
    ga4: 'dettagli web',
    bing: 'Bing Webmaster Tools',
    search: 'rendimento su Google',
    goals: 'obiettivi SEO',
    index: 'indicizzazione',
    stores: 'store e download',
    recent: 'ultime pubblicazioni',
    projects: 'progetti',
    settings: 'piattaforme GA4',
    publication: 'metriche della pubblicazione',
    overview: 'panoramica',
    channel: 'canale social',
  };
  const repeat = (n, html) => html.repeat(n);
  const bar = (size = '') => `<i class="sk-bar ${size}"></i>`;
  const meta = bar('sk-medium') + bar('sk-short');
  const line = `<div class="sk-line">${meta}</div>`;
  const toolbar = `<div class="sk-tools">${bar()}${bar()}</div>`;
  const kpi = bar('sk-medium') + bar('sk-value') + bar('sk-short');
  const tile = `<div class="stat-tile"><div class="metric-item sk-card">${kpi}</div></div>`;
  const grid = (n, product = true) =>
    `<div class="metric-grid${product ? ' product-kpis' : ''}">${repeat(n, tile)}</div>`;
  const rows = (n = 4, columns = 4) =>
    `<div class="sk-table">${repeat(n + 1, `<div class="sk-row">${repeat(columns, bar())}</div>`)}</div>`;
  const bars = `<div class="sk-bars">${repeat(14, bar())}</div>`;
  const plot = `<div class="sk-plot">${line}<div class="sk-axis">
    <svg viewBox="0 0 640 160" preserveAspectRatio="none" focusable="false">
      <path d="M0 88 Q40 50 80 66 T160 84 T240 82 T320 95 T400 75 T480 80 T560 84 T640 88" vector-effect="non-scaling-stroke"/>
    </svg>
    </div>${line}</div>`;
  const store = (n, trend) =>
    `<div class="store-kpis">${repeat(n, `<div>${kpi}</div>`)}</div>${trend ? bars : ''}`;
  const post = `<div class="sk-post">${bar('sk-thumb')}<div>${meta}</div>${repeat(3, bar())}</div>`;
  const settings = `<div class="sk-platform">${bar('sk-icon')}<div>${meta}</div>${bar('sk-switch')}</div>`;
  function shape() {
    switch (kind) {
      case 'usage':
      case 'bing':
      case 'search':
        return grid(count ?? 4) + plot + line;
      case 'realtime':
        return grid(2) + plot + rows(2, 3);
      case 'features':
        return toolbar + rows(6);
      case 'audience':
        return plot + rows(2);
      case 'versions':
      case 'starts':
        return rows(5, 3);
      case 'acquisition':
      case 'projects':
        return rows(5);
      case 'ga4':
        return grid(count ?? 3, false) + rows(4, (count ?? 3) + 1);
      case 'searchRows':
        return rows(5, count ?? 5);
      case 'index':
        return controls ? toolbar : rows(5);
      case 'goals':
        return toolbar + rows(2);
      case 'summary':
        return grid(count);
      case 'overview':
        return grid(2) + line + grid(4);
      case 'publication':
        return grid(4, false);
      case 'channel':
        return grid(3, false) + line + grid(4, false) + bars;
      case 'recent':
        return toolbar + repeat(3, post);
      case 'stores':
        return (
          toolbar +
          `<div class="store-list"><div>${line + store(4, true)}</div><div>${line + store(3, true)}</div></div>`
        );
      case 'store':
        return store(count, chart) + (table ? rows(4, count + 1) : '');
      case 'tile':
        return bar('sk-value') + bar('sk-short');
      case 'settings':
        return repeat(3, settings) + line;
      case 'source':
        return bar('sk-medium') + bar('sk-short');
      default:
        return line + bar('sk-medium');
    }
  }
  const text = label || labels[kind];
  const compact = kind === 'tile';
  return `<div class="report-skeleton" data-skeleton="${kind}">
    <span class="sk-status" role="status"><span>${compact ? '<span class="sr-only">Caricamento </span>' : 'Caricamento '}${esc(text)}…</span></span>
    <div class="sk-shapes" aria-busy="true"><div aria-hidden="true">${controls && kind !== 'index' ? toolbar : ''}${shape()}</div></div>
  </div>`;
}

// A revoked permission or obsolete connection invalidates the displayed report.
function reportInvalidated(error) {
  return [401, 403, 404, 409].includes(error.status);
}

// Only for refreshes of an unchanged selection. Successful renders replace
// the whole region. A failed refresh keeps the timestamp and a retry action.
function reportRefresh(button, stamp = '') {
  let message = button.parentElement.querySelector('.report-refresh');
  if (!message) {
    message = document.createElement('span');
    message.className = 'report-refresh';
    message.setAttribute('role', 'status');
    button.before(message);
  }
  const original = button.textContent;
  button.disabled = true;
  button.hidden = true;
  message.dataset.updating = '';
  message.textContent = 'Aggiornamento in corso…' + stamp;
  return (error) => {
    button.disabled = false;
    button.hidden = false;
    if (!error) {
      message.remove();
      button.textContent = original;
      return;
    }
    delete message.dataset.updating;
    message.textContent = 'Aggiornamento non riuscito.' + stamp;
    message.title = error.message;
    button.textContent = 'Riprova';
  };
}

// Time out reads only. A timeout on a write could leave its outcome uncertain.
async function analyticsRead(route, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 90000);
  try {
    return await api(route, { ...options, signal: controller.signal });
  } catch (error) {
    if (controller.signal.aborted)
      throw Error('La fonte non ha risposto in tempo.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
