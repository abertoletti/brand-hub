# Publishing and measurement

Read `brandChannelList`. Match the brand, account and provider by integration ID, then check disabled and refreshNeeded. Read `brandCalendar` in UTC using an inclusive from and exclusive to. Advance offset by 200 for full pages. Check for duplicates by channel, time and content. `brandPostList` returns drafts, recurring or published posts by view. Advance page from 1 while more is true.

## Weekly and monthly views

Only workspace-wide readers can pass `--brand unassigned` to `calendar` or `analytics` (MCP `brandId: null`). This selects only the channels listed without a brand in `brandChannelList`. Per-post metrics and episode links require a brand ID. If an assignment changes, read the channel list again.

Match the calendar's browser time zone. The CLI uses the machine's local time zone for `--month`, which takes one YYYY-MM value and excludes `--from` and `--to`. For another time zone set `TZ` on the invocation or use explicit UTC instants. These two examples cover the same month across the March clock change.

```sh
TZ=Europe/Rome brandhub calendar --brand ID --month 2026-03
brandhub calendar --brand ID --from 2026-02-28T23:00:00Z --to 2026-03-31T22:00:00Z
```

For `brandCalendar` pass the same `brandId`, `from` and `to` instants. For weeks use local Monday midnight through the following Monday midnight. Fetch all pages before counting. For each local day, group variants only when brand, nonempty `batchId`, `publishDate` and `state` all match. Otherwise count each `id` separately. Keep the individual IDs, `integrationId`, `title`, `updatedAt` and episode links. A repeat interval describes the stored record. Do not generate additional occurrences. If access is denied, check the selected brand and `brandStatus`. For invalid dates, correct the range and restart at offset 0.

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

For **Analytics → Social**, omit `postId`. Use `brandhub analytics --brand ID --channel CHANNEL --days 30` for one profile. The Hub offers 7, 30 and 60 days, plus 90 for supported channels. Use the actual returned dates. Order dated points by day, keep zero and skip missing values. Report the latest value for series except TikTok Business daily Views, Profile views, Likes, Comments and Shares. For those, sum only reported days and show coverage. Keep the public video lifetime totals and other single readings separate. Recheck `brandChannelList` for a changed association or expired login. The owner handles reconnection.

Read all profiles with `brandhub analytics --brand ID --days 30`. A row with `refreshNeeded: true` and `metrics: []` needs owner reconnection. Keep results from healthy profiles and mark the report as partial. An explicit `--channel` or MCP profile read returns 409 for a disconnected account. Continue with the remaining authorized profiles. On 403, verify the scope and assignment before retrying.

- X profile rows with `aggregation: "postsInPeriod"` contain one reading of the current counters on posts published during the selected period. Keep a measured zero. Ignore the leading placeholder in older two-point X responses. Never infer growth or a daily trend from that snapshot.
- LinkedIn Page `Engagement` uses `unit: "ratio"` for both profiles and individual posts. It divides organic clicks, likes, comments and shares by impressions. Display 0.045 as 4.5%. Pinterest engagement is a count.
- Facebook Page reports request at most 90 completed UTC days. Requests for longer windows are capped at 90. Use the dates Meta actually supplies when describing coverage.
