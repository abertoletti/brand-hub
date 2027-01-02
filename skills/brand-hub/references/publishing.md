# Publishing and measurement

Read `brandChannelList`. Match the brand, account and provider by integration ID, then check disabled and refreshNeeded. Read `brandCalendar` in UTC using an inclusive from and exclusive to. Advance offset by 200 for full pages. Check for duplicates by channel, time and content. `brandCalendar` contains only posts. The dashboard also shows episodes with a [planned date](editorial.md#planned-dates), which `brandPlannedEpisodes` returns. `brandPostList` returns drafts, recurring or published posts by view. Advance page from 1 while more is true.

## Weekly and monthly views

Only workspace-wide readers can pass `--brand unassigned` to `calendar` or `analytics` (MCP `brandId: null`). This selects only the channels listed without a brand in `brandChannelList`. Per-post metrics and episode links require a brand ID. If an assignment changes, read the channel list again.

Match the calendar's browser time zone. The CLI uses the machine's local time zone for `--month`, which takes one YYYY-MM value and excludes `--from` and `--to`. For another time zone set `TZ` on the invocation or use explicit UTC instants. These two examples cover the same month across the March clock change.

```sh
TZ=Europe/Rome brandhub calendar --brand ID --month 2026-03
brandhub calendar --brand ID --from 2026-02-28T23:00:00Z --to 2026-03-31T22:00:00Z
```

For `brandCalendar` pass the same `brandId`, `from` and `to` instants. For weeks use local Monday midnight through the following Monday midnight. Fetch all pages before counting. Calendar and archive previews render editor markup as plain text and abbreviate long captions. Compare the complete original post by ID when reviewing copy. For each local day, group variants only when brand, nonempty `batchId`, `publishDate` and `state` all match. Otherwise count each `id` separately. Keep the individual IDs, `integrationId`, `title`, `updatedAt` and episode links. A repeat interval describes the stored record. Do not generate additional occurrences. If access is denied, check the selected brand and `brandStatus`. For invalid dates, correct the range and restart at offset 0.

For LinkedIn, filter `brandEpisodeGet` with `providers: ["linkedin-page"]` for a company Page or `["linkedin"]` for a person. Tie each edition and review to one exact channel. Verify that `post.integrationId` from preparation is that channel. Text-only and image posts are supported. Use one video alone or a gallery of images. Check the installed schema for settings. Never fall back to another author if the Page is unavailable.

## Prepare an approved edition

1. Read `brandEpisodeGet`. Check idea and edition approvals and get the latest edition version. Confirm there is no existing calendar entry for this occurrence.
2. Call `integrationSchema` with platform (the exact providerIdentifier) and isPremium. If a setting requires an ID, use `brandChannelLookup` with brandId, channelId, methodName and dataSchema (key/value pairs) from the returned tools list.
3. Call `brandPublicationPrepare` with brandId, editionId, editionVersion, date in UTC and type (default draft, schedule or now). This only reads data. Preserve the returned envelope including the outer brand and edition fields. Set required settings on post using the schema. Keep the approved caption, media order, title and format intact.
4. With explicit authorization for the account, content, action and time, send the complete object plus confirm=true to `brandPublish`. Check the returned postId, `brandEpisodeGet` and the calendar. A later repeat gets its own postId. If linked=false or the response is uncertain, reconcile first. Use the link action below to repair an existing post without sending twice.

```sh
brandhub posts prepare --brand BRAND --edition EDITION --version 2 --date 2027-01-15T10:00:00Z --type draft
brandhub posts publish --brand BRAND --file prepared.json --confirm
brandhub posts list --brand BRAND --view drafts
brandhub posts get POST --brand BRAND
```

Use the reviewed output as prepared.json. If using just the inner post object, supply both `--edition EDITION --version 2`. Use stdin (`--file -`) for a remote CLI.

## Edit an existing calendar entry

Read `brandPublicationGet` with brandId and postId. For `brandPublicationUpdate` use the returned revision including updatedAt and set action=save. Change post.type to schedule and set post.date to the approved future UTC time to schedule or reschedule the same ID. Complete provider settings first. Keep the same account, thread length and approved edition. Set intervalInDays to a positive number for an authorized recurrence or null to turn it off. A changed approved edition needs a new review and a new submission. Reconcile any earlier scheduled post first.

For other actions send only brandId, postId, updatedAt and action. Use withdraw to move an unpublished item back to draft or remove to move it to the [trash](lifecycle.md). A published post cannot be withdrawn or removed. Use stopRepeat to end its repetitions. For link also supply editionId and editionVersion. The server checks the saved post against the approved edition. Every action requires explicit authorization and confirm=true. CLI equivalent is `brandhub posts update --brand BRAND --file change.json --confirm`. Re-read after each change. Never blindly retry a failed or timed-out submission.

## Standalone calendar entry

Use integrationSchema to inspect the provider's settings. Review the final copy, attachments, channel and local time including the time zone with the user when any are unclear. Only use brandPublish for the specific channel, content and action authorized. Set confirm to true for that operation only. Send one post object per call. Example for a calendar draft, replacing placeholders and applying required platform settings:

```json
{"brandId":"UUID","confirm":true,"post":{"integrationId":"CHANNEL","isPremium":false,"date":"2027-01-15T10:00:00Z","shortLink":false,"type":"draft","postsAndComments":[{"content":"<p>Approved copy</p>","attachments":[]}],"settings":[]}}
```

For scheduling use schedule with the approved UTC date. For immediate publishing use now with current UTC time. With the CLI, save only the inner post object and run `brandhub posts publish --file post.json --brand ID --confirm`. Check the returned post ID and calendar state. A queued post does not establish public delivery. On partial failure stop and reconcile before continuing.

## Measurement

Use `brandAnalytics` with brandId, channelId, days and optionally a published postId. Read each occurrence separately with `brandhub analytics --brand BRAND --channel CHANNEL --post POST --days 30`. Report platform, time window and source. Empty data means unavailable. Keep publication dates and counts separate from editorial approval.

For **Analytics → Social** check `brandStatus` for `brandAnalytics`, then match `brandChannelList` by brand and channel ID. The Growth Analyst and Social Manager presets have the required channel and social reads. Neither reading needs publish rights. Check `brandhub tools brandAnalytics` for the installed schema. Dashboard and CLI 1.9 support the following reads.

```sh
brandhub analytics --brand ID --channel CHANNEL --days 30 --view overview
brandhub analytics --brand ID --channel CHANNEL --days 30 --view recent
brandhub analytics --brand ID --channel CHANNEL --days 30 --view recent --format Reel --page 2
```

For direct MCP pass `brandId`, `channelId`, integer `days` from 1 to 365 and `view`. Omit `postId` for these views. Optionally pin the version from the channel list with `channelVersion` or `--channel-version N`. The named CLI returns one `report` per selected channel. Without a view the existing raw metrics commands still work. Unassigned channels support overview only, for workspace-wide readers.

- **overview** separates `profile`, `visibility`, `lifetime` and `watch`. Read each native `label`, `value`, `unit`, `aggregation`, `data` and available `coverage`. Report actual dates and `timeZone`. The time of retrieval (`observedAt`) can be later than the last reported day. TikTok Business uses completed UTC days up to 60. YouTube uses completed Pacific days and may lag further. Its subscriber counts can be rounded. Meta dates for daily insights mark interval ends. Instagram totals cover the requested period. Visits and audience counts depend on platform coverage.
- Use `sum` only for additive daily metrics. Keep provider totals (`period`), single observations (`snapshot`), lifetime counts and `latest` values separate. Never add daily reach, durations or percentages. Activity includes older catalog items. TikTok's non-business `recentVideos` covers at most 20 videos. Compare `audience` samples by UTC day. `audienceChange` is null until a matching `audienceBaseline` is available.
- **recent** selects published Brand Folio occurrences in the rolling publication window `from` (exclusive) to `to` (inclusive). Follow `nextPage` from page 1, five posts per page. Use an exact `format` from `formats`. Compare `postId`, `publishedAt`, edition references where present, and `metrics` at `readAt`. Check `metricWindow` for cumulative counters or a provider-specific 30-day request. A channel can receive views on older posts outside this list. Never add these counts to its daily views.
- For equal-age comparisons use the same provider, format and `history[].hours` (24 or 168). Choose a publication window longer than the comparison age. Use only `measured` counters and cite actual `observedAt`. The collector retries every 15 minutes within two hours of each target. `pending` is too early, `due` is inside that window and `missed` cannot be reconstructed. A missing counter or `unavailable` is unknown. A measured zero is valid. Collection starts after rollout and runs for active assigned channels. Samples are retained for up to 365 days.
- Overview metrics include `window` with the dates the value covers and a `definition`. `from: null` means a total since the start. `requested: true` marks dates sent to the provider, without daily confirmation. A sum covers the whole catalogue for the reported days. A post counter covers that post since it went out. Never present one as the other.
- On a stale 409 read `brandChannelList` again, verify the assignment and retry with the new version. For a reconnection ask the owner. For 403 recheck grants and brand membership. A timed-out post may still have usable history. Retry the affected page later.

### Compare the posts of one episode

`brandEpisodeResults` returns the same table as **Episodio → Pubblicazioni**, in one `window` at a time. It needs the social read grant. Take `episodeId` from `brandEpisodeGet` or from the recent view.

```sh
brandhub episodes results EPISODE --brand ID --window 24h
brandhub episodes results EPISODE --brand ID --window now --providers instagram,youtube --page 2
```

- `24h` (default) and `7d` return only samples saved at that age and make no provider request. Use them to compare formats. `now` reads the current counters of up to 10 posts per page, whose ages differ. Follow `nextPage`.
- Each row gives account, `provider`, `format`, `publishedAt`, `observedAt`, post `version`, edition and channel revisions, and `occurrence` out of `occurrences` for that account and format. `republication` means the same edition went out before.
- `views` and `likes` hold only those exact measures. They are null when the provider supplies Impressions, Reach, Plays or Reactions instead. Read those in `metrics` under their own names and never relabel them. Zero is a measured zero.
- `state` is `measured`, `pending` (too early), `due`, `missed` (cannot be rebuilt), `unavailable` (no data), `failed` (try again later), `reconnect` or `onRequest`. The last one marks a provider that charges per request, such as X. It is never read automatically. With owner authorization read that post through `brandAnalytics` with `postId`.
- `comparable` gives the median and `count` for at least two posts with the same provider, format and age. Never add views across networks or publications.
- `unpublished` lists scheduled, draft, failed and never published outputs when the key can also read the editorial plan. Pass `episodeVersion` (`--version`) to require a revision. On 409 read the episode again.

Read all profiles with `brandhub analytics --brand ID --days 30`. A row with `refreshNeeded: true` and `metrics: []` needs owner reconnection. Keep results from healthy profiles and mark the report as partial. An explicit `--channel` or MCP profile read returns 409 for a disconnected account. Continue with the remaining authorized profiles. On 403, verify the scope and assignment before retrying.

- X profile rows with `aggregation: "postsInPeriod"` contain one reading of the current counters on posts published during the selected period. Keep a measured zero. Ignore the leading placeholder in older two-point X responses. Never infer growth or a daily trend from that snapshot.
- Compare `linkedin-page` and `linkedin` separately. Use the channel version with `brandAnalytics`, check `overview` for current followers and `recent` for post totals since publication. Compare the same provider and age with `brandEpisodeResults`. Use the 24h and 7d samples when present. A missing counter or sample stays unknown. Page daily dates are UTC. Do not sum unique impressions, engagement rates or the audiences of the two authors. Keep organic and paid follower gains separate. Member post reactions are distinct from likes. LinkedIn clicks and GA4 visits measured via UTM are different measures.
- LinkedIn reports may include `unavailable` entries with `label` and `code`. Keep other measured rows, including zero. For `not_configured` check optional member analytics, for `permission_required` check provider grants and roles, and for `reconnect_required` request owner consent. Retry `rate_limited` later and recheck `provider_error` before reporting. Missing analytics alone does not determine publishing access.
- LinkedIn Page `Engagement` uses `unit: "ratio"` for channel and post metrics. It divides organic clicks, likes, comments and shares by impressions. Display 0.045 as 4.5%. Pinterest engagement is a count.
- Facebook Page reports request at most 90 completed UTC days. Requests for longer windows are capped at 90. Use the dates Meta actually supplies when describing coverage.
