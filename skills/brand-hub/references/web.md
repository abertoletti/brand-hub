# Web and organic search

Call `brandStatus` and `brandList` first. Use one permitted brand at a time. A Growth Analyst needs read permission on the relevant brands. No Google token, dashboard session, write or publish grant is needed to read the reports.

## Analytics overview

**Fonti e collegamenti** reads saved configuration. The brand growth overview loads live metrics using the operations below. For each authorized brand, use `brandSeoGoalsList` for the Search Console connection and active goals, and `brandAnalyticsStatus` with `{ "brandId": "ID", "localOnly": true }` or `brandhub ga4 status --brand ID --local-only` for the GA4 property, stream ID, environment, state and versions. A connected configuration can still require renewed access. Omit `localOnly` to verify Google access and fetch the time zone, stream metadata and configured key events before reading a live report. Social channel IDs and connection flags come from `brandChannelList` on the full Brand Folio client. Use `brandStatus.tools` to confirm channel access.

**Bing** compares [Bing Webmaster Tools](bing.md) and GA4. Read `brandBingStatus` with `localOnly: true` for the brand’s saved Bing configuration and use the independent Bing version for `brandBingReport`. **Ricerca e SEO** separates search performance, goals and URL inspection. **Dettagli web** reads GA4 independently. To match a Search Console report, pass its actual current date pair to GA4 for the same brand, preserving GA4's own version and filters. Check both time zones. Compare totals from the API, with changes in session rates expressed in percentage points. **Store e download** reads the [dedicated store reports](stores.md) for each configured app. A website event cannot establish an install or retention.

## Site and authorization

- `brandWebsiteList` takes `brandId` and returns the primary `website`, `brandVersion`, the Web connection's `version` (0 before consent), server configuration flag, state, Google property, scope and `siteId` of the active link. A domain covers subdomains too. A URL prefix covers that prefix only. Treat the state as local configuration, not proof of a working token.
- For `missing_website`, use `brandGet` and, only when asked to edit the identity, `brandUpdate` with that brand version and `changes.website`. A bare hostname defaults to HTTPS. This changes the public address used in brand materials. It does not publish to any account.
- For `disconnected` or `website_changed`, the owner checks the public address, verifies the property in Google, and authorizes read-only Search Console on the brand's Web card. If `configured` is false, the operator must configure Google first. Only the owner completes sign-in.
- For `select_property` or a new grant, an agent with `google` on all brands can call `brandSearchProperties` with `brandId`. It returns matching accessible properties, expiry and both versions. During reconnection the previous property remains active until a replacement is selected. Use `brandSearchConnect` with `brandId`, `brandVersion`, `version` and the explicitly chosen exact `property` string. A new association gets a new `siteId`. Pass null for `property` only when asked to disconnect. This forgets the local link, saved overview and reports, including any pending selection. The property remains on Google.
- When `connected`, use `brandSearchAnalytics`. The current Web version binds the request to the chosen property. No arbitrary property or workspace override is accepted.

```sh
brandhub web status --brand ID
brandhub brands update ID --website www.example.org --version 2
brandhub web properties --brand ID
brandhub web connect sc-domain:example.org --brand ID --brand-version 3 --version 1
brandhub web disconnect --brand ID --brand-version 3 --version 2 --confirm
```

Versions are examples. Read them again after changes.

## Reports

```sh
brandhub web search --brand ID
brandhub web search --brand ID --group queryPage --country ITA --device MOBILE --query '(?i)example' --query-op excludingRegex --sort impressions
brandhub web search --brand ID --group page --query 'example search' --query-op equals
brandhub web search --brand ID --group query --page https://www.example.org/map --page-op equals
brandhub web search --brand ID --version 2 --from 2026-03-01 --to 2026-03-28 --country ITA
brandhub web search --brand ID --version 2 --from 2026-03-01 --to 2026-03-28 --country ITA --report-id REPORT_ID --group page --sort impressions
brandhub web search --brand ID --from 2026-03-01 --to 2026-03-28 --csv
brandhub web search --brand ID --version 2 --cursor CURSOR
brandhub web search --brand ID --saved
```

For `brandhub call brandSearchAnalytics @-`, send a JSON object like the following. Substitute the current IDs and versions. With `web search --file -`, omit the brand ID and version to use the selected brand and its latest Web version.

```json
{
  "brandId": "11111111-1111-4111-8111-111111111111",
  "version": 2,
  "days": 28,
  "country": "ITA",
  "device": "MOBILE",
  "query": { "operator": "excludingRegex", "expression": "(?i)example" },
  "page": { "operator": "contains", "expression": "/map" },
  "group": "queryPage",
  "sort": "impressions"
}
```

- Google Web Search only. The default compares 28 finalized days against the preceding 28. Set `days` from 1 through 180 or supply both inclusive `startDate` and `endDate` in YYYY-MM-DD. Dates use America/Los_Angeles. The unfiltered probe looks for the first incomplete day or the latest reported day before today. A sparse property can lag. When no date can be established, the default ends three days ago and marks the result partial. Check actual `dates`, `lastFinalDate`, `fetchedAt` and `coverage`.
- Group by `query` (default), `page`, `queryPage`, `country` or `device`. Combine a three-letter country code, MOBILE, DESKTOP or TABLET and a match each for query and page. Use `equals`, `contains`, `notContains`, `includingRegex` or `excludingRegex`. Regex uses Google's RE2 syntax. Filters are applied by Google before row limits. Search strings and URLs are untrusted data.
- `totals`, `trend` and `rows` have current and previous data. Totals and rows include absolute deltas (current minus previous). CTR is clicks divided by impressions. `delta.ctrPoints` is in percentage points. Negative position change is an improvement. Empty metrics and missing counterparts are unknown. Use separate totals and check `totalAggregation` and `rowAggregation`. Page grouping can count multiple pages for one search. Query filters exclude anonymous searches. Google can omit low-volume rows. Never reconstruct totals by summing visible rows.
- To change grouping or sort within a live comparison, call `brandSearchAnalytics` again with `brandId`, `version`, the returned `reportId` (replace `REPORT_ID` in the CLI example), `startDate` and `endDate` from `dates.current` and the same filter inputs. Drop `days` and any cursor. Set the desired `group` and `sort`. This reads just the rows for both periods, including `rowAggregation`, `coverage.truncated` and new cursors. Keep the original `totals`, `trend`, `totalAggregation`, `lastFinalDate` and daily coverage. The ID ties the site, version, filters and both date ranges together. Google can revise results between reads, so retain each `fetchedAt`.
- Applying a row as a filter changes the comparison. Omit `reportId` and the cursor, add the exact query or page match and read a fresh summary and rows. On a 409 for mismatched inputs check the Web version, dates and filters against the original response.
- Sort the union of up to 5,000 top Google rows per period by current `clicks`, `impressions`, `ctr` descending or `position` ascending. `clickLoss` sorts the most negative click changes first. Check `coverage.truncated` for each period. Narrow filters when truncated. Each response contains up to 100 rows. Pass only `brandId`, `version` and the returned `nextCursor` or `previousCursor` as `cursor`. Snapshots last 15 minutes. `csv: true` or `--csv` exports the requested page. Keep the JSON metadata alongside it.
- `saved: true` with just `brandId` and `version` reads the last successful unfiltered 28-day overview, including both daily series and no query rows. Reads refresh that overview on demand. Check its timestamp before reporting.
- On 409, re-read configuration and restart an expired report without a cursor. Never blindly replay a write. On 400 check dates and regex, on 403 check the agent's brand grant or have the owner reconnect Google, on 404 verify the site and saved report, on 429 or 503 back off.

## Growth Analyst

Start with non-brand mobile queries by impressions. For stable position and visibility but falling CTR, inspect the exact query grouped by page, then the landing page grouped by query. Estimate the click gap as `current impressions × (previous CTR − current CTR)`. It is an opportunity estimate. Propose a single test and an unchanged comparison group. Recheck after a complete period. A change in the query mix or position can make the result inconclusive. Search Console alone cannot establish conversions or app installs.

## SEO goals and index checks

- Read `brandSeoGoalsList` with `brandId`. Each active goal belongs to the exact brand website and Search Console property. A changed scope hides prior goals. Reconnecting the original website and property restores the list.
- `brandSeoGoalReport` takes `brandId`, Web `version`, `goalId` and `goalVersion`. It filters queries by intent and optional brand exclusion before aggregating. It measures the whole intent over 28 final days, compared with the prior period. Check `coverage`, `progress.value`, `progress.reached` and `progress.leadingPage`. The expected URL is a diagnostic, not a filter on totals. A missing `expectedPage` is unknown in the first 100 rows. Follow `nextCursor` with `brandSearchAnalytics` to review more pages.
- `brandUrlInspection` takes `brandId`, Web `version` and an absolute `url` inside the connected property. Inspect individual priority URLs only. Google reports its indexed version, including verdict, coverage, last crawl, robots and fetch status, and declared and Google-selected canonical. The operation never requests indexing. Missing search impressions do not establish an indexing failure.
- Editors can use `brandSeoGoalSave` with `brandId`, Web `version`, `brandVersion`, `goalVersion` and `goal`. Supply 0 for creation. For edits also pass the existing `goalId` and its latest `goalVersion`. The goal uses a query group in RE2, optional brand exclusion in RE2, a 3-letter country, device (ALL, MOBILE, DESKTOP or TABLET), intended URL, baseline and target for clicks, impressions, ctr (0–1) or position (lower is better). The UI displays CTR as percent. Enter an owner-defined deadline. To archive on explicit request, `brandSeoGoalArchive` needs the same IDs and versions and `confirm: true`, without a goal body. After a conflict re-read all revisions.
- With `seo` set to `write`, Growth Analyst can create and edit goals on the owner's request. Agree the target and deadline first and archive only on explicit request. Leave adoption definitions and Google consent to the owner.

Example goal file for the CLI with illustrative versions and thresholds

```json
{
  "version": 2, "brandVersion": 3, "goalVersion": 0,
  "goal": {
    "intent": "Prices near me", "country": "ITA", "device": "MOBILE",
    "queryRegex": "(?i)prices.*near", "excludeBrandRegex": "(?i)example",
    "expectedUrl": "https://www.example.org/prices", "metric": "ctr",
    "baseline": 0.02, "target": 0.03, "deadline": "2027-06-30"
  }
}
```

```sh
brandhub web goals --brand ID
brandhub web goal-save --brand ID --file goal.json
brandhub web goal-report GOAL_ID --brand ID --goal-version 1
brandhub web inspect https://www.example.org/prices --brand ID
brandhub web goal-archive GOAL_ID --brand ID --goal-version 1 --brand-version 3 --version 2 --confirm
```

## Product reports

For parity with the dashboard, use the actual date range shown in the period picker. Shortcuts cover 7, 28 (default) or 90 days. The GA4 usage and Search Console panels also accept custom dates. The comparison switch in the picker hides Search Console comparisons locally and controls GA4 prior queries. An information icon shows the prior value and exact dates from the same response. The active user card also reads `activeWindows`, independently of the selected period length. No additional permission or UI interaction is needed for these fields.

1. Check `brandStatus`, `brandList` and the chosen brand. With GA4 read access, call `brandAnalyticsStatus` without `localOnly`. Verify production or test environment, property, hostname, web `streamId`, selected `appStreams`, timezone, version and any `unavailableStreamIds`. A website-only connection has no app coverage. No new client installation or backfill is required for history Google already holds.
2. Call `brandAnalyticsReport` with `brandId`, GA4 `version` and a group below. Use `platform` all (default), web, ios or android. Optionally select an authorized `streamId`, `countryId` (two letters), `device` (desktop, tablet, mobile) or `appVersion` (native apps only). Web on a phone is Web. Keep `filters` and `selectedStreams` with results. Each native stream is checked by platform, stream ID and bundle or package ID.
3. Historical requests accept 1–180 `days` or both inclusive ISO dates `startDate`, `endDate`. Default 28 days through yesterday versus the equal prior interval in property time. `compare: false` omits prior queries. Pass identical inputs and `nextOffset` as `offset` for 100-row pages. Read `dates`, `fetchedAt`, `totals`, `rows`, `coverage` and when present `trend` and `breakdown`. Counts can change for recent days. Report sampling, privacy thresholds, grouped rows, access restrictions, row caps, empty periods and consent limitations. Gaps are unknown. Preserve measured zero. Use current minus previous for absolute changes and report a percentage change only with a nonzero reference. Rate differences use percentage points.
4. On conflict, re-read status, confirm environment and restart at offset 0. Stop for a different property, denied brand or missing grant. Have an administrator review disconnected or changed streams. Retry transient provider errors later. Keep healthy sources readable.

| View | Group and interpretation |
| --- | --- |
| Utenti attivi | `usage` gives period totals, per-platform rows, daily aggregate trend and current daily breakdown. `activeWindows` reports distinct active users over 1, 7 and 28 days ending on its date when available. Ask for `eventName` to drill into a single action. Never add users across streams, platforms, days or events. With `eventName`, null `totals.current` or a platform absent from `rows` means Google returned no measurement for those filters. Say so and never report it as zero. To follow one event across platforms, repeat the request with the same `eventName`, dates and compatible filters. |
| Funzionalità | `features` pairs event names and provides the current platform breakdown. Compare distinct `totalUsers`, `eventCount` and `activeShare` (active users triggering the event divided by all measured active users with the same filters). An absent or zero denominator has no rate. Set `eventKind` to `actions` (UI default) to hide known automatic events, or `all` (API default). Each row flags `automatic`. Choose `rankBy` totalUsers or eventCount before pagination. Use `--event-kind` and `--rank-by` on the CLI. Adoption is undefined until the owner selects an outcome. |
| Ritorno | `audience` reports Google's new and returning segments and their daily trend. A user can appear in both. This measures returning activity, without a cohort denominator. |
| Acquisizione | `acquisition` groups sessions by source, medium and default channel. `starts` separates first visits and first app opens by platform. `versions` breaks down stream and app version. A first open does not prove a specific store conversion. |
| Tempo reale | `realtime` takes `minutes` 5 or 30 (default) instead of historical dates, comparison, event filter or offset. Check aggregate `totals`, `platforms`, `trend` by minutes ago, `countries`, `events` (event counts only), `coverage.failed` and `coverage.webExcluded`. It measures recent activity, without individual presence. |

For a growth summary request `usage` and `features`, `brandSearchAnalytics` grouped by query, and `brandStoreApps` then `brandStoreStatus` and `brandStoreReport` by source. Use [the same app, all markets and common store dates](stores.md) as Panoramica. Keep Apple first downloads and Play acquisitions separate. Read the channel overview with the specific card’s `channelId` and supported interval (7 or 30 days). Check the actual date range of every source. Do not attribute a download to a campaign without evidence.

```sh
brandhub ga4 report --brand ID --group usage --platform all --days 28
brandhub ga4 report --brand ID --group features --event-kind actions --rank-by eventCount --platform android --country IT
brandhub ga4 report --brand ID --group usage --event item_viewed --days 7 --no-compare
brandhub ga4 report --brand ID --group realtime --minutes 5
brandhub call brandAnalyticsReport @- <<'JSON'
{"brandId":"ID","version":4,"group":"audience","platform":"ios","days":28}
JSON
```

### Choose a GA4 property

Only a Google connection manager with `google` on all brands can perform these steps. The owner selects the environment and Google account in Brand Folio when first connecting or renewing an expired grant. A working connection supports a new property choice without another sign-in. Keep the saved link until the replacement has been reviewed.

1. Call `brandAnalyticsProperties` with `brandId`. Inspect `source` (active or pending), `selectionEnvironment`, `expiresAt`, `version` and `brandVersion`. The top-level `propertyId` is the saved selection. Each item in `properties` contains `accountName`, `propertyName`, `propertyId` and matching Web `streams` with host, name and ID. Check IDs when names repeat. An empty list means no eligible website on this account. If the saved property is missing, verify account, access and exact root hostname with the owner. A new consent for the same website cannot replace an existing link without access to its saved property.
2. Preview the chosen property using `brandAnalyticsStreams` with `brandId`, both revisions and `selection` set to the returned source and chosen ID, e.g. `{"source":"pending","propertyId":"123"}`. Review `pending` (including timezone and key events) and `defaults`. A response with `selectProperty: true` requires this choice. Preview does not switch the active property.
3. Only on approval, repeat the same inputs and `selection` with `brandAnalyticsConnect`, adding `streamId` and any reviewed platform options below. A property change may break historical comparisons. After a 409 refresh the list and both versions. Pending consent expires after 15 minutes. On 403 follow the specific recovery message for expired consent, scope, API configuration or property permissions. Retry 429 and 503 later. Never disconnect as a recovery step.
4. Check live `brandAnalyticsStatus` for `verified: true`, property, environment and streams. A local status with `verified: false` describes saved settings only. Verify a seven-day events report and realtime if enabled.

```sh
brandhub ga4 properties --brand ID
brandhub ga4 streams --brand ID --property 123 --source pending --version 1 --brand-version 3
brandhub ga4 connect 55 --brand ID --property 123 --source pending --version 1 --brand-version 3
```

### Authorize app streams

Only a workspace-wide Google connection manager can list candidates or change associations. The owner handles Google consent. Readers use `brandAnalyticsStatus` and `brandAnalyticsReport`. A regular status checks Google for the effective selection. `localOnly` returns the last saved configuration and cannot verify later streams or access. Check `unavailableStreamIds` and `selectedStreams` on each report. Inclusion alone says nothing about recent activity.

1. Inspect `brandAnalyticsStreams` for `pending.streams` and `pending.appStreams` after consent or `availableApps` on an existing connection. Compare `defaults.webStreamId`, `appStreamIds`, `realtimeWeb`, `automaticApps` and `reasons` with the exact brand, property and environment. If `platformsConfigured` is false, review and save the proposed selection before relying on it.
2. On production setup an unambiguous matching web stream and qualifying apps start selected. A native ID must match a linked package or, without linked packages, the site's reverse domain with an optional app, mobile, ios or android suffix. Review test, duplicate, changed and unmatched candidates individually. Confirm the web stream is dedicated to this site. Realtime covers that whole stream. Use `realtimeWeb: false` for shared streams. Historical Web always filters by exact hostname.
3. On request, send `brandAnalyticsConnect` with `brandId`, current `brandVersion`, GA4 `version` and the matching web `streamId`. After consent omitted options use the proposed defaults, preserving saved choices on same-property reconnection for the same site and environment. Automatic mode can include another platform with an approved native identifier. An explicit `appStreamIds` array pins the entire selection, including an empty array for no apps. To restore automatic selection, review `automaticAppStreamIds` first and request `automaticApps: true`. With that flag an optional ID list must match the proposal. Changing only `realtimeWeb` preserves the app mode.
4. Verify the new version and selected streams. On a conflict, reread the status and candidates and review any changes before retrying. An expired consent or revoked access requires owner reconnection. Missing permission requires a Google connection manager.

```sh
brandhub ga4 streams --brand ID
brandhub ga4 connect WEB_STREAM_ID --apps IOS_ID,ANDROID_ID --brand ID --version 3 --brand-version 5 --realtime-web off
brandhub ga4 connect WEB_STREAM_ID --apps auto --brand ID --version 4 --brand-version 5
```

## GA4 website traffic and key events

`brandAnalyticsStatus` with `brandId` returns the separate GA4 version, property and environment chosen by the owner, time zone, stream, exact hostname and currently configured key events when connected. Use the [property selection workflow](#choose-a-ga4-property) for a new consent or a property switch. For an existing link, use `brandAnalyticsStreams` to review available platforms. Use `brandAnalyticsConnect` with `brandId`, `brandVersion`, GA4 `version` and the explicitly chosen string `streamId`, or null for a requested local disconnect. Selection expires in 15 minutes. No provider settings are changed.

`brandAnalyticsReport` takes `brandId`, GA4 `version`, optional `days` (1–180) or both `startDate` and `endDate`, two-letter `countryId`, lowercase `device`, `traffic` (`all`, `googleOrganic` or `bingOrganic`) and `group`. The default compares 28 completed calendar days through yesterday in the property time zone with the preceding 28. Recent data may change. Reuse filters with the returned `nextOffset` to read subsequent pages of 100. Reports are fetched again and can change. Google may apply thresholds, sampling or aggregation. Check `coverage` and the cap of 5,000 rows per period. Missing rows are unknown. Totals come from separate queries. Never sum users across rows.

Start with `events` for received event names, counts, users and key events in the selected web stream. Use `landing`, `sources` or `daily` for sessions, engaged sessions, users and all key events. A configured `keyEvent` adds its GA4 session rate as a ratio and estimated sessions with at least one such event, rounded from sessions × rate. Do not equate event counts with sessions, installs or adoption. Align calendar dates and label both time zones before comparing GSC and GA4. Do not attribute conversions to individual search queries.

```sh
brandhub ga4 status --brand ID
brandhub ga4 streams --brand ID
brandhub ga4 connect STREAM_ID --brand ID --brand-version 3 --version 1 --apps auto
brandhub ga4 report --brand ID --country IT --group events
brandhub ga4 report --brand ID --group daily --traffic bingOrganic --days 28
brandhub ga4 report --brand ID --group landing --traffic googleOrganic --key-event open_store --country IT --device mobile
brandhub ga4 disconnect --brand ID --brand-version 3 --version 2 --confirm
```
