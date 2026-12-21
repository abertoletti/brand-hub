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
| View or download a private image | `brandProfileImage` | `profiles image` |
| Prepare one before and after review, or a rollback | `brandProfilePlan` | `profiles plan` |
| List reviews or read one with its outcomes | `brandProfilePlanGet` | `profiles plans` |
| Record the owner's decision per field | `brandProfileReview` | `profiles review` |
| Apply approved fields and read them back | `brandProfileApply` | `profiles apply` |
| Record dated owner evidence for a manual update | `brandProfileEvidence` | `profiles evidence` |
| Export the manual kit with checksums and steps | `brandProfileKit` | `profiles kit` |
| Report drift and outdated approvals on demand | `brandProfileDrift` | `profiles drift` |

Reading needs access to the brand. Saving, planning, reviewing and evidence need write. Applying needs write and publish.

## Workflow

1. `brandhub profiles inspect --brand ID`. Work through `accounts[].fields[].action`. Repeat a provider read only when needed: X charges for reads.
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
| `manual_required` | Use the kit |
| `in_progress` | Another request is running |

The CLI exits with 2 when at least one field is not verified and 1 when the request is rejected. Rejections start with an HTTP status and a stable code, such as `409 approval_missing`, `409 stale_approval` or `409 digest_mismatch`. A repeated request never repeats a verified write.

## Provider limits

| Network | Applied through Brand Hub | Manual or conditional |
| --- | --- | --- |
| Facebook Page | About, additional information, website, avatar, cover. Needs `pages_manage_metadata` | Name, username, category, action button |
| Instagram | Nothing. The API is read-only | All fields. The API returns only the first website |
| X | Name, bio, website, avatar and cover when the workspace enables `X_PROFILE_WRITES` and its API plan allows it | Username |
| TikTok | Nothing. Bio reading needs `user.info.profile` | All fields. The website and its eligibility are not exposed |
| YouTube | Description and banner | Name, handle, avatar and links |

Ask the owner to reconnect the account when `action.code` is `reconnect`. Device masks marked as assumptions are estimates: compare them with a recent screenshot before relying on a tight layout.
