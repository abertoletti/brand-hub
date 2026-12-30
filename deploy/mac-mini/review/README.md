# Temporary copy for the platform reviewers

Meta's reviewers have to open Brand Folio, and the private installation is only reachable through Tailscale. This copy runs on the same Mac mini at https://app.brand-folio.app until the review ends. Customers will use the [public server](../../public/README.md).

It has its own containers, network, database, files and secrets under the Compose project `brand-folio-review`, in `~/Services/brand-folio-review`. Only the credentials of the Meta app are the same, because that app is under review. Memory limits, `oom_score_adj` and `isolate.sh` protect the private installation. No port is opened on the Mac mini or on the router: Cloudflare Tunnel connects from the inside.

Never start `deploy/public/compose.yaml` on the Mac mini. Its project is called `brand-hub`, like the private one, and would replace those containers.

## Install

1. Build and test the image from a clean revision, tag it `brand-folio-review:<revision>` and load it with `docker save` and `docker load`. The release scripts of the private installation only look at `brand-hub-app` images.
2. Create a Cloudflare Tunnel with one public host name, `app.brand-folio.app` to `http://app:5000`, and its proxied DNS record.
3. Copy `compose.yaml`, `headers.conf` and `../../public/nginx.conf` to `~/Services/brand-folio-review`.
4. Create `.env` there with mode 600: `BRAND_FOLIO_REVIEW_IMAGE`, `TUNNEL_TOKEN`, `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` and new values for `JWT_SECRET`, `ENCRYPTION_KEY` and `POSTGRES_PASSWORD`, made as in [setup.sh](../../public/setup.sh).
5. From the build Mac run `ssh mac-mini 'PATH=/opt/homebrew/bin:$PATH colima ssh -p brand-hub -- sudo sh -s' < isolate.sh`. Containers can otherwise reach the private installation, SSH and Tailscale through the Mac. The rules come back after a restart.
6. Start `postgres`, `redis`, `temporal` and `app` with `DISABLE_REGISTRATION=false`, without the tunnel. No port is published, so nobody can reach it yet.
7. Create two accounts by sending `email`, `password`, `company` and `provider: "LOCAL"` to `http://localhost:5000/api/auth/register` with `docker compose exec app node`: one of the owner, never shared, and one for the reviewers. If the reviewers delete theirs, the first one keeps registration closed.
8. Start the app again without that variable, check that a registration is refused, then run `docker --context colima-brand-hub compose up -d` to open the tunnel.

Cloudflare's free plan accepts uploads up to 100 MB.

Add `https://app.brand-folio.app/integrations/social/facebook` and `/integrations/social/instagram` to the redirects of the Meta app.

## Remove

With the owner's agreement, run `docker --context colima-brand-hub compose down --volumes` in that folder, then remove the folder and the `brand-folio-review` images and pass `remove` to `isolate.sh` (`sudo sh -s remove`). Delete the tunnel on Cloudflare, or point `app.brand-folio.app` to the public server.
