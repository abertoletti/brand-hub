FROM node:26.13.1-bookworm-slim AS runtime
ARG NEXT_PUBLIC_VERSION
ENV NEXT_PUBLIC_VERSION=$NEXT_PUBLIC_VERSION
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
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
COPY var/docker/nginx.conf /etc/nginx/nginx.conf
# Usage statistics these packages send to their makers unless told not to
ENV COPILOTKIT_TELEMETRY_DISABLED=true MASTRA_TELEMETRY_DISABLED=true NEXT_TELEMETRY_DISABLED=1

# The build environment, also used as the devcontainer image. The compiler
# toolchain only serves native modules during pnpm install.
FROM runtime AS source
RUN apt-get update && apt-get install -y --no-install-recommends \
    g++ \
    make \
    python3-pip \
&& rm -rf /var/lib/apt/lists/*
# The Hub, CLI and agent skill ship together in the production stage.
# Updating these files only needs to rebuild the agent package and its checks.
COPY --exclude=deploy/railway/hub --exclude=skills/brand-hub --exclude=apps/cli/brandhub.mjs . /app
COPY deploy/railway/hub/public/logo.svg /app/deploy/railway/hub/public/logo.svg

RUN pnpm install --frozen-lockfile
RUN node deploy/railway/icons.cjs
# The Next.js build cache only speeds up a later build. next start recreates
# the runtime folders it needs.
RUN NODE_OPTIONS="--max-old-space-size=4096" pnpm run build \
 && rm -rf apps/frontend/.next/cache

CMD ["sh", "-c", "nginx && pnpm run pm2"]

# The runtime without the compiler toolchain. node_modules files are hardlinks
# into the pnpm store, which the default command's pnpm dlx prisma reads, so
# both and the pnpm cache travel in one tar stream: separate COPY steps would
# store the 3 GB of packages twice.
FROM runtime AS production
ENV BRAND_HUB_MODULE=/opt/postiz-railway/hub/server.cjs
# Networks nobody uses here yet, left out of the list of networks to connect.
# Take one out once its developer app is configured.
ENV HIDDEN_PROVIDERS=bluesky,devto,discord,dribbble,gmb,hashnode,instagram-standalone,kick,lemmy,linkedin,linkedin-page,listmonk,mastodon,medium,mewe,moltbook,nostr,pinterest,reddit,skool,slack,telegram,threads,tiktok,tumblr,twitch,vk,whop,wordpress,wrapcast
RUN --mount=type=bind,from=source,target=/source \
    tar -C /source -cf - app root/.local/share/pnpm root/.cache | tar -C / -xpf -

RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

COPY deploy/railway/cookie-domains.test.cjs deploy/railway/internal-ai.test.cjs /opt/postiz-railway/
COPY deploy/railway/meta-analytics.test.cjs deploy/railway/internal-requests.test.cjs /opt/postiz-railway/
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
 && node --test /opt/postiz-railway/internal-requests.test.cjs \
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
 && node --check /opt/postiz-railway/hub/public/trash.js \
 && node --check /opt/postiz-railway/hub/lifecycle.cjs \
 && node --check /opt/postiz-railway/hub/trash.cjs \
 && node --check /opt/postiz-railway/hub/erasure.cjs \
 && nginx -t

CMD ["sh", "-c", "unset PORT; nginx && pnpm run pm2"]
