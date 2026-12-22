const { fail } = require('./domain.cjs');
const { covers } = require('./search-console.cjs');

function scopedUrl(value, property) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail('URL non valido.');
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash ||
    !covers(property, url.href)
  )
    fail('Indica un URL della proprietà Search Console collegata.', 403);
  return url.href;
}
function validateGoal(goal, property) {
  const { metric, baseline, target, deadline } = goal;
  if (
    !Number.isFinite(Date.parse(deadline)) ||
    new Date(deadline).toISOString().slice(0, 10) !== deadline
  )
    fail('Verifica la data di scadenza.');
  if (
    metric === 'position'
      ? target < 1 || target >= baseline
      : target <= baseline || (metric === 'ctr' && target > 1)
  )
    fail(
      'Il traguardo deve migliorare il valore iniziale. Il CTR va da 0 a 1.'
    );
  if (
    ['clicks', 'impressions'].includes(metric) &&
    ![baseline, target].every(Number.isSafeInteger)
  )
    fail('Usa numeri interi per clic e impressioni.');
  return { ...goal, expectedUrl: scopedUrl(goal.expectedUrl, property) };
}
function evaluate(goal, result) {
  const n = result.totals.current?.[goal.metric] ?? null;
  const expected = result.rows.find(
    (row) => row.keys.page === goal.expectedUrl
  );
  return {
    metric: goal.metric,
    baseline: goal.baseline,
    target: goal.target,
    value: n,
    reached:
      n === null || result.coverage.partial
        ? null
        : goal.metric === 'position'
        ? n <= goal.target
        : n >= goal.target,
    expectedUrl: goal.expectedUrl,
    expectedPage: expected || null,
    leadingPage: result.rows.find((row) => row.current)?.keys.page ?? null,
  };
}

function seoOperations(
  z,
  { store, load, commit, status, analytics, provider, stale }
) {
  const scope = { brandId: z.string().uuid() };
  const id = z.string().uuid();
  const revision = z.number().int().positive();
  const siteInput = { ...scope, version: revision };
  const goalInput = {
    intent: z.string().trim().min(1).max(120),
    country: z.string().regex(/^[A-Za-z]{3}$/),
    device: z.enum(['MOBILE', 'DESKTOP', 'TABLET', 'ALL']),
    queryRegex: z.string().trim().min(1).max(4096),
    excludeBrandRegex: z.string().trim().max(4096).default(''),
    expectedUrl: z.string().trim().url().max(2048),
    metric: z.enum(['clicks', 'impressions', 'ctr', 'position']),
    baseline: z.number().finite().nonnegative(),
    target: z.number().finite().positive(),
    deadline: z.string().regex(/^\d{4}-\d\d-\d\d$/),
  };
  async function checked(org, a) {
    const site = await load(org, a.brandId);
    if (site.status.version !== a.version || site.status.state !== 'connected')
      stale();
    return site;
  }
  const belongs = (data, site) =>
    data.brandId === site.brandId &&
    data.property === site.property &&
    data.website === site.website;
  async function goalRow(org, a, site, tx) {
    const row = await store.get(org, a.goalId, 'seo-goal', tx);
    if (!belongs(row.data, site))
      fail('Obiettivo non disponibile per questo sito.', 404);
    if (row.version !== a.goalVersion || row.data.archived)
      fail('Obiettivo modificato. Rileggi gli obiettivi.', 409);
    return row;
  }
  return [
    [
      'brandSeoGoalsList',
      'Read active Search Console goals for this site and goal versions.',
      scope,
      'read',
      async (org, a) => {
        const site = await status(org, a);
        const goals =
          site.state !== 'connected'
            ? []
            : (await store.list(org, 'seo-goal', a.brandId)).filter(
                (r) => belongs(r.data, site) && !r.data.archived
              );
        return {
          ...site,
          goals: goals.map((r) => ({
            goalId: r.id,
            goalVersion: r.version,
            ...r.data.goal,
          })),
        };
      },
    ],
    [
      'brandSeoGoalSave',
      'Create with goalVersion 0. Edit using goalId and goalVersion. Pass Web version and brandVersion. CTR is a ratio. Position targets improve downwards.',
      {
        ...siteInput,
        brandVersion: revision,
        goalId: id.optional(),
        goalVersion: z.number().int().nonnegative(),
        goal: z.object(goalInput).strict(),
      },
      'update',
      async (org, a) => {
        const { status: site } = await checked(org, a);
        if (a.brandVersion !== site.brandVersion) stale();
        if (!!a.goalId !== a.goalVersion > 0)
          fail('Controlla ID e versione dell’obiettivo.');
        const goal = validateGoal(a.goal, site.property);
        return commit(org, site, async (tx) => {
          if (a.goalId) await goalRow(org, a, site, tx);
          const data = {
            brandId: a.brandId,
            property: site.property,
            website: site.website,
            goal,
          };
          const r = await store.save(
            org,
            a.goalId,
            'seo-goal',
            data,
            a.goalVersion,
            tx
          );
          return { ...site, goalId: r.id, goalVersion: r.version, goal };
        });
      },
    ],
    [
      'brandSeoGoalArchive',
      'Archive an active goal with explicit confirmation.',
      {
        ...siteInput,
        brandVersion: revision,
        goalId: id,
        goalVersion: revision,
        confirm: z.literal(true),
      },
      'update',
      async (org, a) => {
        const { status: site } = await checked(org, a);
        if (a.brandVersion !== site.brandVersion) stale();
        return commit(org, site, async (tx) => {
          const row = await goalRow(org, a, site, tx);
          const r = await store.save(
            org,
            row.id,
            'seo-goal',
            { ...row.data, archived: true },
            row.version,
            tx
          );
          return {
            ...site,
            goalId: r.id,
            goalVersion: r.version,
            archived: true,
          };
        });
      },
    ],
    [
      'brandSeoGoalReport',
      'Check an intent across pages in the last 28 final days vs prior. Missing page rows are unknown. Use brandSearchAnalytics for further pages with nextCursor.',
      { ...siteInput, goalId: id, goalVersion: revision },
      'read',
      async (org, a) => {
        const { status: site } = await checked(org, a);
        const {
          data: { goal },
        } = await goalRow(org, a, site);
        const result = await analytics(org, {
          brandId: a.brandId,
          version: a.version,
          country: goal.country,
          device: goal.device === 'ALL' ? undefined : goal.device,
          query: { operator: 'includingRegex', expression: goal.queryRegex },
          excludeBrandRegex: goal.excludeBrandRegex,
          group: 'page',
          sort: 'impressions',
        });
        await commit(org, site, (tx) => goalRow(org, a, site, tx));
        return {
          ...result,
          goalId: a.goalId,
          goalVersion: a.goalVersion,
          goal,
          progress: evaluate(goal, result),
        };
      },
    ],
    [
      'brandUrlInspection',
      'Inspect one property URL as last indexed by Google. No live crawl or indexing submission.',
      { ...siteInput, url: z.string().url().max(2048) },
      'read',
      async (org, a) => {
        const { status: site, active } = await checked(org, a);
        const url = scopedUrl(a.url, site.property);
        const index = await provider.inspect(
          active.grant,
          org + ':web:' + a.brandId,
          site.property,
          url
        );
        await commit(org, site, async () => {});
        return {
          ...site,
          url,
          index,
          checkedAt: new Date().toISOString(),
          source: 'googleIndex',
        };
      },
    ],
  ];
}
module.exports = { seoOperations, scopedUrl, validateGoal, evaluate };
