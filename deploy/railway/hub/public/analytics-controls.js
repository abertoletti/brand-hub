// Shared visual controls. Each report owns its applied filters and requests.
function reportPeriod({
  days = 28,
  custom = true,
  compare = true,
  advanced = true,
} = {}) {
  return `<div class="report-tools">
 <div role="group" aria-label="Periodo" class="period-pills">
 ${[7, 28, 30, 90].map((n) => `<button type="button" data-days-choice="${n}" aria-pressed="${n === days}" aria-label="${n} giorni">${n} <span class="period-unit">giorni</span><span class="compact-unit">g</span></button>`).join('')}
 ${custom ? '<button type="button" data-custom aria-expanded="false">Date…</button>' : ''}</div>
 ${compare ? '<label class="period-check"><input type="checkbox" data-compare checked> Confronta</label>' : ''}
 ${advanced ? '<button type="button" class="filter-toggle" data-more aria-expanded="false">Filtri avanzati</button>' : ''}
 </div>
 ${
   custom
     ? `<div class="web-filters date-pair" data-dates hidden>
 <label>Dal<input name="startDate" type="date"></label><label>Al<input name="endDate" type="date"></label>
 <button type="submit" class="btn secondary">Applica date</button></div>`
     : ''
 }`;
}
function bindPeriod(box, { days = 28, onPeriod, onCompare, advanced }) {
  const find = (s) => box.querySelector(s);
  const active = (n) =>
    box
      .querySelectorAll('[data-days-choice]')
      .forEach((b) =>
        b.setAttribute('aria-pressed', String(+b.dataset.daysChoice === n)),
      );
  const toggle = (btn, panel, show = panel.hidden) => {
    panel.hidden = !show;
    btn.setAttribute('aria-expanded', String(show));
  };
  const dates = find('[data-dates]'),
    custom = find('[data-custom]'),
    more = find('[data-more]'),
    compare = find('[data-compare]');
  if (more && advanced) more.onclick = () => toggle(more, advanced);
  if (compare) compare.onchange = () => onCompare(compare.checked);
  if (custom) custom.onclick = () => toggle(custom, dates);
  for (const b of box.querySelectorAll('[data-days-choice]'))
    b.onclick = () => {
      const value = Number(b.dataset.daysChoice);
      if (custom) toggle(custom, dates, false);
      if (onPeriod(value) !== false) active(value);
    };
  active(days);
  return {
    active,
    close: () => {
      if (more && advanced) toggle(more, advanced, false);
      if (custom) toggle(custom, dates, false);
    },
  };
}
function chartDates({ startDate, endDate }) {
  const points = [];
  for (
    let i = Date.parse(startDate);
    i <= Date.parse(endDate) && points.length < 180;
    i += 86400000
  )
    points.push(new Date(i).toISOString().slice(0, 10));
  return points;
}
const rangeLabel = (r) =>
  r ? webDate(r.startDate) + ' – ' + webDate(r.endDate) : '';
function deltaLabel(n, b, percent = false) {
  if (n == null || b == null) return '—';
  const delta = (n - b) * (percent ? 100 : 1);
  return (
    webNumber(percent ? 'ctr' : 'count', delta, true) +
    (percent
      ? ''
      : b === 0
        ? ' · % n.d.'
        : ' · ' + webNumber('count', (delta / b) * 100, true) + '%')
  );
}
function reportChart(
  box,
  {
    title,
    series,
    format = (v) => webNumber('', v),
    reverse = false,
    minute = false,
  },
) {
  const len = series[0]?.points.length;
  if (!len || !series.some((s) => s.points.some((p) => p.value != null))) {
    box.innerHTML =
      '<p class="small">Nessun dato giornaliero disponibile per questi filtri.</p>';
    return;
  }
  const max = Math.max(
    1,
    ...series.flatMap((s) => s.points.map((p) => p.value ?? 0)),
  );
  const x = (i) => (len === 1 ? 300 : (i * 600) / (len - 1)),
    y = (v) => 6 + 98 * (reverse ? v / max : 1 - v / max);
  const date = (d) => (minute ? d : webDate(d));
  const line = (s, j) => {
    let move = true;
    const path = s.points
      .map(({ value: v }, i) => {
        if (v == null) {
          move = true;
          return '';
        }
        const p = (move ? 'M' : 'L') + x(i) + ' ' + y(v) + 'h0.1';
        move = false;
        return p;
      })
      .join(' ');
    return `<path class="line-${j}" d="${path}" fill="none" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke" ${s.prior ? 'stroke-dasharray="5 5"' : ''}/>`;
  };
  box.innerHTML = `<div class="chart-heading"><h3>${esc(title)}</h3><div class="chart-legend">${series.map((s, i) => `<span class="line-${i}${s.prior ? ' dashed' : ''}">${esc(s.label)}</span>`).join('')}</div></div>
 <div class="trend-reading" aria-live="polite"></div>
 <div class="web-chart"><div><small>${format(reverse ? 0 : max)}</small><small>${format(reverse ? max : 0)}</small></div>
 <section class="trend-hit" role="slider" tabindex="0" aria-label="${esc(title)}" aria-valuemin="1" aria-valuemax="${len}">
 <svg role="img" aria-label="${esc(title)} · ${minute ? 'minuti' : 'giorni'}" viewBox="0 0 600 110" preserveAspectRatio="none">
 ${series.map(line).join('')}<line y1="0" y2="110" stroke="currentColor" opacity=".45" vector-effect="non-scaling-stroke"/></svg>
 ${series.map((_, j) => `<i class="trend-point line-${j}"></i>`).join('')}</section></div>
 <div class="trend-axis"><small>${esc(date(series[0].points[0].date))}</small><small>${esc(date(series[0].points.at(-1).date))}</small></div>`;
  const zone = box.querySelector('.trend-hit'),
    readout = box.querySelector('.trend-reading'),
    dots = zone.querySelectorAll('i');
  let index = len - 1;
  function show(i) {
    index = Math.min(len - 1, Math.max(0, i));
    const rule = zone.querySelector('line');
    for (const k of ['x1', 'x2']) rule.setAttribute(k, x(index));
    const sameDate = series.every(
      (s) => s.points[index]?.date === series[0].points[index].date,
    );
    readout.innerHTML =
      (sameDate
        ? '<b>' + esc(date(series[0].points[index].date)) + '</b>'
        : '') +
      series
        .map((s, j) => {
          const p = s.points[index];
          dots[j].hidden = p?.value == null;
          if (!dots[j].hidden) {
            dots[j].style.left = x(index) / 6 + '%';
            dots[j].style.top = y(p.value) / 1.1 + '%';
          }
          return `<span class="line-${j}">${esc(sameDate ? s.label : date(p?.date))} <b>${p?.value == null ? '—' : esc(format(p.value))}</b></span>`;
        })
        .join(' ');
    zone.setAttribute('aria-valuenow', index + 1);
    zone.setAttribute('aria-valuetext', readout.textContent);
  }
  zone.onpointermove = zone.onpointerdown = (e) => {
    const r = zone.getBoundingClientRect();
    if (r.width) show(Math.round(((e.clientX - r.left) / r.width) * (len - 1)));
  };
  zone.onkeydown = (e) => {
    const i = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      ArrowUp: index + 1,
      ArrowDown: index - 1,
      Home: 0,
      End: len - 1,
    }[e.key];
    if (Number.isInteger(i)) {
      e.preventDefault();
      show(i);
    }
  };
  show(index);
}
