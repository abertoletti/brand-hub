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

Every successful deployment ends with the following command from the build checkout, after the production checks above pass.

```sh
ssh mac-mini "export PATH=/opt/homebrew/bin:/usr/local/bin:\$PATH; sh -s -- $image" < deploy/mac-mini/keep-current-image.sh
```

Keep only the running Brand Hub release on the Mac mini. The script checks the expected tag, running image ID and HTTP endpoints before removing obsolete Brand Hub revision tags. It leaves service images, other projects and volumes alone. After cleanup, a rollback requires transferring or rebuilding the prior revision before switching the image setting.
