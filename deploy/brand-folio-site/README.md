# Brand Folio public website

The informational site at https://brand-folio.app runs on Cloudflare Workers Static Assets. There is no Worker script, proxy to the private server, public registration or Stripe webhook. The Mac mini deployment runs separately. The five legacy URLs under `/postiz/` on the owner’s portfolio point here. Preserve the paths `/`, `/privacy`, `/terms` and `/data-deletion` for existing OAuth clients.

These pages describe the private installation. Review the separate commercial drafts in `docs/legal` before changing the audience or enabling sales. The public website has no application credentials. Keep workspace and bot keys out of this build.

## Publish from this directory

Run `python3 -B -m unittest test_site.py` with synthetic settings. Configure the following public values in your local shell. Never pass a credential or a signed URL. The redirect destination is visible to anyone following the link. Tailscale controls access at the destination.

| Variable | Published as |
| --- | --- |
| FOLIO_OWNER | Author name |
| FOLIO_OWNER_LEGAL | Data controller |
| FOLIO_OWNER_SITE | HTTPS link to the author |
| FOLIO_CONTACT | Public support and privacy address |
| FOLIO_APP_URL | Full HTTPS destination for the fixed /apri redirect |

Run `python3 -B build.py`. Review the generated files in `dist` before an authorized release with `wrangler deploy --config wrangler.jsonc`. The app logo and Google PNG come directly from the dashboard assets. The custom hostname is managed by this deployment. Leave the workers.dev route and preview URLs disabled.

Verify the four public URLs and both logo files over HTTPS. Check that /apri redirects to the private dashboard, and /hub/, /api/, /uploads/ and /mcp return 404. Use `wrangler rollback VERSION_ID` for an authorized rollback to a recorded version.
