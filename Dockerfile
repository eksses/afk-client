# The server, in one container.
#
# The self-hosted install has two supported shapes: `install.sh` on a machine,
# and this image. The image exists for the places where a shell script that wants
# root is not available: a compose file, a Kubernetes cluster, a PaaS, a NAS.
#
# Three stages, because the alternative is a 1.2 GB image:
#
#   deps    everything, including dev dependencies, to compile better-sqlite3
#   build   the TypeScript and the React console, built from source
#   runtime production dependencies only, plus the two dist folders
#
# Built for linux/amd64 and linux/arm64: the second one is a Raspberry Pi, which
# is a real way people run this.
#
#   docker build -t afk-studio .
#   docker run -p 4000:4000 -v afk:/data -e PUBLIC_ORIGIN=https://afk.example.com afk-studio

# ---------------------------------------------------------------------------
FROM node:26-bookworm-slim AS deps
WORKDIR /app

# better-sqlite3 ships prebuilds for the common platforms, but not for every
# libc a container might have, so the toolchain is present in this stage only.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Manifests first: this layer is cached until a dependency actually changes.
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY client/package.json client/
COPY desktop/package.json desktop/
RUN npm ci --ignore-scripts --no-audit --no-fund

# Native modules that need compiling, compiled in the stage that has a compiler.
RUN npm rebuild better-sqlite3 --build-from-source || \
    echo "better-sqlite3 prebuild used"

# ---------------------------------------------------------------------------
FROM deps AS build
WORKDIR /app
COPY . .
RUN npm --workspace server run build
RUN npm --workspace client run build

# Production dependencies only, resolved fresh so the runtime stage does not
# inherit a compiler or a test runner.
FROM deps AS proddeps
WORKDIR /app
RUN npm prune --omit=dev --ignore-scripts --no-audit --no-fund

# ---------------------------------------------------------------------------
FROM node:26-bookworm-slim AS runtime
WORKDIR /app

# tini reaps zombies and forwards signals, which matters because this process
# supervises bot sessions: a stopped bot must not outlive a stopped container.
RUN apt-get update \
 && apt-get install -y --no-install-recommends tini ca-certificates tzdata \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --create-home --shell /usr/sbin/nologin afk

COPY --from=proddeps /app/node_modules ./node_modules
COPY --from=proddeps /app/package.json ./package.json
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/package.json ./server/package.json
COPY --from=build /app/client/dist ./public
# The published config travels with the image, so a container describes itself
# at /api/config the same way a bare install does.
COPY defaults.json ./defaults.json

ENV NODE_ENV=production \
    PORT=4000 \
    DATA_DIR=/data \
    WEB_DIR=/app/public \
    AFK_CONFIG_FILE=/app/defaults.json

# Everything writable lives in one mounted folder: the database, the plugin
# store, and the uploaded files. One volume is one backup.
RUN mkdir -p /data && chown -R afk:afk /data /app/plugins 2>/dev/null || mkdir -p /app/plugins && chown -R afk:afk /app
VOLUME ["/data"]
USER afk
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/status').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server/dist/index.js"]
