const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const path = require('node:path');
const { fail } = require('./domain.cjs');
const { admin } = require('./search-console.cjs');
const { date } = require('./bing-report.cjs');
const { covers } = require('./bing-provider.cjs');
const { maxBytes } = require('./store.cjs');

const types = [
  'ai',
  'search',
  'backlinks',
  'siteScan',
  'recommendations',
  'indexNow',
];
const samples = {
  ai: /citat|citaz|grounding|cited|citat[aei]|topic|argoment|intent|citad/i,
  search: /impression|clic|click|position|posizione|ctr/i,
  backlinks: /link|anchor|ancora|referring|origine|domai|dominio/i,
  siteScan: /url|issue|error|problem|severity|gravità/i,
  recommendations: /url|recommend|raccomand|suggeriment|problem/i,
  indexNow: /url|index|indicizz|submitted|inviat/i,
};
function parse(buffer, sheet = 1) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'python3',
      ['-I', path.join(__dirname, 'bing-export.py'), String(sheet)],
      { timeout: 12000, maxBuffer: 14 * 1024 * 1024 },
      (error, stdout) => {
        if (!error)
          try {
            return resolve(JSON.parse(stdout));
          } catch {}
        reject(
          Object.assign(
            Error(
              'Esportazione non leggibile. Verifica foglio e intestazioni o usa un CSV UTF-8. Massimo 50.000 righe, 64 colonne e 10 MB.'
            ),
            { status: 400 }
          )
        );
      }
    );
    child.stdin.on('error', () => {});
    child.stdin.end(buffer);
  });
}
function validate(type, data, site) {
  if (!data.columns.some((c) => samples[type].test(c)))
    fail('Le intestazioni non corrispondono al tipo di report indicato.');
  for (const [index, name] of data.columns.entries()) {
    if (
      /password|secret|credential|token|api.?key|e.?mail|authorization|cookie/i.test(
        name
      )
    )
      fail('Rimuovi le colonne private dal file prima di importarlo.');
    if (
      !/^(site|sito|property|proprietà|website|site url|url sito|page|pagina|cited page|cited page url|pagina citata|url pagina citata|target url|url|page url|url pagina)$/i.test(
        name
      )
    )
      continue;
    if (
      type === 'backlinks' &&
      !/site|sito|target|property|proprietà/i.test(name)
    )
      continue;
    for (const row of data.rows) {
      const value = row[index];
      if (!/^https?:\/\//i.test(value)) continue;
      let url;
      try {
        url = new URL(value);
      } catch {
        fail('URL non valido nel file.');
      }
      if (url.username || url.password || !covers(site.siteUrl, url.href))
        fail('Il file contiene pagine esterne al sito Bing collegato.', 403);
    }
  }
}
// Summarize only unambiguous columns of one export. Page and query samples
// overlap, so their counts must never be treated as a site-wide total.
function aiSummary({ columns, rows, startDate, endDate }) {
  const headers = columns.map((c) =>
    c.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()
  );
  const find = (re) => headers.findIndex((h) => re.test(h));
  const citations = find(
    /^(total citations|citations|citation count|citazioni|citazioni totali|numero di citazioni)$/
  );
  if (citations < 0) return null;
  const day = find(/^(date|data|day|giorno)$/);
  const page = find(
    /^(cited page|cited page url|url|page|pagina|pagina citata|url pagina citata)$/
  );
  const query = find(
    /^(grounding quer(y|ies)|query|search query|ricerca|query di ancoraggio)$/
  );
  const pages = find(
    /^(cited pages|unique cited pages|pagine citate|pagine citate uniche)$/
  );
  const count = (v) =>
    /^\d+$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : null;
  if (rows.some((r) => count(r[citations]) == null)) return null;
  if (day >= 0 && page < 0 && query < 0) {
    if (
      headers.some((h) =>
        /topic|intent|argomento|segment|device|dispositivo|country|paese/.test(
          h
        )
      )
    )
      return null;
    const trend = rows.map((r) => ({
      date: date(r[day]),
      citations: count(r[citations]),
      citedPages: count(r[pages]),
    }));
    if (
      trend.some((r) => !r.date || r.date < startDate || r.date > endDate) ||
      new Set(trend.map((r) => r.date)).size !== trend.length
    )
      return null;
    const sum = (k) =>
      trend.every((r) => r[k] != null)
        ? trend.reduce((total, r) => total + r[k], 0)
        : null;
    const total = sum('citations'),
      pageCount = sum('citedPages');
    if (!Number.isSafeInteger(total)) return null;
    return {
      kind: 'daily',
      days: trend.length,
      citations: total,
      averageCitedPages: Number.isSafeInteger(pageCount)
        ? pageCount / trend.length
        : null,
    };
  }
  if (day >= 0 || page < 0 === query < 0) return null;
  const key = page >= 0 ? page : query;
  if (
    rows.some((r) => !r[key]) ||
    new Set(rows.map((r) => r[key])).size !== rows.length
  )
    return null;
  return {
    kind: page >= 0 ? 'page' : 'query',
    top: rows
      .map((r) => ({ label: r[key], citations: count(r[citations]) }))
      .sort((a, b) => b.citations - a.citations)
      .slice(0, 10),
  };
}
function imports({ db, store, load, live, guard }) {
  async function entries(org, site, client = db) {
    const rows = await client.$queryRawUnsafe(
      "SELECT id,version,data-'rows' AS meta FROM brand_hub.documents WHERE org_id=$1 AND kind='bing-import' AND data->>'brandId'=$2 AND data->>'siteId'=$3 ORDER BY updated_at DESC",
      org,
      site.brandId,
      site.siteId
    );
    return rows.map(({ id, version, meta }) => ({
      ...meta,
      importId: id,
      importVersion: version,
    }));
  }
  async function list(org, a) {
    const { site } = await load(org, a.brandId);
    live(site, a);
    const items = await entries(org, site);
    await guard(org, site);
    return { ...site, types, items };
  }
  async function read(org, site, a) {
    const { version, data } = await store.get(org, a.importId, 'bing-import');
    if (data.siteId !== site.siteId || data.brandId !== site.brandId)
      fail('Report non disponibile per questo sito.', 404);
    return {
      ...data,
      importId: a.importId,
      importVersion: version,
      source: 'bingExport',
      fetchedAt: data.importedAt,
      granularity: 'file',
      coverage: { partial: true, export: true },
      dates: { current: { startDate: data.startDate, endDate: data.endDate } },
    };
  }
  async function remove(org, a) {
    const { site } = await load(org, a.brandId);
    live(site, a);
    return guard(org, site, async (tx) => {
      const n = await tx.$executeRawUnsafe(
        "DELETE FROM brand_hub.documents WHERE org_id=$1 AND kind='bing-import' AND id=$2 AND version=$3 AND data->>'brandId'=$4 AND data->>'siteId'=$5",
        org,
        a.importId,
        a.importVersion,
        site.brandId,
        site.siteId
      );
      if (!n) fail('Importazione cambiata. Rileggi gli ID e le versioni.', 409);
      return {
        removed: true,
        brandId: a.brandId,
        importId: a.importId,
        version: site.version,
      };
    });
  }
  async function upload(org, a, buffer) {
    const { site } = await load(org, a.brandId);
    live(site, a);
    const { type, startDate, endDate, sheet, exportedOn } = a;
    if (
      date(startDate) !== startDate ||
      date(endDate) !== endDate ||
      startDate > endDate ||
      endDate > new Date().toISOString().slice(0, 10)
    )
      fail('Indica le date effettive del file, senza giorni futuri.');
    if (
      exportedOn &&
      (date(exportedOn) !== exportedOn ||
        exportedOn < endDate ||
        exportedOn > new Date().toISOString().slice(0, 10))
    )
      fail(
        'La data di esportazione deve essere compresa tra la fine del periodo e oggi.'
      );
    const { columns, rows, format } = await parse(buffer, sheet);
    validate(type, { columns, rows }, site);
    const digest = createHash('sha256')
      .update(buffer)
      .update(
        JSON.stringify([
          site.siteId,
          type,
          startDate,
          endDate,
          sheet,
          exportedOn,
        ])
      )
      .digest('hex');
    const summary =
      type === 'ai' ? aiSummary({ columns, rows, startDate, endDate }) : null;
    const meta = {
      brandId: a.brandId,
      siteId: site.siteId,
      type,
      startDate,
      endDate,
      sheet,
      exportedOn,
      format,
      columns,
      rowCount: rows.length,
      digest,
      summary,
    };
    if (!a.confirm) {
      await guard(org, site);
      return {
        ...meta,
        siteUrl: site.siteUrl,
        version: site.version,
        preview: rows.slice(0, 5),
        saved: false,
      };
    }
    if (a.confirm !== digest)
      fail('File o parametri cambiati. Ripeti l’anteprima.', 409);
    return guard(org, site, async (tx) => {
      const items = await entries(org, site, tx);
      const old = items.find((r) => r.digest === digest);
      if (old)
        return { ...old, saved: true, duplicate: true, version: site.version };
      if (items.length >= 100)
        fail(
          'Rimuovi un file dopo averlo verificato. Sono già presenti 100 importazioni.'
        );
      const importedAt = new Date().toISOString();
      const doc = await store.save(
        org,
        null,
        'bing-import',
        { ...meta, rows, importedAt },
        undefined,
        tx
      );
      return {
        ...meta,
        importedAt,
        saved: true,
        duplicate: false,
        importId: doc.id,
        importVersion: doc.version,
        version: site.version,
      };
    });
  }
  return { list, read, remove, upload };
}

function mountUpload({ router, dep, wrap }, files, ui, requireTransfer) {
  const { z } = dep('zod'),
    multer = dep('multer');
  const multipart = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxBytes, files: 1, fields: 7, fieldSize: 200 },
  }).single('file');
  const schema = z
    .object({
      version: z.coerce.number().int().positive(),
      type: z.enum(types),
      startDate: z.string().length(10),
      endDate: z.string().length(10),
      exportedOn: z.string().length(10).optional(),
      confirm: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
      sheet: z.coerce.number().int().min(1).max(100).default(1),
    })
    .strict();
  router.post(
    ui ? '/api/web/bing-import/:id' : '/brands/:id/bing-import',
    ui
      ? wrap(async (req, res, next) => {
          if (!admin(req)) fail('Accesso riservato agli amministratori.', 403);
          next();
        })
      : requireTransfer('bingImport'),
    (req, res, next) =>
      multipart(req, res, (error) =>
        error
          ? res
              .status(400)
              .json({ error: 'Allega un solo CSV o XLSX fino a 10 MB.' })
          : next()
      ),
    wrap(async (req, res) => {
      const parsed = schema.safeParse(req.body);
      if (!parsed.success || !req.file)
        fail('Controlla il file, le date, il tipo e la versione del sito.');
      res.json(
        await files.upload(
          (ui ? req.org : req.brandAuth).id,
          { ...parsed.data, brandId: req.params.id },
          req.file.buffer
        )
      );
    })
  );
}
module.exports = { imports, mountUpload, parse, validate, aiSummary };
