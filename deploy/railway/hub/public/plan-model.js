// Derive work from the same episode, edition and calendar records used by the UI.
// No saved "in progress" or "published" status on the episode.
const editorialTaskLabels = {
  errors: 'Correggi le uscite non riuscite',
  channels: 'Verifica i canali',
  ideas: 'Approva le idee',
  reviseIdeas: 'Rivedi le idee',
  produce: 'Prepara i contenuti',
  complete: 'Completa le bozze',
  revise: 'Modifica i contenuti',
  review: 'Approva i contenuti',
  schedule: 'Programma le uscite',
  finish: 'Completa le bozze in calendario',
};
// What a planned episode still needs before its posts take over the calendar.
const plannedStepLabels = {
  paused: 'Rubrica in pausa',
  ideas: 'Idea da approvare',
  reviseIdeas: 'Idea da rivedere',
  produce: 'Contenuti da preparare',
  channels: 'Canali da verificare',
  complete: 'Contenuti da completare',
  revise: 'Contenuti da modificare',
  review: 'Contenuti da approvare',
  schedule: 'Da programmare',
};

function editorialModel(state, brands) {
  const scope = new Set(brands.map((b) => b.id));
  const owners = new Map(brands.map((b) => [b.id, b]));
  const scoped = (row) => scope.has(row.data.brandId);
  const series = state.series.filter(scoped);
  const rows = state.contents.filter(scoped);
  const index = new Map(
    series.map((s) => [
      s.id,
      { series: s, brand: owners.get(s.data.brandId), episodes: [] },
    ]),
  );
  const grouped = new Map(),
    postsById = new Map(),
    byEpisode = new Map(),
    byEdition = new Map();
  const originalIds = new Set(
    series.map((s) => s.data.source?.id).filter(Boolean),
  );
  const legacy = [];
  for (const row of rows) {
    const group = index.get(row.data.seriesId);
    if (!group || group.brand.id !== row.data.brandId) {
      if (!originalIds.has(row.id)) legacy.push(row);
      continue;
    }
    const entry = { row, group, editions: [], posts: [] };
    group.episodes.push(entry);
    byEpisode.set(row.id, entry);
  }
  for (const item of state.editions.filter(scoped)) {
    const parent = byEpisode.get(item.data.episodeId);
    if (!parent || parent.group.brand.id !== item.data.brandId) continue;
    const channel = state.channels.find(
      (c) =>
        c.id === item.data.channelId &&
        parent.group.brand.data.channelIds.includes(c.id),
    );
    const edition = { row: item, channel, parent, posts: [] };
    byEdition.set(item.id, edition);
    parent.editions.push(edition);
  }
  for (const post of state.linkedPosts) {
    const parent = byEpisode.get(post.episodeId);
    if (
      !parent ||
      post.brandId !== parent.group.brand.id ||
      postsById.has(post.postId)
    )
      continue;
    const specific = byEdition.get(post.editionId);
    if (
      post.editionId &&
      (!specific ||
        specific.parent !== parent ||
        specific.row.data.channelId !== post.channelId)
    )
      continue;
    specific?.posts.push(post);
    parent.posts.push(post);
    postsById.set(post.postId, { post, parent, edition: specific });
  }
  function task(key, entry, edition, post) {
    if (!grouped.has(key)) grouped.set(key, new Map());
    const set = grouped.get(key);
    if (!set.has(entry.group)) set.set(entry.group, []);
    set.get(entry.group).push({ entry, edition, post });
  }
  const groups = [...index.values()];
  // A deleted episode still counts, so the remaining ones keep their numbers.
  const before = (d, row) =>
    ((d.position || 0) - (row.data.position || 0) ||
      d.id.localeCompare(row.id)) < 0;
  for (const group of groups) {
    const deleted = (state.deletedEpisodes || []).filter(
      (d) => d.seriesId === group.series.id,
    );
    group.episodes.sort(
      (a, b) =>
        (a.row.data.position || 0) - (b.row.data.position || 0) ||
        a.row.id.localeCompare(b.row.id),
    );
    group.episodes.forEach((entry, i) => {
      entry.number = i + 1 + deleted.filter((d) => before(d, entry.row)).length;
      for (const p of entry.posts)
        if (p.state === 'ERROR')
          task('errors', entry, byEdition.get(p.editionId), p);
      for (const p of entry.posts)
        if (p.state === 'DRAFT')
          task('finish', entry, byEdition.get(p.editionId), p);
      if (group.series.data.paused) return;
      const data = entry.row.data;
      if (!data.approved)
        return task(data.feedback ? 'reviseIdeas' : 'ideas', entry);
      if (!entry.editions.length && !entry.posts.length) task('produce', entry);
      for (const edition of entry.editions) {
        const step = editionStep(edition);
        const current = edition.posts.filter(
          (p) => p.version === edition.row.version,
        );
        if (step !== 'schedule' || !current.length) task(step, entry, edition);
      }
    });
  }
  const pending = (state.pendingPosts || []).filter((p) =>
    brands.some((b) => b.data.channelIds.includes(p.integrationId)),
  );
  const count =
    pending.length +
    legacy.length +
    [...grouped.values()].reduce(
      (n, g) => n + [...g.values()].reduce((x, a) => x + a.length, 0),
      0,
    );
  return {
    groups,
    byEpisode,
    byEdition,
    postsById,
    legacy,
    grouped,
    pending,
    count,
  };
}
function editionStep({ row: { data }, channel }) {
  if (!channel || channel.disabled || channel.refreshNeeded) return 'channels';
  if (data.approved) return 'schedule';
  if (data.feedback) return 'revise';
  return !data.text && !data.mediaIds.length ? 'complete' : 'review';
}
// The planned date only fills the calendar until every edition has a post. It
// comes back when a post leaves the calendar.
function plannedStep(entry) {
  const open = entry.editions.filter((e) => !e.posts.length);
  if (entry.posts.length && !open.length) return null;
  if (entry.group.series.data.paused) return 'paused';
  const { approved, feedback } = entry.row.data;
  if (!approved) return feedback ? 'reviseIdeas' : 'ideas';
  if (!open.length) return 'produce';
  const steps = open.map(editionStep);
  return Object.keys(plannedStepLabels).find((key) => steps.includes(key));
}
// Days are local calendar dates, from inclusive and to exclusive.
function plannedEpisodes(model, { from, to, seriesId } = {}) {
  return [...model.byEpisode.values()]
    .filter(({ row: { data } }) => {
      const day = data.plannedFor?.slice(0, 10);
      return (
        day &&
        (!from || day >= from) &&
        (!to || day < to) &&
        (!seriesId || data.seriesId === seriesId)
      );
    })
    .map((entry) => ({
      entry,
      plannedFor: entry.row.data.plannedFor,
      step: plannedStep(entry),
    }))
    .filter((item) => item.step)
    .sort((a, b) => a.plannedFor.localeCompare(b.plannedFor));
}
function publicationStats(posts) {
  const sorted = posts
    .slice()
    .sort((a, b) => new Date(a.publishDate) - new Date(b.publishDate));
  const published = sorted.filter((p) => p.state === 'PUBLISHED').reverse();
  const scheduled = sorted.filter((p) => p.state === 'QUEUE');
  const errors = sorted.filter((p) => p.state === 'ERROR');
  const drafts = sorted.filter((p) => p.state === 'DRAFT');
  return {
    published,
    scheduled,
    errors,
    drafts,
    last: published[0],
    next: scheduled[0],
  };
}
function episodeIndicator(entry) {
  const { last, next } = publicationStats(entry.posts);
  if (last)
    return [
      next ? 'both' : 'live',
      next ? 'Pubblicato e programmato' : 'Pubblicato',
    ];
  if (next) return ['planned', 'Programmato'];
  return entry.row.data.approved
    ? ['accepted', 'Approvato']
    : ['draft', 'Bozza'];
}
// Media.type is an upstream column no upload writes: every row keeps its
// default 'image', videos included. Uploads name the stored object after the
// sniffed bytes and the providers recognize a video by its path, so the path
// decides the kind. originalName and a non-default type may only confirm it:
// any disagreement, or a path without a media extension, is 'unknown'.
const mediaExtensions = {
  video: ['mp4', 'mov', 'm4v', 'webm'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'tif', 'tiff'],
};
function extensionKind(name) {
  const ext = /\.([a-z0-9]+)$/i
    .exec(String(name || '').split(/[?#]/)[0].split('/').pop())?.[1]
    .toLowerCase();
  return Object.keys(mediaExtensions).find((kind) =>
    mediaExtensions[kind].includes(ext),
  );
}
function mediaKind(file) {
  const kind = extensionKind(file?.path);
  if (!kind) return 'unknown';
  const claims = [extensionKind(file.originalName)];
  if (file.type && file.type !== 'image') claims.push(file.type);
  return claims.every((claim) => !claim || claim === kind) ? kind : 'unknown';
}
if (typeof module !== 'undefined')
  module.exports = {
    editorialTaskLabels,
    plannedStepLabels,
    editorialModel,
    plannedStep,
    plannedEpisodes,
    publicationStats,
    episodeIndicator,
    mediaKind,
  };
