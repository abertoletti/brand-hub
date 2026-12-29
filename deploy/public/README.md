# Public server

This folder installs Brand Hub on its own internet-facing server. The private installation on the Mac mini uses other files, other secrets, another database and [another release script](../mac-mini/README.md). Nothing here reads or changes it.

The stack is the same image plus a proxy that obtains HTTPS certificates. Compared to the private installation it encrypts channel tokens in the database, limits sign-in requests, erases deleted accounts, keeps logs for at most 30 days and makes encrypted daily backups.

## Before you start

- An ARM64 server with Ubuntu 24.04, 6 GB of memory and at least 60 GB of disk.
- Ports 22, 80 and 443 open in the provider's firewall. On Oracle Cloud add ingress rules for 80 and 443 to the security list of the subnet.
- A DNS record that points the host name to the server.
- Accounts used only for this installation: a Cloudflare R2 bucket with a public read address, an email provider and the developer apps of each platform. Never reuse the bucket of the private installation: erasing a deleted account also erases its files.

## Install

1. From a clean checkout on the build Mac run `./deploy/public/release.py <user@server> --identity <key> --files-only`.
2. On the server run `cd brand-hub && sudo ./setup.sh <host name>`. It creates `.env` and `backup.env` with new secrets and never replaces existing ones.
3. Copy both files to a password manager. A backup cannot be opened without the password in `backup.env`.
4. Fill the empty settings in `.env`. Leave `DISABLE_REGISTRATION=true`. Choose the media storage now: changing it later leaves earlier files behind when an account is erased.
5. On the build Mac, at the current `origin/main`, run `./deploy/public/release.py <user@server> --identity <key>`.
6. Open the site at once and create the owner account. With registration closed only the first account is accepted, whoever creates it. Do not delete that account while it is the only one: when it is erased the next visitor could register.

To open registration, set `DISABLE_REGISTRATION=false`, `TERMS_URL` and `PRIVACY_URL`, then run `docker compose up -d`. Configure email first: without a provider new accounts are not asked to confirm their address.

## Release

`release.py` builds the commit in a temporary VM, runs the same image tests as the private release, transfers the image, makes a backup and switches. If the new version is not healthy the previous image and server files come back and the command fails. The database is never restored automatically.

## Settings

| Setting | Effect |
| --- | --- |
| `BRAND_HUB_ERASE_DELETED_DAYS` | Days from 1 to 6 before a deleted account is erased for good, with its workspace, files, credentials and history. Without it nothing is erased, as on the private installation |
| `PUBLIC_INSTANCE` | Set in `compose.yaml`. A channel can only be stored by the person who started the connection, the public API offers connect links instead of direct sign-in URLs, and files without an owner are never listed |
| `TERMS_URL`, `PRIVACY_URL` | Links under the sign-in form, shown when both are set |
| `ENCRYPTION_KEY` | Encrypts channel tokens. Losing it means connecting every channel again |

Leave `NEXT_PUBLIC_FACEBOOK_PIXEL` and `NEXT_PUBLIC_GTM_ID` out. `STRIPE_PUBLISHABLE_KEY` also loads the Dub attribution script, which stores its own cookies. The legal drafts promise technical cookies only, so resolve that before turning billing on. Redeemed promotional codes are erased with their workspace, so they would need a separate record too.

## Backups

A timer runs `backup.sh` every night at 03:30. It stores the databases, the private images and `.env` with restic, removes copies older than 28 days and checks the archive. Set `RESTIC_REPOSITORY` in `backup.env` to a private S3-compatible bucket, with its access keys, so a copy exists outside the server. Publishing media on R2 are not included.

Check the last run with `systemctl status brand-hub-backup`. To restore, stop the app first:

```sh
sudo -s
set -a; . ./backup.env; set +a
restic restore latest --target /var/tmp/restore
docker compose stop proxy app temporal
# Then load databases.sql into an empty postgres volume and copy the uploads.
```

An account deleted after that copy comes back with it. Delete it again before opening the site.
