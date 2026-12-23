# Store analytics on the Mac mini

The two importers are independent. Use one reporting key per Apple team and one reader per Google Play developer account. Bind these accounts exclusively to one workspace. Omit an unconfigured provider. Never share credentials with a release runner. With no configuration, the Hub shows the setup instructions and makes no provider requests. Inspect the active account and app under the owner's control. Keep credentials and real configuration outside this checkout.

## Apple

1. In [App Store Connect](https://developer.apple.com/help/app-store-connect/get-started/app-store-connect-api), check Users and Access → Integrations → App Store Connect API. The Account Holder requests API access if needed. Record the numeric Apple ID from the app's information. Use team keys. A team key can access multiple apps.
2. On the owner's computer, use an authorized Admin key to check existing requests. Keep the key in an owner-only file and run the helper with Node 22.12 or later from this checkout.

```sh
node deploy/mac-mini/apple-reports.mjs --issuer ISSUER_ID --kid ADMIN_KEY_ID --key /private/path/admin.p8 --app 123456789
```

   The default is list only. Append `--enable` once if there is no active `ONGOING` request. Use `--snapshot` separately for an optional historical request. Save the returned active request IDs. The helper skips active requests of the same type. Check Apple before retrying stopped requests. Do not mount the Admin key. Revoke a temporary setup key after setup if it is no longer needed.
3. For the server, create one dedicated `Sales and Reports` key. Record its own Key ID and the team Issuer ID. Transfer its .p8 file privately. The server only lists and downloads reports and uses the configured request IDs directly. Without IDs it tries to list active requests for that app. [Apple explains roles and delivery](https://developer.apple.com/help/app-store-connect-analytics/overview/analytics-reports-api/). Allow 24–48 hours for the first recurring report.
4. Daily [discovery](https://developer.apple.com/documentation/analytics-reports/app-store-discovery-and-engagement) and [downloads](https://developer.apple.com/documentation/analytics-reports/app-download) have different completeness windows. Use three and two days respectively. Keep the complete set of segments together. Newer processing dates supersede earlier records for each affected event date. [Instances expire after 35 days](https://developer.apple.com/documentation/analytics-reports).

## Google Play

1. Confirm the Android application ID on its Play listing. In Play Console open Manage account → Play apps reports (also called Download reports) and copy the Cloud Storage URI for Statistics. Use only its bucket name, without `gs://` or the path.
2. Create a dedicated service account in Google Cloud, enable the Cloud Storage API if needed, and invite its email in Play Console → Users and permissions. Grant the global view of app information required for bulk reports. Do not grant publication, financial or administrator access. Use an owner-managed JSON key only if the organization permits it.
3. [Google documents these exports and permissions](https://support.google.com/googleplay/android-developer/answer/6135870?hl=en). The server uses the Cloud Storage read-only scope and requests the exact monthly `stats/store_performance` objects for the package, split by country and traffic source. Check the reporting timezone against Play Console. The default is `America/Los_Angeles`. The 7-day cutoff is conservative. If your export includes other metrics or different headers, check the file before enabling a new mapping. [Clicks and acquisitions measure different outcomes](https://support.google.com/googleplay/android-developer/answer/9859173?hl=en).

## Private configuration and rollout

Use `brandhub status` for the workspace ID. Prepare `~/Services/brand-hub/store-credentials` with directory mode 700 and individual files mode 600 on the Mac mini. Place the dedicated reader credentials and `stores.json` there. Never send these files to the browser or an agent. The sample below uses fictitious values.

```json
[
  {
    "workspace": "example-workspace",
    "apple": {
      "issuerId": "11111111-2222-4333-a444-555555555556",
      "keyId": "EXAMPLE123",
      "key": "apple-reader.p8"
    },
    "play": {
      "bucket": "pubsite_prod_rev_01234567890123456789",
      "key": "play-reader.json",
      "timeZone": "America/Los_Angeles"
    }
  }
]
```

Add one entry per workspace. Keep keys, account IDs and buckets on the host. A workspace can use one team and one Play account. Each new app on those accounts reuses the same credentials. A different Apple team or Play account needs its own authorization.

In **Analytics → Store app → Gestisci progetti**, an administrator enters a project name, an optional default market, the numeric Apple ID with any report request IDs and/or the Android package. Each Apple app has its own report request even when its reader is shared. Each native ID is unique within the workspace. To move a project, detach it from its current brand before linking it elsewhere. Only linked projects are imported. A newly linked brand starts with its own snapshot. No host configuration change is needed when registering a new project.

Use exact filenames within the private directory. Stage changes locally and replace the manifest atomically. Removing a binding hides the snapshot immediately. A stored snapshot is derived brand data and is removed on brand purge. The mounted reader keys are managed separately by the owner.

During an authorized rollout, include the read-only directory mount from `deploy/railway/compose.mac-mini.yaml` in the existing overlay. Preserve the uploads volume, provider settings, service names and private environment. Back up the overlay before making the change. The container defaults to `/run/brand-hub-stores/stores.json`. For a custom deployment set `BRAND_HUB_STORES_FILE` to the mounted absolute path.

The backend checks bindings after startup and hourly. Successful imports run daily, with retry checks after six hours for incomplete or failed sources. Imported aggregates are retained for up to 400 event days on successful refresh. Each sync uses an optimistic version. Check the returned state even on HTTP success. A denied or failed sync preserves the last usable snapshot.

Run `brandhub stores apps --brand ID`, then `brandhub stores status --brand ID --source SOURCE_ID`. Compare both reports to native exports for a closed period. Use [the skill](../../skills/brand-hub/references/stores.md) for all operations. Verify the three read operations through direct MCP and the CLI with the Growth Analyst profile and confirm that it cannot trigger a sync. Check the updated CLI, skill downloads and host installation after deployment.
