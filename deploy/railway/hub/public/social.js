const socialPercent = new Intl.NumberFormat('it-IT', {
  style: 'percent',
  maximumFractionDigits: 2,
});
const socialNumber = (x, ratio, unit) =>
  unit === 'percent'
    ? Number(x).toLocaleString('it-IT') + '%'
    : unit === 'seconds'
      ? Number(x).toLocaleString('it-IT') + ' s'
      : unit === 'minutes'
        ? Number(x).toLocaleString('it-IT') + ' min'
        : ratio
          ? socialPercent.format(x)
          : Number(x).toLocaleString('it-IT');
const resultStates = {
  pending: 'In attesa',
  due: 'In raccolta',
  missed: 'Rilevazione mancante',
  unavailable: 'Dati non disponibili',
  failed: 'Lettura non riuscita',
  reconnect: 'Canale da ricollegare',
  onRequest: 'Lettura su richiesta',
  scheduled: 'Programmato',
  draft: 'Bozza nel calendario',
  error: 'Uscita non riuscita',
  notPublished: 'Non pubblicato',
};
function socialValue({ title, value, caption, ratio, unit }) {
  return `<span>${esc(title)}</span><strong>${socialNumber(
    value,
    ratio,
    unit,
  )}</strong><small>${esc(caption)}</small>`;
}
// Keep the dates a value covers beside the number. Its definition, source and
// reading time belong in the info tooltip.
function socialPeriod({ window, aggregation, caption, coverage }) {
  if (!window) return caption;
  const range = shortRange({
    startDate: window.from || window.to,
    endDate: window.to,
  });
  if (aggregation === 'sum')
    return coverage.reportedDays < coverage.requestedDays
      ? `${range} · ${coverage.reportedDays} ${coverage.reportedDays === 1 ? 'giorno' : 'giorni'} su ${coverage.requestedDays}`
      : range;
  if (aggregation === 'period') return range;
  if (aggregation === 'postsInPeriod') return 'Post usciti · ' + range;
  return caption + ' · ' + range;
}
function socialDate(d) {
  return esc(
    /^\d{4}-\d\d-\d\d$/.test(d) ? webDate(d) : d || 'Data non indicata',
  );
}
function socialRows({ data, ratio, unit }) {
  return data
    .map(
      (d) =>
        `<div class="section-top"><small>${socialDate(
          d.date,
        )}</small><b>${socialNumber(d.total, ratio, unit)}</b></div>`,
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
  const { data, title, caption, ratio, unit } = metric;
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
        unit,
      )}</title></rect>`;
    })
    .join('');
  return `<figure class="social-chart">
    <figcaption>${esc(title)} <small>${esc(caption)}</small></figcaption>
    <div class="web-chart"><div><small>${socialNumber(
      max,
      ratio,
      unit,
    )}</small><small>${socialNumber(min, ratio, unit)}</small></div>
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
function socialWarnings(report) {
  const messages = {
    not_configured: 'Statistiche del profilo LinkedIn non abilitate.',
    reconnect_required: 'Rinnova il consenso LinkedIn.',
    permission_required: 'Verifica ruolo e permessi per le statistiche LinkedIn.',
    rate_limited: 'Limite di richieste LinkedIn raggiunto. Riprova più tardi.',
    provider_error: 'Alcuni dati LinkedIn non sono disponibili.',
  };
  return [...new Set((report.unavailable || []).map((r) => messages[r.code]))]
    .filter(Boolean)
    .map((text) => `<p class="social-note">${esc(text)}</p>`)
    .join('');
}
function socialOverview(body, report, provider, days, selection) {
  const metrics =
    report.metrics ||
    (Array.isArray(report)
      ? report.map((r) => socialMetric(r, provider, days)).filter(Boolean)
      : []);
  const ordered = [
    'Followers',
    'Subscribers',
    'Profile views',
    'Views',
    'Media views',
  ];
  const rank = (m) =>
    ordered.includes(m.original) ? ordered.indexOf(m.original) : ordered.length;
  metrics.sort((a, b) => rank(a) - rank(b));
  const saved = report.audience || [];
  const counter = provider === 'youtube' ? 'Subscribers' : 'Followers';
  if (!metrics.some((m) => m.original === counter) && saved.length) {
    const historical = socialMetric(
      {
        label: counter,
        data: saved.map((s) => ({ date: s.slot, total: s.counters[counter] })),
      },
      provider,
      days,
    );
    if (historical) {
      historical.caption = 'Ultima rilevazione';
      metrics.unshift(historical);
    }
  }
  if (!metrics.length) {
    body.innerHTML =
      socialWarnings(report) || '<p>Nessuna metrica disponibile per il canale nel periodo.</p>';
    return;
  }
  const audience = metrics.find((m) =>
    ['Followers', 'Subscribers'].includes(m.original),
  );
  if (audience) {
    const points = saved.flatMap((s) =>
      s.counters[audience.original] == null
        ? []
        : [{ date: s.slot, total: s.counters[audience.original] }],
    );
    if (points.length > 1) audience.data = points;
    if (report.audienceChange != null) {
      const n = report.audienceChange;
      audience.change = `${n > 0 ? '+' : ''}${socialNumber(n)} in ${days} giorni`;
    }
  }
  const zone =
    report.timeZone === 'America/Los_Angeles'
      ? 'ora del Pacifico'
      : report.timeZone;
  function group(key, title, description = '') {
    const list = metrics.filter((m) => m.group === key);
    if (!list.length) return '';
    const cards = list
      .map((m) => {
        const value = socialValue({
          ...m,
          caption: [socialPeriod(m), m.change].filter(Boolean).join(' · '),
        });
        const card =
          m.data.length < 2
            ? `<div class="metric-item">${value}</div>`
            : `<button type="button" class="metric-item" data-index="${metrics.indexOf(m)}">${value}</button>`;
        const read = m.observedAt || report.observedAt;
        const details = [
          m.definition,
          m.caption,
          m.window?.requested && 'Date richieste alla piattaforma.',
          provider === 'facebook' &&
            m.aggregation === 'sum' &&
            'Ogni data indica la fine dell’intervallo giornaliero.',
          m.aggregation === 'sum' && zone && 'Fuso orario · ' + zone,
          read
            ? 'Letto il ' + planDate(read)
            : 'Ora di lettura non indicata dalla fonte',
        ];
        return `<div class="stat-tile">${card}${reportInfo(
          m.title,
          details
            .filter(Boolean)
            .map((text) => `<span>${esc(text)}</span>`)
            .join(''),
        )}</div>`;
      })
      .join('');
    return `<section data-group="${key}"><h3>${title}</h3>${description}<div class="metric-grid">${cards}</div><div data-chart></div></section>`;
  }
  const daily = metrics.find(
    (m) => m.aggregation === 'sum' && m.group === 'visibility',
  );
  if (report.readOnce) {
    body.innerHTML =
      '<p class="social-note">Per questo canale trovi i risultati dei singoli post, qui sotto.</p>';
    return;
  }
  const end = daily?.lastDate;
  const range = end
    ? `<p class="social-note">${provider === 'facebook' ? 'Fine ultimo intervallo' : 'Tutto il catalogo, dati giornalieri fino al'} ${socialDate(end)}. Le pubblicazioni più recenti possono già mostrare nuovi risultati.</p>`
    : '';
  const activity =
    provider === 'x'
      ? 'Post pubblicati nel periodo'
      : provider === 'tiktok'
        ? 'Video recenti'
        : 'Visibilità dei contenuti';
  const profileFields =
    provider === 'youtube'
      ? ['Subscribers']
      : [
            'facebook',
            'instagram',
            'instagram-standalone',
            'tiktok-business',
          ].includes(provider)
        ? ['Followers', 'Profile views']
        : [];
  const missing = profileFields
    .filter((label) => !metrics.some((m) => m.original === label))
    .map((label) =>
      provider === 'facebook' && label === 'Profile views'
        ? 'Visite alla pagina'
        : metricsLabels[label],
    );
  const profile = group(
    'profile',
    ['facebook', 'linkedin-page'].includes(provider) ? 'Pagina e pubblico' : 'Profilo e pubblico',
  );
  const watch = group(
    'watch',
    'Tempo di visione',
    '<p class="small">Le medie si riferiscono all’ultimo giorno disponibile.</p>',
  );
  body.innerHTML =
    socialWarnings(report) +
    profile +
    (missing.length
      ? `<p class="social-note">${missing.join(' · ')} — dati non disponibili per questo account.</p>`
      : '') +
    group('visibility', activity, range) +
    group('lifetime', 'Visualizzazioni e interazioni complessive') +
    (watch
      ? `<details class="social-values"><summary>Approfondimenti sulla visione</summary>${watch}</details>`
      : '');
  for (const section of body.querySelectorAll('[data-group]')) {
    const buttons = [...section.querySelectorAll('button.metric-item')];
    if (!buttons.length) continue;
    const plot = (button) => {
      const m = metrics[button.dataset.index];
      selection[section.dataset.group] = m.original;
      buttons.forEach((b) =>
        b.setAttribute('aria-pressed', String(b === button)),
      );
      section.querySelector('[data-chart]').innerHTML = socialChart(m);
    };
    buttons.forEach((b) => (b.onclick = () => plot(b)));
    const key = section.dataset.group;
    const chosen = buttons.find(
      (b) => metrics[b.dataset.index].original === selection[key],
    );
    if (chosen || key === 'visibility' || key === 'watch')
      plot(chosen || buttons[0]);
    else buttons.forEach((b) => b.setAttribute('aria-pressed', 'false'));
  }
}

function socialPanel(el, { b, channels }) {
  const manage = `<a class="text-link" href="#${b ? esc(b.id) + '/overview' : 'brands'}">Gestisci canali →</a>`;
  if (!channels.length) {
    el.innerHTML = '<p>Nessun canale collegato.</p>' + manage;
    return;
  }
  let channel =
      channels.find((c) => c.id === el.initialChannelId) ||
      channels.find((c) => !c.refreshNeeded && !c.disabled) ||
      channels[0],
    days = el.initialDays === 7 ? 7 : 30,
    selection = {};
  el.innerHTML = `<div class="section-top social-tools">
    <div role="group" aria-label="Canale" class="social-channels">${channels
      .map((c, i) => {
        const multiple = channels.some(
          (x) => x !== c && providerName(x) === providerName(c),
        );
        const name = c.customName || c.name;
        const status =
          c.refreshNeeded || c.disabled ? ' · ' + channelStatus(c) : '';
        const label = esc(providerName(c) + ' · ' + name + status);
        return `<button type="button" data-channel="${i}" aria-label="${label}" title="${label}">${platform(c)}<span>${esc(providerName(c))}${multiple ? ' · ' + esc(name) : ''}${esc(status)}</span></button>`;
      })
      .join('')}</div>
    <div data-period></div></div><div data-social-body aria-live="polite"></div>`;
  const body = el.querySelector('[data-social-body]');
  const period = el.querySelector('[data-period]');
  const tabs = [...el.querySelectorAll('[data-channel]')];
  function load() {
    const c = channel;
    tabs.forEach((tab, i) =>
      tab.setAttribute('aria-pressed', String(c === channels[i])),
    );
    period.hidden = !!c.refreshNeeded;
    if (c.refreshNeeded) {
      body.innerHTML =
        '<p>Ricollega il canale per leggere le metriche.</p>' + manage;
      return;
    }
    const periods = { 7: '7 giorni', 30: '30 giorni', 60: '60 giorni' };
    if (
      [
        'facebook',
        'linkedin',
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
    for (const button of period.querySelectorAll('button'))
      button.onclick = () => {
        if (days === +button.dataset.switch) return;
        days = +button.dataset.switch;
        load();
        period
          .querySelector('[aria-pressed="true"]')
          .focus({ preventScroll: true });
      };
    body.innerHTML = `<div data-overview></div>${b ? '<section class="social-recent" tabindex="-1"><h3>Ultime pubblicazioni</h3><div data-recent></div></section>' : ''}`;
    const overview = body.querySelector('[data-overview]');
    const windowDays = days;
    const read = (view, extra = {}) => {
      const query = new URLSearchParams({
        days: windowDays,
        brandId: b?.id || 'unassigned',
        view,
        ...extra,
      });
      return analyticsRead(`/analytics/${encodeURIComponent(c.id)}?${query}`);
    };
    if (b) {
      const shortcut = document.createElement('button');
      shortcut.type = 'button';
      shortcut.className = 'text-link social-jump';
      shortcut.textContent = 'Vai alle ultime pubblicazioni ↓';
      shortcut.onclick = () => {
        const section = body.querySelector('.social-recent');
        section.focus({ preventScroll: true });
        section.scrollIntoView({ block: 'start' });
      };
      body.prepend(shortcut);
      recentSocial(body.querySelector('[data-recent]'), read, c, b, windowDays);
    }
    async function summary() {
      overview.innerHTML = reportSkeleton('channel', {
        label: 'canale ' + providerName(c),
      });
      try {
        const report = await read('overview');
        if (overview.isConnected)
          socialOverview(
            overview,
            report,
            c.providerIdentifier,
            windowDays,
            selection,
          );
      } catch (error) {
        showError(overview, error, summary);
      }
    }
    summary();
  }
  tabs.forEach(
    (tab, i) =>
      (tab.onclick = () => {
        if (channel === channels[i]) return;
        channel = channels[i];
        selection = {};
        load();
      }),
  );
  load();
}

function recentSocial(box, read, channel, brand, days) {
  let page = 1,
    format = '',
    age = 'now',
    requestId = 0,
    receivedAt,
    report;
  const keys = [
    'Views',
    'Plays',
    'Impressions',
    'Reach',
    'Likes',
    'Reactions',
    'Comments',
    'Replies',
    'Shares',
    'Retweets',
    'Saves',
    'Clicks',
    'Outbound Clicks',
  ];
  const when = { now: 'Attuali', h24: 'Dopo 24 ore', h168: 'Dopo 7 giorni' };
  const provider = channel.providerIdentifier;
  function values(post) {
    if (age === 'now')
      return { metrics: post.metrics, stamp: post.readAt, state: post.state };
    const sample = post.history.find((s) => s.hours === Number(age.slice(1)));
    const metrics = Object.entries(sample.counters || {})
      .map(([label, total]) =>
        socialMetric({ label, data: [{ total }] }, provider),
      )
      .filter(Boolean);
    return { metrics, stamp: sample.observedAt, state: sample.state };
  }
  function publication(p, columns) {
    const { metrics, stamp, state: status } = values(p);
    const episode = state.contents?.find(
      (x) => x.id === p.episodeId && x.data.brandId === brand.id,
    );
    const series =
      episode &&
      state.series?.find(
        (x) => x.id === episode.data.seriesId && x.data.brandId === brand.id,
      );
    const name = esc(
      [series?.data.name, episode?.data.title].filter(Boolean).join(' · ') ||
        p.title ||
        p.format,
    );
    const link = episode
      ? `<a class="text-link" href="#${esc(brand.id)}/contents/episode/${esc(episode.id)}/publications">${name}</a>`
      : name;
    const url = safeExternal(p.url);
    const preview = safeExternal(p.preview, location.origin);
    const kind = mediaKind({ path: p.preview });
    const thumb =
      preview && kind === 'image'
        ? `<img loading="lazy" alt="" src="${preview}">`
        : preview && kind === 'video'
          ? `<video muted playsinline preload="metadata" aria-hidden="true" src="${preview}#t=0.1"></video>`
          : platform(channel);
    return `<article class="social-post">
      <div class="social-post-main"><div class="social-thumb">${thumb}</div>
        <div><strong>${link}</strong><small>${esc(p.format)} · ${planDate(p.publishedAt)}</small>
        ${url ? `<a class="text-link" href="${url}" target="_blank" rel="noopener">Vedi post ↗</a>` : ''}</div></div>
      ${
        metrics.length
          ? columns
              .map((k) => {
                const m = metrics.find((m) => m.label === k);
                return `<div class="social-count"><small>${esc(m?.title || metricsLabels[k])}</small><strong>${m ? socialNumber(m.value, m.ratio, m.unit) : '—'}</strong></div>`;
              })
              .join('')
          : (age === 'now' && socialWarnings(p)) || `<small class="social-empty">${resultStates[status] || 'Dati non disponibili'}</small>`
      }
      ${
        metrics.length
          ? `<details class="social-values"><summary>Dettagli · ${planDate(stamp)}</summary>
        <div>${metrics.map((m) => `<div class="section-top"><span>${esc(m.title)}</span><b>${socialNumber(m.value, m.ratio, m.unit)}</b></div>`).join('')}</div></details>`
          : ''
      }
      </article>`;
  }
  function render() {
    const rows = report.publications;
    const columns = keys
      .filter((k) =>
        rows.some((p) => values(p).metrics.some((m) => m.label === k)),
      )
      .slice(0, 4);
    const cumulative = report.metricWindow === 'sincePublication';
    const scope =
      age !== 'now'
        ? `Rilevazione ${age === 'h24' ? 'a 24 ore' : 'a 7 giorni'} dall’uscita`
        : cumulative
          ? 'Dall’uscita a oggi · dato cumulativo'
          : 'Finestra richiesta di 30 giorni';
    const once = report.readOnce
      ? '<p class="social-note">I risultati di ogni post si leggono una volta sola, una settimana dopo l’uscita.</p>'
      : '';
    box.innerHTML = `${once}<p class="social-note"><strong>${scope}</strong> ${reportInfo(
      'Risultati dei singoli post',
      `<span>Uscite degli ultimi ${days} giorni in Brand Folio. Contano solo il singolo post e non vanno confrontate con il totale giornaliero del canale.</span>
      <span>${age === 'now' ? 'I valori possono includere le attività di oggi.' : 'Prima lettura entro due ore dalla scadenza.'} L’ora di lettura è nei dettagli di ogni post.</span>`,
    )}</p>
      <div class="section-top social-filters">
      <label>Formato <select>${['', ...report.formats].map((f) => `<option value="${esc(f)}" ${format === f ? 'selected' : ''}>${esc(f || 'Tutti')}</option>`).join('')}</select></label>
      ${switcher(when, age)}
      <button class="text-link" data-refresh>Aggiorna risultati</button></div>
      <div class="social-posts" style="--counters:${columns.length || 1}">
      ${rows.map((p) => publication(p, columns)).join('') || '<p class="small">Nessuna pubblicazione nel periodo per questo formato.</p>'}</div>
      ${page > 1 || report.nextPage ? `<div class="section-top pager"><button class="btn secondary" data-prev ${page === 1 ? 'disabled' : ''}>Precedenti</button><small>Pagina ${page} · ${report.total} pubblicazioni</small><button class="btn secondary" data-next ${report.nextPage ? '' : 'disabled'}>Successive</button></div>` : ''}`;
    box.querySelector('select').onchange = (e) => {
      format = e.target.value;
      page = 1;
      load();
    };
    box.querySelector('[data-refresh]').onclick = () => load(true);
    for (const button of box.querySelectorAll('[data-switch]'))
      button.onclick = () => {
        age = button.dataset.switch;
        render();
        box.querySelector('[aria-pressed=true]').focus({ preventScroll: true });
      };
    if (box.querySelector('[data-prev]')) {
      box.querySelector('[data-prev]').onclick = () => {
        page--;
        load();
      };
      box.querySelector('[data-next]').onclick = () => {
        page++;
        load();
      };
    }
  }
  async function load(refresh = false) {
    const id = ++requestId;
    const stale =
      refresh &&
      reportRefresh(
        box.querySelector('[data-refresh]'),
        ' · Ultima lettura ' + receivedAt,
      );
    if (!refresh) box.innerHTML = reportSkeleton('recent');
    try {
      const next = await read('recent', { page, ...(format && { format }) });
      if (!box.isConnected || id !== requestId) return;
      report = next;
      receivedAt = new Date().toLocaleTimeString('it-IT');
      if (!report?.publications) {
        box.textContent = 'Risultati non disponibili.';
        return;
      }
      render();
    } catch (error) {
      if (id !== requestId || !box.isConnected) return;
      if (stale && !reportInvalidated(error)) stale(error);
      else showError(box, error, () => load());
    }
  }
  load();
}
