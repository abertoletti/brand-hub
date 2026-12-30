# Mac mini deployment

Run one command on the build Mac after the owner has authorized the production release. Use a clean, full Git checkout at the current `origin/main`. Merging a pull request runs CI only.

```sh
./deploy/mac-mini/deploy.py --deploy
```

For a read-only live check use `./deploy/mac-mini/deploy.py --check`. It exits with 0 for a healthy, synchronized release, 3 for pending skill updates or 1 on failure. For a local rehearsal of the build and image tests use `./deploy/mac-mini/deploy.py --build-only` from any clean commit. This mode discards the image and does not connect to the Mac mini.

## Prerequisites

- The Apple Silicon build Mac needs Git, Python 3.9+, Docker, Colima, gzip and the existing noninteractive SSH alias `mac-mini`. The temporary VM uses 4 CPUs, 9 GiB RAM and 42 GiB disk.
- The Mac mini has the Compose wrapper `~/Services/brand-hub/bh`, host-managed Compose files and private `.env`, the Docker context `colima-brand-hub`, `/usr/bin/python3`, Node, and the installed CLI in `~/.local/bin/brandhub`. The existing `~/GrowthAnalyst/bin/brandhub` launcher provides authenticated read-only probes using its dedicated agent key. No credentials travel through the build Mac.
- This upgrades an existing healthy installation. Keep the public HTTPS address reachable from the Mac mini. Review database changes for compatibility with the previous app and apply any required host configuration before deploying. The script changes only `BRAND_HUB_APP_IMAGE` in the host environment.

## Release sequence

1. Check the Git revision, live image, services, client downloads and installed bot skills. Releasing the active revision again verifies it and retries synchronization and retention without restarting the app.
2. Build an ARM64 image labeled with the full commit from `git archive` in a temporary Colima profile. Run `test-image.sh` against that image and a disposable PostgreSQL instance. The build profile is removed on exit.
3. Lock the release on the Mac mini. Confirm the original app is still running, stream the tested image through SSH and verify its image ID, platform and revision. Back up the environment, Compose files, installed CLI, database and uploads under `~/Services/brand-hub/backups/pre-deploy-*`. Decode the dump with `pg_restore`, read the uploads archive and verify checksums before switching.
4. Recheck `origin/main`. Atomically replace the image tag and run `./bh up -d --no-deps --no-build --pull never app`. Confirm that PostgreSQL, Redis, Temporal and persistent mounts are unchanged. Check all three PM2 processes, local and public endpoints, login redirects, OAuth metadata, authenticated MCP discovery and the published downloads. Install only the CLI verified against Git.
5. Synchronize skills on both Macs. Only after an explicit success response from the build Mac and a final live check does the Mac mini commit the release. Image cleanup runs last.

## Automatic rollback and recovery

Before the switch, an error leaves the application in place. During the switch, failed startup, live checks, download verification, skill synchronization or a lost controller before confirmation trigger rollback on the Mac mini. The host reselects the previous image, restores the previous CLI if needed and checks the old app. It records the result in `release.json` in the backup directory. A rolled-back deployment exits unsuccessfully even when recovery succeeds.

The rollback covers the application and CLI. It never restores PostgreSQL or uploads automatically, since that could erase newer writes. A rollback that cannot be verified requires operator attention. Keep the private backup and inspect the service before another attempt. If the SSH connection was lost, check `release.json` and run `--check` after reconnecting. Use the synchronization command below for any client left offline. A retention failure after confirmation leaves the verified app running. Repeat the deploy command on the same revision to finish cleanup.

Run the synthetic suite with `python3 -B -m unittest discover -s deploy/mac-mini -p 'test_*.py'`. The tests use isolated bot directories, a simulated Mac mini, synthetic credentials and disposable service fixtures.

## Finish a deploy or rollback

The deploy command invokes this step automatically. For a recovery retry, use the running tag first and the desired retained tag second from the build Mac.

```sh
./deploy/mac-mini/finish-deploy.py "$image" "$previous"
```

The command uses the existing SSH alias `mac-mini` and Python 3 on both Macs. It checks the running image ID, tag, health and Git revision, then compares every file in the served `brand-hub.zip` with that commit. It uses no Brand Folio credentials.

Both hosts are checked before changes. The script discovers existing `brand-hub` installations under each `~/.orca/bots/*` in `skills`, `.agents/skills`, `.claude/skills` and `.codex/skills`. It counts aliases once and leaves other bots and skills alone. It upgrades recognized official releases, including standalone downloads, by swapping the complete directory and keeping a private backup outside skill discovery. The output shows each backup path. Already current copies stay untouched.

Use `--check` for a read-only comparison (exit 0 for current, 3 for pending, 1 for a failure) or `--sync-only` to synchronize without cleanup. Unrecognized edits, unavailable hosts and verification failures stop the release before cleanup. Preserve and reconcile any local edits, then repeat the command. A retry skips successful copies. Start a fresh bot session if the current one still has the previous skill in context.

## Backup retention

After a confirmed release the Mac mini keeps only the backup made by that release and deletes the earlier `pre-deploy-*` folders, which hold credentials and database copies. A failed or rolled-back release deletes nothing. To keep a backup for longer, rename its folder without that prefix. The remaining copy is on the same disk as the live data.

## Image retention

The final step runs `clean-after-deploy.sh` on the Mac mini. It verifies the served package again, keeps the running image and at most one earlier revision for rollback, then prunes unused Brand Folio images, dangling layers and the build cache. It never deletes volumes or service images. Finally `colima ssh -p brand-hub -- sudo fstrim -av` returns the freed blocks to the Mac disk.

Do not leave build cache behind either. Build each release in a temporary Colima profile and delete it with `colima delete -f <profile>` once the image is transferred. On a build profile you keep, run `docker builder prune -af` after `docker save`.

## Mobile store analytics

See [App Store Connect and Google Play](STORES.md) for the read-only credential directory, Apple request helper, report bindings and verification. Include the store mount from the tracked Compose file when upgrading an existing installation. Keep local credentials separate from the build context.

## Direct agent connections

Use the standard Brand Folio MCP endpoint at `/api/mcp` and the same dedicated agent key as the CLI. Authorization is enforced by Brand Folio. The server exposes the allowed tools and enforces the same policy for individual calls and file transfers. The old Growth Analyst stdio server is no longer part of the distribution.

### Migrate a running Growth Analyst

1. Deploy the tested image before changing any host registration. Keep the existing connector running during the migration. Existing keys retain their grants. Identify the correct key using the owner’s key inventory. Never guess from a display name.
2. In **Agenti e API → Chiavi e permessi** edit that key, choose **Growth Analyst**, check the brands and save. This changes the two clients together. The preset grants SEO goal edits and analytics reads. Choosing Google properties, assigning apps, importing reports and publishing remain disabled.
3. Use the existing private key reference in a client supporting a Bearer token over Streamable HTTP. Use the instance URL from **Connessione MCP**. Never put secrets in a URL, a shell command or the repository. Workspace OAuth has broader rights. If the bot only accepts a URL or browser login, configure the HTTP server through a supported client the bot inherits with a dedicated credential. Verify that inheritance is scoped to the intended bot before switching.
4. Compare `brandhub status` and `brandhub tools` against direct `brandStatus` and `tools/list` for exactly the same profile. Check allowed brands and versions. Run the read-only workflow in the installed skill, including `brandStoreApps`, `brandStoreStatus` and `brandStoreReport`. Verify that `brandStoreAssign`, `brandStoreSync`, `brandSearchConnect`, `brandAnalyticsConnect` and publishing are absent. Test refusals with disposable fixtures only.
5. Remove the old command registration only after the direct client works in a new chat. Keep one active connection. Preserve the private key file used by the CLI. Verify the downloadable CLI and skill and replace stale installed references. If the client fails, keep the narrower key and use the CLI while repairing the connection. Revoke affected scoped keys before rolling back to a server that does not understand these permissions.
