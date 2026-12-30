# Temporary copy for the platform reviewers

Meta's reviewers have to open Brand Folio, and the private installation is only reachable through Tailscale. This copy runs on the same Mac mini at https://app.brand-folio.app until the review ends. Customers will use the [public server](../../public/README.md).

It has its own containers, network, database, files and secrets under the Compose project `brand-folio-review`, in `~/Services/brand-folio-review`. Only the credentials of the Meta app are the same, because that app is under review. Memory limits and `oom_score_adj` protect the private installation. No port is opened on the Mac mini or on the router: Cloudflare Tunnel connects from the inside.

Never start `deploy/public/compose.yaml` on the Mac mini. Its project is called `brand-hub`, like the private one, and would replace those containers.

## Install

1. Build and test the image from a clean revision, tag it `brand-folio-review:<revision>` and load it with `docker save` and `docker load`. The release scripts of the private installation only look at `brand-hub-app` images.
2. Copy `compose.yaml`, `headers.conf` and `../../public/nginx.conf` to `~/Services/brand-folio-review`.
3. Create `.env` there with mode 600: `BRAND_FOLIO_REVIEW_IMAGE`, `TUNNEL_TOKEN`, `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` and new values for `JWT_SECRET`, `ENCRYPTION_KEY` and `POSTGRES_PASSWORD`, made as in [setup.sh](../../public/setup.sh).
4. Run `docker --context colima-brand-hub compose up -d postgres redis temporal app` in that folder, without the tunnel.
5. Create the reviewer account from the Mac mini. Registration accepts only the first account, so do it before the address is public.
6. Start the tunnel with `docker --context colima-brand-hub compose up -d` and check that a second registration is refused.

Add `https://app.brand-folio.app/integrations/social/facebook` and `/integrations/social/instagram` to the redirects of the Meta app.

## Remove

With the owner's agreement, run `docker --context colima-brand-hub compose down --volumes` in that folder, then remove the folder and the `brand-folio-review` images. Delete the tunnel on Cloudflare, or point `app.brand-folio.app` to the public server.
