# Connection and files

Brand Folio retains the `brandhub` command, the `brand-hub` skill directory, existing MCP tool names and saved credentials. Use the workspace URL supplied by its administrator. The public website is not the MCP endpoint.

Use the instance shown in Agenti e API. Connect via Streamable HTTP at `/api/mcp` with an Authorization Bearer header. Use a dedicated key for limited brand access. OAuth at `/mcp-oauth-dynamic` grants workspace access. The client must be able to reach the host over its private network.

Use the installed CLI or download it from the instance at `/hub/static/brandhub.mjs`. Use Node 22.12 or later. Store a key outside the repository in a file accessible only to its owner. Run `brandhub auth login --url https://HOST --key-file PATH`, then `brandhub status`. No key should appear in the command. The CLI stores the file path. For isolated jobs set BRANDHUB_URL and BRANDHUB_KEY_FILE together.

- `brandhub tools` returns the schemas available to this identity. `brandhub call brandGet @args.json` accepts arguments from a JSON file.
- `brandhub assets upload logo.png --brand ID --role logo` uploads private images up to 10 MiB each. Multiple paths are allowed. MCP brandAssetUpload accepts raw Base64 up to 3,000,000 decoded bytes.
- `brandhub media upload movie.mp4 --brand ID` streams a file into publishing storage. This can create a publicly readable URL. Only use it for materials approved for that purpose. Reuse the returned path. Inspect brandMediaList before retrying.
- For HTTP 401 verify the configured host, key and revocation. For 403 check the permitted brands and operations. For timeouts check current state before retrying any mutation. A missing channel may require an administrator to connect or assign it.

## Key permissions

`brandhub status` and MCP `brandStatus` report the same `keyId`, `revision`, `brandIds`, `permissions`, `tools` and `transfers`. The ID is safe for the owner to match under **Chiavi e permessi**. Never share the secret. Use the same key with the native MCP endpoint and the official CLI. The owner controls issuance, delegation and revocation. No per-bot adapter is needed. Reread status after changes and refresh the tool list. The legacy `write` summary only indicates some edit access.

- A missing area grants no access. Each selected area grants `read` or `write`, which includes its own reads. Every key can read its status and list its permitted brands.
- `identity` covers full brand details. `channels` lists accounts. `social` reads their metrics. The calendar and editorial content have separate grants.
- `search`, `seo` and `ga4` cover website reports. SEO edits are independent of `google`, the workspace permission to select or disconnect properties and streams.
- `bing` grants [Bing Webmaster Tools](bing.md) reports and saved exports for the selected brands. Existing keys retain their original grants. The separate all-brand permissions `bingManage` and `bingImport` each require Bing read access. The former controls site selection after owner consent. The latter enables upload and permanent removal of local files. Check `transfers.bingImport` before using the streaming CLI.
- `apple` and `play` control which store sources are visible. `storeSync` allows imports for enabled providers on all brands. `storeProjects` allows assignments and requires both providers and all brands.
- `assets`, `media`, `profiles`, `editorial` and `calendar` are separate. Check `transfers.assets`, `transfers.media` or `transfers.profileFiles` before using the corresponding file route. Large transfers remain on the CLI streaming path. A paid profile read needs profile edit access and explicit owner approval.
- `connections` manages social connections. `publish` enables posting and scheduling. Applying approved profile changes requires both profile edit access and publication. `trash` covers previews and restores. `purge` is separate and permanent. Restoring or erasing an item also requires edit access to its area. Removing a stored connection requires connection management and permanent erasure.
- A 403 indicates missing access. A hidden or detached store source may return 404. Reread the allowed list. Do not retry writes with other credentials.

### Delegated changes

Use only with explicit owner approval and the separately delegated `keyPolicies` permission on all brands. No preset confers it. Run `brandKeyPolicies` or `brandhub access list`. Match one existing key by ID and check its name, scope, complete permissions and revision. The list excludes the caller, other delegates, and keys with broader rights. A delegate can only grant rights it has. It cannot delegate again. Never include a secret in these operations.

For `brandKeyPolicyUpdate`, replace the synthetic values with the approved policy. Omitted areas lose access. A null `brandIds` includes future brands.

```json
{
  "keyId": "11111111-1111-4111-8111-111111111111",
  "revision": 3,
  "name": "Example store reader",
  "brandIds": ["22222222-2222-4222-8222-222222222222"],
  "permissions": { "play": "read" },
  "confirm": true
}
```

Use `brandhub access update --file policy.json --confirm` or `brandhub call brandKeyPolicyUpdate @-`. Check the returned ID and new revision and read the policy again. On 409 reread the managed list before requesting a fresh decision. On 403 stop and report the missing scope.

## Publishing library

`brandMediaList` lists the brand's existing files. Pass the mediaIds of an edition to retrieve only those files in order. `brandMediaSearch` accepts a brandId, optional search string, ready flag and page (starting at 1). Check status before delivery. Every file carries `kind`: `image`, `video` or `unknown`. Read the kind, never `type`: `type` is the raw upstream column and stays `image` for most videos. `kind` follows the stored path and is `unknown` when the path has no image or video extension or the original name or type contradicts it. Ask the owner to check an unknown file before linking it to an edition. A workspace-wide key can use unassigned=true instead of brandId to find unassigned files. Use `brandMediaAssign` with brandId and mediaId to claim an unassigned file. In the CLI use `brandhub media search --brand unassigned` and `brandhub media assign MEDIA_ID --brand ID`.

## Authorized connections

Workspace editors can inspect `brandConnectionList`, run `brandConnectionRefresh` with connectionId, then list again. `brandConnectionAssign` takes connectionId, resourceKey (`platform:externalId`), previousBrandId (null if free) and brandId (null to unlink). Supply newName in place of brandId to create a brand. Use `brandChannelAssign` for an already connected account. Ask the owner to complete provider sign-in when required. Never ask for tokens. To archive or disconnect a channel, or to erase an unused stored connection, follow [Trash, archive and removal](lifecycle.md#channels).

### LinkedIn

Before there is a channel, read `brandProfileRules` with `platform: "linkedin-page"` to get `platforms["linkedin-page"].creationUrl`, image dimensions and copy limits. The owner creates the [company Page on LinkedIn](https://www.linkedin.com/company/setup/new/) if needed. Under **Impostazioni → Accessi social → Aggiungi credenziale**, the owner authorizes **Pagina aziendale** as a Page administrator or content administrator. A personal profile has a separate consent. A Page-only setup needs no personal publishing grant. Leave sign-in and the choice of public identity to the owner.

1. Check `brandStatus`, `brandList` and `brandChannelList`. A Social Manager can already work on assigned channels within its grants. For an existing channel, use its `id`, `brandId`, `providerIdentifier`, `version`, `disabled` and `refreshNeeded`. If it needs a new login, the owner uses **Ricollega** on that channel. Refreshing inventory alone never replaces an existing channel token.
2. Import requires `connections: write` on all brands. In `brandConnectionList` check `configured` and select the consent by `credentials[].provider` and `id`. Call `brandConnectionRefresh` with that `connectionId`. Require status `ok`, list again, and match the exact `resources[].platform` and `externalId`. Never choose by name alone. An analyst or ads-only role cannot publish organic posts. If an app is missing, the operator needs to configure the corresponding LinkedIn product.
3. For an authorized import pass the latest `inventoryVersion`, `connectionId`, `resourceKey`, `previousBrandId` and destination to `brandConnectionAssign`. Use `null` for an unassigned resource (including an empty `assignedBrandId`). On success check `brandId`, `provider`, `channelId` and `channelVersion` against `brandChannelList`. Use `brandChannelAssign` for an already linked channel marked `existingOnly`.
4. A changed assignment, different inventory version, lost role or an import more than 15 minutes after refresh returns 409. Refresh and recheck the author and assignment. After a new consent read the new connection ID. For 403 check the tool, plan and scope. For 404 check whether the login or brand still exists. Keep previously connected channels intact on provider errors.

Example with synthetic IDs. Replace the connection, resource, version and brand with values just read.

```sh
brandhub connections list
brandhub connections refresh CONNECTION_ID
brandhub connections list
brandhub connections assign CONNECTION_ID --resource linkedin-page:82 --version 3 --from null --brand BRAND_ID
```

For an explicitly requested personal channel the resource key starts with `linkedin:`. Use `--brand null` to remove an association, with the current ID in `--from`. For a new brand pass `newName` instead of `brandId` through `brandhub call brandConnectionAssign @-`. Association never schedules content or records an editorial decision.

### YouTube

For YouTube, use `brandYouTubePreview` with brandId and channelId. Show the proposed changes to the owner. Only after explicit authorization pass the returned brandVersion and snapshot, both IDs, the description and banner booleans and confirm=true to `brandYouTubeApply`. This changes the public channel. Uploading the banner is itself the public change. Re-read on conflicts. For all profile fields and other networks use [Social profiles](profiles.md).
