#!/bin/sh
# Prepare a fresh Ubuntu 24.04 server. Safe to run again: it never replaces
# existing settings or secrets. Usage: sudo ./setup.sh hub.example.com
set -eu
domain=${1:?Supply the public host name}
[ "$(id -u)" = 0 ] || { echo 'Run with sudo' >&2; exit 1; }
cd "$(dirname "$0")"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
command -v docker >/dev/null || apt-get install -yq docker.io
docker compose version >/dev/null 2>&1 || apt-get install -yq docker-compose-v2
apt-get install -yq openssl restic unattended-upgrades
# The user who releases a new version runs Docker without sudo.
[ -z "${SUDO_USER:-}" ] || usermod -aG docker "$SUDO_USER"

if [ ! -e /swapfile ] && [ -z "$(swapon --noheadings)" ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# Logs of the system and of every container leave after 30 days at most.
mkdir -p /etc/systemd/journald.conf.d
printf '[Journal]\nStorage=persistent\nSystemMaxUse=2G\nMaxFileSec=1day\nMaxRetentionSec=29day\n' \
  > /etc/systemd/journald.conf.d/brand-hub.conf
systemctl restart systemd-journald

# Containers never need the cloud metadata of the server. DNS stays reachable.
cat > /etc/systemd/system/brand-hub-metadata.service <<'UNIT'
[Unit]
Description=Block cloud metadata for containers
After=docker.service
PartOf=docker.service
[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh -c 'iptables -C DOCKER-USER -d 169.254.169.254 -p tcp --dport 80 -j REJECT 2>/dev/null || iptables -I DOCKER-USER -d 169.254.169.254 -p tcp --dport 80 -j REJECT'
[Install]
WantedBy=docker.service
UNIT
systemctl daemon-reload
systemctl enable --now brand-hub-metadata.service

umask 077
secret() { openssl rand -base64 32; }
if [ ! -e .env ]; then
  sed -e "s|^BRAND_HUB_DOMAIN=.*|BRAND_HUB_DOMAIN=$domain|" \
    -e "s|^JWT_SECRET=.*|JWT_SECRET=$(openssl rand -hex 48)|" \
    -e "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=$(secret)|" \
    -e "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" env.example > .env.new
  mv .env.new .env
fi
if [ ! -e backup.env ]; then
  printf '# Encrypted backups. Use an S3-compatible address to keep them off this server.\nRESTIC_REPOSITORY=/var/backups/brand-hub\nRESTIC_PASSWORD=%s\n' "$(secret)" > backup.env
fi
[ -z "${SUDO_USER:-}" ] || chown "$SUDO_USER" .env backup.env

here=$(pwd)
cat > /etc/systemd/system/brand-hub-backup.service <<UNIT
[Unit]
Description=Brand Folio backup
After=docker.service
[Service]
Type=oneshot
ExecStart=$here/backup.sh
UNIT
cat > /etc/systemd/system/brand-hub-backup.timer <<UNIT
[Unit]
Description=Daily Brand Folio backup
[Timer]
OnCalendar=*-*-* 03:30
Persistent=true
[Install]
WantedBy=timers.target
UNIT
chmod 644 /etc/systemd/system/brand-hub-backup.*
systemctl daemon-reload
systemctl enable --now brand-hub-backup.timer
echo 'Server ready. Copy .env and backup.env to a password manager, then release a version.'
