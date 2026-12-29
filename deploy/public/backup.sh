#!/bin/sh
# Encrypted daily copy of the databases, private images and settings. Copies
# older than 28 days are removed, so erased accounts leave the backups in time.
set -eu
[ "$(id -u)" = 0 ] || { echo 'Run with sudo' >&2; exit 1; }
cd "$(dirname "$0")"
set -a; . ./backup.env; set +a
export RESTIC_CACHE_DIR=/var/cache/restic
umask 077
restic cat config >/dev/null 2>&1 || restic init
work=$(mktemp -d /var/tmp/brand-hub-backup.XXXXXX)
trap 'rm -rf "$work"' EXIT
# A dump that stops halfway fails here and never becomes a backup.
docker compose exec -T postgres pg_dumpall -U brandhub </dev/null > "$work/databases.sql"
tail -c 200 "$work/databases.sql" | grep -q 'database cluster dump complete'
uploads=$(docker volume inspect -f '{{.Mountpoint}}' brand-hub_uploads)
cp .env "$work/env"
cd "$work"
restic backup --quiet --host brand-hub --tag daily databases.sql env "$uploads"
restic forget --quiet --host brand-hub --group-by host --keep-within 28d --prune
restic check --quiet
cd - >/dev/null
# The process manager keeps its own copy of the logs inside the container.
docker compose exec -T app pm2 flush >/dev/null </dev/null || echo 'Could not clear the process logs' >&2
echo 'Backup complete'
