# Brand Folio

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Brand owners and people managing multiple brands for clients. Keep customer
accounts, brands and assets out of product defaults and test fixtures.

## Product Purpose

Manage a brand's identity, materials, social presences and content in one place.
Reduce repeated data entry and manual preparation when setting up or maintaining
channels. The original calendar engine supplies scheduling and publishing.

## Positioning

The brand is the reusable source of identity and materials across platforms.
Users may start with existing social access: discover channels, associate them
with existing brands or create new brands, and fill gaps in their presence.

## Operating Context

The initial real-world pilot is GeoPieno, using information and its official logo
from geopieno.it. Other brands include DotBrawl and Keepify. These are user data,
never product defaults. The private workspace
runs on the [Mac mini](deploy/mac-mini/README.md). The
[public website](deploy/brand-folio-site/README.md) and
[platform review instance](deploy/mac-mini/review/README.md) are separate.
Customers will get a separate server with modest resources.
Users sign in to a workspace. Managing social channels requires separate OAuth
grants. Each workspace's data and credentials must be isolated.

## Capabilities and Constraints

- Brand identity, private materials, channel associations and editorial variants.
- Meta and Google connections and discovery; further platforms are planned.
- Connections landing page groups credentials by platform. Each credential shows
  its identity and its accessible channels, with the associated brand per channel.
- Refresh acts on a specific credential. Adding or expanding an OAuth grant may
  still require provider consent; refresh must not promise access to ungranted channels.
- Existing brands retain their identity and materials when channels are imported.
- A provider container or a shared account name is not necessarily one brand.
- Brand suggestions require a user's choice. Repeated discovery must not duplicate
  credentials, channels or brands. Discovery alone must not publish content.
- Channel creation is automated only where supported. Otherwise guide the minimum
  provider steps and resume in Hub. A brand channel must not replace a user's identity.
- YouTube supports description and banner updates. Change avatars in YouTube Studio.
- Approved editions open in the composer with their channel, copy and files.
  Scheduling or publishing requires a separate action. The post keeps the edition
  ID and version for its publication history.
- Google Search Console provides organic search performance, goals by intent and
  individual index inspections. Google Analytics 4 reports website traffic and key
  events separately. The dashboard, MCP and CLI use the same site and brand checks.
  A search query cannot be attributed to an individual GA4 conversion.
- The trash supports restore and a separate permanent purge. Channels and unused
  brands can be archived. Preserve publication history when removing drafts.
- A published Facebook text, link or photo post can be edited on the Page from the
  calendar. An administrator can also delete it there: it goes to the trash as a draft.
- Calendar, publishing and MCP remain enabled; internal AI agents/chat disabled.

## Brand Commitments

Italian is the current interface and collaboration language. Use direct task labels,
clear states and factual explanations. Do not privilege YouTube in general screens.

## Evidence on Hand

See the [Hub implementation and data model](deploy/railway/hub/README.md)
and [design guidelines](DESIGN.md). Avoid fabricated clients, testimonials or
success metrics.

## Product Principles

1. Collect brand information once and reuse it across channels.
2. Show credentials, channels and brand assignments as distinct relationships.
3. Reduce manual work while respecting provider permissions and real API limits.
4. Make connected, missing, expired and unauthorized states unambiguous.
5. Keep the product generic and isolate each workspace's data.

## Meta public launch checklist

The first public release covers channel connection, publishing and read-only
insights for Facebook Pages and professional Instagram accounts. Comment
management, including automated first comments, is out of scope. Aggregate
comment counts can remain in insights where available.

- [x] Confirm that the service operator's portfolio owns Brand Folio and has passed
  [Business Verification](https://developers.facebook.com/docs/development/release/business-verification/)
  for developer permissions. Verified in Meta Business Suite on 2026-12-28.
- [x] Confirm full access to the portfolio and the app for the operator.
- [x] Confirm the irreversible Tech Provider choice with the owner and
  select it for Brand Folio. On 2026-12-28 the app showed Business Verification
  as verified, App Review as not submitted and the app as unpublished.
- [x] Leave Instagram Unified Login out of the first release, as the owner decided
  on 2026-12-28. Meta recommends it for new integrations but had
  [announced no retirement date](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/migration)
  for existing setups. It issues system-user tokens through a `config_id`
  instead of the user and Page tokens Brand Folio stores, so it needs its own
  discovery, renewal and revocation path. Meta's default configuration also asks
  for ads, messaging and comment permissions. Exclude them when adopting it.
- [x] Stop requesting comment permissions and publishing comments in Hub, the
  inherited Facebook and Instagram providers, the composer, MCP and CLI.
- [x] Remove `pages_manage_engagement` and `instagram_manage_comments` from the
  Meta use cases once the release was live. Done on 2026-12-28. Meta then showed
  testing as complete for both use cases. Each test is valid for 30 days, so
  check it again before submitting.
- [x] Verify brand-folio.app in the portfolio with a DNS record, which has to stay,
  and use its pages as the privacy, terms and data deletion addresses of the
  Meta app. Done on 2026-12-30, together with the app icon.
- [ ] Configure the public site and OAuth redirects. The current address is only
  reachable inside the private network, so Meta's reviewers cannot open it.
  The owner chose a cloud server separate from the private Mac mini instance on
  2026-12-28 and Oracle Cloud Always Free to start with on 2026-12-29. Oracle
  can reclaim idle free instances, so review the hosting before external
  customers join.
  Until that server exists, the reviewers use a [temporary separate copy](deploy/mac-mini/review/README.md)
  on the Mac mini, decided on 2026-12-30.
  Rewrite the privacy, terms and deletion pages, which describe a private
  instance on its former hosting, for external workspaces. Document that
  publishing media are accessible to anyone with the URL, without adding an
  in-app alert.
- [x] Make the service match the Italian legal drafts in [docs/legal](docs/legal)
  and prepare the [public server package](deploy/public/README.md). Deleted
  accounts are erased with their files, credentials and history after the days
  set in `BRAND_HUB_ERASE_DELETED_DAYS`, which stays unset on the private
  instance. The package encrypts channel tokens, limits sign-in requests and
  keeps logs and backups for less than 30 days. Rehearsed on 2026-12-29 on a
  disposable server, including restore and rollback.
- [ ] Install the package on the public server. Create a separate R2 bucket, an
  email provider account and the backup destination, and register the OAuth
  redirects of the final domain.
- [x] Review the inherited sign-up, team and connection flows for untrusted
  workspaces. The review of 2026-12-29 found no query that returns another
  workspace's records. It led to stricter checks on addresses chosen by users,
  on workspace roles and, only with `PUBLIC_INSTANCE=true`, on who completes a
  channel connection. The Stripe webhooks were
  reviewed the same day. The RevenueCat ones, for mobile stores, were not: do it
  before using them.
- [x] Keep one stored picture for each channel. Connecting it again or choosing
  its page removes the copy it replaces, and erasing the channel from the trash
  removes the last one, so deleting an account leaves none. A file that also
  serves another channel, a post or the media library stays.
- [x] Renewal dates, cancellation, notices by email and the online withdrawal
  function required for consumers since 19 June 2026 (Italian Consumer Code,
  article 54-bis). A renewal is announced 30 days before and the end of a trial 3
  days before. Existing subscribers keep their price on Stripe: raising it needs a
  migration and an email 30 days before, neither of which exists yet.
- [x] Try every purchase, renewal, cancellation and withdrawal with a Stripe test
  account. Done on 2026-12-30 on a disposable installation with a sandbox. Only
  the card fields of the Checkout page were not typed: Stripe hides them from
  automatic tests. The live
  webhook needs `customer.subscription.created`, `customer.subscription.updated`,
  `customer.subscription.deleted`, `invoice.payment_succeeded`,
  `checkout.session.completed` and `checkout.session.async_payment_succeeded`.
  The notices need a working email provider.
- [ ] Check the price of an X article in the X Developer Console. The public price
  list has none, and an article counts like a post.
- [x] Stop requesting `business_management` in Hub and in the inherited Facebook
  and Instagram providers. Decided on 2026-12-30. Pages come from `/me/accounts`,
  or from the Pages named in the consent when that list is empty.
- [x] Leave `business_management` out of App Review. Meta marks it as required in
  both use cases, so it cannot be removed from the app. On 2026-12-31 a login
  without it still found the Page and its Instagram account, managed a hidden
  Page post and read the insights.
- [x] Send App Review with evidence for the permissions actually used. Sent on
  2026-12-31, with an answer expected within about 20 days. Meta warns that a
  submission under review cannot be edited or canceled.
- [ ] After the approval, verify the flows with an authorized external test
  account, including denied access and stale revisions.
  Meta [retired the separate Access Verification step](https://developers.facebook.com/blog/post/2026/10/09/retiring-access-verification-for-tech-provider-apps).

## Open Decisions

The owner approved the plans on 2026-12-29: a free one and four paid ones, in
`libraries/nestjs-libraries/src/database/prisma/subscriptions/pricing.ts`. They
apply only where billing is on (`STRIPE_PUBLISHABLE_KEY`); a private instance has
no plan and no limit. X charges for every call, so posts on X are counted apart:
some are in the paid plans, 100 more cost 5 €, and a post with a link counts as 15.
Public availability and client collaboration roles are not yet decided.
