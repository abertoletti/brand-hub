# Mobile store analytics

Use the authorized MCP server or CLI for one workspace, brand, app and market at a time. Provider setup and consent belong to the owner. Never request signing keys, service account files, signed links or login sessions in chat.

## Read the same data as Analytics → Crescita → Store e download

1. Call `brandStatus` and `brandList`. Pass the exact `brandId` to `brandStoreApps`. Each configured app has a stable `appId`, optional configured market, which does not filter anything by itself, and sources. Use the returned `sourceId` and `version` separately for each source. A source also carries its native Apple ID or Android package. A disconnected brand has no apps.
2. `brandStoreStatus` takes `brandId` and `sourceId`. Read `state`, `lastAttempt`, `lastSuccess`, `timeZone`, `available`, `completeThrough` and `filters`. Only use identifiers returned for this brand.
3. `brandStoreReport` takes `brandId`, `sourceId`, `version`, optional `days` (1–180, default 28), inclusive `endDate` (YYYY-MM-DD), `market`, `group`, `offset` and `limit` (1–100). The UI uses the earlier complete date for a paired overview and the source’s own date for an individual report. For an exact repeat, send the same explicit end date, filters and version. Keep the two native time zones visible.
4. Iterate `nextOffset` with all other arguments unchanged. The metrics include every matching row before pagination. Day rows align the previous date by position. Report the visible count, `totalRows` and unavailable data. Never add the totals across pages or across cuts. For a 409, refresh the app list and restart at offset zero. For 403 or 404 verify scope and the binding with the owner.

To reproduce a **Crescita → Panoramica** card, use its app and all markets. Omit `market`, set `group` to `day` and use the earliest available `completeThrough` among that app’s sources as `endDate`. Following a card keeps that app and period. **Store e download** always starts with all markets, also when the project has a configured market. A synchronized source can have no observations for a chosen market. Read each metric’s state and measured days. Preserve nulls and measured zeros separately.

```sh
brandhub stores apps --brand ID
brandhub stores status --brand ID --source SOURCE_ID
brandhub stores report --brand ID --source SOURCE_ID --version 5 --days 28 --end 2026-03-28 --group day
brandhub stores report --brand ID --source SOURCE_ID --version 5 --days 28 --market IT --end 2026-03-28 --group day --offset 0 --limit 14
brandhub call brandStoreApps @- <<'JSON'
{"brandId":"11111111-2222-4333-a444-555555555555"}
JSON
```

## Interpretation

- Apple reports list impressions, product page views, first-time downloads and redownloads separately. Search may include ads. The native conversion denominator and preorders are unavailable here. Never infer unique devices or a conversion rate from these counts.
- Google Play visitors and acquisitions follow the store listing definition. Users may appear on multiple days or in multiple traffic segments. The reported rate uses aggregate acquisitions divided by aggregate visitors at the selected grain. A zero denominator has no rate. A ratio delta of 0.02 means two percentage points. A click is not an acquisition.
- `day` accepts a market. `market` requires all countries. Apple also supports `source` by market. Play `source`, `term` and `campaign` use a separate traffic export across markets. Campaign keys contain the UTM source and campaign as a JSON pair. Do not join the country and traffic files. Unknown regions use ZZ.
- Compare complete windows only. Read metric definitions, attribution, `coverage`, `measured`, `unsupported` and `state`. Preserve measured zero. A missing row is unknown. A provisional period can contain rows on every day but still have no valid comparison. Explicitly suppressed cells stay hidden. Pending, partial, empty, delayed, denied and failed imports are distinct. A failed refresh can leave a previous snapshot visible. Check its date before drawing conclusions. For missing exports, access or configuration, alert the owner. Never infer activation, cohorts or user journeys across sources.
- If the evidence supports it, identify the largest contributing segment within one breakdown. Propose a single experiment with a primary metric, threshold and evaluation window. Otherwise state which evidence is missing.

## Project assignments

The owner provisions one shared reporting credential per Apple team and Play developer account on the server. An administrator uses **Gestisci progetti** under a brand, or grants `storeProjects` with both providers on all brands. Growth Analyst cannot list or change assignments. Never use a publishing key for reports.

1. Read `brandStoreProjects` with the active `brandId`. Check the workspace's `configured.apple` and `configured.play` flags, existing native IDs, project IDs, assignment and version. These flags describe local configuration only. Inspect source status for provider access.
2. With the owner's selected app, call `brandStoreAssign` with `brandId`, `action`, `version` and `confirm: true`. For `create` use version 0, omit `appId` and supply `project`. Give the app a name and at least one of `appleId` or `playId`. The two-letter market and Apple report request IDs are optional. Keep all keys on the host. Store the returned stable `appId` and version.
3. Use `edit` with `appId`, the latest project version and the complete replacement `project` for the same brand. For `unlink` and `link` omit `project`. First unlink under the current brand, then link under the chosen brand with the returned version. An unlinked project stops importing. Relinking to the same brand restores its own snapshots. Another brand only sees its own imports. An assigned project blocks brand archival until unlinked. The same native ID cannot appear in two projects.
4. On 409, reread the workspace catalog and resolve the conflict before retrying. On 403, check the project permission and brand scope. After success reread `brandStoreApps` for the new source IDs and report versions, which are independent of project versions.

```sh
brandhub stores projects --brand ID
brandhub stores assign --brand ID --file - --confirm <<'JSON'
{"action":"create","version":0,"project":{"name":"Example","market":"IT","appleId":"123456789","appleRequests":["example-ongoing"],"playId":"org.example.app"}}
JSON
```

## Sync

Imports run on the server. An agent with `storeSync` on all brands and permission for the provider can request `brandStoreSync` with `brandId`, `sourceId` and the current `version`, including 0 before the first import. Use `brandhub stores sync --brand ID --source SOURCE_ID --version N --confirm`. Inspect the returned state and version. On concurrent work wait and read status again. The Growth Analyst preset receives the three local reads only. A single-provider key sees only its permitted sources.
