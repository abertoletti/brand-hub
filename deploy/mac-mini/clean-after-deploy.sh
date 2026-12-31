#!/bin/sh
# Remote phase of finish-deploy.py, streamed to the Mac mini over SSH.
# Keeps the running Brand Folio image and at most one earlier revision for a
# rollback, removes every other brand-hub-app image, dangling layers and build
# cache, then returns the freed blocks to the Mac disk. Volumes (postgres,
# redis, temporal, uploads) and the service images are never touched.
# Use finish-deploy.py on the build Mac to include both hosts' bots.
set -eu
export PATH=$PATH:/opt/homebrew/bin:/usr/local/bin
cd "$HOME/Services/brand-hub"
export DOCKER_CONTEXT=colima-brand-hub
profile=${BRAND_HUB_COLIMA_PROFILE:-brand-hub}
revision='^brand-hub-app:[a-f0-9]{8,40}$'
app=$(./bh ps -q app)
current=$(docker inspect --format '{{.Config.Image}}' "$app")
test "$current" = "${1:?expected deployed brand-hub-app tag}"
echo "$current" | grep -Eq "$revision"
test "$(docker inspect --format '{{.State.Running}} {{.Image}}' "$app")" = "true $(docker image inspect --format '{{.Id}}' "$current")"
curl -fsS --max-time 10 http://127.0.0.1:4007/api/ >/dev/null
curl -fsS --max-time 10 http://127.0.0.1:4007/auth/login >/dev/null
skill=http://127.0.0.1:4007/hub/static/brand-hub.zip
if [ "${2:-}" = --package ]; then
  docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$app"
  exec curl -fsS --max-time 15 --max-filesize 2097152 "$skill"
fi
# Refuse the old cleanup-only workflow and a switch during synchronization.
expected=${BRAND_HUB_SKILL_SHA256:?Run deploy/mac-mini/finish-deploy.py from the build checkout}
test "$(curl -fsS --max-time 15 --max-filesize 2097152 "$skill" | shasum -a 256 | cut -d' ' -f1)" = "$expected"
# The rollback image is the one named, otherwise the newest other revision.
tags() { docker image ls --format '{{.CreatedAt}}	{{.Repository}}:{{.Tag}}' brand-hub-app | sort -r | cut -f2; }
previous=${2:-$(tags | grep -E "$revision" | grep -vxF "$current" | head -n 1 || true)}
if [ -n "$previous" ]; then
  echo "$previous" | grep -Eq "$revision"
  test "$previous" != "$current"
  docker image inspect "$previous" >/dev/null
fi
for image in $(tags); do
  [ "$image" != "$current" ] && [ "$image" != "$previous" ] || continue
  # Untagged layers have no name to remove; the dangling prune below takes them.
  [ "${image#*:}" != '<none>' ] || continue
  docker image rm "$image"
done
# Only untagged images no container uses. Never volumes, never --all.
docker image prune -f >/dev/null
docker builder prune -af >/dev/null
test "$(tags | sort)" = "$(printf '%s\n' "$current" $previous | sort)"
echo "Kept $current${previous:+ and rollback $previous}"
docker system df
colima ssh -p "$profile" -- sudo fstrim -av
