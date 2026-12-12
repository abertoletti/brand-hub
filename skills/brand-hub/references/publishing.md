# Publishing and measurement

Read brandChannelList. Match the brand, account and provider by integration ID, then check disabled and refreshNeeded. Read brandCalendar in UTC using an inclusive from and exclusive to. Advance offset by 200 for full pages. Check for duplicates by channel, time and content.

Use integrationSchema to inspect the provider's settings. Review the final copy, attachments, channel and local time including the time zone with the user when any are unclear. Only use brandPublish for the specific channel, content and action authorized. Set confirm to true for that operation only. Send one post object per call. Example for a calendar draft, replacing placeholders and applying required platform settings:

```json
{"brandId":"UUID","confirm":true,"post":{"integrationId":"CHANNEL","isPremium":false,"date":"2027-01-15T10:00:00Z","shortLink":false,"type":"draft","postsAndComments":[{"content":"<p>Approved copy</p>","attachments":[]}],"settings":[]}}
```

For scheduling use schedule with the approved UTC date. For immediate publishing use now with current UTC time. With the CLI, save only the inner post object and run `brandhub posts publish --file post.json --brand ID --confirm`. Check the returned post ID and calendar state. A queued post does not establish public delivery. On partial failure stop and reconcile before continuing.

Use brandAnalytics with brandId, channelId, days and optionally postId. Report platform, time window and source. An empty response indicates unavailable data.
