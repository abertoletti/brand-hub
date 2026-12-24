const test = require('node:test');
const assert = require('node:assert/strict');
const {
  editorialModel,
  plannedEpisodes,
  plannedStep,
  publicationStats,
  episodeIndicator,
  mediaKind,
} = require('./public/plan-model.js');
const { channelFormats } = require('./plan.cjs');
const { tasks, planned, episodeView } = require('./agent-plan.cjs');
function fixture() {
  const brand = { id: 'a', data: { channelIds: ['ig', 'yt'] } };
  const edition = (id, channelId) => ({
    id,
    version: 2,
    data: { brandId: 'a', episodeId: 'ep', channelId, approved: true },
  });
  return {
    brands: [brand],
    channels: [{ id: 'ig' }, { id: 'yt' }],
    series: [{ id: 's', data: { brandId: 'a', source: { id: 'original' } } }],
    contents: [
      { id: 'ep', data: { seriesId: 's', approved: true, brandId: 'a' } },
      { id: 'original', data: { brandId: 'a' } },
      { id: 'other', data: { brandId: 'b' } },
    ],
    editions: [
      edition('reel', 'ig'),
      edition('story', 'ig'),
      edition('video', 'yt'),
    ],
    linkedPosts: [],
  };
}
const post = (id, state, d) => ({
  brandId: 'a',
  episodeId: 'ep',
  channelId: 'ig',
  editionId: 'reel',
  postId: id,
  state,
  version: 2,
  publishDate: '2026-04-' + d,
});
test('Repeated publications and future posts are independent of approval and of other formats on one account', () => {
  const state = fixture();
  state.linkedPosts = [
    post('a', 'PUBLISHED', '01'),
    post('a', 'PUBLISHED', '01'),
    post('c', 'QUEUE', '28'),
    post('b', 'PUBLISHED', '10'),
    post('d', 'QUEUE', '25'),
  ];
  const model = editorialModel(state, state.brands);
  const episode = model.byEpisode.get('ep');
  assert.equal(episode.row.data.approved, true);
  assert.equal(episodeIndicator(episode)[0], 'both');
  const stats = publicationStats(episode.posts);
  assert.equal(stats.last.postId, 'b');
  assert.equal(stats.published.length, 2);
  assert.equal(stats.next.postId, 'd');
  assert.equal(model.count, 2);
  assert.equal(model.legacy.length, 0);
  assert.deepEqual(
    [...model.grouped.get('schedule').values()][0].map((t) => t.edition.row.id),
    ['story', 'video'],
  );
  assert.ok(channelFormats('youtube').includes('Video'));
  assert.ok(channelFormats('youtube').includes('Short'));
  assert.ok(channelFormats('instagram-standalone').includes('Storia'));
});
test('Tasks cover new versions, unscheduled drafts, channel issues and errors', () => {
  const state = fixture();
  state.linkedPosts = [post('a', 'ERROR', '01'), post('b', 'DRAFT', '02')];
  state.editions[1].data.approved = false;
  state.editions[1].data.feedback = 'change';
  state.channels[1].disabled = true;
  let model = editorialModel(state, state.brands);
  assert.deepEqual([...model.grouped.keys()].sort(), [
    'channels',
    'errors',
    'finish',
    'revise',
  ]);
  state.editions[0].version++;
  assert.equal(
    editorialModel(state, state.brands).grouped.has('schedule'),
    true,
  );
  state.series[0].data.paused = true;
  assert.equal(editorialModel(state, state.brands).count, 2);
  assert.equal(editorialModel(state, []).count, 0);
});
test('New proposals and approved ideas with no deliverables stay in separate work groups', () => {
  const state = fixture();
  state.editions = [];
  state.contents.push({
    id: 'another',
    data: { brandId: 'a', seriesId: 's', approved: false },
  });
  const model = editorialModel(state, state.brands);
  assert.equal(model.groups.length, 1);
  assert.equal(model.count, 2);
  assert.ok(model.grouped.has('produce') && model.grouped.has('ideas'));
});

test('Agent tasks and per-account results agree with the shared UI across networks and versions', () => {
  const state = fixture();
  for (const { data } of state.editions) {
    data.provider =
      data.channelId === 'ig' ? 'instagram-standalone' : 'youtube';
    data.mediaIds = [data.channelId];
  }
  state.pendingPosts = [
    { id: 'one', integrationId: 'ig' },
    { id: 'other', integrationId: 'foreign' },
  ];
  state.linkedPosts = [
    {
      ...post('a', 'PUBLISHED', '03'),
      publishDate: new Date('2026-04-03T10:00:00Z'),
    },
    {
      ...post('b', 'QUEUE', '01'),
      publishDate: new Date('2026-05-01T10:00:00Z'),
    },
    { ...post('c', 'ERROR', '02'), channelId: 'yt', editionId: 'video' },
  ];
  const ui = editorialModel(state, state.brands);
  const queue = tasks(ui);
  assert.equal(queue.count, ui.count);
  assert.equal(queue.count, 3);
  assert.deepEqual(
    queue.groups.map((g) => g.action),
    ['errors', 'schedule'],
  );
  assert.equal(queue.groups[1].items[0].editionId, 'story');
  assert.equal(queue.pendingPosts[0].id, 'one');
  const view = episodeView(ui, { episodeId: 'ep', providers: ['instagram'] });
  assert.equal(view.editions.length, 2);
  assert.deepEqual(view.mediaIds, ['ig']);
  assert.equal(view.totals.errors, 0);
  assert.equal(view.publications.next.postId, 'b');
  assert.equal(view.publications.last.postId, 'a');
  const empty = episodeView(ui, {
    episodeId: 'ep',
    providers: ['instagram'],
    channelIds: ['yt'],
  });
  assert.equal(empty.editions.length, 0);
  assert.equal(empty.publications.published.length, 0);
  assert.throws(
    () => episodeView(ui, { episodeId: 'other' }),
    /non disponibile/,
  );
});
test('Deleted episodes keep their place, so the others keep their numbers', () => {
  const state = fixture();
  const episode = (id, position) => ({
    id,
    data: { seriesId: 's', brandId: 'a', position },
  });
  const numbers = () =>
    Object.fromEntries(
      editorialModel(state, state.brands).groups[0].episodes.map((e) => [
        e.row.id,
        e.number,
      ]),
    );
  // Older rows can lack a position or share one.
  const rows = [
    episode('e', undefined),
    episode('a', 1),
    episode('b', 2),
    episode('c', 2),
    episode('d', 5),
  ];
  state.contents = rows;
  const before = numbers();
  assert.deepEqual(before, { e: 1, a: 2, b: 3, c: 4, d: 5 });
  for (const removed of [['e'], ['b'], ['a', 'c'], ['e', 'a', 'b', 'c']]) {
    state.contents = rows.filter((r) => !removed.includes(r.id));
    state.deletedEpisodes = rows
      .filter((r) => removed.includes(r.id))
      .map(({ id, data }) => ({ id, ...data }));
    const after = numbers();
    assert.equal(Object.keys(after).length, 5 - removed.length);
    for (const [id, number] of Object.entries(after))
      assert.equal(number, before[id]);
  }
  state.deletedEpisodes.push({ id: 'x', seriesId: 'other', position: 0 });
  assert.equal(numbers().d, 5);
});
test('Media kind comes from the stored path and ignores the default type column', () => {
  // Rows as upstream writes them: type keeps its schema default.
  const row = (path, originalName, type = 'image') => ({
    path,
    originalName,
    type,
  });
  const r2 = 'https://pub.example.r2.dev/2026/12/21/a1b2c3.mp4';
  assert.equal(mediaKind(row(r2, 'clip.mp4')), 'video');
  assert.equal(mediaKind(row(r2.toUpperCase(), 'CLIP.MP4')), 'video');
  assert.equal(mediaKind(row(r2 + '?X-Amz-Signature=1#t=2', null)), 'video');
  assert.equal(mediaKind(row('/uploads/a.mov', 'a.mov')), 'video');
  assert.equal(mediaKind(row('/uploads/a.mp4', 'a.mp4', 'video')), 'video');
  assert.equal(mediaKind({ path: '/uploads/a.mp4' }), 'video');
  for (const ext of ['png', 'jpg', 'jpeg', 'webp', 'gif'])
    assert.equal(mediaKind(row('/uploads/a.' + ext, 'a.' + ext)), 'image');
  assert.equal(mediaKind(row('/uploads/a.png', 'Cover final.v2')), 'image');
  // Mismatched or missing evidence is never guessed.
  assert.equal(mediaKind(row('/uploads/a.png', 'clip.mp4')), 'unknown');
  assert.equal(mediaKind(row(r2, 'cover.png')), 'unknown');
  assert.equal(mediaKind(row('/uploads/a.png', 'a.png', 'video')), 'unknown');
  assert.equal(mediaKind(row(r2, 'clip.mp4', 'audio')), 'unknown');
  assert.equal(mediaKind(row('/uploads/abc', 'clip.mp4')), 'unknown');
  assert.equal(mediaKind(row('/uploads/a.mp4/', 'a.mp4')), 'unknown');
  assert.equal(mediaKind(row('/uploads/a.pdf', 'a.pdf')), 'unknown');
  assert.equal(mediaKind(row('https://cdn.example/a?f=x.mp4', 'a')), 'unknown');
  assert.equal(mediaKind(undefined), 'unknown');
});

test('A planned episode shows its next step until every edition has a post', () => {
  const state = fixture();
  const idea = state.contents[0].data;
  idea.plannedFor = '2026-04-30T19:00';
  const editions = state.editions;
  const step = () => {
    const model = editorialModel(state, state.brands);
    return plannedStep(model.byEpisode.get('ep'));
  };
  assert.equal(step(), 'schedule');
  editions[0].data = { ...editions[0].data, approved: false, text: 'Copy', mediaIds: [] };
  assert.equal(step(), 'review');
  editions[1].data = { ...editions[1].data, approved: false, text: '', mediaIds: [] };
  assert.equal(step(), 'complete');
  state.channels[1].refreshNeeded = true;
  assert.equal(step(), 'channels');
  state.editions = [];
  assert.equal(step(), 'produce');
  idea.approved = false;
  assert.equal(step(), 'ideas');
  idea.feedback = 'change';
  assert.equal(step(), 'reviseIdeas');
  state.series[0].data.paused = true;
  assert.equal(step(), 'paused');

  state.series[0].data.paused = false;
  Object.assign(idea, { approved: true, feedback: '' });
  state.editions = [editions[0], editions[2]];
  state.channels[1].refreshNeeded = false;
  state.linkedPosts = [post('a', 'QUEUE', '30')];
  const partial = planned(editorialModel(state, state.brands), {});
  assert.deepEqual(partial.steps, { schedule: 1 });
  assert.equal(partial.items[0].editions, 2);
  assert.equal(partial.items[0].editionsInCalendar, 1);
  state.linkedPosts.push({
    ...post('b', 'DRAFT', '30'),
    channelId: 'yt',
    editionId: 'video',
  });
  assert.equal(step(), null);
  assert.equal(planned(editorialModel(state, state.brands), {}).count, 0);
});
test('Planned episodes use local days with an exclusive end', () => {
  const state = fixture();
  const row = (id, plannedFor) => ({
    id,
    version: 1,
    data: { brandId: 'a', seriesId: 's', title: id, plannedFor },
  });
  state.contents = [
    row('late', '2026-04-30T19:00'),
    row('day', '2026-04-30'),
    row('next', '2026-05-01'),
    row('none'),
  ];
  state.editions = [];
  const model = editorialModel(state, state.brands);
  const ids = (range) => plannedEpisodes(model, range).map((p) => p.entry.row.id);
  assert.deepEqual(ids(), ['day', 'late', 'next']);
  assert.deepEqual(ids({ from: '2026-04-30', to: '2026-05-01' }), ['day', 'late']);
  assert.deepEqual(ids({ to: '2026-04-30' }), []);
  assert.deepEqual(ids({ seriesId: 'other' }), []);
});
