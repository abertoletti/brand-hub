# Brand Folio runtime

The root Dockerfile builds the frontend, backend and orchestration worker from source. The production stage bundles the [agent tools](../../docs/agents/README.md), CLI and skill and runs regression tests. Use the [Mac mini release procedure](../mac-mini/README.md) for the always-on instance. This directory name is retained for Compose compatibility.

## Run Brand Folio locally

With Docker running, build the fork and start the stack from the repository
root. Keep the existing `deploy/railway/.env` when
rebuilding a workspace so its encrypted OAuth credentials can still be read.
For a new workspace, create that file with a unique `BRAND_HUB_LOCAL_JWT_SECRET`
and set any OAuth client variables there.

```sh
docker compose --env-file deploy/railway/.env -f deploy/railway/compose.local.yaml up -d --build
```

Open [Brand Folio](http://localhost:4007/hub/) and register a local account.
PostgreSQL, Redis, and uploads have dedicated local volumes. Temporal
stores its state in the local PostgreSQL server. The app is available
on loopback, with development credentials and an empty workspace on
first launch. Social connections and publishing require provider
credentials and callback URLs for the local instance.

Rebuild with `up -d --build` after source changes. The optional
`build-local-source.ps1` helper builds the production image from a clean Git
snapshot using PowerShell 7.4 or later. Use `-Revision` to select a commit, then
start Compose with `up -d --no-build` to run that image. To stop the stack
and keep its local data, run:

```sh
docker compose --env-file deploy/railway/.env -f deploy/railway/compose.local.yaml stop
```

### LinkedIn

Follow [LinkedIn setup](hub/README.md#linkedin-setup). In `deploy/railway/.env` prefix the server variables with `BRAND_HUB_LOCAL_`, for example `BRAND_HUB_LOCAL_LINKEDIN_PAGE_CLIENT_ID`. Register the callback for each enabled kind on the exact local origin.

### Test a real YouTube connection on localhost

In a development Google Cloud project, enable the YouTube Data API v3 and the
YouTube Analytics API. Create an OAuth client of type Web application, add your
Google account as a test user if the consent screen is in Testing, and allow
this redirect URI exactly:

```text
http://localhost:4007/integrations/social/youtube
```

Set the client credentials in the Git-ignored `deploy/railway/.env` file:

```dotenv
BRAND_HUB_LOCAL_YOUTUBE_CLIENT_ID=
BRAND_HUB_LOCAL_YOUTUBE_CLIENT_SECRET=
```

Apply the credentials using the existing local stack and volumes:

```sh
docker compose --env-file deploy/railway/.env -f deploy/railway/compose.local.yaml up -d
```

Sign in to Brand Folio with your local account, then open **Impostazioni → Accessi social → Aggiungi credenziale**
and authorize the Google account that manages the YouTube channel. Refresh the
inventory and assign the channel to a brand to test the linking flow.

## Preview a build from the fork's source

Build the current source and start the separate preview on port 4008:

```sh
docker compose --env-file deploy/railway/.env -f deploy/railway/compose.local.yaml -f deploy/railway/compose.source-trial.yaml up -d --build
```

The preview uses its own database, Redis and upload volumes. Use synthetic
accounts and files. The preview blocks outbound traffic and runs the frontend
and API without the background publishing worker.
