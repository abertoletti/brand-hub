# Publishing and measurement

Read `brandChannelList`. Match the brand, account and provider by integration ID, then check disabled and refreshNeeded. Read `brandCalendar` in UTC using an inclusive from and exclusive to. Advance offset by 200 for full pages. Check for duplicates by channel, time and content. `brandPostList` returns drafts, recurring or published posts by view. Advance page from 1 while more is true.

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
