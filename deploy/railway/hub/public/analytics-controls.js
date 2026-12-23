// A single period picker owns both the reporting window and its comparison.
function reportPeriod({
  days = 28,
  custom = true,
  compare = true,
  advanced = true,
  leading = '',
} = {}) {
  return `<div class="report-bar">
    ${leading}
    <details class="range-picker">
      <summary>${uiIcon('calendar')}<span data-date-label>${days} giorni</span>${uiIcon('down')}</summary>
      <div class="range-panel">
        <div class="period-pills" role="group" aria-label="Periodo">
          ${[7, 28, 90].map((n) => `<button type="button" data-days-choice="${n}" aria-pressed="${days === n}">${n} giorni</button>`).join('')}
        </div>
        ${
          custom
            ? `<button type="button" data-custom aria-expanded="false">Intervallo personalizzato ${uiIcon('down')}</button>
          <div class="web-filters date-pair" data-dates hidden>
            <label>Dal<input name="startDate" type="date"></label><label>Al<input name="endDate" type="date"></label>
            <button type="submit" class="btn">Applica date</button>
          </div>`
            : ''
        }
        ${
          compare
            ? `<label class="period-check"><input type="checkbox" data-compare checked> Confronta con il periodo precedente</label>
        <small data-compare-dates></small>`
            : ''
        }
      </div>
    </details>
    ${advanced ? reportFilterButton() : ''}
  </div>`;
}
function reportFilterButton() {
  return `<button type="button" class="filter-toggle" data-more aria-expanded="false" aria-label="Filtri avanzati">${uiIcon('filters')} Filtri</button>`;
}
function bindPeriod(box, { days = 28, onPeriod, onCompare, advanced }) {
  const find = (s) => box.querySelector(s);
  const picker = find('.range-picker'),
    label = find('[data-date-label]'),
    dates = find('[data-dates]'),
    custom = find('[data-custom]'),
    more = find('[data-more]'),
    compare = find('[data-compare]'),
    previous = find('[data-compare-dates]');
  let appliedDates;
  const toggle = (btn, panel, show = panel.hidden) => {
    panel.hidden = !show;
    btn.setAttribute('aria-expanded', String(show));
  };
  function closePicker(restore = false) {
    if (!picker) return;
    if (restore && picker.open)
      picker.querySelector('summary').focus({ preventScroll: true });
    picker.open = false;
    if (custom) toggle(custom, dates, false);
  }
  const active = (n) => {
    if (!picker) return;
    for (const b of picker.querySelectorAll('[data-days-choice]'))
      b.setAttribute('aria-pressed', String(+b.dataset.daysChoice === n));
    if (custom) custom.setAttribute('aria-pressed', String(!n));
    if (n) label.textContent = n + ' giorni';
    picker
      .querySelector('summary')
      .setAttribute('aria-label', 'Periodo, ' + label.textContent);
  };
  const display = (ranges) => {
    if (!picker || !ranges?.current) return;
    appliedDates = ranges.current;
    label.textContent = shortRange(appliedDates);
    picker
      .querySelector('summary')
      .setAttribute('aria-label', 'Periodo, ' + label.textContent);
    if (dates?.hidden)
      for (const field of dates.querySelectorAll('input'))
        field.value = appliedDates[field.name];
    if (previous)
      previous.textContent = compare.checked ? rangeLabel(ranges.previous) : '';
  };
  if (picker) {
    picker.addEventListener('toggle', () => {
      if (picker.open) {
        if (advanced) toggle(more, advanced, false);
        return;
      }
      if (custom && !dates.hidden) {
        toggle(custom, dates, false);
        for (const field of dates.querySelectorAll('input'))
          field.value = appliedDates?.[field.name] || '';
      }
    });
    for (const b of picker.querySelectorAll('[data-days-choice]')) {
      b.onclick = () => {
        const n = +b.dataset.daysChoice;
        closePicker(true);
        if (onPeriod(n) !== false) active(n);
      };
    }
  }
  if (more && advanced)
    more.onclick = () => {
      closePicker();
      toggle(more, advanced);
    };
  if (compare)
    compare.onchange = () => {
      if (!compare.checked) previous.textContent = '';
      closePicker(true);
      onCompare(compare.checked);
    };
  if (custom)
    custom.onclick = () => {
      if (!dates.hidden)
        for (const field of dates.querySelectorAll('input'))
          field.value = appliedDates?.[field.name] || '';
      toggle(custom, dates);
    };
  active(days);
  return {
    active,
    display,
    close() {
      if (more && advanced) toggle(more, advanced, false);
      closePicker(true);
    },
  };
}
function shortRange({ startDate, endDate }) {
  const format = new Intl.DateTimeFormat('it-IT', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return format.formatRange(new Date(startDate), new Date(endDate));
}

// Information lives beside its trigger, never inside a navigable card or button.
let reportInfoId = 0;
function reportInfo(title, body) {
  const id = 'report-info-' + ++reportInfoId;
  return `<span class="report-help"><button type="button" class="info-trigger" aria-expanded="false" aria-controls="${id}" aria-describedby="${id}" aria-label="Informazioni su ${esc(title)}">${uiIcon('info')}</button>
    <span class="info-pop" role="tooltip" id="${id}" hidden><b>${esc(title)}</b>${body}</span></span>`;
}
(function reportInteractions() {
  let open,
    pinned = false,
    pending;
  function hide() {
    clearTimeout(pending);
    if (!open) return;
    open.firstElementChild.setAttribute('aria-expanded', 'false');
    open.lastElementChild.hidden = true;
    open = null;
    pinned = false;
  }
  function position() {
    if (!open) return;
    const rect = open.firstElementChild.getBoundingClientRect();
    if (!open.isConnected || rect.bottom < 0 || rect.top > innerHeight)
      return hide();
    const card = open.lastElementChild,
      pad = 12;
    // Prefer the side of the control so the value stays visible.
    const right = rect.right + 5 + card.offsetWidth <= innerWidth - pad;
    const left = rect.left - 5 - card.offsetWidth >= pad;
    const x = right
      ? rect.right + 5
      : left
        ? rect.left - 5 - card.offsetWidth
        : Math.min(
            innerWidth - card.offsetWidth - pad,
            rect.left + rect.width / 2 - card.offsetWidth / 2,
          );
    const y =
      right || left
        ? rect.top - 8
        : rect.bottom + 4 + card.offsetHeight > innerHeight - pad
          ? rect.top - card.offsetHeight - 4
          : rect.bottom + 4;
    card.style.left = Math.max(pad, x) + 'px';
    card.style.top =
      Math.max(pad, Math.min(innerHeight - pad - card.offsetHeight, y)) + 'px';
  }
  function show(el) {
    clearTimeout(pending);
    if (open === el) return;
    hide();
    open = el;
    open.firstElementChild.setAttribute('aria-expanded', 'true');
    open.lastElementChild.hidden = false;
    position();
  }
  function dismiss(e) {
    if (!open?.contains(e.target)) hide();
    for (const picker of document.querySelectorAll('.range-picker[open]'))
      if (!picker.contains(e.target)) picker.open = false;
  }
  document.addEventListener('pointerdown', dismiss);
  document.addEventListener('focusin', (e) => {
    dismiss(e);
    if (e.target.matches?.('.info-trigger')) show(e.target.parentElement);
  });
  document.addEventListener('focusout', (e) => {
    if (open?.contains(e.target) && !open.contains(e.relatedTarget)) hide();
  });
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch' || !e.target.closest) return;
    const el = e.target.closest('.report-help');
    if (el) show(el);
  });
  document.addEventListener('pointerout', (e) => {
    if (
      !open ||
      pinned ||
      !open.contains(e.target) ||
      open.contains(e.relatedTarget)
    )
      return;
    clearTimeout(pending);
    pending = setTimeout(hide, 160);
  });
  document.addEventListener('click', (e) => {
    const button = e.target.closest?.('.info-trigger');
    if (!button) {
      if (!open?.contains(e.target)) hide();
      return;
    }
    if (open === button.parentElement && pinned) return hide();
    show(button.parentElement);
    pinned = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (open) return hide();
    const picker = document.querySelector('.range-picker[open]');
    if (picker) {
      picker.open = false;
      picker.querySelector('summary').focus({ preventScroll: true });
    }
  });
  window.addEventListener('resize', position);
  window.addEventListener('scroll', position, true);
  window.addEventListener('hashchange', () => {
    hide();
    for (const picker of document.querySelectorAll('.range-picker[open]'))
      picker.open = false;
  });
})();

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
function compactChange(value, before, kind = 'count') {
  if (value == null || before == null) return '—';
  const diff = value - before;
  if (kind === 'ctr') return webNumber('ctr', diff * 100, true);
  if (kind === 'position' || !before) return webNumber('count', diff, true);
  return webNumber('count', (diff * 100) / before, true) + '%';
}
// Keep the comparison short on the card. Exact dates and absolute changes
// are available without changing the selected metric or making a request.
function metricCard({
  label,
  description = '',
  value,
  before,
  dates,
  button,
  href,
  kind = 'count',
  extra = '',
  note = '',
}) {
  const format = (n) => webNumber(kind, n);
  const known = value != null && before != null;
  const diff = known ? value - before : null;
  const rate = kind === 'ctr';
  const position = kind === 'position';
  const change = compactChange(value, before, kind);
  const direction = position ? -diff : diff;
  const trend = direction > 0 ? 'up' : direction < 0 ? 'down' : '';
  const compare = dates?.previous || before != null;
  const comparison = compare
    ? `<small class="metric-comparison ${trend}">${change}</small>`
    : '';
  const contents = `<span class="stat-label">${esc(label)}</span><strong>${format(value)}</strong>${comparison}${note ? `<small>${esc(note)}</small>` : ''}`;
  const details = `${description ? `<span>${esc(description)}</span>` : ''}
    ${dates?.current ? `<span>${rangeLabel(dates.current)} <b>${format(value)}</b></span>` : ''}
    ${
      compare
        ? `<span class="metric-comparison">${rangeLabel(dates?.previous) || 'Periodo precedente'} <b>${format(before)}</b>
    <span>Variazione <b>${position ? change : deltaLabel(value, before, rate)}</b></span></span>`
        : ''
    }${extra}`;
  return `<div class="stat-tile">${href ? `<a href="${href}" class="metric-item">${contents}</a>` : button ? `<button type="button" class="metric-item" ${button}>${contents}</button>` : `<div class="metric-item">${contents}</div>`}
    ${details.trim() ? reportInfo(label, details) : ''}</div>`;
}
function reportChart(
  box,
  {
    title,
    series,
    format = (v) => webNumber('', v),
    reverse = false,
    ratio = false,
    minute = false,
    tools = '',
  },
) {
  const heading = `<div class="chart-heading"><h3>${esc(title)}</h3>${tools}</div>`;
  const len = series[0]?.points.length;
  if (!len || !series.some((s) => s.points.some((p) => p.value != null))) {
    box.innerHTML =
      heading +
      '<p class="small">Nessun dato giornaliero disponibile per questi filtri.</p>';
    return;
  }
  const peak = Math.max(
    0,
    ...series.flatMap((s) => s.points.map((p) => p.value ?? 0)),
  );
  // A CTR of 1 means 100%. Use the same zero-based scale for both curves,
  // leaving headroom above the highest rate and a finite scale for real zeros.
  const max = ratio ? Math.min(1, peak * 1.1 || 0.01) : Math.max(1, peak);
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
  // Reserve the height from the whole series, not from the selected day.
  const volume = series.some((s) => s.points.some((p) => p.detail));
  box.innerHTML = `${heading}<div class="chart-key${volume ? ' with-volume' : ''}"><div class="chart-legend">${series.map((s, i) => `<span class="line-${i}${s.prior ? ' dashed' : ''}">${esc(s.label)}</span>`).join('')}</div>
 <div class="trend-reading" aria-live="polite"></div></div>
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
          return `<span class="line-${j}">${esc(sameDate ? s.label : date(p?.date))} <b>${p?.value == null ? '—' : esc(format(p.value))}</b>${p?.note ? ' ' + esc(p.note) : ''}${p?.detail ? ` <small>${esc(p.detail)}</small>` : ''}</span>`;
        })
        .join(' ');
    zone.setAttribute('aria-valuenow', index + 1);
    zone.setAttribute('aria-valuetext', readout.textContent);
  }
  const reading = (enabled) => box.classList.toggle('reading-day', enabled);
  zone.onfocus = () => reading(true);
  zone.onblur = () => reading(false);
  zone.onpointerleave = (e) => {
    if (e.pointerType !== 'touch' && document.activeElement !== zone)
      reading(false);
  };
  zone.onpointermove = zone.onpointerdown = (e) => {
    reading(true);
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
  reading(false);
  show(index);
}
