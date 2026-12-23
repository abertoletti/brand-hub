# Web and organic search

Call `brandStatus` and `brandList` first. Use one permitted brand at a time. A Growth Analyst needs read permission on the relevant brands. No Google token, dashboard session, write or publish grant is needed to read the reports.

## Analytics overview

**Panoramica** reads the saved configuration without polling providers. For each authorized brand, use `brandSeoGoalsList` for the Search Console connection and active goals, and `brandAnalyticsStatus` with `{ "brandId": "ID", "localOnly": true }` or `brandhub ga4 status --brand ID --local-only` for the GA4 property, stream ID, environment, state and versions. A connected configuration can still require renewed access. Omit `localOnly` to verify Google access and fetch the time zone, stream metadata and configured key events before reading a live report. Social channel IDs and connection flags come from `brandChannelList` on the full Brand Hub client. The Web-only Growth Analyst adapter intentionally excludes social channels.

**Ricerca e SEO** separates search performance, goals and URL inspection. **Traffico ed eventi** reads GA4 independently. To match a Search Console report, pass its actual current date pair to GA4 for the same brand, preserving GA4's own version and filters. Check both time zones. Compare totals from the API, with changes in session rates expressed in percentage points. **Store app** reads the [dedicated store reports](stores.md) for each configured app. A website event cannot establish an install or retention.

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

## GA4 website traffic and key events

`brandAnalyticsStatus` with `brandId` returns the separate GA4 version, property and environment chosen by the owner, time zone, stream, exact hostname and currently configured key events when connected. A Google administrator authorizes read access from the brand card using a numeric GA4 property ID and an explicit production or test label. A workspace-wide editor may call `brandAnalyticsStreams` with `brandId` to list matching streams after that consent. Use `brandAnalyticsConnect` with `brandId`, `brandVersion`, GA4 `version` and the explicitly chosen string `streamId`, or null for a requested local disconnect. Selection expires in 15 minutes. No provider settings are changed.

`brandAnalyticsReport` takes `brandId`, GA4 `version`, optional `days` (1–180) or both `startDate` and `endDate`, two-letter `countryId`, lowercase `device`, `traffic` (all or googleOrganic) and `group`. The default compares 28 completed calendar days through yesterday in the property time zone with the preceding 28. Recent data may change. Reuse filters with the returned `nextOffset` to read subsequent pages of 100. Reports are fetched again and can change. Google may apply thresholds, sampling or aggregation. Check `coverage` and the cap of 5,000 rows per period. Missing rows are unknown. Totals come from separate queries. Never sum users across rows.

Start with `events` for received event names, counts, users and key events in the selected web stream. Use `landing`, `sources` or `daily` for sessions, engaged sessions, users and all key events. A configured `keyEvent` adds its GA4 session rate as a ratio and estimated sessions with at least one such event, rounded from sessions × rate. Do not equate event counts with sessions, installs or adoption. Align calendar dates and label both time zones before comparing GSC and GA4. Do not attribute conversions to individual search queries.

```sh
brandhub ga4 status --brand ID
brandhub ga4 streams --brand ID
brandhub ga4 connect STREAM_ID --brand ID --brand-version 3 --version 1
brandhub ga4 report --brand ID --country IT --group events
brandhub ga4 report --brand ID --group landing --traffic googleOrganic --key-event open_store --country IT --device mobile
brandhub ga4 disconnect --brand ID --brand-version 3 --version 2 --confirm
```
