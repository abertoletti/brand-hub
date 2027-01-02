# Brand Folio Hub

The backend serves the workspace at `/hub/`. Theme, logo and UI are local assets.
New workspaces start empty. The server calls providers for connected reports.

## Editorial workspace

The default screen is the calendar. It opens on the week initially and remembers
the week/month choice per user and workspace. The sidebar links to `#brands`,
`#calendar`, `#contents`, `#media`, `#analytics` and `#settings`. The expanded and
icon-only forms share one preference across Hub and the full editors. On mobile,
open the menu from the header. The multi-brand filter is saved per user and
workspace. Going to Brand or Settings does not change it. All brands includes
unassigned items. A narrower filter uses the current channel assignments.

Brand lists unassigned social channels. Open a brand to update identity, logo,
colors, channel associations and private materials. Manage OAuth grants under
Settings, which also links to the existing profile, team, agents and integration
controls. Existing agent and credential deep links remain valid.

The calendar uses the browser time zone. Its time range has an inclusive start
and exclusive end. Batch variants for one brand, status and instant are grouped.
Calendar and Contents open the full-page composer at `/compose`. When several
brands are in view, choose one before creating a post. The composer uses the
chosen day and displays the account time zone. Going back restores the original
week or month, selected day or Contents tab. The month is a Monday-first grid.
It fetches every page for the local month including clock changes. The CLI
accepts `--month YYYY-MM` using local time or an explicit TZ environment value.
Channel authorization still uses the connection flow
at `/connect`, which returns to `#connections`.

The calendar can be filtered by status and channel, and the browser remembers the
choice. A post card has **Sposta**, **Duplica** and, once published, **Risultati**.
Moving goes through `POST /api/posts/move`: it takes the exact revision of every post
and moves all of them or none. Only a draft or a post still waiting can move, a waiting
one only to a future time, and it keeps its status. **Duplica** opens the composer with
the same text, files and channel settings on the next usual time of the channel. It
saves a new post and never writes the original.

Where the platform allows it, a published post also has **Modifica su** and
**Elimina da** its network: today Facebook text, link and photo posts. They use the
posts API (`/api/posts/:id/release-text` and `/api/posts/:id/release`), which changes
the platform first and leaves the calendar as it was when the platform refuses. The
text to edit is read from the platform, and a repeating post keeps the new one for its
next outings. Deleting needs an administrator, and the post goes to the trash as a
draft. Agents have neither action: for them a published post cannot change.

An episode can have a planned date, set from its page or by an agent. The
calendar shows it with a dashed card and its next step until every edition has a
post. It never schedules or publishes. The date is a local day with an optional
time in `plannedFor` on the episode, and changing it keeps the approval.

Contents opens a list of series. `#contents/episodes` groups episodes by brand
and series. `#contents/todo` groups work by action and series, including
unreviewed ideas, revisions, missing deliverables, approved editions awaiting a
date, unfinished calendar drafts and failures. `#contents/archive` includes
legacy drafts and the existing post list. Prefix these routes with the brand
ID for a stable link such as `#<brandId>/contents/series/<seriesId>`.

Each episode holds one idea with optional visual notes and sources. Review a
selection of ideas in one version-checked transaction. An approved idea can
have multiple editions per account, each with a format, copy, media and its own
review. Editing an idea or edition reopens that record in draft. Converting a
legacy proposal preserves the original and exposes it in the series details.
The original and private ideas cannot be sent directly to the composer.

Unused records can be deleted from their own screens: an unapproved episode
without editions, an edition that never reached the calendar, an empty series, a
standalone draft and a private image nothing refers to. In a series select one or
more drafts. The dialog shows the server's answer for the exact versions before
the confirmation. Remaining episodes keep their number.

**Impostazioni → Cestino** lists everything that was deleted or archived, also
with earlier versions. Search, filter by brand and kind, then restore or erase
the selected records. Both start from a preview. Erasing needs an administrator
and the typed phrase. Nothing expires. A series page has **Ordina episodi**, a
brand page has **Gestisci** per channel, **Collegamenti da sistemare** and
**Archivia brand**, and **Accessi social** removes unused credentials.

**Gestisci** sets the name of a channel in Brand Folio, its options such as X Premium and
its usual posting times. They are shown in the local time of the browser and stored in
UTC. The same window leads to **Archivia o disconnetti**, or to **Riattiva o
disconnetti** for a disabled channel.

Opening an approved edition seeds the publishing editor with the chosen
account, copy and files. Only an explicit YouTube title becomes a public title.
Each submission links its post IDs and edition version. Reopen an existing post
to edit it or start a separate release. The publication history and per-post
analytics use those links. The channel filter applies to both editions and
releases. The existing posts API handles validation, scheduling and publishing.

The brand scopes channel selection and the publishing library. Server permissions
still apply. Files uploaded directly in the editor are assigned to that brand.
The Media section keeps private kit images separate from publishing uploads. An
existing unassigned upload can be linked without copying the file. Publishing
media associations use the same documents as the CLI.

Series support optional cadence and pause state. They never schedule posts.
The recurring list separately shows scheduler posts
with an interval.

## Analytics navigation

`#analytics` shows saved connections and goal counts by brand, without polling
providers. `#analytics/social` charts the selected profile inside the Hub.
Old `/analytics?editor=1` bookmarks redirect there and explicit brand IDs must
match this workspace. TikTok daily and lifetime results stay separate.
X shows one aggregate for posts published in the period. LinkedIn Page engagement
is displayed as a percentage on the Page and its posts. Personal profiles use separate counters. Facebook reads up to 90 complete UTC days.
`#analytics/search`, `#analytics/goals` and `#analytics/index` separate Search
Console reports, SEO goals and URL inspection. `#analytics/ga4` opens independently
and can reuse the same brand's last Search dates. Reports load on demand and
retain their filters until the user leaves Analytics or changes brand scope.
Opening a brand panel updates the current report URL and links to other reports.
Re-selecting the active tab preserves the current panel without refetching.
`#analytics/stores` reads local app snapshots and compares equal periods.
The owner configures one reporting credential per store and workspace on the [host](../../mac-mini/STORES.md).
An administrator links the Apple ID and Android package to a brand using **Gestisci progetti**.
The [store skill](../../../skills/brand-hub/references/stores.md) covers the six operations.
A source refresh uses an optimistic document version and replaces complete batches.
Brand purge removes derived snapshots. Removing a binding immediately hides its reports.

## Social history

Channel buttons select an account within the current brand. The dashboard and
`brandAnalytics` share the [measurement model](../../../skills/brand-hub/references/publishing.md#measurement).
The channel cache can last an hour. Each recent page reads up to five posts
through the same service as the episode results. An edition supplies the format
when linked. Otherwise the attachment type supplies a generic format.

The comparison in **Episodio → Pubblicazioni** opens on saved 24-hour samples, so
opening it makes no provider request. Its current window reads up to 10 posts per
page, five at a time, and skips platforms marked as paid in `profile-rules.cjs`.

The Hub creates `brand_hub.social_samples` at startup. After 30 seconds and
every 15 minutes it checks assigned, active channels for due readings. It records
one audience count per UTC day where supported, plus the first available post
counters in [24h, 26h) and [168h, 170h) after the saved publication time. It
keeps actual timestamps and numeric counters only, scoped by workspace, brand,
channel, post and slot. The unique key preserves the first reading across restarts.
Samples older than 365 days and samples without a valid assignment, authorization
or published post are removed on the next pass. Provider reads may consume
quota. X analytics can incur charges, including automatic post checks. Set
`DISABLE_X_ANALYTICS=true` to disable those calls. The disposable image suite
runs the collector with a synthetic clock and no provider requests.

## Scope

- Brand identity, colors, approved YouTube description and channel associations.
- Private image library (PNG/JPEG/WebP); normalized images and generated exports.
- Server-rendered PNG avatars (800×800) and banners (2560×1440), with central safe
  area composition. These are deterministic templates, not generative AI.
- Credential inventory at `/hub/#connections`, grouped by platform and provider
  identity. Channels and their brand assignments are nested under each credential.
- Add credential lives at `/hub/#connections/add`; callback refreshes only that
  identity. Refresh and additional channel authorization are separate actions.
- Credential-scoped encrypted inventories persist between visits; partial errors
  retain channels from failed grants. Distinct Google channel grants belonging to
  one provider identity are preserved without showing duplicate credential cards.
- Inline brand assignment can create a brand or move/remove a channel association
  transactionally. A new-brand name is requested only when chosen explicitly.
- Reuse existing application credentials; read Meta Pages and linked
  professional Instagram profiles, and the YouTube channels in each OAuth grant.
- Explicit proposals based on existing assignments, Page/Instagram links, names
  and website hosts. Users can exclude resources or change their destination.
- Transactional, idempotent import creates integrations and brand
  associations together. Existing brand descriptions, colors and logos survive.
- Guided YouTube Brand Account creation through the channel switcher.
- Comparison and explicit confirmation before updating the selected YouTube
  channel's description and/or banner. Ownership is checked using `mine=true`.
- Independent editorial decisions and calendar history. A new review never
  changes an existing scheduled or published post.
- Social profile audit, review and kit at `#<brandId>/profiles` for Facebook Pages,
  Instagram, X, TikTok, YouTube, LinkedIn Pages and personal profiles. Fields without a write API stay manual.
- Avatar/name/handle are completed in YouTube Studio.
- Google Search Console for the primary website per brand. Track goals by intent and inspect selected URLs. GA4 has its own website stream and consent.

## LinkedIn setup

Register the exact redirects below on the [LinkedIn developer app](https://www.linkedin.com/developers/apps). Use the externally visible origin without a trailing slash as `FRONTEND_URL`. Keep client secrets on the server.

| Account | Callback after `FRONTEND_URL` | Settings and products |
| --- | --- | --- |
| Company Page | `/integrations/social/linkedin-page` | Use `LINKEDIN_PAGE_CLIENT_ID` and `LINKEDIN_PAGE_CLIENT_SECRET` for a dedicated [Community Management app](https://learn.microsoft.com/en-us/linkedin/marketing/increasing-access). If both are unset the Page uses the shared client. The app needs `rw_organization_admin`, `w_organization_social` and `r_organization_social`. |
| Member | `/integrations/social/linkedin` | Set `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET` for [Sign In with OpenID Connect](https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2) and Share on LinkedIn. Requests `openid`, `profile` and `w_member_social`. |

For a Page-only install configure only the dedicated client. If the member app lacks Community Management, configure the separate Page app or hide `linkedin-page` in `HIDDEN_PROVIDERS`. The app needs [approval for the relevant APIs](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-api-migration-guide). Set `LINKEDIN_MEMBER_ANALYTICS=true` only with access to both `r_member_profileAnalytics` and `r_member_postAnalytics`, then renew member consent. [Member post statistics](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/members/post-statistics) and [followers](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/members/follower-statistics) are optional. A reporting refusal leaves post publishing independent.

The owner [creates the company Page](https://www.linkedin.com/help/linkedin/answer/a543852) and authorizes it under **Impostazioni → Accessi social → Aggiungi credenziale**. Only approved administrator and content administrator roles qualify. The Page flow reads the organization's ACLs without requesting member publishing rights. The Hub consumes the single-use consent, then refreshes a per-account inventory. A fresh role check precedes import. An existing channel has its own **Ricollega** action. Check the provider and channel ID before choosing a brand. Profile and Page identity edits use a reviewed manual kit. See the [agent workflow](../../../skills/brand-hub/references/connection.md#linkedin).

## Bing Webmaster Tools setup

1. Save the brand website and verify the corresponding site in Bing Webmaster Tools. Register a confidential [OAuth client](https://learn.microsoft.com/en-us/bingwebmaster/oauth2) in the portal under Settings → API access. Register the exact public HTTPS callback `FRONTEND_URL/hub/api/web/bing-callback`, using the application's origin for `FRONTEND_URL`. Keep callback query strings out of proxy logs.
2. Provide `BING_WEBMASTER_CLIENT_ID` and `BING_WEBMASTER_CLIENT_SECRET` to the server through the deployment's private environment. Local Compose uses the `BRAND_HUB_LOCAL_` prefix for both inputs. On the Mac mini, the host-managed Compose configuration must pass both variables to the application. The release script changes only the image. Keep `JWT_SECRET` stable. Without a configured client the other analytics providers keep working.
3. An administrator chooses **Brand → Bing Webmaster Tools → Collega Bing**, grants `webmaster.read` and selects a verified site covering the saved URL. The callback consumes a user and workspace-bound state within ten minutes. The pending selection expires in fifteen minutes. Grants are encrypted and bound to workspace and brand. A website change suspends reads. Replacing or disconnecting the site requires confirmation and deletes local Bing history and imports.
4. Open **Crescita → Bing** at `#analytics/bing/<brandId>`. Compare Bing daily totals with the portal using all surfaces. Check actual weekly labels and missing dates before comparing top rows. Compare GA4 organic Bing sessions against the source/medium row in a period with real Bing traffic. Verify the selected web stream, host, environment, event and property time zone.
5. The app refreshes the four base series every six hours and on demand. A saved series retains up to 730 days and 60,000 rows. Requests for links, URL information, keywords and query/page intersections run on demand. AI Performance and other portal exports use the preview and confirmation flow. See the [Bing agent guide](../../../skills/brand-hub/references/bing.md) for report semantics, grants and recovery.

## Web search setup

Enable the [Search Console API](https://developers.google.com/webmaster-tools/v1/prereqs) in the Google project. By default the Hub reuses the YouTube client and its registered redirect `FRONTEND_URL/integrations/social/youtube`. Nginx routes Hub callbacks to the server, where the `hub_web_` state prefix separates Web authorization from YouTube. Search Console has a separate consent, grant and encrypted refresh token. Only `https://www.googleapis.com/auth/webmasters.readonly` is requested.

For a dedicated OAuth application, set both `SEARCH_CONSOLE_CLIENT_ID` and `SEARCH_CONSOLE_CLIENT_SECRET` (prefix both with `BRAND_HUB_LOCAL_` for Compose) and register `FRONTEND_URL/hub/api/web/callback` on that client. Use the public origin without a trailing slash for FRONTEND_URL. Keep JWT_SECRET stable.

In Brand, save the public URL or domain. Under Web an administrator connects Google and explicitly chooses an accessible property covering that address. Verify the property in Google first. Domain properties include all subdomains. A URL prefix must include the saved URL. Changing the address outside the associated scope blocks reports until the association is corrected. Google client configuration alone does not grant data access.

The callback checks membership and consumes a ten-minute user and workspace bound state with PKCE. The pending property selection expires in 15 minutes. The encrypted refresh grant is private to the brand connection. Disconnecting removes local access and cached reports. Manage provider-side grants in Google. Analytics loads [Web Search reports](https://developers.google.com/webmaster-tools/v1/searchanalytics/query) on demand. A successful default report saves a rolling overview of 28 days and the preceding 28. No background collection is required. Paginated details expire after 15 minutes and are purged on later requests. See [agent examples](../../../skills/brand-hub/references/web.md).

### Index and GA4 setup

[URL Inspection](https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect) uses the existing Search Console read permission. It reads Google's indexed version of one URL. No crawl, publishing or indexing request is made.

Enable [Analytics Admin](https://console.cloud.google.com/apis/library/analyticsadmin.googleapis.com) and [Analytics Data](https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com) in the client project and allow the read-only Analytics scope. GA4 uses the same configured Google client and registered redirect as Search Console with a separate user-bound state, verifier, consent and encrypted refresh grant. No additional client secret or database migration is required. Existing Search Console connections remain valid independently of GA4.

The administrator chooses the environment and authorizes read-only Analytics access. With valid access, **Scegli proprietà GA4** also works without another consent. Brand Folio pages through [account summaries](https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1beta/accountSummaries/list) and [data streams](https://developers.google.com/analytics/devguides/config/admin/v1/rest/v1beta/properties.dataStreams/list) to show only properties with a matching website. Review the account, property, environment and Web stream before confirming. An expired grant requires renewed consent. The saved connection stays in place during selection. The web stream must match the root website. Administrators may select native app IDs from the same authorized property, including on an existing connection. Brand Folio checks the saved stream identities against Google on every report. Historical queries restrict Web by stream, platform and exact host, and apps by stream and platform after checking bundle or package. Realtime Web requires explicit whole-stream authorization because Google omits hostname. See the [product reporting guide](../../../skills/brand-hub/references/web.md#product-reports). The label is supplied by the administrator. Check production and test property IDs carefully. Either connection can be removed locally without revoking the other. See the [GA4 reporting schema](https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema) for session and event scopes.

## Persistence and security

Uses the existing AuthMiddleware, user and organization. JSON documents
are stored in PostgreSQL schema `brand_hub`, separate from the upstream `public`
Prisma schema. Every query is organization-scoped and parameterized. Updates
use optimistic version checks. Existing application tables are not altered.

Private kit images live on the persistent volume under `/uploads/.brand-hub`. Nginx blocks
public access to that directory; images are served only through authenticated,
workspace-scoped handlers. Uploads are raster-only, decoded and re-encoded with
pixel and file size limits. Browser mutations require the configured frontend
Origin. OAuth access/refresh tokens never leave the server.

Publishing files use the configured storage provider. An edition references
media by ID. Upstream never writes the `Media.type` column, so every row keeps
its default `image`, videos included. Brand Folio leaves that column untouched and
reports it as `type`. Next to it, every listing, the upload response, the
composer and the dashboard use `kind` from `mediaKind` in
`public/plan-model.js`. The stored path decides it: uploads name the object
after the sniffed bytes and the providers recognize a video by its path. The
original name and a type other than the default can only confirm it. A
contradiction or a path without an image or video extension gives `unknown`,
which the dashboard shows as a link instead of guessing a preview. Existing
rows are classified when read, without a migration. To avoid staging files on the server, pipe binary data into
`brandhub media upload - --name clip.mp4 --brand ID` over SSH. Keep private
sources and renders awaiting review outside any public delivery bucket.

`remove` in `plan.cjs` moves editorial records, private images and profile
artwork to the trash. The dashboard (`POST /api/delete`), MCP and CLI all call it. It takes the
workspace advisory lock, checks every item and then changes all of them or none.
Any document in the workspace that contains the ID blocks the deletion, so a new
kind of reference is safe by default. `linkDraft` and `useAssets` take the same
lock when they record a use of a draft or an image. Use them for new references.
A deleted row stays in `brand_hub.documents` with kind `deletion` and its original
kind, version and data, plus date and actor. `deletedEpisodes` exposes only IDs
and positions, which keep episode numbers stable, also after a purge. Image files
stay on the volume until a purge.
An image older than 1.4.0 ignores these rows: after a rollback the records stay
deleted and the episodes are numbered without gaps until the next upgrade.

### Lifecycle

- `usage.cjs` decides what uses a publishing file or a channel. The upstream
  media, post and channel services load it through `services/brand.hub.ts` and
  apply the same answer in their own transaction. Extend it for new references.
- `trash.cjs` lists, previews, restores and purges. Posts, media and channels stay
  in their upstream tables with `deletedAt`; Hub records are `deletion` documents.
  The preview token is an HMAC of workspace, caller, action, selection and result.
  A confirmed call computes the result again under the workspace lock.
- `lifecycle.cjs` holds the remaining operations and one definition for MCP, the CLI
  and `POST /hub/api/lifecycle/TOOL`.
- `brand_hub.audit` records actor, action, kind, IDs and versions. It never holds
  titles, texts, paths or credentials and is only appended to.
- A purge deletes the rows and writes one `brand_hub.reclaim` job per file in the
  same transaction. Files are erased afterwards, each after a new check for other
  uses in every workspace. A failure keeps the job, which the trash shows as
  `file`. No background task retries it.

Startup creates both tables and the `purge` column of `brand_hub.agent_keys`.
Existing rows stay as they are and existing keys cannot purge. An older image
ignores these additions. After a rollback archived brands and detached links stay
as they are, disconnected channels need a new login, and the older code can again
delete used media. Purged records only come back from a backup, so take one of
PostgreSQL and the uploads volume before the first purge.

Channels deleted with an earlier version can still hold their login. The trash
marks them with `credentials`. Restoring or purging them erases it, as does
`brandChannelRetire` with mode disconnect.

Profile images, proofs and the images last read from each provider live under
`/uploads/.brand-hub/profiles`. Reviews, snapshots and write records are brand
documents. The approval digest is the ID of its write record, so one approval
cannot produce two writes. A write reads the account first, stops when it changed
since the review, and reads it again afterwards. The rules in `profile-rules.cjs`
carry a version, a source or an explicit assumption, and a review date. Bump the
version with every change: existing approvals then need a new review.

Library images used on a profile are read, never rewritten. Every adaptation is a
separate `profile-artwork` document with the source checksum and transform.
A write refused for a missing permission is stored in `profile-denial:<channel>`
with a one-way fingerprint of the connection, so a renewed connection clears it.
Until then only a call with `retry` repeats that write. The document follows the
channel, not the brand, and stays bound to the account through its external ID.
Rules up to 2026-12-21.2 kept a refusal only in its failed write record. The first
read after the upgrade imports each such record once, binds it to the connection it
sees and reports that binding as `assumed`. A cleared refusal moves to `resolved`
with its reason, so the history is never read as a current refusal or lost. The diagnosis reports
`app_review` only when the provider states it: everything else is a check of the
app's access, because a missing scope does not prove a missing approval.
Permission names come from a fixed pattern. Provider messages are not stored.

The website check opens public `https://` addresses on the default port, without
credentials, and follows at most five redirects through the SSRF-safe dispatcher.
The `http://` equivalence check sends one request to the brand's own host.

Three environment variables are off by default. `META_PROFILE_WRITES`
tries approved changes to the Facebook Page text, website and cover, whose exact
permission Meta does not document. It requests no additional scope.
`TIKTOK_BUSINESS_INCLUDE_PROFILE` adds `user.info.profile` to read the TikTok bio
through the API for Business. Enable it after TikTok approves the scope, then
reconnect the account. `X_PROFILE_WRITES` tries approved changes on X through its
v1.1 API, whose availability depends on the plan.

Requests to X can be charged. `charge()` in `profile-providers.cjs` refuses them
unless the current call names the account in `paidChannelIds`. No setting turns
paid access on permanently. The Analytics screen and `brandAnalytics` predate this
rule and also load X metrics. Set `DISABLE_X_ANALYTICS=true` to stop them.

Connections use registered Facebook, YouTube and LinkedIn redirect URLs. Nginx routes
only `hub_` state callbacks to Hub; ordinary callbacks keep their original
route. OAuth state is random, short-lived, single-use and bound to user/workspace;
Google also uses PKCE. New connection credentials and discovery snapshots use
AES-256-GCM, bound to the workspace with a key derived from JWT_SECRET. Changing
that secret requires reconnecting these accounts. Imported publishing tokens
are stored using the existing integration format. Snapshots expire after
15 minutes. Cleanup removes expired temporary documents on connection starts.

Discovery is read-only on social platforms; import writes local database records
only. Seeing an asset does not imply publishing access. Partial retrieval errors
are shown, never interpreted as a reason to delete integrations. Google login to
Hub does not grant YouTube access, and one grant does not enumerate every channel
managed by a Google identity. Additional channels may need separate grants.

The YouTube update uses current settings as its base and checks both brand
version and a channel-settings digest before applying. Only requested fields
are changed. An event is recorded after success. Failed or abandoned setup
does not delete or disconnect an existing channel.

Backups must include both PostgreSQL's `brand_hub` schema and the uploads volume.
One backend replica is assumed for the in-flight update guard. Before scaling,
replace the in-memory guard with a database/Redis lock and enforce unique
channel assignments transactionally. The current assignment routes already share a PostgreSQL advisory lock.

## Deployment and verification

The backend loads the module named by `BRAND_HUB_MODULE` at startup.
Run `pnpm test` at the repository root for the Hub and cookie tests.
The [image tests](../../mac-mini/test-image.sh) use disposable PostgreSQL and
synthetic data for writes, access denials and stale revisions. Keep checks on
live workspaces read-only unless the owner requested a specific change.

YouTube writes must be tested by the user approving an actual intended channel
configuration; never use a real channel as a disposable automated-test target.

Reference APIs:
- https://developers.google.com/youtube/data/reference/rest/v3/channels/update
- https://developers.google.com/youtube/data/reference/rest/v3/channelBanners/insert
- https://developers.google.com/youtube/create-channel
- https://support.google.com/youtube/answer/10456525

This extension is distributed under the repository's AGPL-3.0 license.

## Managing brands through MCP

The production Dockerfile installs the Brand Folio tools on the existing authenticated MCP
server. Use the same dedicated agent key at `/api/mcp` and with the CLI.
The server resolves the organization, current policy and brand scope for each
request. The optional JSON policy and revision on `brand_hub.agent_keys` are
additive. Unconverted keys retain their legacy rights. See [Agenti e API](../../../docs/agents/README.md)
for profiles, operator delegation and migration. Standard workspace API keys
and OAuth have broad access and must stay out of restricted agent setups.

| Area | Tools | Usage |
| --- | --- | --- |
| System | `brandStatus` | Read workspace, version and granted capabilities. |
| Publishing | `brandCalendar`, `brandPostList`, `brandPublicationPrepare`, `brandPublish`, `brandPublicationGet`, `brandPublicationUpdate`, `brandAnalytics`, `brandEpisodeResults` | Review the [permissions and publishing guide](../../../docs/agents/README.md). |
| Publishing files | `brandMediaList`, `brandMediaSearch`, `brandMediaAssign` | Upload with `brandhub media upload`, reuse by ID, search the library and assign unowned files. |
| Identity | `brandList`, `brandGet`, `brandCreate`, `brandUpdate` | Find a brand before creating it. Patch only the desired identity fields. |
| Materials | `brandAssetList`, `brandAssetPreview`, `brandAssetUpload`, `brandAssetUpdate` | Upload raw standard Base64 PNG, JPEG or WebP up to 3,000,000 bytes before encoding. Rename or change the role to `logo`, `photo` or `cover`. |
| Templates | `brandArtworkCreate` | Save an `avatar` or `banner` in the library using the current brand version. With `channelId`, prepare a private image, proofs and clean files for that account. |
| Channels | `brandChannelList`, `brandChannelAssign`, `brandChannelLookup` | Manage assignments and look up provider options from `integrationSchema`. |
| Existing grants | `brandConnectionList`, `brandConnectionRefresh`, `brandConnectionAssign` | Inspect authorized LinkedIn, Meta and Google connections, refresh their inventory and import resources. |
| Social profiles | `brandProfileRules`, `brandProfileInspect`, `brandProfilePermissions`, `brandProfilePrepare`, `brandProfileArtworkSelect`, `brandProfileArtworkHistory`, `brandProfileArtworkDelete`, `brandProfileCompose`, `brandProfileSave`, `brandProfileCalibrate`, `brandProfileImage`, `brandProfilePlan`, `brandProfilePlanGet`, `brandProfileReview`, `brandProfileApply`, `brandProfileEvidence`, `brandProfileKit`, `brandProfileDrift` | Follow the [profiles guide](../../../skills/brand-hub/references/profiles.md). |
| YouTube | `brandYouTubePreview`, `brandYouTubeApply` | Review and apply explicitly confirmed channel branding. |
| Lifecycle | `brandTrashList`, `brandTrashPreview`, `brandTrashRestore`, `brandTrashPurge`, `brandTrashHistory`, `brandMediaDelete`, `brandMediaUnassign`, `brandChannelRetire`, `brandChannelReactivate`, `brandConnectionRemove`, `brandEpisodeArrange`, `brandArchive`, `brandCalendarLinks`, `brandCalendarLinkDetach` | Trash, restore, purge and removal. Follow the [lifecycle guide](../../../skills/brand-hub/references/lifecycle.md). |
| Deletion | `brandEditorialDelete`, `brandAssetDelete` | Preview with `dryRun`, then delete unused records by exact ID and version with `confirm`. Follow the [editorial guide](../../../skills/brand-hub/references/editorial.md#delete-unused-records). |
| Editorial | `brandEditorialList`, `brandEditorialTasks`, `brandPlannedEpisodes`, `brandSeriesSave`, `brandEpisodeGet`, `brandEpisodeSave`, `brandEpisodePlan`, `brandEditionSave`, `brandEditorialReview` | Read the plan, tasks and available formats. Create a series with one draft per idea, review decisions and prepare editions by account and format. |
| Legacy drafts | `brandContentList`, `brandContentGet`, `brandContentCreate`, `brandContentUpdate` | Read earlier proposals and maintain standalone drafts. |

Use `source` with the original `id` and `version` and a list of `episodes`
when converting an existing proposal via `brandSeriesSave`. The conversion
is atomic and rejects a second conversion. For a release, pass `editionId`
and `editionVersion` to `brandPublish` with the approved content and channel.
Use `brandAnalytics` with the returned `postId` for individual results and
`brandEpisodeResults` to compare all posts of the episode in one window.

For example, call `brandCreate` with `{"name":"Example"}`. Pass the returned
`id` as `brandId` to `brandAssetUpload` with `name`, `role` and `base64`.
Select the resulting image as the official logo with `brandUpdate` using
`{"brandId":"<brand UUID>","version":1,"changes":{"logoId":"<asset UUID>"}}`.
The asset role alone does not change the official logo.

Use the current document version for each update. On conflict, read again
and reconcile changes. For `brandChannelAssign`, supply `channelId` and the
exact `previousBrandId` from the channel listing (null when unassigned).
Set `brandId` to the destination UUID or null to unlink. Refresh affected
brands after a move. Identity and association edits do not publish. `brandPublish` submits a new calendar post. `brandPublicationUpdate` can schedule an existing one.

The Docker build runs `mcp.test.cjs`. For HTTP integration testing, use a
disposable production container with a fresh PostgreSQL database and isolated
uploads. Set the normal Compose environment, run the Compose Prisma db push
step, then run `BRAND_HUB_TEST_DB=disposable node /opt/postiz-railway/hub/mcp.integration.cjs`.
The test uses synthetic authentication and channel fixtures, the compiled MCP
transport, real Prisma queries and private image storage. Discard the test
container and database afterwards. Run `deletion.integration.cjs` the same way. It
compares the complete database before and after every refused or partial deletion,
races deletions against each kind of use and drives the dashboard in jsdom. Run
`lifecycle.integration.cjs` the same way for the trash, media, channels, connections,
links, series order and brands. It uses the compiled upstream services. Run
`erasure.integration.cjs` the same way for deleted accounts: it fills every table that
belongs to a workspace and fails when a new one is not erased. Run `profiles.integration.cjs` the same way for
social profiles. It answers every provider request with synthetic accounts. It also
runs `profiles.workflow.cjs`: a new brand from setup to rollback, once through the CLI
and once through plain MCP requests, then the dashboard page in jsdom. Set
`PROFILE_OUTPUT` to a writable folder to keep the proofs and example outputs. Run
`plans.integration.cjs` the same way for the limits of the plans. It turns billing on with
a synthetic key and checks first that an instance without it stays unlimited.
