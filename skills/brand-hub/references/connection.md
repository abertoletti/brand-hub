# Connection and files

Use the instance shown in Agenti e API. Connect via Streamable HTTP at `/api/mcp` with an Authorization Bearer header. Use a dedicated key for limited brand access. OAuth at `/mcp-oauth-dynamic` grants workspace access. The client must be able to reach the host over its private network.

Use the installed CLI or download it from the instance at `/hub/static/brandhub.mjs`. Use Node 22.12 or later. Store a key outside the repository in a file accessible only to its owner. Run `brandhub auth login --url https://HOST --key-file PATH`, then `brandhub status`. No key should appear in the command. The CLI stores the file path. For isolated jobs set BRANDHUB_URL and BRANDHUB_KEY_FILE together.

- `brandhub tools` returns the schemas available to this identity. `brandhub call brandGet @args.json` accepts arguments from a JSON file.
- `brandhub assets upload logo.png --brand ID --role logo` uploads private images up to 10 MiB each. Multiple paths are allowed. MCP brandAssetUpload accepts raw Base64 up to 3,000,000 decoded bytes.
- `brandhub media upload movie.mp4 --brand ID` streams a file into publishing storage. This can create a publicly readable URL. Only use it for materials approved for that purpose. Reuse the returned path. Inspect brandMediaList before retrying.
- For HTTP 401 verify the configured host, key and revocation. For 403 check the permitted brands and operations. For timeouts check current state before retrying any mutation. A missing channel may require an administrator to connect or assign it.

## Publishing library

`brandMediaList` lists the brand's existing files. Pass the mediaIds of an edition to retrieve only those files in order. `brandMediaSearch` accepts a brandId, optional search string, ready flag and page (starting at 1). Check status before delivery. Every file carries `kind`: `image`, `video` or `unknown`. Read the kind, never `type`: `type` is the raw upstream column and stays `image` for most videos. `kind` follows the stored path and is `unknown` when the path has no image or video extension or the original name or type contradicts it. Ask the owner to check an unknown file before linking it to an edition. A workspace-wide key can use unassigned=true instead of brandId to find unassigned files. Use `brandMediaAssign` with brandId and mediaId to claim an unassigned file. In the CLI use `brandhub media search --brand unassigned` and `brandhub media assign MEDIA_ID --brand ID`.

## Authorized connections

Workspace editors can inspect `brandConnectionList`, run `brandConnectionRefresh` with connectionId, then list again. `brandConnectionAssign` takes connectionId, resourceKey (`platform:externalId`), previousBrandId (null if free) and brandId (null to unlink). Supply newName in place of brandId to create a brand. Use `brandChannelAssign` for an already connected account. Ask the owner to complete provider sign-in when required. Never ask for tokens. To archive or disconnect a channel, or to erase an unused stored connection, follow [Trash, archive and removal](lifecycle.md#channels).

For YouTube, use `brandYouTubePreview` with brandId and channelId. Show the proposed changes to the owner. Only after explicit authorization pass the returned brandVersion and snapshot, both IDs, the description and banner booleans and confirm=true to `brandYouTubeApply`. This changes the public channel. Uploading the banner is itself the public change. Re-read on conflicts. For all profile fields and other networks use [Social profiles](profiles.md).
