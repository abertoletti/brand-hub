# Social profiles

Audit and align the public profile of each account: name, bio, website, avatar and cover. Supported accounts are Facebook Pages, Instagram professional, X, TikTok, YouTube, LinkedIn Pages and LinkedIn personal profiles. Everything stays private until an approved field is applied. No operation creates a post or schedules a check.

## Operations

Each row works from MCP or from the CLI after `brandhub`. Add `--brand ID` to every command except `profiles rules`.

| Feature | MCP | CLI |
| --- | --- | --- |
| Read rules, limits, masks and their age | `brandProfileRules` | `profiles rules` |
| Audit live fields, gaps, permissions and readiness | `brandProfileInspect` | `profiles inspect` |
| Explain read and write access per field, with cause, sources and cost | `brandProfilePermissions` | `profiles permissions` |
| Prepare missing images and bios for every account and open one review | `brandProfilePrepare` | `profiles prepare` |
| Use a library image on several accounts, or select an earlier version | `brandProfileArtworkSelect` | `profiles select` |
| List every prepared avatar and cover version | `brandProfileArtworkHistory` | `profiles versions` |
| Move unused image versions to the [trash](lifecycle.md) | `brandProfileArtworkDelete` | `profiles delete` |
| Propose bios from approved brand fields | `brandProfileCompose` | `profiles compose` |
| Save desired values, cover style, campaign values, link availability and exceptions | `brandProfileSave` | `profiles save` |
| Prepare an avatar or cover for one account with device proofs | `brandArtworkCreate` | `profiles artwork` |
| Replace an estimated cover mask with a dated screenshot, or reset it | `brandProfileCalibrate` | `profiles calibrate` |
| View or download a private image | `brandProfileImage` | `profiles image` |
| Prepare one before and after review, or a rollback | `brandProfilePlan` | `profiles plan` |
| List reviews or read one with its outcomes | `brandProfilePlanGet` | `profiles plans` |
| Record the owner's decision per field | `brandProfileReview` | `profiles review` |
| Rehearse or apply approved fields and read them back | `brandProfileApply` | `profiles apply` |
| Record dated owner evidence for a manual update | `brandProfileEvidence` | `profiles evidence` |
| Export the outstanding manual steps with files and checksums | `brandProfileKit` | `profiles kit` |
| Report drift and outdated approvals on demand | `brandProfileDrift` | `profiles drift` |

Reading needs access to the brand. Preparing, selecting images, saving, calibrating, planning, reviewing and evidence need write. Applying needs write and publish. Paid access needs write as well.

## LinkedIn

Use `brandhub profiles rules --platform linkedin-page` for a Page or `--platform linkedin` for a person. Keep `channelIds` (`--channels`) scoped to the intended author throughout inspection, preparation and review. For a Page, check the public URL and the available name, slogan, logo, description and site. For a member, the account name and picture may be available. Unreadable or unsupported fields require independent verification. Never infer a personal name or use a company logo as a default personal photo. Select an explicit private photo for that account.

The cover canvases are 1512 × 256 for Pages and 1584 × 396 for profiles. The safe areas are estimates. Check both device proofs before approval. Use `brandProfileInspect` to obtain `kitVersion` before `brandProfileSave`, and repeat the inspection on conflict. LinkedIn profile edits are manual. Use `brandProfilePlan` and `brandProfileKit` to deliver the approved copy, images and instructions to the owner. Record dated evidence with `brandProfileEvidence` only after verification. Permission to publish posts does not enable profile edits.

## Paid requests

X can charge for each profile read and each write request. No command contacts X unless that call names the account in `paidChannelIds` (`--allow-paid CHANNEL` in the CLI). This covers inspect, permissions, prepare, plan, drift, apply, readback, retry and rollback. The dashboard follows the same rule.

- Ask the owner before each use. Approving a field, enabling `X_PROFILE_WRITES` or an earlier paid call is not consent.
- Consent covers one call and is never stored. Only an X account of the same brand is accepted.
- Without it, X fields are `skipped` with `reason.code` `paid_access_required`. Other networks are read as usual, and the review and kit still contain every X field as a manual step.
- A value read less than one day earlier remains available without a new request.
- `paidRequests` in each result counts the requests sent. An inspection sends one per account. Applying one field sends up to three: a read, the write and one readback.

`brandProfilePermissions` returns the published price and its source. On 2026-12-21 the [X pricing page](https://docs.x.com/x-api/getting-started/pricing) listed $0.010 per user read and no price for profile updates. The other networks document no charge per request. YouTube uses its daily quota.

## New brand

One brand logo, identity, description and website become one review of all accounts. Set them with `brandUpdate` first. Custom artwork is optional.

1. `brandhub assets upload cover.png --brand ID --role cover`, only for custom artwork.
2. `brandhub profiles prepare --brand ID --cover ASSET --regions "590,150,862,180"`. Without `--cover`, Brand Folio builds the cover from the brand template. Without `--avatar`, it uses the official logo except on a personal LinkedIn profile.
3. Read `setup.problems`. Each one names the account, the field and the fix.
4. Show the owner every item in `review.items`, then continue from step 5 of the workflow below.

`prepare` never replaces text chosen for an account and never publishes. Text it wrote itself follows later changes to the brand until someone edits it. Repeating it adds nothing when nothing changed. A network that cannot be prepared does not stop the others.

## Workflow

1. `brandhub profiles inspect --brand ID`. Work through `accounts[].fields[].action`. X is skipped by default.
2. `brandhub profiles compose --brand ID`, then save the text chosen by the owner.
3. Prepare the images with `profiles prepare`, `profiles select` or `profiles artwork --brand ID --channel CHANNEL --slot cover --headline "Short message"`. Fix every entry in `violations`. Look at the proofs with `brandProfileImage`.
4. `brandhub profiles plan --brand ID`. Show the owner every item: account, current value, new value, checks and destination.
5. `brandhub profiles review PLAN --brand ID --approve ITEM,ITEM --confirm`, only for fields the owner explicitly approved. `--approve ready` selects every unblocked item, so use it only when the owner approved the entire review.
6. `brandhub profiles apply PLAN --brand ID --items approved --dry-run` repeats every check without writing. Then use `--confirm` instead.
7. `brandhub profiles kit PLAN --brand ID --output DIR` for what is left to do by hand. It contains only outstanding manual fields, including once each API field refused by the provider, with `refusal`. `steps.md` is the checklist and `rollback` keeps the earlier value. `remaining` puts every field in one group (`manual`, `api`, `blocked`, `excepted`, `done`) and adds up to `total`. Use `--all` for every field. The owner acts only on approved items. Record the result with `profiles evidence` only when the owner confirms it and the field cannot be read.

Example for `profiles save --file -`. Take `version` from `kitVersion` in the audit. `null` removes an override.

```json
{
  "version": 0,
  "channelId": "CHANNEL",
  "fields": { "bio": "Percorsi facili per tutti.", "website": "https://example.org" },
  "linkAvailable": true,
  "exceptions": { "category": "Verified by the owner in the app" },
  "attribution": { "utm_campaign": "profile" },
  "copy": { "headline": "Sentieri senza fretta", "message": "Percorsi a piedi vicino a te." },
  "style": { "background": "#1f3a5f", "headingFont": "Sora", "bodyFont": "Manrope" }
}
```

## Custom artwork

`profiles select ASSET --slot avatar|cover` adapts one private library image to every account that uses that slot, or to `--channels`. Instagram and TikTok have no cover and are reported in `skipped`.

- The library image is never changed. Each preparation is a new version with the checksum of its source, the transform and the output size.
- `--fit safe` is the default. It keeps the declared regions, or the whole image, inside the area visible on every device. `cover` fills the image and cuts from `--focal`. `contain` shows the whole image and does not avoid the avatar.
- `--regions "X,Y,W,H;X,Y,W,H"` marks words and logos in pixels of the original. Declared regions block a layout that cuts or covers them, and the message says by how many pixels.
- A flat image has no text layer. Without regions, `transform.bounds` is `estimated` or `unknown` and the result has warnings instead of blocks. Look at the proofs before asking for approval. With `safe`, the whole image is visible and `bounds` is `contained`.
- Images are never enlarged. The output uses fewer pixels when the network accepts them, or fails with `source_too_small`. A PNG above the size limit becomes a JPEG.

`profiles versions` lists versions with `selectable`. `profiles select --version ARTWORK` returns to an earlier one. Selecting another version, changing the logo or calibrating a mask cancels the approval of the earlier image. This changes only the desired image. To undo a published one, see Rollback.

## Website address

- `https://example.org` and `https://example.org/` are the same address. `http://` counts as the same only when the brand's own host redirects to the same page on `https://`. Brand Folio contacts no other host for this check. A cached report shows `needs_review` until a live read checks it.
- Any other host, path or query is different.
- When a field holds several addresses, the desired one can be in any position. The others stay. Instagram returns only its first link and YouTube returns none, so ask the owner about the rest.
- Extra `utm_*` and click values on the profile do not count as a difference, and a proposal keeps them.
- `attribution` in `profiles save` adds `utm_source`, `utm_medium`, `utm_campaign`, `utm_term` and `utm_content` to the desired website. Without `channelId` it applies to all accounts. `{platform}` becomes the network name. With `channelId` it applies to one account, where an empty string turns off a shared value. It never replaces a value already in the address or on the profile. To replace one, write the full address in `fields.website`. The review then shows `tracking_replaced`.
- An address in the bio is text. `links.bio.countsAsWebsite` is always false, and `clickable` is null where the network does not document it. Use `--address-in-bio` in `prepare` for accounts without a confirmed clickable link.

## Permissions

`profiles permissions` answers for reading and writing each field. `runtime` holds the last answer from the provider and wins over `nominal`, which is what the granted permissions suggest.

| Cause | Who can fix it |
| --- | --- |
| `available` | Nothing to fix |
| `missing_grant` | The owner reconnects and accepts every permission. Brand Folio already asks for it |
| `reconnect` | The owner reconnects an expired or revoked account |
| `account_role` | A Page administrator assigns the missing task |
| `not_requested` | Brand Folio does not ask for this permission. Check first which access the app already has. Reconnecting does not help |
| `app_review` | The provider states that the app must pass a review. Used only with that statement |
| `unsupported` | Nobody. The API does not offer it. Follow `manual` |
| `paid_consent` | The owner allows a paid request for one call |
| `unknown` | The cause is not proven. With `check_app_access`, check the access of the app and the role on the account first. With `inspect_again`, repeat the read |

Four facts are separate. `missing[]` states three: `source` says who names the permission (`provider` or `documentation`), `granted` whether the connection has it (null when unknown) and `requested` whether Brand Folio asks for it. The fourth, `appReview`, is `not_established` unless the provider says that a review is required. Never tell the owner to request a review from the first three. An app used only by people with a role on it can work without one ([Meta access levels](https://developers.facebook.com/docs/graph-api/overview/access-levels)). `check` links to the official page to start from.

Meta can refuse a write with error 283 even when the documented permissions are granted. The code is not in the official [Page error list](https://developers.facebook.com/documentation/pages-api/error-codes). `missing` contains a name only when Meta states it. The field becomes manual, and repeating `apply` does not send it again. This ends when the connection is renewed or when `retryWrites` in `profiles save` clears the refusal. After the cause is fixed, `apply` with `--retry` and only that field tries once more.

`write.refusal` describes the last refusal of a field, whether it still applies or not. Read it before telling the owner anything about write access:

| Key | Meaning |
| --- | --- |
| `status` | `active`: the refusal overrides the nominal permission and the field is manual. `resolved`: history only, the field follows the nominal permission again |
| `resolution.code` | Why it no longer applies: `connection_renewed`, `access_added` (a permission named in the refusal has been granted since), `owner_reset` (`retryWrites`) or `write_accepted` (a later write went through) |
| `source` | `write` for a refusal recorded by this version. `legacy_write` for one recorded only in a write record by rules up to 2026-12-21.2, before refusal documents existed |
| `connection` | `recorded`: the refused connection is known. `assumed`: the refusal predates that record, so Brand Folio bound it to the first connection it read afterwards. `unknown`: no reading yet |
| `uncertainty` | Present on an active refusal whose connection is not recorded. The account may have been reconnected before the upgrade, so the cause may already be fixed. Check the access of the app before clearing it, never assume it |
| `profile` | Only in `brandProfilePermissions`. The current state of the field on the profile, with `provesWriteAccess` always false. A matching avatar that the owner set by hand is not an accepted write and does not end the refusal |
| `automaticRetry` | Always false. Nothing is sent again without `retry` or `retryWrites` |

Time, a new rules version, an expired plan, a restart, another brand for the same channel, a change to the kit and a permission not named in the refusal leave an active refusal in place. Adding or removing an unrelated permission does not end it either. A refusal belongs to one account in one workspace: the same Page in another workspace, or another account that used the same channel record, is not affected. Brand Folio never retries on its own and never reports `app_review` unless the provider says so.

On Facebook, `bio` is the text under About > Intro > Bio > Edit bio (`about` in the API) and `description` is Additional Information. Labels change with the language. They are separate fields with separate steps, so never paste one into the other. Recognise the bio by its current text, which the kit gives in `manual.currentText`, never by a character counter.

Meta documents 100 characters for `about` in the API. `limit.scope` `api` marks a limit that applies only there: the Page editor can accept a different length. Proposals stay within it so that the API can apply them. A longer text approved by the owner is never cut. Its item becomes manual, with `methodReason` `api_text_limit` and a `text_too_long` warning whose `scope` is `api`. Without that scope, `text_too_long` still blocks.

## Coverage

`fields[].verification` puts each field in one group. `coverage` counts required fields per account and in total, and `coverage.all` includes optional ones. `applicable` is the sum of the first six groups. Fields that could not be read stay in it.

| Verification | Meaning |
| --- | --- |
| `api_verified` | Read from the provider within a day, and correct |
| `manual_evidence` | Confirmed by the owner for this exact value within 90 days |
| `present_unverified` | A value was seen, but the proof is old, invalid or inconclusive |
| `unreadable` | No value is known. See `status` for the reason |
| `missing`, `different` | Read from the provider, and empty or not the desired value |
| `not_applicable` | The network has no such field, or the owner declared the account not eligible. Listed in `coverage.notApplicable` and not counted |

Evidence stops counting after 90 days, when the desired value changes, after a newer read or write, or for another account. `evidence.invalid` states the reason.

## Field status

| Status | Meaning |
| --- | --- |
| `matching` | Read from the provider and equal to the brand target |
| `observed` | Read from the provider, no target needed, such as a handle |
| `missing` | A successful read returned an empty field |
| `different` | Read from the provider and different from the target |
| `needs_review` | The image is similar but not certain, or the redirect of an `http://` address was not checked yet |
| `not_applicable` | TikTok website on an account without a link |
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
| `failed` | Nothing was accepted. Read `error.code`. With `fallback` `manual`, follow the kit. `permission_denied` means that an earlier refusal still applies and no request was sent. After fixing the cause, repeat only that field with `--retry` |
| `skipped` | An approved X write without paid access. Use the kit, or repeat with `--allow-paid` after the owner agrees |
| `manual_required` | Use the kit |
| `in_progress` | Another request is running |

A dry run returns `would_apply`, `already_applied`, `conflict`, `blocked`, `skipped` or `manual_required` per field. A field the provider refused before is `manual_required`, with `reason` `permission_denied`.

The CLI exits with 2 when at least one field is not verified, or would not be applied in a dry run, and 1 when the request is rejected. Rejections start with an HTTP status and a stable code, such as `409 approval_missing`, `409 stale_approval` or `409 digest_mismatch`. A repeated request never repeats a verified write.

## Provider limits

| Network | Applied through Brand Folio | Manual or conditional |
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
| Facebook cover | `POST /{page}` with `cover` | EDIT_PROFILE and `business_management`, which Brand Folio does not request ([Page](https://developers.facebook.com/docs/graph-api/reference/page/)). EDIT_PROFILE is not in the current [task list](https://developers.facebook.com/documentation/pages-api/overview) | Manual |
| Facebook about, additional information, website | `POST /{page}` | Parameters are documented ([Page](https://developers.facebook.com/docs/graph-api/reference/page/)). The guide names the MANAGE task, but no login permission per field ([Manage a Page](https://developers.facebook.com/documentation/pages-api/manage-pages)) | Manual |
| TikTok bio, business account | API for Business, `/business/get/` | `user.info.profile` for `bio_description` ([profile data](https://business-api.tiktok.com/portal/docs/get-profile-data-of-a-tiktok-account/v1.3)). The grant is checked with `/tt_user/token_info/get/` before the bio is requested | Unreadable until granted |
| TikTok bio, personal account | Display API, `/v2/user/info/` | `user.info.profile` ([scopes](https://developers.tiktok.com/docs/en/tiktok-api-scopes)) | Unreadable until granted |
| X fields | v1.1 `account/update_profile*` | Not in the current API reference | Manual |
| YouTube description and banner | `channels.update`, `channelBanners.insert` | [Update](https://developers.google.com/youtube/data/reference/rest/v3/channels/update) and [banner](https://developers.google.com/youtube/v3/docs/channelBanners/insert) | Applied after approval |

The two TikTok APIs use different hosts, apps and tokens. The scope has the same name in both, but a grant for one does not apply to the other. Since 2026-03-20 TikTok asks for its Accounts API Access Application Form before an app can add scopes from the TikTok Accounts group.

Brand Folio does not request `pages_manage_metadata`. Meta describes it as access to Page webhooks and settings, and does not list it for any of these fields.

## Rollback

`brandhub profiles plans PLAN --brand ID` lists the writes of a review. Take `writeId` where `restorable` is true and run `brandhub profiles plan --brand ID --restore WRITE_ID`. This prepares a new review with the earlier value. Approve and apply it like any other. If the network cannot write the field, the same review gives the manual steps. For X, add `--allow-paid` to `plan` and `apply`, or restore by hand.

## Mask calibration

X and Facebook cover masks are estimates until calibrated for an account. YouTube uses a documented safe area. On X, a desktop profile observed on 2026-12-21 showed only a centered 2.5:1 area of the 1500 × 500 cover, so 125 px on each side are treated as cut.

1. The owner takes a screenshot of the profile on the device. Upload it with `brandhub assets upload FILE --brand ID --role photo`. Large images are reduced to 4096 px, so measure the stored image.
2. Measure in screenshot pixels: the visible cover as `X,Y,WIDTH,HEIGHT`, the avatar with its border as `CENTER_X,CENTER_Y,RADIUS`, and any buttons over the cover.
3. `brandhub profiles calibrate --brand ID --channel CHANNEL --view mobile --screenshot ASSET --observed 2026-12-21T10:00:00Z --cover 0,100,1200,400 --avatar 150,500,100 --overlays "1000,100,200,60"`
4. Repeat for `--view desktop`, then prepare the cover again. Earlier covers and their approvals for that account stop being valid.

The conversion assumes the network fills the visible frame and crops the cover from the center. Check the new proof against the screenshot. A calibration older than 120 days counts as an estimate again and adds `mask_expired`. Each image lists the masks it used and their dates in `masks`. Use `--reset` to return to the estimate.
