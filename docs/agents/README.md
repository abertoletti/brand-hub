# Agents and API

Open **Agenti e API** in the sidebar or under Settings. Choose a client and copy the configuration. The URL comes from the current origin. A remote agent must have network access to that origin. There is no public relay.

## Credentials

Under **Chiavi e permessi**, a workspace administrator can issue a key, select its brands, and grant write, publish and purge separately. The secret appears once. Store it in a password manager or a private file. The server persists a SHA-256 digest and records the last authentication time. Revocation applies to subsequent requests.

| Grant | Capabilities |
| --- | --- |
| Read | Inspect permitted brands, channels, assets, editorial plans, tasks, calendar and metrics. Audit social profiles and their permissions, view private profile images and download the manual kit. Prepare approved editions without submitting |
| Write | Edit identity, series, episodes and channel editions. Move unused records to the trash and restore them with explicit confirmation. Record reviews, look up channel options, manage images and upload media. Set desired profile values, prepare profile reviews and record the owner's decisions |
| Write on all brands | Also create brands, manage existing connections, assign channels and unowned media, archive or disconnect channels and archive unused brands |
| Publish | Create, edit, schedule, withdraw or remove calendar items on assigned channels with explicit confirmation |
| Write and purge | Also erase selected trashed records forever. With all brands also stored Meta and Google connections. Off by default |
| Write and publish | Also apply reviewed YouTube channel branding and approved social profile fields |

All brands includes future brands. Read access includes content on channels assigned to each selected brand. Moving a channel changes the visibility of its history. A restricted agent cannot move channels. Review channel ownership before making a change.

Use `Authorization: Bearer <key>` at `/api/mcp`. The connection test reads the available tool list. With a dedicated key the server only exposes permitted tools. Standard workspace API keys and OAuth retain full workspace access, including existing publishing tools. Avoid giving those credentials to a restricted agent.

For OAuth clients supporting dynamic registration, use `/mcp-oauth-dynamic`. Discovery is at `/.well-known/oauth-protected-resource/mcp-oauth-dynamic` and `/.well-known/oauth-authorization-server/mcp-oauth-dynamic`. Complete consent in your browser. The agent key manager is independent of OAuth grants.

## CLI and JavaScript SDK

Download the CLI and skill under **Skill e CLI**. The ZIP includes all references. The individual SKILL.md includes the reference text. The CLI runs on Node 22.12 or newer and accepts a private key file. The profile stores a file path and origin. Do not store credentials in Git, chat messages or shell history.

```sh
brandhub auth login --url https://HOST --key-file ~/.config/brandhub/key
brandhub status
brandhub tools
brandhub brands list
brandhub brands create "Example"
brandhub brands update ID --tone "Friendly" --version 1
brandhub assets upload logo.png --role logo --brand ID
brandhub channels list
brandhub channels assign CHANNEL --from null --brand ID
brandhub editorial todo --brand ID
brandhub tools brandSeriesSave
brandhub episodes list --brand ID --series SERIES
brandhub episodes get EPISODE --brand ID --providers instagram,youtube
brandhub episodes delete EPISODE:VERSION --brand ID --dry-run
brandhub calendar --brand ID
TZ=Europe/Rome brandhub calendar --brand ID --month 2026-03
brandhub analytics --brand ID --days 30
brandhub profiles inspect --brand ID
brandhub profiles permissions --brand ID
brandhub profiles prepare --brand ID
```

Only workspace-wide readers can pass `--brand unassigned` to `calendar` or `analytics` (MCP `brandId: null`). This selects only the channels listed without a brand in `brandChannelList`. Per-post metrics and episode links require a brand ID. If an assignment changes, read the channel list again.

Profile commands never send a request to X by default, because X can charge for it. Add `--allow-paid CHANNEL` to one command after the owner agrees. It needs write access and is not stored.

## Analytics

On the main MCP server, a read-only key for the selected brands is enough to read reports. **Panoramica** uses `brandChannelList`, `brandSeoGoalsList` and `brandAnalyticsStatus` with `localOnly: true` to show saved connections. **Social** uses `brandAnalytics`. **Ricerca e SEO** uses Search Console. **Traffico ed eventi** uses GA4 independently. **Store app** uses [saved App Store Connect and Google Play reports](../../skills/brand-hub/references/stores.md). User-managed credentials stay on the host. See [server setup](../../deploy/mac-mini/STORES.md). Keep website events separate from app acquisitions. The brand's public website and the Google property have separate versions. Search data never grants a publishing channel.

The optional [Growth Analyst adapter](../../deploy/mac-mini/README.md#growth-analyst-mcp-connector) exposes Web and mobile store reports with a read-only key. Managing SEO goals requires write access. Selecting a Google property or stream requires write access on all brands. Neither publish nor purge is required. Check `brandStatus` before using a tool. Social reports and the publishing calendar require a separate authorized client.

For all profiles, `brandhub analytics --brand ID --days 30` returns the available metrics and marks channels that need reconnection with `refreshNeeded: true` and empty metrics. Direct profile reads via MCP or `--channel` return 409 in this case. Report partial coverage. X snapshots use `aggregation: "postsInPeriod"`. LinkedIn Page engagement uses `unit: "ratio"` on profiles and posts. Facebook Page windows cover up to 90 completed UTC days. See [Social measurement](../../skills/brand-hub/references/publishing.md#measurement).

| Task | MCP | CLI after `brandhub` |
| --- | --- | --- |
| List and assign store projects with workspace-wide write | `brandStoreProjects`, `brandStoreAssign` | `stores projects --brand ID`, `stores assign --brand ID --file assignment.json --confirm` |
| Discover store sources and coverage | `brandStoreApps`, `brandStoreStatus` | `stores apps --brand ID`, `stores status --brand ID --source SOURCE_ID` |
| Compare complete store periods | `brandStoreReport` | `stores report --brand ID --source SOURCE_ID --version N --days 28 --market IT` |
| Import one source with workspace-wide write | `brandStoreSync` | `stores sync --brand ID --source SOURCE_ID --version N --confirm` |
| Read site, connection, property and versions | `brandWebsiteList` | `web status --brand ID` |
| Set website with identity write access | `brandUpdate` | `brands update ID --website www.example.org --version N` |
| List eligible properties after administrator consent | `brandSearchProperties` | `web properties --brand ID` |
| Select or remove the Google association | `brandSearchConnect` | `web connect PROPERTY --brand ID --brand-version N --version V` or `web disconnect --brand ID --brand-version N --version V --confirm` |
| Query Google Web Search, export a CSV page or read the last overview | `brandSearchAnalytics` | `web search --brand ID --group queryPage --country ITA --device MOBILE --sort impressions` |
| List SEO goals and versions | `brandSeoGoalsList` | `web goals --brand ID` |
| Create or edit an intent and its threshold | `brandSeoGoalSave` | `web goal-save --brand ID --file goal.json` |
| Compare an intent with its target | `brandSeoGoalReport` | `web goal-report GOAL_ID --brand ID --goal-version N` |
| Archive a goal after confirmation | `brandSeoGoalArchive` | `web goal-archive GOAL_ID --brand ID --goal-version N --version V --brand-version B --confirm` |
| Inspect one indexed URL | `brandUrlInspection` | `web inspect URL --brand ID` |
| Read saved GA4 linkage without contacting Google | `brandAnalyticsStatus` with `localOnly: true` | `ga4 status --brand ID --local-only` |
| Read GA4 connection, stream and configured events | `brandAnalyticsStatus` | `ga4 status --brand ID` |
| Choose from permitted streams | `brandAnalyticsStreams` | `ga4 streams --brand ID` |
| Connect a GA4 stream or disconnect locally | `brandAnalyticsConnect` | `ga4 connect STREAM_ID --brand ID --brand-version B --version V` or `ga4 disconnect --brand ID --brand-version B --version V --confirm` |
| Compare GA4 periods | `brandAnalyticsReport` | `ga4 report --brand ID --group landing --country IT --traffic googleOrganic --key-event open_store` |

Read operations for reports, goal lists and individual URL inspections work with a brand reader. Saving and archiving a goal require brand write permission. Use the independent GA4 version for GA4 operations, the Web version for Search Console operations and the relevant goal version for stored intents. Avoid mixing production and test streams. The two providers can report different dates, users, sessions and clicks.

Property and stream selection, listing eligible properties or streams, and disconnection require write access on all brands. The owner handles Google sign-in and consent. See the [Web guide](../../skills/brand-hub/references/web.md) for paired periods, filters, exact query-to-URL lookups, cursor expiry, coverage, CSV and recovery.

## Editorial operations

Start with `brandStatus`. `brandhub tools TOOL` returns the exact installed schema. Every allowed MCP tool can also be called with `brandhub call TOOL @-` and a JSON object on standard input. For several brands, repeat the operation per selected brand and keep the returned IDs scoped to their brand. The [series and episodes guide](../../skills/brand-hub/references/editorial.md) includes complete sample payloads.

| Workflow | MCP | CLI after `brandhub` |
| --- | --- | --- |
| Full plan and task queue | `brandEditorialList`, `brandEditorialTasks` | `editorial list`, `editorial todo` |
| Create, convert, edit, pause or resume a series | `brandSeriesSave` | `series save --file -` |
| Add or edit an idea | `brandEpisodeSave` | `episodes save --file -` |
| Inspect one idea, its editions, files and publication history | `brandEpisodeGet` | `episodes get ID`, `editions list --episode ID` |
| Save complete channel and format revisions | `brandEditionSave` | `editions save --file -` |
| Record an approval or request revisions by ID and version | `brandEditorialReview` | `editorial review --file - --confirm` |
| Preview and delete unused episodes, editions, empty series or standalone drafts, all or none | `brandEditorialDelete` with dryRun, then confirm | `episodes delete ID:VERSION... --dry-run`, then `--confirm`. Also `editions`, `series`, `drafts` |
| Preview and delete unused private images | `brandAssetDelete` | `assets delete ID:VERSION... --dry-run`, then `--confirm` |
| List, preview, restore or erase trashed records and read the history | `brandTrashList`, `brandTrashPreview`, `brandTrashRestore`, `brandTrashPurge`, `brandTrashHistory` | `trash list`, `trash preview`, `trash restore`, `trash purge`, `trash history` |
| Reorder a series or move episodes into it | `brandEpisodeArrange` | `episodes arrange ID:VERSION... --series ID --dry-run`, then `--confirm` |
| Find posts that left the calendar and detach them | `brandCalendarLinks`, `brandCalendarLinkDetach` | `links list --stale`, `links detach LINK:VERSION --posts ID,ID` |
| Unassign or delete unused publishing media | `brandMediaUnassign`, `brandMediaDelete` | `media unassign ID:VERSION...`, `media delete ID:VERSION...` |
| Archive, disconnect, trash or reactivate a channel | `brandChannelRetire`, `brandChannelReactivate` | `channels archive`, `channels disconnect`, `channels trash`, `channels reactivate` |
| Archive an unused brand | `brandArchive` | `brands archive ID --version N` |
| Erase an unused Meta or Google connection | `brandConnectionRemove` | `connections remove ID` |
| Find and assign final files | `brandMediaList`, `brandMediaSearch`, `brandMediaAssign` | `media list`, `media search`, `media assign ID`, `media upload FILE` |
| Prepare a specific approved edition without saving | `brandPublicationPrepare`, `integrationSchema`, `brandChannelLookup` | `posts prepare --edition ID --version N --date ISO` |
| Submit the reviewed payload with its edition reference | `brandPublish` | `posts publish --file - --confirm` |
| Edit an existing post, reschedule, withdraw, remove or recover a missing link | `brandPublicationGet`, `brandPublicationUpdate` | `posts get ID`, `posts update --file - --confirm` |
| Week or month, recurring posts, drafts and history | `brandCalendar`, `brandPostList` | `calendar --month YYYY-MM`, `calendar --from ISO --to ISO`, `posts list --view recurring` |
| Social chart values by profile | `brandAnalytics` | `analytics --channel CHANNEL --days 30` |
| Metrics per occurrence | `brandAnalytics` | `analytics --channel CHANNEL --post POST --days 30` |
| Audit profiles and permissions, prepare one review from the brand or custom artwork, apply approved fields, export the outstanding manual steps | `brandProfileInspect`, `brandProfilePermissions`, `brandProfilePrepare`, `brandProfileArtworkSelect`, `brandProfileArtworkHistory`, `brandProfileArtworkDelete`, `brandArtworkCreate`, `brandProfilePlan`, `brandProfileReview`, `brandProfileApply`, `brandProfileKit`, `brandProfileCalibrate` | `profiles inspect`, `profiles permissions`, `profiles prepare`, `profiles select`, `profiles versions`, `profiles delete`, `profiles artwork`, `profiles plan`, `profiles review`, `profiles apply`, `profiles kit`, `profiles calibrate` |

Use `--brand ID` on each named command. Media listings and uploads report `kind` (`image`, `video` or `unknown`); `type` is the raw upstream column and is not a classification. Keep the approved edition ID and version when scheduling. The [publishing guide](../../skills/brand-hub/references/publishing.md) explains how to preserve the post ID during changes and how to reconcile an uncertain result. The [lifecycle guide](../../skills/brand-hub/references/lifecycle.md) covers the trash, permissions, blockers and what a restore or purge changes. The [social profiles guide](../../skills/brand-hub/references/profiles.md) lists every profile operation with its command, statuses and provider limits. See the [connection guide](../../skills/brand-hub/references/connection.md) for existing grants and YouTube channel settings. Interactive consent and initial key issuance remain owner actions.

## JavaScript SDK

The same downloadable module exports the SDK without a separate dependency. Use the .mjs filename when importing.

```js
import { client } from './brandhub.mjs';
import { readFile } from 'node:fs/promises';
const api = client(process.env.BRANDHUB_URL, await readFile(process.env.BRANDHUB_KEY_FILE, 'utf8'));
const brands = await api.call('brandList');
const tools = await api.tools();
```

For file transfers use `api.upload('assets', brandId, filePath, 'photo')` or `api.upload('media', brandId, filePath)`. Both POST multipart form data with a file part named `file` to `/api/brand-api/v1/brands/{id}/{assets|media}`. The private assets endpoint also expects a role. It validates and normalizes raster files up to 10 MiB. Publishing media uses the configured upload provider and can be publicly accessible. Media uploaded through this path is associated with its originating brand.

Consult [the skill](../../skills/brand-hub/SKILL.md) for private assets and [the publishing guide](../../skills/brand-hub/references/publishing.md) for scheduling. On a partial batch failure the CLI reports completed uploads. Reconcile results before retrying.
