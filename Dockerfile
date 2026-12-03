# Sheets' container image (v0.15 J): the app built into an image, talking to Postgres (compose.yaml).
#   docker compose up -d --build        app + database, http://localhost:4317
#   docker build -t sheets .            the image alone
#
# Layers are ordered like AMP's: the production node_modules come from the lockfile alone (version zeroed
# so a release bump keeps the cache), then Python + openpyxl for Excel import/export, then the app files.
# Nothing here bind-mounts the repo; data lives in named volumes (compose.yaml).

FROM node:24-bookworm-slim AS base
WORKDIR /app

# The package manifests without the release version.
FROM base AS manifests
COPY package.json package-lock.json ./
RUN node -e 'const fs=require("fs");for(const f of ["package.json","package-lock.json"]){const j=JSON.parse(fs.readFileSync(f));j.version="0.0.0";if(j.packages&&j.packages[""])j.packages[""].version="0.0.0";fs.writeFileSync(f,JSON.stringify(j,null,2))}'

# Production packages: change only with the lockfile.
FROM base AS prod-deps
COPY --from=manifests /app/package.json /app/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund --loglevel=error

FROM base AS runtime
# Python + openpyxl run the Excel import/export scripts (scripts/*.py).
COPY requirements-excel.txt ./
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-pip \
 && pip3 install --no-cache-dir --break-system-packages -r requirements-excel.txt \
 && apt-get purge -y python3-pip && apt-get autoremove -y && rm -rf /var/lib/apt/lists/* requirements-excel.txt
# Inside the container the app listens on every interface; compose publishes it on 127.0.0.1 only, which
# SHEETS_TRUSTED_NETWORK states (no office access code needed before the first account exists).
ENV NODE_ENV=production \
    PORT=4317 \
    SHEETS_HOST=0.0.0.0 \
    SHEETS_TRUSTED_NETWORK=1 \
    SHEETS_DATA_DIR=/data \
    FILES_DIR=/data/files \
    SHEETS_UPLOAD_TMP=/data/uploads \
    PYTHON_BIN=python3
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json package-lock.json server.mjs ./
COPY --chown=node:node lib ./lib
COPY --chown=node:node public ./public
COPY --chown=node:node assets ./assets
COPY --chown=node:node migrations ./migrations
COPY --chown=node:node scripts ./scripts
RUN mkdir -p /data/files /data/uploads && chown -R node:node /data
USER node
EXPOSE 4317
# Any answer from the app counts (once accounts exist, data APIs need a session); favicon.svg is public.
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4317)+'/favicon.svg').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server.mjs"]
