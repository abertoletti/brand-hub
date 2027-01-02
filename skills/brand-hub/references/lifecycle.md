# Trash, archive and removal

Taking a record out of use never publishes, schedules or changes another record. Nothing leaves the trash on its own. The server applies the same rules to the dashboard, MCP and the CLI.

Every change follows the same steps:

1. Read the current records and take their exact `version`.
2. Repeat the intended call with dryRun=true, or call `brandTrashPreview`. Show the owner every title, blocker and effect.
3. After explicit approval send the same selection with confirm=true. The server checks everything again. A batch succeeds completely or changes nothing.
4. Read the records again. After a timeout read before you retry.

A blocker is an answer. Never withdraw, unapprove, unlink or edit a record just to get around it. Report it and let the owner decide.

## Permissions

| Caller | Can do |
| --- | --- |
| Read | List the trash, preview, read the history and the calendar links of its brands |
| Write | Move records of its brands to the trash, restore them, arrange episodes, detach links |
| Write on all brands | Also retire channels, unassign media, archive brands, restore brands and channels |
| Write and purge | Also erase trashed records of its brands forever. With all brands also stored connections, channels, brands and leftover files |

An administrator grants purge separately when issuing a key. Existing keys do not have it. In the dashboard only administrators can purge, remove a connection, archive a brand or restore a brand or channel. Without brandId every trash operation needs access to all brands.

## Operations

| Task | MCP | CLI after `brandhub` |
| --- | --- | --- |
| Search the trash | `brandTrashList` | `trash list --brand ID --kinds episode,post --search TEXT` |
| Preview a restore or purge | `brandTrashPreview` | `trash preview restore KIND:ID:VERSION... --brand ID` |
| Restore | `brandTrashRestore` | `trash restore --file preview.json --brand ID --confirm` |
| Erase forever | `brandTrashPurge` | `trash purge --file preview.json --phrase "PURGE N" --brand ID --confirm` |
| Read who did what | `brandTrashHistory` | `trash history --brand ID` |
| Move unused publishing media to the trash | `brandMediaDelete` | `media delete ID:VERSION... --brand ID --dry-run` |
| Remove the brand from unused media | `brandMediaUnassign` | `media unassign ID:VERSION... --brand ID --dry-run` |
| Archive, disconnect or trash a channel | `brandChannelRetire` | `channels archive CHANNEL:VERSION --dry-run`. Also `disconnect`, `trash` |
| Enable an archived channel | `brandChannelReactivate` | `channels reactivate CHANNEL:VERSION --confirm` |
| Erase an unused LinkedIn, Meta or Google connection | `brandConnectionRemove` | `connections remove ID --dry-run` |
| Reorder a series or move episodes into it | `brandEpisodeArrange` | `episodes arrange ID:VERSION... --brand ID --series ID --dry-run` |
| Archive an unused brand | `brandArchive` | `brands archive ID --version N --dry-run` |
| Inspect links between contents and posts | `brandCalendarLinks` | `links list --brand ID --stale` |
| Detach posts that left the calendar | `brandCalendarLinkDetach` | `links detach LINK:VERSION --posts ID,ID --brand ID --dry-run` |
| Move unused profile artwork to the trash | `brandProfileArtworkDelete` | `profiles delete ARTWORK:REVISION... --brand ID --dry-run` |

Unused episodes, editions, series, drafts and private images move to the trash with `brandEditorialDelete` and `brandAssetDelete`. See [Delete unused records](editorial.md#delete-unused-records). A calendar post moves to the trash with `brandPublicationUpdate` and action=remove.

## Trash

Kinds are `brand`, `series`, `episode`, `draft`, `edition`, `asset` (private image), `artwork` (profile image), `post`, `media`, `channel` and `file`. The list returns names, versions and dates, never texts. It includes everything deleted with earlier versions. Results come in pages of 50. Advance page from 1 while more is true.

A preview returns a token in `preview`. It is valid for 15 minutes, for this caller, action, selection and state only. Any change makes it void: preview again.

```sh
brandhub trash list --brand BRAND --kinds episode
brandhub trash preview restore episode:EPISODE:2 --brand BRAND > preview.json
brandhub trash restore --file preview.json --brand BRAND --confirm
```

`trash preview` and every `--dry-run` exit with status 2 when something is blocked.

### What comes back

- An episode returns with its text, feedback and position. If the position is taken it moves to the end of the series, and the preview says so.
- An edition needs its episode, channel and files. A blocker names what to restore together with it.
- A post returns as an unscheduled draft and does not repeat. A published post returns as history. Nothing is sent again.
- A channel returns disconnected. Its earlier login is erased. The owner must sign in again.
- A brand returns with all its records. Restore the brand before anything that belongs to it.

### Purge

A purge cannot be undone. Ask for approval of the exact titles in the purge preview, separately from any earlier approval to delete. Send the `phrase` from the preview only after the owner has approved this selection. The CLI never reads it from the file.

Published posts are never erased. Records still used by an active record, by history or by another record in the trash are refused. Select related trashed records together. An erased episode or artwork version keeps its number.

A stored file is erased only when no other record uses it, in any workspace. The result reports `files`, `reclaimedBytes`, `keptFiles` and `failedFiles`. A failed file stays in the trash as kind `file` with an ID that starts with `reclaim/`. List it again and purge it with a new preview to retry. Leftover private files without a record appear as kind `file` after 24 hours.

## Publishing media

A file is blocked while an edition, a calendar post, the published history, a profile, set, signature or clip, or a record in the trash uses it. This also applies in the media library of the publishing editor. Versions come from `brandMediaList` or `brandMediaSearch`. Unassigning blocks for editions and unpublished posts. The stored file stays until a purge.

## Channels

| Mode | Login | Posts | Analytics |
| --- | --- | --- | --- |
| `archive` | Kept | Kept | Readable |
| `disconnect` | Erased | Kept | After the owner connects the same account again |
| `trash` | Erased when restored or purged | Only for a channel that was never used | None |

Scheduled or repeating posts stop the change. Ask the owner, then pass queued=draft (`--queued draft`) to move scheduled posts to drafts and end repetitions. A post that is being published always blocks. Reactivating a channel leaves its posts as drafts. Connecting the same account again resumes the same channel ID with its history.

## Stored connections

`brandConnectionRemove` erases the encrypted login, its grants and the cached channel inventory. It never reaches the trash. It is blocked while a connected channel uses the login. Pass the `revision` from the dry run. The owner revokes the access itself in the Google or Meta account settings. Disconnect a Search Console association with `brandSearchConnect` and property null or a GA4 stream with `brandAnalyticsConnect` and streamId null only when requested. For [Bing Webmaster Tools](bing.md), only a confirmed local disconnect with `brandBingConnect`, `siteUrl: null`, both revisions and `confirm: true` removes the connection, saved history and file imports. Obtain approval first. An active connection blocks brand archival. Saved SEO goals survive brand archival and restoration and count as records when checking a permanent purge.

## Series order

Send every episode of the resulting series in the desired order. Include episodes of another series of the same brand to move them. IDs, approvals, editions, calendar links and schedules stay the same. An omitted episode is refused.

## Calendar links

A post removed from the calendar still blocks its content through the link. `brandCalendarLinks` with stale=true finds these posts. Detaching keeps a dated history in the link. A post that is still in the calendar is refused. A content whose post was published keeps its publication history and cannot be purged.

## Blockers

| Code | Meaning |
| --- | --- |
| `not_found`, `not_in_trash`, `version_conflict` | Read the record again. Its ID, state or version differs |
| `in_edition`, `scheduled`, `pending`, `published` | An edition or calendar post uses it |
| `restorable` | A record in the trash uses it. Restore or purge both together |
| `workspace_use`, `automation`, `assigned`, `has_posts` | A profile, set, signature, plug, webhook, brand or post uses it |
| `profile_history`, `publication_history` | It is evidence of an earlier change or publication |
| `parent_in_trash`, `media_in_trash`, `channel_in_trash`, `brand_archived` | Restore the named record first or in the same call |
| `parent_missing`, `media_missing`, `channel_missing`, `file_missing` | The needed record or file was erased |
| `linked`, `comments`, `orders`, `active_thread` | The post is linked, has team comments, belongs to an order or to an active thread |
| `store_connected` | Read `brandStoreProjects` and unlink the project only when authorized. See [store assignments](stores.md#project-assignments). A purge with `store_reports_erased` permanently removes the indicated store records. |
| `has_channels`, `web_connected`, `ga_connected`, `bing_connected`, `has_records` | The brand still has channels, a Search Console property, a GA4 stream, a verified Bing site or records |
| `active_scheduled`, `active_pending`, `active_published`, `not_linked` | The post is in the calendar or not part of this link |
