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

## Finish a deploy or rollback

After the live checks pass, run this single command from the build Mac's full Git checkout. Use the running tag first and the tag that was running before the switch second. Reverse them after a rollback. Use the current release tooling even when restoring an older image.

```sh
./deploy/mac-mini/finish-deploy.py "$image" "$previous"
```

The command uses the existing SSH alias `mac-mini` and Python 3 on both Macs. It checks the running image ID, tag, health and Git revision, then compares every file in the served `brand-hub.zip` with that commit. It uses no Brand Hub credentials.

Both hosts are checked before changes. The script discovers existing `brand-hub` installations under each `~/.orca/bots/*` in `skills`, `.agents/skills`, `.claude/skills` and `.codex/skills`. It counts aliases once and leaves other bots and skills alone. It upgrades recognized official releases, including standalone downloads, by swapping the complete directory and keeping a private backup outside skill discovery. The output shows each backup path. Already current copies stay untouched.

Use `--check` for a read-only comparison (exit 0 for current, 3 for pending, 1 for a failure) or `--sync-only` to synchronize without cleanup. Unrecognized edits, unavailable hosts and verification failures stop the release before cleanup. Preserve and reconcile any local edits, then repeat the command. A retry skips successful copies. Start a fresh bot session if the current one still has the previous skill in context.

## Image retention

The final step runs `clean-after-deploy.sh` on the Mac mini. It verifies the served package again, keeps the running image and at most one earlier revision for rollback, then prunes unused Brand Hub images, dangling layers and the build cache. It never deletes volumes or service images. Finally `colima ssh -p brand-hub -- sudo fstrim -av` returns the freed blocks to the Mac disk.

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
