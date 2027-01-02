# Agents and API

Brand Folio retains the `brandhub` command, the `brand-hub` skill directory, existing MCP tool names and saved credentials. Use the workspace URL supplied by its administrator. The public website is not the MCP endpoint.

Open **Agenti e API** in the sidebar or under Settings. Choose a client and copy the configuration. The URL comes from the current origin. A remote agent must have network access to that origin. There is no public relay.

## Credentials

Use one dedicated key per agent for both the full CLI and the native HTTP MCP server. Under **Agenti e API → Chiavi e permessi** a workspace administrator selects the brands and a profile, reviews the individual areas, then saves. The secret appears only at creation. Store it privately. The server persists a SHA-256 digest and records the last authentication time.

| Profile | Initial access |
| --- | --- |
| Sola lettura | All read areas for the chosen brands |
| Growth Analyst | Read brand identity, channels, social metrics, Search Console, Bing Webmaster Tools, GA4 and both stores. Create, edit and archive SEO goals |
| Social Manager | Read brand identity, channels and social metrics. Manage assets, media, editorial work, profiles and calendar links. Publishing needs a separate grant |
| Amministratore | All product areas on all brands, including publishing and permanent erasure. Managing credentials remains a workspace administrator action |
| Personalizzato | Choose each area individually. Unselected areas grant no tools |

A preset is a starting point. The saved permissions belong to the key. All brands includes future brands. Brand discovery and the key's own status are always available. Workspace-wide operations include brand creation and archival, channel changes, assignment of unowned media, managing connections or app associations, and imports. Selecting all brands alone never grants these operations.

**Modifica** updates a key in place. Check its ID and revision first. Concurrent edits or revocation cause a 409. Reload before trying again. A new request sees the new grants without rotating the secret. Existing keys keep their previous permissions until edited. Review each old writer explicitly. Revocation blocks subsequent requests.

Check `brandStatus` or `brandhub status` for `keyId`, `revision`, `brandIds`, `permissions`, `transfers` and the exact `tools` list. A true `write` flag can mean SEO goals alone. Tool discovery and execution both enforce permissions. The same key and brand checks apply before direct uploads and profile downloads. A missing tool means the operation is unavailable. Never switch to a broader credential after refusal. See [permission details](../../skills/brand-hub/references/connection.md) and [direct client migration](../../deploy/mac-mini/README.md#direct-agent-connections).

Use `Authorization: Bearer <key>` at `/api/mcp`. The connection test reads the available tool list. With a dedicated key the server only exposes permitted tools. Standard workspace API keys and OAuth retain full workspace access, including existing publishing tools. Avoid giving those credentials to a restricted agent.

For OAuth clients supporting dynamic registration, use `/mcp-oauth-dynamic`. Discovery is at `/.well-known/oauth-protected-resource/mcp-oauth-dynamic` and `/.well-known/oauth-authorization-server/mcp-oauth-dynamic`. Complete consent in your browser. The agent key manager is independent of OAuth grants.

### Delegated policy changes

A signed-in administrator can explicitly grant **Gestione permessi di altre chiavi** (`keyPolicies`) to a dedicated key for all brands. No preset includes it. Workspace API keys, OAuth and legacy writers do not receive it. A delegate can only manage other non-delegated keys within its own effective permissions. It cannot grant an area or level it lacks, change its own key, or delegate again. Creation, revocation and granting delegation stay in the administrator dashboard.

| Operation | MCP | CLI |
| --- | --- | --- |
| Read manageable policies, IDs, revisions and presets | `brandKeyPolicies` | `brandhub access list` |
| Replace one complete policy after owner approval | `brandKeyPolicyUpdate` | `brandhub access update --file policy.json --confirm` |

For the complete request and conflict handling see [key permissions](../../skills/brand-hub/references/connection.md#key-permissions). Never include a key secret in the payload.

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

Profile commands never send a request to X by default, because X can charge for it. Add `--allow-paid CHANNEL` to one command after the owner agrees. It requires edit access to social profiles and is never stored.

## LinkedIn channels

Use the [LinkedIn connection procedure](../../skills/brand-hub/references/connection.md#linkedin) after the owner has created the company Page and granted access. The [server setup](../../deploy/railway/hub/README.md#linkedin-setup) describes both apps. Keep `linkedin-page` and `linkedin` separate through channel selection, `brandProfileInspect`, edition review, publication and analytics. For an organization use the Page channel ID even when a personal profile has the same name. Profile edits use the manual kit. Verify post authorship in `brandPublicationPrepare` before an explicitly authorized `brandPublish`. Read-only agents can use `channels: read` and `social: read` to inspect assigned channels, overview, recent posts and episode results.

| Operation | MCP | CLI after `brandhub` |
| --- | --- | --- |
| List authorized resources and inventory versions | `brandConnectionList` | `connections list` |
| Refresh an authorized inventory | `brandConnectionRefresh` | `connections refresh ID` |
| Assign a Page after refresh and list | `brandConnectionAssign` | `connections assign ID --resource linkedin-page:82 --version 3 --from null --brand BRAND_ID` |

These three operations require the connections grant for all brands. On 409 reload the inventory, assignment and version. A brand-scoped Social Manager can use the existing channel without a connection management grant.

## Analytics

The read-only preset includes reports for the selected brands. A custom key can grant access to specific sources. **Fonti e collegamenti** uses `brandChannelList`, `brandSeoGoalsList`, `brandBingStatus` and `brandAnalyticsStatus` with `localOnly: true` to show saved connections. **Social** uses the [read-only channel and publication reports](../../skills/brand-hub/references/publishing.md#measurement) in `brandAnalytics`. **Ricerca e SEO** uses Search Console. **Crescita** combines search, social, acquisition and stores for a selected brand. **Utilizzo** reads verified GA4 Web, iOS and Android streams. Review [product reports](../../skills/brand-hub/references/web.md#product-reports) for filters, windows, denominators, missing data and recovery. **Store e download** uses [saved App Store Connect and Google Play reports](../../skills/brand-hub/references/stores.md). User-managed credentials stay on the host. See [server setup](../../deploy/mac-mini/STORES.md). Keep website events separate from app acquisitions. The brand's public website and the Google property have separate versions. Search data never grants a publishing channel.

Growth Analyst connects to the same MCP endpoint as every other client. Check the effective grants before writing. Social analytics uses channel IDs from `brandChannelList`. Store discovery includes only the providers enabled on this key. An ID from another brand or a hidden provider cannot fetch a report. A Google connection change requires the separate `google` grant on all brands.

| Task | MCP | CLI after `brandhub` |
| --- | --- | --- |
| List and assign projects with storeProjects on all brands | `brandStoreProjects`, `brandStoreAssign` | `stores projects --brand ID`, `stores assign --brand ID --file assignment.json --confirm` |
| Discover store sources and coverage | `brandStoreApps`, `brandStoreStatus` | `stores apps --brand ID`, `stores status --brand ID --source SOURCE_ID` |
| Match a Growth store card across all markets, using the app’s earliest complete date | `brandStoreApps`, `brandStoreReport` | `stores report --brand ID --source SOURCE_ID --version N --days 28 --end YYYY-MM-DD --group day` |
| Compare complete store periods | `brandStoreReport` | `stores report --brand ID --source SOURCE_ID --version N --days 28 --market IT` |
| Import a permitted source with storeSync on all brands | `brandStoreSync` | `stores sync --brand ID --source SOURCE_ID --version N --confirm` |
| Read site, connection, property and versions | `brandWebsiteList` | `web status --brand ID` |
| Set website with identity write access | `brandUpdate` | `brands update ID --website www.example.org --version N` |
| List eligible properties after administrator consent | `brandSearchProperties` | `web properties --brand ID` |
| Select or remove the Google association | `brandSearchConnect` | `web connect PROPERTY --brand ID --brand-version N --version V` or `web disconnect --brand ID --brand-version N --version V --confirm` |
| Query Google Web Search, export a CSV page or read the last overview | `brandSearchAnalytics` | `web search --brand ID --group queryPage --country ITA --device MOBILE --sort impressions` |
| Change grouping or sort within that comparison, retaining the current date range and filters | `brandSearchAnalytics` | `web search --brand ID --version N --report-id REPORT_ID --from START --to END --country ITA --device MOBILE --group page --sort impressions` |
| List SEO goals and versions | `brandSeoGoalsList` | `web goals --brand ID` |
| Create or edit an intent and its threshold | `brandSeoGoalSave` | `web goal-save --brand ID --file goal.json` |
| Compare an intent with its target | `brandSeoGoalReport` | `web goal-report GOAL_ID --brand ID --goal-version N` |
| Archive a goal after confirmation | `brandSeoGoalArchive` | `web goal-archive GOAL_ID --brand ID --goal-version N --version V --brand-version B --confirm` |
| Inspect one indexed URL | `brandUrlInspection` | `web inspect URL --brand ID` |
| Read saved GA4 linkage without contacting Google | `brandAnalyticsStatus` with `localOnly: true` | `ga4 status --brand ID --local-only` |
| Read GA4 connection, stream and configured events | `brandAnalyticsStatus` | `ga4 status --brand ID` |
| List GA4 properties with matching website streams (workspace Google managers) | `brandAnalyticsProperties` | `ga4 properties --brand ID` |
| Review available streams, production defaults and saved choices | `brandAnalyticsStreams` | `ga4 streams --brand ID` |
| Connect a GA4 stream or disconnect locally | `brandAnalyticsConnect` | `ga4 connect STREAM_ID --brand ID --brand-version B --version V` or `ga4 disconnect --brand ID --brand-version B --version V --confirm` |
| Select verified apps (Google connection manager) | `brandAnalyticsConnect` with the full replacement appStreamIds | `ga4 connect WEB_STREAM_ID --brand ID --brand-version B --version V --apps IOS_ID,ANDROID_ID --realtime-web off` |
| Restore automatic GA4 app selection (Google connection manager) | `brandAnalyticsConnect` with `automaticApps: true` | `ga4 connect WEB_STREAM_ID --brand ID --brand-version B --version V --apps auto` |
| Compare active users and daily platform data | `brandAnalyticsReport` | `ga4 report --brand ID --group usage --platform all --days 28` |
| Rank actions and read their active share | `brandAnalyticsReport` | `ga4 report --brand ID --group features --event-kind actions --rank-by eventCount --country IT --platform ios` |
| Acquisition, first visits/opens, returning users or versions | `brandAnalyticsReport` | `ga4 report --brand ID --group acquisition` (also `starts`, `audience`, `versions`) |
| Recent activity by platform | `brandAnalyticsReport` | `ga4 report --brand ID --group realtime --minutes 5` |
| Compare GA4 website periods | `brandAnalyticsReport` | `ga4 report --brand ID --group landing --country IT --traffic googleOrganic --key-event open_store` |

For a property choice, use `brandAnalyticsProperties` with `brandId` after owner consent or on an authorized connection. Pass `selection: {source, propertyId}`, `version` and `brandVersion` from that list alongside `brandId` to `brandAnalyticsStreams`. Check the defaults and preserve that exact selection for the confirmed `brandAnalyticsConnect`. Both CLI commands accept `--property ID --source pending|active --version N --brand-version N`. A 409 requires a fresh list and review. Production starts with matching apps and a matching Web stream for realtime. Verify the stream is dedicated to the brand, or pass `--realtime-web off`. Existing selections survive reconnection to the same site, property and environment. Use `--apps none` to pin an empty list. Read [GA4 selection and recovery](../../skills/brand-hub/references/web.md#authorize-app-streams) for identifier checks, automatic inclusion and version conflicts.

Check the respective report permission. Saving and archiving goals require SEO edit access. Use the independent GA4 version for GA4 operations, the Web version for Search Console operations and the relevant goal version for stored intents. Avoid mixing production and test streams. The two providers can report different dates, users, sessions and clicks.

Property and stream selection, listing eligible properties or streams, and disconnection require Google connection access on all brands. The owner handles Google sign-in and consent. See the [Web guide](../../skills/brand-hub/references/web.md) for paired periods, filters, exact query-to-URL lookups, cursor expiry, coverage, CSV and recovery.

### Bing Webmaster Tools

Use the [Bing guide](../../skills/brand-hub/references/bing.md) for all groups, date handling, weekly coverage, site selection, permission errors, pagination and imports. The read-only and Growth Analyst presets include `bing: "read"` for newly configured keys. For an existing key, review its policy under **Chiavi e permessi** and enable Bing on the requested brands. The GA4 comparison requires its own read permission and version.

| Task | MCP | CLI after `brandhub` |
| --- | --- | --- |
| Verify the site and read versions | `brandBingStatus` | `bing status --brand ID` or add `--local-only` for saved state |
| Compare all-surface clicks and impressions | `brandBingReport` | `bing report --brand ID --group daily --days 28` |
| Compare the GA4 web stream on the returned dates | `brandAnalyticsReport` | `ga4 report --brand ID --group daily --traffic bingOrganic --from DATE --to DATE` |
| Inspect weekly rows for a page | `brandBingReport` | `bing report --brand ID --group query --url https://example.org/article` |
| Read crawl and index history | `brandBingReport` | `bing report --brand ID --group crawl --saved` |
| List and read AI and other portal exports | `brandBingImports`, `brandBingReport` | `bing imports --brand ID` then `bing report --brand ID --group import --import-id IMPORT_ID` |
| List verified sites after owner consent | `brandBingSites` | `bing sites --brand ID` |
| Select a site with current revisions | `brandBingConnect` | `bing connect SITE_URL --source pending --brand ID --brand-version B --version V` |
| Disconnect and delete saved Bing data | `brandBingConnect` with `siteUrl: null` and `confirm: true` | `bing disconnect --brand ID --brand-version B --version V --confirm` |
| Preview a local export, then save after review | CLI file transfer | `bing import export.csv --type ai --brand ID --version V --from DATE --to DATE` then repeat with `--digest HASH --confirm` |
| Remove one reviewed export | `brandBingImportRemove` | `bing remove IMPORT_ID --brand ID --version V --import-version N --confirm` |

Only an owner completes interactive OAuth. All-brand `bingManage` controls site selection and removal. Replacing a site requires confirmation and erases its local history and files. All-brand `bingImport` controls file changes. Both grants require Bing read access. A 409 requires fresh versions and another review. Microsoft access remains read-only. Report Bing and Google independently and retain the actual dates, time zone caveats and missing-day indicators.

## Editorial operations

Start with `brandStatus`. `brandhub tools TOOL` returns the exact installed schema. Every allowed MCP tool can also be called with `brandhub call TOOL @-` and a JSON object on standard input. For several brands, repeat the operation per selected brand and keep the returned IDs scoped to their brand. The [series and episodes guide](../../skills/brand-hub/references/editorial.md) includes complete sample payloads.

| Workflow | MCP | CLI after `brandhub` |
| --- | --- | --- |
| Full plan and task queue | `brandEditorialList`, `brandEditorialTasks` | `editorial list`, `editorial todo` |
| Create, convert, edit, pause or resume a series | `brandSeriesSave` | `series save --file -` |
| Add or edit an idea | `brandEpisodeSave` | `episodes save --file -` |
| Set, move or clear planned dates, and read the planned episodes that still need work | `brandEpisodePlan`, `brandPlannedEpisodes` | `episodes plan --file - --dry-run`, `episodes planned --from DAY --to DAY` |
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
| Erase an unused LinkedIn, Meta or Google connection | `brandConnectionRemove` | `connections remove ID` |
| Find and assign final files | `brandMediaList`, `brandMediaSearch`, `brandMediaAssign` | `media list`, `media search`, `media assign ID`, `media upload FILE` |
| Prepare a specific approved edition without saving | `brandPublicationPrepare`, `integrationSchema`, `brandChannelLookup` | `posts prepare --edition ID --version N --date ISO` |
| Submit the reviewed payload with its edition reference | `brandPublish` | `posts publish --file - --confirm` |
| Edit an existing post, reschedule, withdraw, remove or recover a missing link | `brandPublicationGet`, `brandPublicationUpdate` | `posts get ID`, `posts update --file - --confirm` |
| Week or month, recurring posts, drafts and history | `brandCalendar`, `brandPostList` | `calendar --month YYYY-MM`, `calendar --from ISO --to ISO`, `posts list --view recurring` |
| Channel visibility, audience history and coverage | `brandAnalytics` with `view: "overview"` | `analytics --channel CHANNEL --days 30 --view overview` |
| Recent posts and 24-hour and 7-day results | `brandAnalytics` with `view: "recent"` | `analytics --channel CHANNEL --days 30 --view recent --format Reel --page 1` |
| Compare the posts of one episode at 24 hours, 7 days or now | `brandEpisodeResults` | `episodes results ID --window 24h` |
| Raw channel metrics | `brandAnalytics` | `analytics --channel CHANNEL --days 30` |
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
