const fs = require('node:fs/promises');
const { join, dirname } = require('node:path');
const { createHash } = require('node:crypto');
const { promisify } = require('node:util');
const unzip = promisify(require('node:zlib').gunzip);
const {
  iso,
  today,
  shift,
  appleRows,
  playRows,
  playLag,
  appleLag,
} = require('./store-data.cjs');

const appleOrigin = 'https://api.appstoreconnect.apple.com';
const maxBytes = 64 * 1024 * 1024;
const stateError = (state) =>
  Object.assign(new Error('Store report unavailable'), { state });
const requireValid = (v) => {
  if (!v) throw stateError('invalid_export');
};
async function secret(file, name) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(name))
    throw stateError('configuration');
  const path = join(dirname(file), name);
  const stat = await fs.lstat(path);
  if (!stat.isFile() || stat.size > 65536) throw stateError('configuration');
  return fs.readFile(path, 'utf8');
}
async function request(fetchFn, url, token, optional = false) {
  const res = await fetchFn(url, {
    redirect: 'error',
    headers: token ? { authorization: 'Bearer ' + token } : {},
    signal: AbortSignal.timeout(35000),
  });
  if (optional && res.status === 404) {
    await res.body?.cancel();
    return null;
  }
  if (!res.ok) {
    await res.body?.cancel();
    // Signed segment URLs have their own permissions and limits. Only an
    // authenticated API response can signal an account-wide failure.
    if (!token) throw stateError('unavailable');
    throw stateError(
      [401, 403].includes(res.status)
        ? 'denied'
        : res.status === 429
          ? 'limited'
          : 'unavailable',
    );
  }
  requireValid(Number(res.headers.get('content-length')) <= maxBytes);
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    requireValid(size <= maxBytes);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function appleAPI(fetchFn, sign, path) {
  const list = [];
  let url = new URL('/v1/' + path, appleOrigin);
  const original = url.pathname,
    seen = new Set();
  while (url) {
    requireValid(
      url.origin === appleOrigin &&
        url.pathname === original &&
        !seen.has(url.href) &&
        seen.size < 100,
    );
    seen.add(url.href);
    const page = JSON.parse((await request(fetchFn, url, sign())).toString());
    requireValid(Array.isArray(page.data));
    list.push(...page.data);
    url = page.links?.next ? new URL(page.links.next, appleOrigin) : null;
  }
  return list;
}
const encode = encodeURIComponent;
async function appleInstance(read, fetchFn, id, appId, type) {
  const segments = await read(
    'analyticsReportInstances/' + encode(id) + '/segments',
  );
  if (!segments.length) throw stateError('pending');
  const rows = {};
  for (const { attributes: a } of segments) {
    const url = new URL(a.url);
    requireValid(
      url.protocol === 'https:' &&
        !url.username &&
        !url.password &&
        !url.port &&
        ['.amazonaws.com', '.apple.com', '.mzstatic.com'].some((domain) =>
          url.hostname.endsWith(domain),
        ),
    );
    // A signed segment URL never receives the App Store Connect bearer token.
    const bytes = await request(fetchFn, url);
    if (a.sizeInBytes != null) requireValid(bytes.length === a.sizeInBytes);
    if (a.checksum)
      requireValid(
        createHash('md5').update(bytes).digest('hex') ===
          a.checksum.toLowerCase(),
      );
    appleRows(
      rows,
      await unzip(bytes, { maxOutputLength: maxBytes }),
      appId,
      type,
    );
  }
  return rows;
}

async function apple({
  config,
  fetchFn,
  sign,
  days,
  cutoff,
  imported,
  processing,
}) {
  const read = (path) => appleAPI(fetchFn, sign, path);
  // Sales and Reports can read a known request directly, without listing apps.
  const requests = config.requests?.length
    ? config.requests
    : (await read('apps/' + config.id + '/analyticsReportRequests'))
        .filter((r) => !r.attributes.stoppedDueToInactivity)
        .map((r) => r.id);
  if (!requests.length) throw stateError('needs_request');
  const jobs = new Map();
  let failure;
  for (const id of requests) {
    const reports = await read(
      'analyticsReportRequests/' + encode(id) + '/reports',
    );
    for (const report of reports) {
      const name = report.attributes.name;
      const type =
        /^App Store Discovery and Engagement(?:\s*[-–]?\s*Standard)?$/i.test(
          name,
        )
          ? 'discovery'
          : /^App (?:Store )?Downloads(?:\s*[-–]?\s*Standard)?$/i.test(name)
            ? 'downloads'
            : null;
      if (!type) continue;
      for (const instance of await read(
        'analyticsReports/' +
          encode(report.id) +
          '/instances?filter%5Bgranularity%5D=DAILY',
      )) {
        const { processingDate, granularity } = instance.attributes;
        requireValid(iso(processingDate) && granularity === 'DAILY');
        if (processingDate >= cutoff)
          jobs.set(instance.id, { type, processingDate });
      }
    }
  }
  if (!jobs.size) throw stateError('pending');
  for (const [id, { type, processingDate }] of [...jobs].sort((a, b) =>
    a[1].processingDate.localeCompare(b[1].processingDate),
  )) {
    if (imported[id] === processingDate) continue;
    let rows;
    try {
      rows = await appleInstance(read, fetchFn, id, config.id, type);
    } catch (e) {
      // Authentication and rate limits apply to the whole account. A broken
      // or pending instance only withholds its own batch from the snapshot.
      if (['denied', 'limited'].includes(e.state)) throw e;
      failure = e;
      continue;
    }
    const table = (days[type] ??= {});
    for (const [date, values] of Object.entries(rows)) {
      if (
        date >= cutoff &&
        (!table[date] || table[date].revision <= processingDate)
      )
        table[date] = { revision: processingDate, rows: [...values.values()] };
    }
    imported[id] = processingDate;
  }
  // Old instance IDs are no longer returned. Preserve the normalized history.
  for (const id of Object.keys(imported))
    if (!jobs.has(id)) delete imported[id];
  if (!Object.keys(imported).length) throw failure || stateError('pending');
  let issue = null;
  for (const type of ['discovery', 'downloads']) {
    const finished = [],
      missing = [];
    for (const [id, job] of jobs) {
      if (job.type !== type) continue;
      if (imported[id] === job.processingDate)
        finished.push(job.processingDate);
      else missing.push([id, job.processingDate]);
    }
    if (!finished.length || missing.length) issue = 'partial';
    if (finished.length) processing[type] = finished.sort().at(-1);
    // Missing batches can affect the dates in the late-arrival window. Limit
    // the uncertainty to those dates. A later full replacement starts clean.
    for (const [date, batch] of Object.entries(days[type] || {})) {
      if (!missing.length && !batch.pending) continue;
      const horizon = shift(date, appleLag(type));
      const pending = new Set(
        (batch.pending || []).filter((id) => !imported[id]),
      );
      for (const [id, d] of missing)
        if (d >= date && d <= horizon && d >= batch.revision) pending.add(id);
      batch.provisional = pending.size > 0;
      if (pending.size) batch.pending = [...pending];
      else delete batch.pending;
    }
  }
  return issue;
}
async function play({ config, fetchFn, token, days, cutoff, date }) {
  const months = new Set();
  const finalized = shift(date, -playLag);
  for (let d = date; d >= cutoff; d = shift(d.slice(0, 7) + '-01', -1))
    months.add(d.slice(0, 7).replace('-', ''));
  // An object is a full monthly replacement. Do not mix country and traffic margins.
  let found = 0;
  for (const month of months) {
    for (const part of ['country', 'traffic_source']) {
      const type = part === 'country' ? 'country' : 'traffic';
      const table = (days[type] ??= {});
      const object =
        'stats/store_performance/store_performance_' +
        config.id +
        '_' +
        month +
        '_' +
        part +
        '.csv';
      const url =
        'https://storage.googleapis.com/storage/v1/b/' +
        config.bucket +
        '/o/' +
        encode(object) +
        '?alt=media';
      const content = await request(fetchFn, url, token, true);
      if (!content) continue;
      if (type === 'country') found++;
      const rows = {};
      playRows(rows, content, config.id, type, month);
      for (const day of Object.keys(table))
        if (day.replaceAll('-', '').startsWith(month)) delete table[day];
      for (const [day, values] of Object.entries(rows))
        if (day >= cutoff)
          table[day] = {
            rows: [...values.values()],
            provisional: day > finalized,
          };
    }
  }
  if (!found) throw stateError('no_files');
  return null;
}
async function download(source, previous, { file, dep, now, fetchFn = fetch }) {
  const date = today(now, source.timeZone);
  const cutoff = shift(date, -399);
  const ctx = {
    config: source.config,
    fetchFn,
    date,
    cutoff,
    days: structuredClone(previous.days || {}),
    imported: { ...previous.imported },
    processing: { ...previous.processing },
  };
  let issue;
  if (source.store === 'apple') {
    const { issuerId, keyId, key } = source.config;
    const pem = await secret(file, key);
    ctx.sign = () =>
      dep('jsonwebtoken').sign(
        { iss: issuerId, aud: 'appstoreconnect-v1' },
        pem,
        { algorithm: 'ES256', keyid: keyId, expiresIn: 600 },
      );
    issue = await apple(ctx);
  } else {
    const creds = JSON.parse(await secret(file, source.config.key));
    if (
      creds.type !== 'service_account' ||
      !creds.client_email ||
      !creds.private_key
    )
      throw stateError('configuration');
    const auth = new (dep('google-auth-library').JWT)({
      email: creds.client_email,
      key: creds.private_key,
      scopes: ['https://www.googleapis.com/auth/devstorage.read_only'],
    });
    const { token } = await auth.getAccessToken();
    if (!token) throw stateError('denied');
    issue = await play({ ...ctx, token });
  }
  for (const table of Object.values(ctx.days))
    for (const d of Object.keys(table)) if (d < cutoff) delete table[d];
  return {
    days: ctx.days,
    imported: ctx.imported,
    processing: ctx.processing,
    error: issue,
  };
}
module.exports = { download, apple, play, appleAPI };
