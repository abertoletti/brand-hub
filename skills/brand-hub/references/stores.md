# Mobile store analytics

Use the authorized MCP server or CLI for one workspace, brand, app and market at a time. Provider setup and consent belong to the owner. Never request signing keys, service account files, signed links or login sessions in chat.

## Read the same data as Analytics → Store app

1. Call `brandStatus` and `brandList`. Pass the exact `brandId` to `brandStoreApps`. Each configured app has a stable `appId`, optional default market and sources. Use the returned `sourceId` and `version` separately for each source. A source also carries its native Apple ID or Android package. A disconnected brand has no apps.
2. `brandStoreStatus` takes `brandId` and `sourceId`. Read `state`, `lastAttempt`, `lastSuccess`, `timeZone`, `available`, `completeThrough` and `filters`. Only use identifiers returned for this brand.
3. `brandStoreReport` takes `brandId`, `sourceId`, `version`, optional `days` (1–180, default 28), inclusive `endDate` (YYYY-MM-DD), `market`, `group`, `offset` and `limit` (1–100). The UI uses the earlier complete date for a paired overview and the source’s own date for an individual report. For an exact repeat, send the same explicit end date, filters and version. Keep the two native time zones visible.
4. Iterate `nextOffset` with all other arguments unchanged. The metrics include every matching row before pagination. Day rows align the previous date by position. Report the visible count, `totalRows` and unavailable data. Never add the totals across pages or across cuts. For a 409, refresh the app list and restart at offset zero. For 403 or 404 verify scope and the binding with the owner.

```sh
brandhub stores apps --brand ID
brandhub stores status --brand ID --source SOURCE_ID
brandhub stores report --brand ID --source SOURCE_ID --version 5 --days 28 --market IT --end 2026-03-28 --group day --offset 0 --limit 14
brandhub call brandStoreApps @- <<'JSON'
{"brandId":"11111111-2222-4333-a444-555555555555"}
JSON
```

## Interpretation

- Apple reports list impressions, product page views, first-time downloads and redownloads separately. Search may include ads. The native conversion denominator and preorders are unavailable here. Never infer unique devices or a conversion rate from these counts.
- Google Play visitors and acquisitions follow the store listing definition. Users may appear on multiple days or in multiple traffic segments. The reported rate uses aggregate acquisitions divided by aggregate visitors at the selected grain. A zero denominator has no rate. A ratio delta of 0.02 means two percentage points. A click is not an acquisition.
- `day` accepts a market. `market` requires all countries. Apple also supports `source` by market. Play `source`, `term` and `campaign` use a separate traffic export across markets. Campaign keys contain the UTM source and campaign as a JSON pair. Do not join the country and traffic files. Unknown regions use ZZ.
- Compare complete windows only. Read metric definitions, attribution, `coverage`, `measured`, `unsupported` and `state`. Preserve measured zero. A missing row is unknown. Explicitly suppressed cells stay hidden. Pending, partial, empty, delayed, denied and failed imports are distinct. A failed refresh can leave a previous snapshot visible. Check its date before drawing conclusions. For missing exports, access or configuration, alert the owner. Never infer activation, cohorts or user journeys across sources.
- If the evidence supports it, identify the largest contributing segment within one breakdown. Propose a single experiment with a primary metric, threshold and evaluation window. Otherwise state which evidence is missing.

## Sync

Imports run on the server. An authorized workspace-wide writer can request `brandStoreSync` with `brandId`, `sourceId` and the current `version`, including 0 before the first import. Use `brandhub stores sync --brand ID --source SOURCE_ID --version N --confirm`. Inspect the returned state and version. On concurrent work wait and read status again. Growth Analyst receives the three local reads only, even when authorized to edit Web settings.
