const metricsLabels = {
  'Page followers': 'Nuovi follower',
  'Follower Count': 'Nuovi follower',
  'Page Impressions': 'Copertura dei contenuti',
  'Posts Engagement': 'Interazioni con i post',
  'Media views': 'Visualizzazioni',
  'Channel lifetime views': 'Visualizzazioni',
  Followers: 'Follower',
  'Page Views': 'Visite alla pagina',
  'Organic Followers': 'Nuovi follower organici',
  'Paid Followers': 'Nuovi follower a pagamento',
  Subscribers: 'Iscritti',
  Reactions: 'Reazioni',
  Plays: 'Riproduzioni',
  Saves: 'Salvataggi',
  Replies: 'Risposte',
  Retweets: 'Repost',
  Favorites: 'Preferiti',
  Quotes: 'Citazioni',
  Bookmarks: 'Segnalibri',
  Reply: 'Risposte',
  Quote: 'Citazioni',
  Retweet: 'Repost',
  Bookmark: 'Segnalibri',
  Like: 'Mi piace',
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
const socialDefinitions = {
  post: 'Contatore della singola pubblicazione restituito dalla piattaforma.',
  postsInPeriod:
    'Contatori cumulativi dei soli post usciti nel periodo, al momento della lettura.',
  lifetime: 'Totale dall’inizio, indipendente dal periodo scelto.',
  sum: 'Somma dei valori giornalieri restituiti dalla piattaforma. I giorni senza dato non contano come zero.',
  period: 'Totale calcolato dalla piattaforma per il periodo richiesto.',
  snapshot: 'Valore del profilo al momento della lettura.',
  recentVideos:
    'Contatori cumulativi degli ultimi 20 video al massimo, al momento della lettura.',
  latest:
    'Ultimo valore restituito dalla piattaforma. I giorni diversi non vengono sommati.',
};
// The dates a channel value covers. from is null for totals since the start.
// requested marks a total whose daily coverage the provider does not report.
function socialWindow(aggregation, first, last, days) {
  const dated = [first, last].every((d) => /^\d{4}-\d\d-\d\d$/.test(d));
  if (!dated || aggregation === 'post') return null;
  const before = (n) =>
    new Date(Date.parse(last) - n * 86400000).toISOString().slice(0, 10);
  if (aggregation === 'sum') return { from: first, to: last };
  // Instagram totals end with the last full day before the reading.
  if (aggregation === 'period')
    return { from: before(days), to: before(1), requested: true };
  if (aggregation === 'postsInPeriod')
    return { from: before(days), to: last, requested: true };
  if (['lifetime', 'recentVideos'].includes(aggregation))
    return { from: null, to: last };
  return { from: last, to: last };
}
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
  let title = key ? metricsLabels[key] : original;
  if (ratio) title = 'Tasso di interazione';
  if (provider === 'facebook' && key === 'Profile views')
    title = 'Visite alla pagina';
  if (provider === 'facebook' && key === 'Impressions') title = 'Copertura';
  const additive = {
    'tiktok-business': [
      'Views',
      'Profile views',
      'Likes',
      'Comments',
      'Shares',
    ],
    youtube: [
      'Views',
      'Likes',
      'Comments',
      'Shares',
      'Subscribers Gained',
      'Subscribers Lost',
      'Estimated Minutes Watched',
    ],
    'linkedin-page': [
      'Page Views',
      'Organic Followers',
      'Paid Followers',
      'Impressions',
      'Clicks',
      'Likes',
      'Comments',
      'Shares',
    ],
    facebook: [
      'Media views',
      'Posts Engagement',
      'Page followers',
      'Profile views',
    ],
    instagram: ['Follower Count'],
    'instagram-standalone': ['Follower Count'],
  };
  const daily = !!days && !lifetime && additive[provider]?.includes(original);
  const instagramTotal =
    provider?.startsWith('instagram') &&
    [
      'Views',
      'Likes',
      'Comments',
      'Shares',
      'Saves',
      'Replies',
      'Profile views',
    ].includes(original);
  const profile = [
    'Subscribers',
    'Followers',
    'Following',
    'Page Views',
    'Organic Followers',
    'Paid Followers',
    'Total Likes',
    'Videos',
    'Profile views',
    'Subscribers Gained',
    'Subscribers Lost',
    'Page followers',
    'Follower Count',
  ].includes(original);
  const watch = [
    'Estimated Minutes Watched',
    'Average View Duration',
    'Average View Percentage',
  ].includes(original);
  const catalog = lifetime || label === 'Channel lifetime views';
  const group = !days
    ? 'publication'
    : catalog
      ? 'lifetime'
      : profile
        ? 'profile'
        : watch
          ? 'watch'
          : 'visibility';
  const unit = ratio
    ? 'ratio'
    : original === 'Average View Duration'
      ? 'seconds'
      : original === 'Average View Percentage'
        ? 'percent'
        : original === 'Estimated Minutes Watched'
          ? 'minutes'
          : 'count';
  const value = daily
    ? data.reduce((sum, d) => sum + Number(d.total), 0)
    : Number(data.at(-1).total);
  function describe() {
    if (!days) return ['post', 'Dato della pubblicazione'];
    if (periodTotal)
      return ['postsInPeriod', 'Totale sui post pubblicati nel periodo'];
    if (catalog)
      return [
        'lifetime',
        lifetime ? 'Video pubblici · dall’inizio' : 'Canale · dall’inizio',
      ];
    if (daily)
      return [
        'sum',
        `Totale · ${data.length} ${data.length === 1 ? 'giorno' : 'giorni'} su ${days}`,
      ];
    if (instagramTotal) return ['period', 'Totale nel periodo'];
    if (profile)
      return [
        'snapshot',
        original === 'Subscribers'
          ? 'Attuali · dato arrotondato'
          : 'Valore attuale',
      ];
    if (provider === 'tiktok')
      return ['recentVideos', 'Ultimi 20 video al massimo'];
    return [
      'latest',
      data.length === 1
        ? 'Ultima rilevazione'
        : `Ultimo valore · ${data.length} rilevazioni`,
    ];
  }
  const [aggregation, caption] = describe();
  const lastDate = data.at(-1).date;
  let definition = socialDefinitions[aggregation];
  if (provider === 'linkedin-page' && group !== 'profile') {
    definition += ' Contenuti organici.';
    if (ratio) definition += ' Clic, Mi piace, commenti e condivisioni divisi per le impressioni.';
  }
  if (['linkedin-page', 'linkedin'].includes(provider) && key?.includes('Clicks'))
    definition += ' Clic rilevati da LinkedIn. Le visite al sito si misurano separatamente.';
  return {
    label,
    title,
    value,
    caption,
    group,
    aggregation,
    coverage: daily ? { reportedDays: data.length, requestedDays: days } : null,
    data,
    original,
    ratio,
    unit,
    firstDate: data[0].date,
    lastDate,
    window: socialWindow(aggregation, data[0].date, lastDate, days),
    definition,
    observedAt: row.observedAt || null,
  };
}
if (typeof module !== 'undefined') module.exports = { socialMetric };
