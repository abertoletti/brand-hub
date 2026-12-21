# Social profiles

Audit and align the public profile of each account: name, bio, website, avatar and cover. Supported accounts are Facebook Pages, Instagram professional, X, TikTok and YouTube. Everything stays private until an approved field is applied. No operation creates a post or schedules a check.

## Operations

Each row works from MCP or from the CLI after `brandhub`. Add `--brand ID` to every command except `profiles rules`.

| Feature | MCP | CLI |
| --- | --- | --- |
| Read rules, limits, masks and their age | `brandProfileRules` | `profiles rules` |
| Audit live fields, gaps, permissions and readiness | `brandProfileInspect` | `profiles inspect` |
| Propose bios from approved brand fields | `brandProfileCompose` | `profiles compose` |
| Save desired values, cover style, link availability and exceptions | `brandProfileSave` | `profiles save` |
| Prepare an avatar or cover for one account with device proofs | `brandArtworkCreate` | `profiles artwork` |
| Replace an estimated cover mask with a dated screenshot, or reset it | `brandProfileCalibrate` | `profiles calibrate` |
| View or download a private image | `brandProfileImage` | `profiles image` |
| Prepare one before and after review, or a rollback | `brandProfilePlan` | `profiles plan` |
| List reviews or read one with its outcomes | `brandProfilePlanGet` | `profiles plans` |
| Record the owner's decision per field | `brandProfileReview` | `profiles review` |
| Apply approved fields and read them back | `brandProfileApply` | `profiles apply` |
| Record dated owner evidence for a manual update | `brandProfileEvidence` | `profiles evidence` |
| Export the manual kit with checksums and steps | `brandProfileKit` | `profiles kit` |
| Report drift and outdated approvals on demand | `brandProfileDrift` | `profiles drift` |

Reading needs access to the brand. Saving, calibrating, planning, reviewing and evidence need write. Applying needs write and publish. Paid access needs write as well.

## Paid requests

X can charge for each profile read and each write request. No command contacts X unless that call names the account in `paidChannelIds` (`--allow-paid CHANNEL` in the CLI). This covers inspect, plan, drift, apply, readback, retry and rollback. The dashboard follows the same rule.

- Ask the owner before each use. Approving a field, enabling `X_PROFILE_WRITES` or an earlier paid call is not consent.
- Consent covers one call and is never stored. Only an X account of the same brand is accepted.
- Without it, X fields are `skipped` with `reason.code` `paid_access_required`. Other networks are read as usual, and the review and kit still contain every X field as a manual step.
- A value read less than one day earlier remains available without a new request.
- `paidRequests` in each result counts the requests sent. An inspection sends one per account. Applying one field sends up to three: a read, the write and one readback.

Current prices are in the [X pricing page](https://docs.x.com/x-api/getting-started/pricing). Brand Hub does not estimate the cost.

## Workflow

1. `brandhub profiles inspect --brand ID`. Work through `accounts[].fields[].action`. X is skipped by default.
2. `brandhub profiles compose --brand ID`, then save the text chosen by the owner.
3. `brandhub profiles artwork --brand ID --channel CHANNEL --slot cover --headline "Short message"`. Fix every entry in `violations`. Look at the proofs with `brandProfileImage`.
4. `brandhub profiles plan --brand ID`. Show the owner every item: account, current value, new value, checks and destination.
5. `brandhub profiles review PLAN --brand ID --approve ITEM,ITEM --confirm`, only for fields the owner explicitly approved. `--approve ready` selects every unblocked item, so use it only when the owner approved the entire review.
6. `brandhub profiles apply PLAN --brand ID --items approved --confirm`.
7. `brandhub profiles kit PLAN --brand ID --output DIR` for fields the provider does not let you change. The owner follows `manual.steps`. Record the result with `profiles evidence` only when the owner confirms it and the field cannot be read.

Example for `profiles save --file -`. Take `version` from `kitVersion` in the audit. `null` removes an override.

```json
{
  "version": 0,
  "channelId": "CHANNEL",
  "fields": { "bio": "Percorsi facili per tutti.", "website": "https://example.org" },
  "linkAvailable": true,
  "exceptions": { "category": "Verified by the owner in the app" },
  "copy": { "headline": "Sentieri senza fretta", "message": "Percorsi a piedi vicino a te." },
  "style": { "background": "#1f3a5f", "headingFont": "Sora", "bodyFont": "Manrope" }
}
```

## Field status

| Status | Meaning |
| --- | --- |
| `matching` | Read from the provider and equal to the brand target |
| `observed` | Read from the provider, no target needed, such as a handle |
| `missing` | A successful read returned an empty field |
| `different` | Read from the provider and different from the target |
| `needs_review` | The image is similar but not certain. Look at both |
| `no_target` | Read from the provider, but the brand has no desired value yet |
| `skipped` | Not read, because the request can be charged. Not an empty value |
| `unreadable` | This read failed or lacks a permission. See `reason` |
| `unsupported` | The provider does not expose the field |
| `stale` | Last reliable value, more than one day old or before a failed read |
| `reconnect_required` | The grant is expired or revoked, even if the stored status is fine |
| `owner_evidence` | Dated owner confirmation. Not a provider verification |

An account is ready when every required field is verified, documented or has an owner exception. `readiness` lists the three groups separately, together with `unknown` and `gaps`.

## Apply outcomes

| Outcome | Next step |
| --- | --- |
| `verified` | Done. The provider shows the approved value |
| `unverified` | The request was accepted or its response was lost. Repeat the command later to check. Add `--retry` only when the profile still shows the old value |
| `needs_review` | The image looks similar after recompression. Ask the owner to look |
| `conflict` | The profile changed after the review. Prepare a new plan |
| `failed` | Nothing was accepted. Read `error.code`, fix the cause and repeat |
| `skipped` | An approved X write without paid access. Use the kit, or repeat with `--allow-paid` after the owner agrees |
| `manual_required` | Use the kit |
| `in_progress` | Another request is running |

The CLI exits with 2 when at least one field is not verified and 1 when the request is rejected. Rejections start with an HTTP status and a stable code, such as `409 approval_missing`, `409 stale_approval` or `409 digest_mismatch`. A repeated request never repeats a verified write.

## Provider limits

| Network | Applied through Brand Hub | Manual or conditional |
| --- | --- | --- |
| Facebook Page | Avatar. About, additional information, website and cover only with `META_PROFILE_WRITES` | Name, username, category, action button |
| Instagram | Nothing. The API is read-only | All fields. The API returns only the first website |
| X | Name, bio, website, avatar and cover only with `X_PROFILE_WRITES`, paid access in the call and a plan that allows it | Username. All fields by default |
| TikTok | Nothing. Neither API can change a profile. Bio reading needs `user.info.profile` | All fields. The website and its eligibility are not exposed |
| YouTube | Description and banner | Name, handle, avatar and links |

Ask the owner to reconnect the account when `action.code` is `reconnect`.

## Permission evidence

Checked against the official documentation on 2026-12-21. `brandProfileRules` returns the same evidence per field. A write whose exact permission is not documented stays manual with `write_unverified`. A missing or unreadable permission also keeps the field manual.

| Field | API used | Documented requirement | Default |
| --- | --- | --- | --- |
| Facebook avatar | `POST /{page}/picture` with `photo` | MANAGE task, `pages_read_engagement`, `pages_show_list` ([picture](https://developers.facebook.com/docs/graph-api/reference/page/picture/)). The unpublished upload needs the CREATE_CONTENT task and `pages_manage_posts` ([photos](https://developers.facebook.com/docs/graph-api/reference/page/photos/)) | Applied after approval |
| Facebook cover | `POST /{page}` with `cover` | EDIT_PROFILE and `business_management` ([Page](https://developers.facebook.com/docs/graph-api/reference/page/)). EDIT_PROFILE is not in the current [task list](https://developers.facebook.com/documentation/pages-api/overview) | Manual |
| Facebook about, additional information, website | `POST /{page}` | Parameters are documented ([Page](https://developers.facebook.com/docs/graph-api/reference/page/)). The guide names the MANAGE task, but no login permission per field ([Manage a Page](https://developers.facebook.com/documentation/pages-api/manage-pages)) | Manual |
| TikTok bio, business account | API for Business, `/business/get/` | `user.info.profile` for `bio_description` ([profile data](https://business-api.tiktok.com/portal/docs/get-profile-data-of-a-tiktok-account/v1.3)). The grant is checked with `/tt_user/token_info/get/` before the bio is requested | Unreadable until granted |
| TikTok bio, personal account | Display API, `/v2/user/info/` | `user.info.profile` ([scopes](https://developers.tiktok.com/docs/en/tiktok-api-scopes)) | Unreadable until granted |
| X fields | v1.1 `account/update_profile*` | Not in the current API reference | Manual |
| YouTube description and banner | `channels.update`, `channelBanners.insert` | [Update](https://developers.google.com/youtube/data/reference/rest/v3/channels/update) and [banner](https://developers.google.com/youtube/v3/docs/channelBanners/insert) | Applied after approval |

The two TikTok APIs use different hosts, apps and tokens. The scope has the same name in both, but a grant for one does not apply to the other. Since 2026-03-20 TikTok asks for its Accounts API Access Application Form before an app can add scopes from the TikTok Accounts group.

Brand Hub does not request `pages_manage_metadata`. Meta describes it as access to Page webhooks and settings, and does not list it for any of these fields.

## Rollback

`brandhub profiles plans PLAN --brand ID` lists the writes of a review. Take `writeId` where `restorable` is true and run `brandhub profiles plan --brand ID --restore WRITE_ID`. This prepares a new review with the earlier value. Approve and apply it like any other. If the network cannot write the field, the same review gives the manual steps. For X, add `--allow-paid` to `plan` and `apply`, or restore by hand.

## Mask calibration

X and Facebook cover masks are estimates until calibrated for an account. YouTube uses a documented safe area.

1. The owner takes a screenshot of the profile on the device. Upload it with `brandhub assets upload FILE --brand ID --role photo`. Large images are reduced to 4096 px, so measure the stored image.
2. Measure in screenshot pixels: the visible cover as `X,Y,WIDTH,HEIGHT`, the avatar with its border as `CENTER_X,CENTER_Y,RADIUS`, and any buttons over the cover.
3. `brandhub profiles calibrate --brand ID --channel CHANNEL --view mobile --screenshot ASSET --observed 2026-12-21T10:00:00Z --cover 0,100,1200,400 --avatar 150,500,100 --overlays "1000,100,200,60"`
4. Repeat for `--view desktop`, then prepare the cover again. Earlier covers and their approvals for that account stop being valid.

The conversion assumes the network fills the visible frame and crops the cover from the center. Check the new proof against the screenshot. A calibration older than 120 days counts as an estimate again. Use `--reset` to return to the estimate.
