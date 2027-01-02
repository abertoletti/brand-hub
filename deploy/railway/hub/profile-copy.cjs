const { platforms } = require('./profile-rules.cjs');
const block = (code, message) => ({ code, severity: 'block', message });
const warn = (code, message) => ({ code, severity: 'warning', message });

function count(value, method, dep) {
  if (method === 'x-weighted')
    return dep('@ambassify/twitter-text').parseTweet(value).weightedLength;
  return method === 'utf16' ? value.length : [...value].length;
}
// Wording that depends on a link the account may not be able to show.
const linkCue =
  /\blink\s+(?:in\s+(?:bio|profil\w+)|qui\s+sotto|sotto|below)\b|\b(?:tocca|clicca|premi|apri|tap|click)\b[^.!?\n]{0,30}\b(?:link|sotto|below)\b|[↓👇⬇]/iu;
const guarantee =
  /\b(?:risparmi\w*|savings?|guadagn\w*|sconti?|prezz\w+)\b[^.!?\n]{0,40}\b(?:garantit\w+|assicurat\w+|guaranteed)\b|\b(?:garantit\w+|guaranteed)\b[^.!?\n]{0,40}\b(?:risparmi\w*|savings?|guadagn\w*|prezz\w+)\b/iu;
const perishable = /(?:[€$£]\s?\d|\d\s?(?:€|euro\b|eur\b|\$|£))/iu;

function wrap(value, width) {
  const lines = [];
  for (const paragraph of value.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      if (line && [...line, ' ', ...word].length > width) {
        lines.push(line);
        line = word;
      } else line = line ? line + ' ' + word : word;
    }
    lines.push(line);
  }
  return lines;
}
function checkText(platform, key, value, { linkAvailable, dep }) {
  const rule = platforms[platform].fields[key];
  const issues = [];
  const result = { length: null, issues };
  if (rule.limit) {
    const { max, count: method, kind, scope } = rule.limit;
    Object.assign(result, { length: count(value, method, dep), max, method, basis: kind, ...(scope ? { scope } : {}) });
    // A limit of the API says nothing about what a person can type in the editor.
    if (result.length > max && scope === 'api')
      issues.push({ ...warn('text_too_long', `La API documenta un massimo di ${max} caratteri e questo testo ne ha ${result.length}: va aggiornato a mano. L’editor del social può avere un limite diverso.`), scope });
    else if (result.length > max)
      issues.push(block('text_too_long', `Testo troppo lungo: ${result.length} caratteri su ${max}.`));
  }
  if (rule.preview) {
    const lines = wrap(value, rule.preview.width);
    result.preview = { lines, provisional: true };
    if (rule.preview.collapsed) {
      result.preview.collapsed = lines.slice(0, rule.preview.collapsed);
      if (lines.length > rule.preview.collapsed)
        issues.push(warn('text_collapsed', 'Su telefono una parte del testo può restare nascosta dietro Altro.'));
    }
    if (rule.preview.lines && lines.length > rule.preview.lines)
      issues.push(warn('text_wraps', `Il testo occupa circa ${lines.length} righe invece di ${rule.preview.lines}.`));
  }
  if (guarantee.test(value))
    issues.push(block('guarantee_claim', 'Rimuovi la promessa di un risultato garantito.'));
  if (perishable.test(value))
    issues.push(warn('perishable_claim', 'Il testo contiene un prezzo che può diventare vecchio.'));
  if (linkCue.test(value)) {
    if (linkAvailable === false)
      issues.push(block('link_unavailable', 'Il testo invita a usare un link che questo account non può mostrare.'));
    else if (linkAvailable === null)
      issues.push(block('link_unconfirmed', 'Conferma che il link sia disponibile sull’account oppure togli il riferimento al link.'));
  }
  return result;
}
// Added by campaigns or by the networks. They never change the page that opens.
const trackingKey = /^(?:utm_[a-z_]+|fbclid|gclid|igsh|igshid|ttclid|twclid|msclkid)$/i;
// Split an address into where it leads and how the visit is measured.
function linkParts(value) {
  let url;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : 'http://' + value);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const query = [...url.searchParams].filter(([key]) => !trackingKey.test(key));
  return {
    secure: url.protocol === 'https:',
    page: url.host + url.pathname.replace(/\/+$/, '') + (query.length ? '?' + new URLSearchParams(query.sort()) : ''),
    tracking: new Map([...url.searchParams].filter(([key]) => trackingKey.test(key))),
  };
}
function normalizeUrl(value) {
  const parts = linkParts(String(value || '').trim());
  if (!parts) return String(value || '').trim();
  return (parts.secure ? 'https://' : 'http://') + parts.page + JSON.stringify([...parts.tracking].sort());
}
// One field can hold several addresses, such as the website of a Facebook Page.
const linkList = (value) =>
  String(value || '').split(/[\s|]+|[,;](?=\s*(?:https?:|$))/).map((v) => v.replace(/[.,;:!?]+$/, '')).filter((v) => (/^https?:/i.test(v) || /^[^/]+\.[a-z]/i.test(v)) && linkParts(v));
// Append only what is missing. Text already in the address stays byte for byte.
function addTracking(value, params) {
  const [, base, hash] = value.match(/^([^#]*)(.*)$/s);
  const present = new URL(value).searchParams;
  const extra = Object.entries(params).filter(([key]) => !present.has(key)).map((pair) => pair.map(encodeURIComponent).join('='));
  if (!extra.length) return value;
  return base + (base.includes('?') ? (/[?&]$/.test(base) ? '' : '&') : '?') + extra.join('&') + hash;
}
// Values configured in Brand Folio yield to the ones already on the profile. Values
// written in the desired address itself are a decision and replace them.
function compareLink(seen, wanted, configured = []) {
  const target = linkParts(wanted), all = linkList(seen);
  const index = target ? all.findIndex((v) => linkParts(v).page === target.page) : -1;
  if (index < 0) return { result: 'different', others: all.slice(1), kept: [], missing: [], replaced: [] };
  const found = linkParts(all[index]);
  const kept = [], missing = [], replaced = [];
  for (const [key, value] of target.tracking)
    if (!found.tracking.has(key)) missing.push(key);
    else if (found.tracking.get(key) !== value) (configured.includes(key) ? kept : replaced).push(key);
  for (const key of found.tracking.keys()) if (!target.tracking.has(key)) kept.push(key);
  return {
    result: missing.length || replaced.length ? 'different' : found.secure === target.secure ? 'matching' : 'scheme',
    found: all[index], position: index + 1, others: all.filter((_, i) => i !== index), kept, missing, replaced,
  };
}
// The address to write: existing measurement values and other links stay in place.
function mergeLink(seen, wanted, configured, many) {
  const link = compareLink(seen, wanted, configured);
  let value = wanted;
  if (link.found) {
    const current = linkParts(link.found).tracking;
    for (const key of link.kept)
      if (configured.includes(key))
        value = value.replace(new RegExp(`([?&]${key}=)[^&#]*`), (_, start) => start + encodeURIComponent(current.get(key)));
    value = addTracking(value, Object.fromEntries(link.kept.map((key) => [key, current.get(key)])));
  }
  const others = many ? link.others : [];
  return [value, ...others].join(/,\s/.test(seen) ? ', ' : ' ');
}
const agents = {
  desktop: 'Mozilla/5.0 (compatible; BrandHub-LinkCheck)',
  mobile: 'Mozilla/5.0 (Linux; Android 15; Mobile) BrandHub-LinkCheck',
};
// The address has to work for a visitor without credentials or special ports.
const plain = (url) => !url.username && !url.password && !url.port;
// Follow redirects by hand so every hop stays on public HTTPS.
async function open(start, agent, dispatcher) {
  const hops = [];
  let url = start;
  for (let i = 0; i < 6; i++) {
    if (new URL(url).protocol !== 'https:') return { hops, url, code: 'insecure_redirect' };
    if (!plain(new URL(url))) return { hops, url, code: 'unsafe_redirect' };
    let response;
    try {
      response = await fetch(url, {
        redirect: 'manual', dispatcher, headers: { 'user-agent': agent },
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      return { hops, url, code: 'unreachable' };
    }
    await response.body?.cancel().catch(() => {});
    hops.push({ url, status: response.status });
    const next = response.headers.get('location');
    if (response.status < 300 || response.status >= 400 || !next)
      return { hops, url, status: response.status };
    try {
      url = new URL(next, url).href;
    } catch {
      return { hops, url, code: 'invalid_redirect' };
    }
  }
  return { hops, url, code: 'redirect_loop' };
}
// A profile can show http:// for a site that moves every visitor to https://. One
// request to the brand's own host settles it. Nothing else is followed.
async function upgrades(value, wanted, dispatcher) {
  const [from, to] = [value, wanted].map(linkParts);
  const address = new URL((from.secure ? wanted : value).replace(/^(?!https?:)/i, 'http://'));
  if (from.page !== to.page || !plain(address)) return { ok: false, code: 'different_address' };
  try {
    const response = await fetch(address, { redirect: 'manual', dispatcher, headers: { 'user-agent': agents.desktop }, signal: AbortSignal.timeout(15000) });
    await response.body?.cancel().catch(() => {});
    const next = response.status >= 300 && response.status < 400 && response.headers.get('location');
    const target = next && linkParts(new URL(next, address).href);
    return target?.secure && target.page === to.page ? { ok: true } : { ok: false, code: 'no_https_redirect' };
  } catch {
    return { ok: false, code: 'unreachable' };
  }
}
async function checkUrl(value, dispatcher) {
  const issues = [];
  let url;
  try {
    url = new URL(value);
  } catch {}
  if (!url || url.protocol !== 'https:' || !plain(url))
    return { issues: [block('invalid_url', 'Usa un indirizzo https:// completo, senza credenziali o porte.')] };
  const [desktop, mobile] = await Promise.all(
    [agents.desktop, agents.mobile].map((agent) => open(url.href, agent, dispatcher)),
  );
  for (const [device, r] of [['desktop', desktop], ['mobile', mobile]]) {
    if (r.code || (r.status >= 400 && ![401, 403, 405, 429].includes(r.status)))
      issues.push(block('broken_destination', `La destinazione non si apre (${device}: ${r.code || r.status}).`));
    else if (r.status >= 400)
      issues.push(warn('destination_unconfirmed', `Il sito limita le verifiche automatiche (${device}: ${r.status}). Aprilo a mano.`));
  }
  const host = (v) => new URL(v).hostname.replace(/^www\./, '');
  if (!issues.length && host(desktop.url) !== host(url.href))
    issues.push(warn('redirects_elsewhere', 'Il link porta a un altro sito: ' + host(desktop.url) + '.'));
  if (!issues.length && normalizeUrl(mobile.url) !== normalizeUrl(desktop.url))
    issues.push(warn('mobile_destination', 'Da telefono la destinazione è diversa.'));
  return {
    issues, checkedAt: new Date().toISOString(), finalUrl: desktop.url, status: desktop.status ?? null,
    hops: desktop.hops, mobile: { finalUrl: mobile.url, status: mobile.status ?? null },
  };
}
// Build proposals only from approved brand fields. Sentences stay whole when they fit.
function compose(platform, brand, { linkAvailable, dep }) {
  // Without a clickable link, the bio can still show where to go. It is only text.
  const address = linkAvailable !== true && brand.website && linkParts(brand.website)?.page;
  const rules = platforms[platform].fields;
  const facts = ['tagline', 'description', 'cta']
    .filter((key) => brand[key] && !(key === 'cta' && linkAvailable !== true && linkCue.test(brand[key])))
    .flatMap((key) => brand[key].split(/(?<=[.!?…])\s+|\n+/).map((s) => ({ key, s: s.trim() })))
    .filter((f, i, all) => f.s && all.findIndex((x) => x.s === f.s) === i);
  function fit(max, method) {
    const used = [];
    let value = '';
    for (const { key, s } of facts) {
      const next = value ? value + (/[.!?…:]$/u.test(value) ? ' ' : '. ') + s : s;
      if (count(next, method, dep) > max) continue;
      value = next;
      used.push(key);
    }
    let shortened = false;
    if (!value && facts.length) {
      shortened = true;
      used.push(facts[0].key);
      for (const word of facts[0].s.split(/\s+/)) {
        const next = value ? value + ' ' + word : word;
        if (count(next, method, dep) > max) break;
        value = next;
      }
      value = value.replace(/[\s,;:–-]+$/u, '');
    }
    return { value, sources: [...new Set(used)], shortened };
  }
  return ['bio', 'description'].filter((key) => rules[key]).flatMap((key) => {
    const { max, count: method } = rules[key].limit || { max: 1000, count: 'characters' };
    const variants = [['long', max], ['short', Math.min(80, max)]];
    if (address && key === 'bio') variants.push(['with_address', max]);
    return variants.map(([variant, limit]) => {
      const suffix = variant === 'with_address' ? '\n' + address : '';
      const option = fit(limit - count(suffix, method, dep), method);
      if (suffix && option.value) option.value += suffix;
      const check = checkText(platform, key, option.value, { linkAvailable, dep });
      if (option.shortened) check.issues.push(warn('needs_editing', 'Nessuna frase intera rientra nello spazio previsto per la proposta: rivedi il testo.'));
      if (!option.value) check.issues.push(block('missing_facts', 'Completa messaggio principale o descrizione del brand.'));
      return { field: key, variant, ...option, ...check, ...(suffix ? { address: { text: address, clickable: rules[key].textLink ?? null } } : {}) };
    });
  });
}
module.exports = { block, warn, count, checkText, normalizeUrl, linkParts, linkList, addTracking, compareLink, mergeLink, upgrades, checkUrl, compose, perishable };
