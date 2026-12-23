# Mac mini deployment

The production Compose project uses the colima-brand-hub context and the two files in deploy/railway. The Mac mini stores its environment separately in ~/Services/brand-hub. Preserve JWT_SECRET, the existing service names, volumes and provider configuration.

Build an ARM64 production image from a clean Git snapshot. Record the full revision as an image label. Use a short SHA tag for the existing Compose wrapper.

```sh
revision=$(git rev-parse HEAD)
image=brand-hub-app:$(git rev-parse --short=8 HEAD)
git archive "$revision" | docker build --label "org.opencontainers.image.revision=$revision" -t "$image" -
./deploy/mac-mini/test-image.sh "$image"
```

The check requires postgres:17-alpine already present in the selected context. It creates a private network and disposable containers, exercises real PostgreSQL, the compiled MCP transport, CLI, cross-brand permissions and media upload, then removes the fixtures. Expected negative tests generate permission and version errors. The test substitutes social providers and the final post creation step.

Transfer the tested image with docker save and docker load. Compare the image ID and revision label. Back up PostgreSQL and uploads before switching. Update only BRAND_HUB_APP_IMAGE in the host environment and run `./bh up -d --no-deps --no-build --pull never app`. Verify PM2, service health, authenticated tool discovery, the login redirect, OAuth metadata and downloads. To roll back, restore the previous image setting and run the same app-only command. The new agent key table is additive in brand_hub. Do not restore a database dump over newer user data during an image rollback.

## Image retention

Each image is about 6.8 GB and the Mac mini disk is 228 GiB, so every deployment ends with the cleanup below, run from the build checkout after the production checks above pass. Pass the image that was running before the switch as the second argument. Without it the script keeps the newest other revision.

```sh
ssh mac-mini "export PATH=/opt/homebrew/bin:/usr/local/bin:\$PATH; sh -s -- $image $previous" < deploy/mac-mini/clean-after-deploy.sh
```

The script checks the expected tag, the running image ID and the HTTP endpoints first. It keeps the running Brand Hub image and at most one earlier revision for a rollback, and removes every other `brand-hub-app` tag with `docker image rm`. Then it prunes dangling images (never `--all`) and the build cache. A failed check stops it before anything is removed. It never removes volumes (postgres, redis, temporal, uploads) or the service images. Finally `colima ssh -p brand-hub -- sudo fstrim -av` hands the freed blocks back to the Mac, because the VM disk file does not shrink on its own. To roll back further than the retained image, transfer or rebuild that revision before switching the image setting.

Do not leave build cache behind either. Build each release in a temporary Colima profile and delete it with `colima delete -f <profile>` once the image is transferred. On a build profile you keep, run `docker builder prune -af` after `docker save`.

## Mobile store analytics

See [App Store Connect and Google Play](STORES.md) for the read-only credential directory, Apple request helper, report bindings and verification. Include the store mount from the tracked Compose file when upgrading an existing installation. Keep local credentials separate from the build context.

## Direct agent connections

Use the standard Brand Hub MCP endpoint at `/api/mcp` and the same dedicated agent key as the CLI. Authorization is enforced by Brand Hub. The server exposes the allowed tools and enforces the same policy for individual calls and file transfers. The old Growth Analyst stdio server is no longer part of the distribution.

### Migrate a running Growth Analyst

1. Deploy the tested image before changing any host registration. Keep the existing connector running during the migration. Existing keys retain their grants. Identify the correct key using the owner’s key inventory. Never guess from a display name.
2. In **Agenti e API → Chiavi e permessi** edit that key, choose **Growth Analyst**, check the brands and save. This changes the two clients together. The preset grants SEO goal edits and analytics reads. Choosing Google properties, assigning apps, importing reports and publishing remain disabled.
3. Use the existing private key reference in a client supporting a Bearer token over Streamable HTTP. Use the instance URL from **Connessione MCP**. Never put secrets in a URL, a shell command or the repository. Workspace OAuth has broader rights. If the bot only accepts a URL or browser login, configure the HTTP server through a supported client the bot inherits with a dedicated credential. Verify that inheritance is scoped to the intended bot before switching.
4. Compare `brandhub status` and `brandhub tools` against direct `brandStatus` and `tools/list` for exactly the same profile. Check allowed brands and versions. Run the read-only workflow in the installed skill, including `brandStoreApps`, `brandStoreStatus` and `brandStoreReport`. Verify that `brandStoreAssign`, `brandStoreSync`, `brandSearchConnect`, `brandAnalyticsConnect` and publishing are absent. Test refusals with disposable fixtures only.
5. Remove the old command registration only after the direct client works in a new chat. Keep one active connection. Preserve the private key file used by the CLI. Verify the downloadable CLI and skill and replace stale installed references. If the client fails, keep the narrower key and use the CLI while repairing the connection. Revoke affected scoped keys before rolling back to a server that does not understand these permissions.
