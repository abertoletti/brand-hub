const metricsLabels = {
  Views: 'Visualizzazioni',
  'Profile views': 'Visite al profilo',
  Impressions: 'Impressioni',
  Impression: 'Impressioni',
  'Unique Impressions': 'Impressioni uniche',
  Reach: 'Copertura',
  Clicks: 'Clic',
  'Outbound Clicks': 'Clic in uscita',
  Engagement: 'Interazioni',
  Likes: 'Mi piace',
  Comments: 'Commenti',
  Shares: 'Condivisioni',
  'Total Likes': 'Mi piace totali',
  Videos: 'Video',
  Following: 'Seguiti',
  'Estimated Minutes Watched': 'Minuti di visione stimati',
  'Average View Duration': 'Durata media di visione',
  'Average View Percentage': 'Percentuale media di visione',
  'Subscribers Gained': 'Nuovi iscritti',
  'Subscribers Lost': 'Iscritti persi',
};
function socialMetric(row, provider, days) {
  const periodTotal =
    row?.aggregation === 'postsInPeriod' || (provider === 'x' && !!days);
  const points = Array.isArray(row?.data) ? row.data : [];
  // Older X responses prepended a synthetic zero to the snapshot.
  const data = (periodTotal ? points.slice(-1) : points).filter(
    (p) =>
      ['string', 'number'].includes(typeof p?.total) &&
      String(p.total).trim() &&
      Number.isFinite(Number(p.total)),
  );
  if (!data.length) return null;
  if (data.every((p) => /^\d{4}-\d\d-\d\d$/.test(p.date)))
    data.sort((a, b) => a.date.localeCompare(b.date));
  const label = String(row.label);
  const lifetime = label.startsWith('Public videos · lifetime ');
  const original = label
    .replace(/^Public videos · lifetime /, '')
    .replace(/ \((?:last )?[\d/]+ days(?: available)?\)$/, '');
  const key = Object.keys(metricsLabels).find(
    (k) => k.toLowerCase() === original.toLowerCase(),
  );
  const ratio =
    row.unit === 'ratio' ||
    (provider === 'linkedin-page' && key === 'Engagement');
  const title = ratio
    ? 'Tasso di interazione'
    : key
    ? metricsLabels[key]
    : original;
  const daily =
    !!days &&
    provider === 'tiktok-business' &&
    !lifetime &&
    ['Views', 'Profile views', 'Likes', 'Comments', 'Shares'].includes(
      original,
    );
  const value = daily
    ? data.reduce((sum, d) => sum + Number(d.total), 0)
    : Number(data.at(-1).total);
  const caption = periodTotal
    ? 'Totale sui post pubblicati nel periodo'
    : lifetime
    ? 'Video pubblici · dall’inizio'
    : daily
    ? `Totale · ${data.length} ${
        data.length === 1 ? 'giorno' : 'giorni'
      } su ${days}`
    : data.length === 1
    ? days
      ? 'Dato del canale'
      : 'Dato della pubblicazione'
    : `Ultimo valore · ${data.length} rilevazioni`;
  return { title, value, caption, data, original, ratio };
}
const socialPercent = new Intl.NumberFormat('it-IT', {
  style: 'percent',
  maximumFractionDigits: 2,
});
const socialNumber = (x, ratio) =>
  ratio ? socialPercent.format(x) : Number(x).toLocaleString('it-IT');
function socialValue({ title, value, caption, ratio }) {
  return `<span>${esc(title)}</span><strong>${socialNumber(
    value,
    ratio,
  )}</strong><small>${esc(caption)}</small>`;
}
function socialDate(d) {
  return esc(
    /^\d{4}-\d\d-\d\d$/.test(d) ? webDate(d) : d || 'Data non indicata',
  );
}
function socialRows({ data, ratio }) {
  return data
    .map(
      (d) =>
        `<div class="section-top"><small>${socialDate(
          d.date,
        )}</small><b>${socialNumber(d.total, ratio)}</b></div>`,
    )
    .join('');
}
function publicationMetric(row, provider) {
  const m = socialMetric(row, provider);
  return m
    ? `<details class="metric-item"><summary>${socialValue(m)}</summary>
    <div>${socialRows(m)}</div></details>`
    : '';
}
function socialChart(metric) {
  const { data, title, caption, ratio } = metric;
  const first = socialDate(data[0].date);
  const last = socialDate(data.at(-1).date);
  const values = data.map((d) => Number(d.total));
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const y = (v) => 144 - ((v - min) * 140) / (max - min || 1);
  // Place bars by actual date, leaving space for missing days. Never turn
  // a data gap into a zero. Undated series retain the provider's order.
  const dates = data.map((d) => Date.parse(d.date));
  const dated = dates.every(
    (d, i) => Number.isFinite(d) && (!i || d > dates[i - 1]),
  );
  const span = dated ? dates.at(-1) - dates[0] : data.length - 1;
  const width = Math.min(
    32,
    490 / data.length,
    dated ? (490 * 86400000) / span : 32,
  );
  const bars = values
    .map((value, i) => {
      const x = 20 + (680 * (dated ? dates[i] - dates[0] : i)) / span;
      return `<rect x="${x - width / 2}" y="${Math.min(
        y(value),
        y(0),
      )}" width="${width}" height="${Math.max(
        2,
        Math.abs(y(value) - y(0)),
      )}" rx="1.5">
      <title>${socialDate(data[i].date)} · ${socialNumber(
        value,
        ratio,
      )}</title></rect>`;
    })
    .join('');
  return `<figure class="social-chart">
    <figcaption>${esc(title)} <small>${esc(caption)}</small></figcaption>
    <div class="web-chart"><div><small>${socialNumber(
      max,
      ratio,
    )}</small><small>${socialNumber(min, ratio)}</small></div>
      <svg viewBox="0 0 720 148" preserveAspectRatio="none" role="img" aria-label="${esc(
        title,
      )}, da ${first} a ${last}">
        <path d="M0 ${y(
          0,
        )}H720" stroke="currentColor" stroke-opacity=".35"/>${bars}
      </svg></div>
    <div class="section-top"><small>${first}</small><small>${last}</small></div>
    </figure><details class="social-values"><summary>Tutte le rilevazioni · ${esc(
      title,
    )}</summary>
    <div>${socialRows(metric)}</div></details>`;
}
function socialPanel(el, { b, channels }) {
  const manage = `<a class="text-link" href="#${
    b ? esc(b.id) + '/overview' : 'brands'
  }">Gestisci canali →</a>`;
  if (!channels.length) {
    el.innerHTML = '<p>Nessun canale collegato.</p>' + manage;
    return;
  }
  let days = 30;
  el.innerHTML = `<div class="section-top social-tools">${
    channels.length > 1
      ? `<label>Canale<select>${channels
          .map(
            (c, i) =>
              `<option value="${i}">${esc(providerName(c))} · ${esc(
                c.customName || c.name,
              )}${
                c.refreshNeeded || c.disabled ? ' · ' + channelStatus(c) : ''
              }</option>`,
          )
          .join('')}</select></label>`
      : channelLabel(channels[0])
  }
    <div data-period></div></div><div data-social-body aria-live="polite"></div>`;
  const select = el.querySelector('select');
  const body = el.querySelector('[data-social-body]');
  const period = el.querySelector('[data-period]');
  let serial = 0,
    selectedMetric;
  async function load() {
    const n = ++serial;
    const c = channels[select ? select.selectedIndex : 0];
    period.hidden = c.refreshNeeded;
    if (c.refreshNeeded) {
      body.innerHTML =
        '<p>Ricollega il canale per leggere le metriche.</p>' + manage;
      return;
    }
    const periods = { 7: '7 giorni', 30: '30 giorni', 60: '60 giorni' };
    if (
      [
        'facebook',
        'linkedin-page',
        'pinterest',
        'youtube',
        'x',
        'gmb',
      ].includes(c.providerIdentifier)
    )
      periods[90] = '90 giorni';
    if (!periods[days]) days = 30;
    period.innerHTML = switcher(periods, days);
    for (const btn of period.querySelectorAll('button'))
      btn.onclick = () => {
        if (days === +btn.dataset.switch) return;
        days = +btn.dataset.switch;
        load();
        period
          .querySelector('[aria-pressed="true"]')
          .focus({ preventScroll: true });
      };
    body.innerHTML = '<p class="small">Lettura delle metriche…</p>';
    let rows;
    try {
      const query = new URLSearchParams({
        days,
        brandId: b?.id || 'unassigned',
      });
      rows = await api(`/analytics/${encodeURIComponent(c.id)}?${query}`);
    } catch (e) {
      if (n === serial) showError(body, e, load);
      return;
    }
    if (n !== serial || !body.isConnected) return;
    const metrics = (Array.isArray(rows) ? rows : [])
      .map((r) => socialMetric(r, c.providerIdentifier, days))
      .filter(Boolean);
    if (!metrics.length) {
      body.innerHTML =
        '<p>Nessuna metrica disponibile per il periodo. Il canale potrebbe non fornire questi dati.</p>' +
        manage;
      return;
    }
    const series = metrics.filter((m) => m.data.length > 1);
    const snapshots = metrics.filter((m) => m.data.length === 1);
    const singleValues = snapshots.length
      ? `<h3>Rilevazioni singole</h3>
        <div class="metric-grid">${snapshots
          .map(
            (m) =>
              `<div class="metric-item">${socialValue(m)}<small>${socialDate(
                m.data[0].date,
              )}</small></div>`,
          )
          .join('')}</div>`
      : '';
    if (!series.length) {
      body.innerHTML =
        singleValues +
        '<small>Il canale fornisce un solo valore per metrica. Il grafico richiede almeno due rilevazioni.</small>';
      return;
    }
    body.innerHTML = `<div class="metric-grid">${series
      .map(
        (m) =>
          `<button type="button" class="metric-item">${socialValue(
            m,
          )}</button>`,
      )
      .join('')}</div>
      <div data-chart></div>${singleValues}`;
    const buttons = [...body.querySelectorAll('button.metric-item')];
    const plot = (i) => {
      selectedMetric = series[i].original;
      buttons.forEach((btn, j) =>
        btn.setAttribute('aria-pressed', String(i === j)),
      );
      body.querySelector('[data-chart]').innerHTML = socialChart(series[i]);
    };
    buttons.forEach((btn, i) => (btn.onclick = () => plot(i)));
    plot(
      Math.max(
        0,
        series.findIndex((m) => m.original === selectedMetric),
      ),
    );
  }
  if (select) {
    select.selectedIndex = Math.max(
      0,
      channels.findIndex((c) => !c.refreshNeeded && !c.disabled),
    );
    select.onchange = () => {
      selectedMetric = undefined;
      load();
    };
  }
  load();
}
