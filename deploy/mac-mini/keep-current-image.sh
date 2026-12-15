#!/bin/sh
# Run only after smoke tests on the Mac mini. Never prune unrelated images.
set -eu
cd "$HOME/Services/brand-hub"
export DOCKER_CONTEXT=colima-brand-hub
app=$(./bh ps -q app)
current=$(docker inspect --format '{{.Config.Image}}' "$app")
test "$current" = "${1:?expected deployed brand-hub-app tag}"
echo "$current" | grep -Eq '^brand-hub-app:[a-f0-9]{8,40}$'
test "$(docker inspect --format '{{.State.Running}} {{.Image}}' "$app")" = "true $(docker image inspect --format '{{.Id}}' "$current")"
curl -fsS --max-time 10 http://127.0.0.1:4007/api/ >/dev/null
curl -fsS --max-time 10 http://127.0.0.1:4007/auth >/dev/null
images=$(docker image ls --format '{{.Repository}}:{{.Tag}}' brand-hub-app)
for image in $images; do
  [ "$image" != "$current" ] || continue
  echo "$image" | grep -Eq '^brand-hub-app:[a-f0-9]{8,40}$' || continue
  docker image rm "$image"
done
test "$(docker image ls --format '{{.Repository}}:{{.Tag}}' brand-hub-app)" = "$current"
