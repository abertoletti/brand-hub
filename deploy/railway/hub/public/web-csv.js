const dimensions = {
  query: ['query'],
  page: ['page'],
  queryPage: ['query', 'page'],
  device: ['device'],
  country: ['country'],
};

function csvPage(data, rows) {
  function cell(v) {
    const prefix =
      typeof v === 'string' && /^[\s\u0000-\u001f]*[=+@\-]/.test(v) ? "'" : '';
    return '"' + prefix + String(v ?? '').replaceAll('"', '""') + '"';
  }
  const metrics = ['clicks', 'impressions', 'ctr', 'position'];
  const header = [
    'property',
    'start',
    'end',
    'previousStart',
    'previousEnd',
    ...dimensions[data.group],
    ...metrics,
    ...metrics.map((k) => 'previous_' + k),
    'delta_clicks',
    'delta_impressions',
    'delta_ctr_pp',
    'delta_position',
  ];
  const { current, previous } = data.dates;
  const records = rows.map((r) => [
    data.property,
    current.startDate,
    current.endDate,
    previous.startDate,
    previous.endDate,
    ...dimensions[data.group].map((k) => r.keys[k]),
    ...metrics.map((k) => r.current?.[k]),
    ...metrics.map((k) => r.previous?.[k]),
    r.delta.clicks,
    r.delta.impressions,
    r.delta.ctrPoints,
    r.delta.position,
  ]);
  return [header, ...records]
    .map((row) => row.map(cell).join(','))
    .join('\r\n');
}
if (typeof module !== 'undefined') module.exports = { csvPage, dimensions };
