# Brand Hub v1

Generic, brand-first workspace mounted at `/hub/` in the existing backend. No
GeoPieno-specific data or sample brands are shipped. Theme, logo and UI are local
assets; no third-party font or analytics calls are added.

## Editorial workspace

The default screen is the weekly calendar. The sidebar links to `#brands`,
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
week, day or Contents tab. Channel authorization still uses the connection flow
at `/launches?connect=1`.

Opening an editorial draft copies the common body. Selecting an account loads
its saved variant and any explicit YouTube title. An internal draft title stays
private. Saving a post records a link to the latest usable post for that draft.
Reopen the post to edit it, or start a separate copy. Changes in the publication
editor leave the editorial draft intact. Selecting a channel never submits a
post. The existing posts API handles validation, scheduling and publishing.

The brand scopes channel selection and the publishing library. Server permissions
still apply. Files uploaded directly in the editor are assigned to that brand.
The Media section keeps private kit images separate from publishing uploads. An
existing unassigned upload can be linked without copying the file. Publishing
media associations use the same documents as the CLI.

Series group independent editorial drafts, with optional cadence and pause state.
They never schedule posts. The recurring list separately shows scheduler posts
with an interval. Analytics load per channel and retain provider-specific data,
including separate TikTok daily and lifetime results.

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
- Reuse existing Postiz credentials; read Meta Pages, portfolios and linked
  professional Instagram profiles, and the YouTube channels in each OAuth grant.
- Explicit proposals based on existing assignments, Page/Instagram links, names
  and website hosts. Users can exclude resources or change their destination.
- Transactional, idempotent import creates Postiz integrations and brand
  associations together. Existing brand descriptions, colors and logos survive.
- Guided YouTube Brand Account creation through the channel switcher.
- Comparison and explicit confirmation before updating the selected YouTube
  channel's description and/or banner. Ownership is checked using `mine=true`.
- Independent editable editorial variants with copy-to-Postiz handoff. Drafts
  are not automatically scheduled or synchronized with Postiz posts.
- Avatar/name/handle are completed in YouTube Studio. Campaigns, website SEO,
  Search Console and website analytics are outside this release.

## Persistence and security

Uses the existing Postiz AuthMiddleware, user and organization. JSON documents
are stored in PostgreSQL schema `brand_hub`, separate from the upstream `public`
Prisma schema. Every query is organization-scoped and parameterized. Updates
use optimistic version checks. Existing Postiz tables are not altered.

Images live on the persistent volume under `/uploads/.brand-hub`. Nginx blocks
public access to that directory; images are served only through authenticated,
workspace-scoped handlers. Uploads are raster-only, decoded and re-encoded with
pixel and file size limits. Browser mutations require the configured frontend
Origin. OAuth access/refresh tokens never leave the server.

Connections use existing registered Facebook/YouTube redirect URLs. Nginx routes
only `hub_` state callbacks to Hub; ordinary Postiz callbacks keep their original
route. OAuth state is random, short-lived, single-use and bound to user/workspace;
Google also uses PKCE. New connection credentials and discovery snapshots use
AES-256-GCM, bound to the workspace with a key derived from JWT_SECRET. Changing
that secret requires reconnecting these accounts. Imported publishing tokens
are stored using Postiz's existing integration format. Snapshots expire after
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

The backend loads the module named by BRAND_HUB_MODULE at startup.
Run `node --test domain.test.cjs` for validation, escaping, description limits
and preservation of existing YouTube settings. The parent Dockerfile also runs
cookie and MCP-isolation tests. Live checks should exercise brand save/reload,
stale updates, raster upload, PNG dimensions, unauthenticated/private asset
denial and calendar/MCP health. Use synthetic data and remove only test records.

YouTube writes must be tested by the user approving an actual intended channel
configuration; never use a real channel as a disposable automated-test target.

Reference APIs:
- https://developers.google.com/youtube/data/reference/rest/v3/channels/update
- https://developers.google.com/youtube/data/reference/rest/v3/channelBanners/insert
- https://developers.google.com/youtube/create-channel
- https://support.google.com/youtube/answer/10456525

This extension is distributed under the repository's AGPL-3.0 license.

## Managing brands through MCP

The production Dockerfile installs 20 Brand Hub tools on the existing authenticated MCP
server. Use the organization's bearer key at `/api/mcp` through Nginx. The
organization comes from the authenticated request. Anyone with that key can
manage all its brands. The remote self-hosted relay is unchanged.

| Area | Tools | Usage |
| --- | --- | --- |
| System | `brandStatus` | Read workspace, version and granted capabilities. |
| Publishing | `brandCalendar`, `brandPublish`, `brandAnalytics`, `brandMediaList` | Review the [permissions and publishing guide](../../../docs/agents/README.md). |
| Identity | `brandList`, `brandGet`, `brandCreate`, `brandUpdate` | Find a brand before creating it. Patch only the desired identity fields. |
| Materials | `brandAssetList`, `brandAssetPreview`, `brandAssetUpload`, `brandAssetUpdate` | Upload raw standard Base64 PNG, JPEG or WebP up to 3,000,000 bytes before encoding. Rename or change the role to `logo`, `photo` or `cover`. |
| Templates | `brandArtworkCreate` | Save an `avatar` or `banner` in the library using the current brand version. |
| Channels | `brandChannelList`, `brandChannelAssign` | Move an existing integration or remove its local assignment. OAuth grants stay intact. |
| Drafts | `brandContentList`, `brandContentGet`, `brandContentCreate`, `brandContentUpdate` | Edit copy and independent variants for YouTube, Instagram, Facebook, TikTok, LinkedIn and X. |

For example, call `brandCreate` with `{"name":"Example"}`. Pass the returned
`id` as `brandId` to `brandAssetUpload` with `name`, `role` and `base64`.
Select the resulting image as the official logo with `brandUpdate` using
`{"brandId":"<brand UUID>","version":1,"changes":{"logoId":"<asset UUID>"}}`.
The asset role alone does not change the official logo.

Use the current document version for each update. On conflict, read again
and reconcile changes. For `brandChannelAssign`, supply `channelId` and the
exact `previousBrandId` from the channel listing (null when unassigned).
Set `brandId` to the destination UUID or null to unlink. Refresh affected
brands after a move. Identity and association edits do not publish. Only brandPublish submits calendar posts among these tools.

The Docker build runs `mcp.test.cjs`. For HTTP integration testing, use a
disposable production container with a fresh PostgreSQL database and isolated
uploads. Set the normal Compose environment, run the Compose Prisma db push
step, then run `BRAND_HUB_TEST_DB=disposable node /opt/postiz-railway/hub/mcp.integration.cjs`.
The test uses synthetic authentication and channel fixtures, the compiled MCP
transport, real Prisma queries and private image storage. Discard the test
container and database afterwards.
