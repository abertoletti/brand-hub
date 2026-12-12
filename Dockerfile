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
COPY . /app
COPY var/docker/nginx.conf /etc/nginx/nginx.conf

RUN pnpm install --frozen-lockfile
RUN NODE_OPTIONS="--max-old-space-size=4096" pnpm run build

CMD ["sh", "-c", "nginx && pnpm run pm2"]

FROM source AS production

RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*

COPY deploy/railway/cookie-domains.test.cjs deploy/railway/disable-internal-ai.cjs deploy/railway/internal-ai.test.cjs /opt/postiz-railway/
COPY deploy/railway/brand-hub-backend-copy.cjs /opt/postiz-railway/
COPY deploy/railway/patch-meta-analytics.cjs deploy/railway/meta-analytics.test.cjs /opt/postiz-railway/
COPY deploy/railway/ecosystem.config.cjs deploy/railway/reduce-process-overhead.cjs /opt/postiz-railway/
COPY deploy/railway/hub /opt/postiz-railway/hub
COPY deploy/railway/install-hub.cjs /opt/postiz-railway/
COPY deploy/railway/unify-postiz-ui.cjs deploy/railway/brand-hub-native-ui.cjs deploy/railway/brand-hub-native-ui.test.cjs /opt/postiz-railway/
RUN node /opt/postiz-railway/cookie-domains.test.cjs \
 && node /opt/postiz-railway/brand-hub-backend-copy.cjs \
 && node /opt/postiz-railway/patch-meta-analytics.cjs \
 && node --test /opt/postiz-railway/meta-analytics.test.cjs \
 && node /opt/postiz-railway/disable-internal-ai.cjs \
 && node /opt/postiz-railway/internal-ai.test.cjs \
 && node --test /opt/postiz-railway/brand-hub-native-ui.test.cjs \
 && node /opt/postiz-railway/unify-postiz-ui.cjs \
 && node /opt/postiz-railway/reduce-process-overhead.cjs \
 && node --test /opt/postiz-railway/hub/domain.test.cjs \
 && node --test /opt/postiz-railway/hub/mcp.test.cjs \
 && node --test /opt/postiz-railway/hub/discovery.test.cjs \
 && node --test /opt/postiz-railway/hub/credentials.test.cjs \
 && node --check /opt/postiz-railway/hub/credentials.cjs \
 && node --check /opt/postiz-railway/hub/connections.cjs \
 && node --check /opt/postiz-railway/hub/public/connections.js \
 && node /opt/postiz-railway/hub/artwork.test.cjs \
 && node --check /opt/postiz-railway/hub/server.cjs \
 && node --check /opt/postiz-railway/hub/public/app.js \
 && node /opt/postiz-railway/install-hub.cjs \
 && nginx -t

CMD ["sh", "-c", "unset PORT; nginx && pnpm run pm2"]
