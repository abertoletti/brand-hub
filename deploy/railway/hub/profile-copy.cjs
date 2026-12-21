const { platforms } = require('./profile-rules.cjs');
const block = (code, message) => ({ code, severity: 'block', message });
const warn = (code, message) => ({ code, severity: 'warning', message });

function count(value, method, dep) {
  if (method === 'x-weighted')
    return dep('twitter-text').parseTweet(value).weightedLength;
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
    const { max, count: method, kind } = rule.limit;
    Object.assign(result, { length: count(value, method, dep), max, method, basis: kind });
    if (result.length > max)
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
function normalizeUrl(value) {
  try {
    const url = new URL(value);
    url.hash = '';
    return url.origin + url.pathname.replace(/\/+$/, '') + url.search;
  } catch {
    return String(value || '').trim();
  }
}
const agents = {
  desktop: 'Mozilla/5.0 (compatible; BrandHub-LinkCheck)',
  mobile: 'Mozilla/5.0 (Linux; Android 15; Mobile) BrandHub-LinkCheck',
};
// Follow redirects by hand so every hop stays on public HTTPS.
async function open(start, agent, dispatcher) {
  const hops = [];
  let url = start;
  for (let i = 0; i < 6; i++) {
    if (new URL(url).protocol !== 'https:') return { hops, url, code: 'insecure_redirect' };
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
async function checkUrl(value, dispatcher) {
  const issues = [];
  let url;
  try {
    url = new URL(value);
  } catch {}
  if (!url || url.protocol !== 'https:' || url.username || url.password)
    return { issues: [block('invalid_url', 'Usa un indirizzo https:// completo.')] };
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
    return [['long', max], ['short', Math.min(80, max)]].map(([variant, limit]) => {
      const option = fit(limit, method);
      const check = checkText(platform, key, option.value, { linkAvailable, dep });
      if (option.shortened) check.issues.push(warn('needs_editing', 'Nessuna frase intera rientra nel limite: rivedi il testo.'));
      if (!option.value) check.issues.push(block('missing_facts', 'Completa messaggio principale o descrizione del brand.'));
      return { field: key, variant, ...option, ...check };
    });
  });
}
module.exports = { block, warn, count, checkText, normalizeUrl, checkUrl, compose, perishable };
