FROM node:26.13.1-bookworm-slim AS source
ARG NEXT_PUBLIC_VERSION
ENV NEXT_PUBLIC_VERSION=$NEXT_PUBLIC_VERSION
RUN apt-get update && apt-get install -y --no-install-recommends \
    g++ \
    make \
    python3-pip \
    bash \
    nginx \
&& rm -rf /var/lib/apt/lists/*

RUN addgroup --system www \
 && adduser --system --ingroup www --home /www --shell /usr/sbin/nologin www \
 && mkdir -p /www \
 && chown -R www:www /www /var/lib/nginx


WORKDIR /app

COPY package.json ./
RUN npm --no-update-notifier --no-fund --global install "$(node -p "require('./package.json').packageManager")" pm2
# The Hub, CLI and agent skill ship together in the production stage.
# Updating these files only needs to rebuild the agent package and its checks.
COPY --exclude=deploy/railway/hub --exclude=skills/brand-hub --exclude=apps/cli/brandhub.mjs . /app
COPY deploy/railway/hub/public/logo.svg /app/deploy/railway/hub/public/logo.svg
COPY var/docker/nginx.conf /etc/nginx/nginx.conf

RUN pnpm install --frozen-lockfile
RUN node deploy/railway/icons.cjs
RUN NODE_OPTIONS="--max-old-space-size=4096" pnpm run build

CMD ["sh", "-c", "nginx && pnpm run pm2"]

FROM source AS production
ENV BRAND_HUB_MODULE=/opt/postiz-railway/hub/server.cjs

RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

COPY deploy/railway/cookie-domains.test.cjs deploy/railway/internal-ai.test.cjs /opt/postiz-railway/
COPY deploy/railway/meta-analytics.test.cjs /opt/postiz-railway/
COPY deploy/railway/ecosystem.config.cjs deploy/railway/reduce-process-overhead.cjs /opt/postiz-railway/
COPY deploy/railway/hub /opt/postiz-railway/hub
COPY deploy/railway/hub/fonts /usr/local/share/fonts/brand-hub
COPY skills/brand-hub /app/skills/brand-hub
COPY apps/cli/brandhub.mjs /opt/postiz-railway/hub/public/brandhub.mjs
COPY deploy/railway/package-agents.py /opt/postiz-railway/
RUN python3 /opt/postiz-railway/package-agents.py \
 && node --check /opt/postiz-railway/hub/public/brandhub.mjs \
 && node --check /opt/postiz-railway/hub/public/agents.js \
 && node /opt/postiz-railway/cookie-domains.test.cjs \
 && node --test /opt/postiz-railway/meta-analytics.test.cjs \
 && node /opt/postiz-railway/internal-ai.test.cjs \
 && node /opt/postiz-railway/reduce-process-overhead.cjs \
 && node --test /opt/postiz-railway/hub/domain.test.cjs \
 && node --test /opt/postiz-railway/hub/mcp.test.cjs \
 && node --test /opt/postiz-railway/hub/discovery.test.cjs \
 && node --test /opt/postiz-railway/hub/credentials.test.cjs \
 && node --check /opt/postiz-railway/hub/credentials.cjs \
 && node --check /opt/postiz-railway/hub/connections.cjs \
 && node --check /opt/postiz-railway/hub/public/connections.js \
 && node /opt/postiz-railway/hub/artwork.test.cjs \
 && node --test /opt/postiz-railway/hub/profiles.test.cjs \
 && node --check /opt/postiz-railway/hub/public/profiles.js \
 && node --check /opt/postiz-railway/hub/server.cjs \
 && node --check /opt/postiz-railway/hub/public/app.js \
 && nginx -t

CMD ["sh", "-c", "unset PORT; nginx && pnpm run pm2"]
