#!/bin/sh
# Run against the Docker context selected by the operator.
set -eu
image=${1:?Supply the local Brand Folio image tag}
docker image inspect "$image" >/dev/null
name=brandhub-check-$(openssl rand -hex 6)
docker network create --internal "$name" >/dev/null
cleanup() {
  docker rm -fv "$name-app" "$name-db" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null
}
trap cleanup EXIT
trap 'exit 1' INT TERM
docker run --name "$name-db" --network "$name" -d --pull never \
  -e POSTGRES_PASSWORD=fixture postgres:17-alpine >/dev/null
i=0
until docker exec "$name-db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; do
  i=$((i+1))
  [ "$i" -lt 40 ] || exit 1
  sleep 1
done
docker run --name "$name-app" --network "$name" --pull never \
  -e DATABASE_URL="postgresql://postgres:fixture@$name-db:5432/postgres" \
  -e NEXT_PUBLIC_BACKEND_URL=http://localhost:3000/api \
  -e FRONTEND_URL=http://localhost:3000 -e STORAGE_PROVIDER=local \
  -e JWT_SECRET=fixture -e BRAND_HUB_TEST_DB=disposable \
  -e UPLOAD_DIRECTORY=/uploads -e NEXT_PUBLIC_UPLOAD_STATIC_DIRECTORY=uploads \
  "$image" sh -ec '
    command -v pm2
    command -v pm2-runtime
    test -r /etc/fonts/fonts.conf
    node --test deploy/dependencies.test.cjs
    FRONTEND_URL=https://hub.example.org node --test deploy/mac-mini/*.test.cjs
    node --test deploy/railway/temporal.test.cjs
    pnpm exec prisma db push --skip-generate --schema libraries/nestjs-libraries/src/database/prisma/schema.prisma
    cd /opt/postiz-railway/hub
    node --test *.test.cjs
    node mcp.integration.cjs
    node deletion.integration.cjs
    node lifecycle.integration.cjs
    node erasure.integration.cjs
    node profiles.integration.cjs
    node plans.integration.cjs
  '
