# Series and episodes

One series (rubrica) belongs to one brand. Each idea is a separate episode. Each channel edition belongs to one episode, one account and one format. Each actual publication has a separate postId. The Social Manager creates the material. Brand Folio records the plan, decisions, final assets, calendar and results.

## Find the work

```sh
brandhub editorial todo --brand BRAND
brandhub series list --brand BRAND
brandhub episodes list --brand BRAND --series SERIES
brandhub episodes get EPISODE --brand BRAND --providers instagram,youtube
brandhub editions list --brand BRAND --episode EPISODE --channels CHANNEL_A,CHANNEL_B
```

Use `brandEditorialList` to get the full plan and formats. Only records in contents with data.seriesId are episodes. Match formats by the first segment of providerIdentifier, or use formats.default. Use `brandEpisodeGet` with brandId and episodeId, plus optional channelIds and providers arrays. For LinkedIn both kinds share the same formats, but the provider filter distinguishes `linkedin-page` (company) and `linkedin` (person). Keep the author and channel ID on each edition. Combining filters narrows the result. Inspect editions, mediaIds and publications, including totals by provider and channel.

`brandEditorialTasks` groups the same pending work as **Da fare**. Each group has an action, seriesId and items. Resolve errors and channel issues first. Review ideas and reviseIdeas with the owner, produce approved ideas, complete or revise editions, review them, then schedule approved editions or finish existing calendar drafts. Paused series still surface calendar issues. The count also includes unfiled drafts and pendingPosts outside series. Always read current records before a decision.

## Save the series and briefs

For example, replace each placeholder with a real ID. MCP uses the exact object. For the CLI pass the object with `--file -` or a JSON file. The CLI supplies brandId from `--brand` and rejects conflicting values.

```json
{"brandId":"BRAND","name":"Travel costs","description":"Practical comparisons","cadence":"Weekly","episodes":[{"title":"Is the detour worth it?","body":"Compare two routes.","motion":"Trace the extra distance.","sources":"Route measurements"},{"title":"One stop or two?"}]}
```

Use `brandSeriesSave` or `brandhub series save --brand BRAND --file -`. Up to 100 initial episodes are saved atomically. For conversion include source with the original id and version. The original remains readable with `brandContentGet`. `brandContentList`, `brandContentCreate` and `brandContentUpdate` support legacy standalone drafts. Keep new series in the editorial workflow.

For edits send id, version and name. Include paused=true to pause or false to resume. Initial episodes and source apply only to new series. Use `brandEpisodeSave` or `brandhub episodes save --brand BRAND --file -` to add a later episode with seriesId and title. Include the complete brief (body, motion, sources) and current id and version for edits. An edit returns the idea to draft.

## Planned dates

An episode can have a planned date before anything is approved or produced. Keep it in `plannedFor`, not in the body, so the dashboard calendar can show it as **Da fare** with the next step. It is a local day with an optional time, `2027-01-13` or `2027-01-13T19:00`. Leave the time out until the owner decides it.

Set, move or clear dates with `brandEpisodePlan` or `brandhub episodes plan`. Send exact id and version for up to 200 episodes, all or none.

```json
{"brandId":"BRAND","items":[{"id":"EPISODE_A","version":2,"plannedFor":"2027-01-13"},{"id":"EPISODE_B","version":1,"plannedFor":null}]}
```

```sh
brandhub episodes plan --brand BRAND --file dates.json --dry-run
brandhub episodes plan --brand BRAND --file dates.json
brandhub episodes planned --brand BRAND --series SERIES --from 2027-01-01 --to 2027-02-01
```

- `plannedFor: null` removes the date. The day alone removes the time.
- Approvals, editions and posts stay as they are, but the episode version goes up. Read it again before a review.
- A 409 lists the current versions and saves nothing. Repeating a request that was already saved returns `changed: 0`.
- New episodes accept `plannedFor` in `brandSeriesSave` and `brandEpisodeSave`. An edit that omits it keeps the date.

`brandPlannedEpisodes` returns `count`, `steps` and the open episodes with `step`, `label`, `editions` and `editionsInCalendar`. The steps are paused, ideas, reviseIdeas, produce, channels, complete, revise, review and schedule. `to` is exclusive. For overdue episodes pass only `to` with the current day. An episode leaves the list when every edition has a calendar post, including a draft or a failed one, which `brandCalendar` and `brandEditorialTasks` report. It returns when a post is removed.

A planned date gives no authority to approve, schedule or publish. When the editions are approved, ask for the exact time and follow [Publishing](publishing.md).

## Record separate decisions

Only record an explicit decision on the exact versions reviewed. Call `brandEditorialReview` or `brandhub editorial review --brand BRAND --file - --confirm`. Review up to 200 items of one kind atomically. A stale version invalidates the batch. Use approved=false and feedback to request changes. Re-read each new version.

```json
{"brandId":"BRAND","kind":"episode","items":[{"id":"EPISODE_A","version":1},{"id":"EPISODE_B","version":1}],"approved":true}
```

After idea approval, create the material outside Brand Folio. Link a final file by its ID from `brandMediaList` or an authorized CLI upload. Save one complete revision per account and format using `brandEditionSave` or `brandhub editions save --brand BRAND --file -`.

```json
{"brandId":"BRAND","episodeId":"EPISODE_A","channelId":"CHANNEL","format":"Short","title":"The cost of a detour","text":"Compare the full trip.","mediaIds":["MEDIA"]}
```

Supply id and version on edits. Keep the same episode, channel and format. A different format such as YouTube Video needs a new edition. Review with kind=edition using edition IDs and their current versions. An approved idea or edition alone gives no authority to schedule. See [Publishing](publishing.md) for the separate calendar action.

## Delete unused records

Deletion only covers records that were never used. One call takes 1 to 200 records of one kind, by exact ID and version. It deletes all of them or none.

| Record | MCP | CLI | Can be deleted when |
| --- | --- | --- | --- |
| Episode | `brandEditorialDelete`, kind=episode | `episodes delete` | Not approved, no editions, never in the calendar. Revision feedback does not block |
| Channel edition | `brandEditorialDelete`, kind=edition | `editions delete` | Not approved and never linked to a post |
| Series | `brandEditorialDelete`, kind=series | `series delete` | No episodes and not created from an original proposal |
| Standalone draft | `brandEditorialDelete`, kind=draft | `drafts delete` | Never converted and never in the calendar |
| Private image | `brandAssetDelete` | `assets delete` | Not the official logo and not used by a social profile, its artwork, reviews or evidence |

1. Read the current records with `brandEditorialList`, `brandEpisodeGet`, `brandEditorialTasks` (unfiled) or `brandAssetList`. Take id and version from there.
2. Send the items with dryRun=true. Nothing changes. Check `deletable`, `total`, `blocked` and the `blockers` of each item. Show the owner the exact titles.
3. After explicit approval repeat the same items with confirm=true. The server checks everything again. If anything changed in the meantime the whole call fails and nothing is deleted.
4. Read the plan again. After a timeout repeat the dry run: `already_deleted` means the deletion went through.

```json
{"brandId":"BRAND","kind":"episode","items":[{"id":"EPISODE_A","version":1},{"id":"EPISODE_B","version":2}],"dryRun":true}
```

```sh
brandhub episodes delete EPISODE_A:1 EPISODE_B:2 --brand BRAND --dry-run > preview.json
brandhub episodes delete --brand BRAND --file preview.json --confirm
brandhub drafts list --brand BRAND
brandhub assets delete ASSET:1 --brand BRAND --dry-run
```

The CLI needs either `--dry-run` or `--confirm`, never both. A dry run with blocked records exits with code 2.

| Blocker | Meaning |
| --- | --- |
| `not_found`, `wrong_kind`, `already_deleted` | The ID is not an available record of this kind in this brand |
| `version_conflict` | The record changed. Read it again and ask for a new decision |
| `approved` | The owner approved it |
| `has_editions`, `has_episodes` | Related records exist. They are never deleted along with it |
| `converted_source` | It belongs to the conversion of an original proposal, which stays readable |
| `published`, `scheduled`, `pending`, `publication_history` | A calendar post refers to it. A removed post still counts as history |
| `unlinked_post` | A calendar post on the same accounts has the same text but no link. Check it with the owner. For an approved edition the link action in [Publishing](publishing.md) repairs it |
| `official_logo`, `profile_history` | The image is in use or part of a recorded profile change |
| `referenced` | Another record mentions it |

A blocker is an answer, not an obstacle. Do not withdraw an approval, remove a post or change a logo just to delete something. Report it and let the owner decide.

Remaining episodes keep their number, so a series can show 1, 4 and 6, and a new episode never reuses a deleted number. `brandEditorialList` returns the free places in `deletedEpisodes`. Posts, publishing media, related records and approvals never change. Deleted records move to the trash and can be [restored](lifecycle.md#trash) with their position and feedback.

Publishing media, profile artwork, channels and brands have [their own operations](lifecycle.md). Profile reviews and publication history are never deleted. To reorder a series or move episodes between series use `brandEpisodeArrange`.
