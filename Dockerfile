# ---- Base Node ----
FROM node:24-slim AS base

RUN apt-get update -y && apt-get install -y openssl wireguard-tools openssh-client

# Create .ssh directory with proper permissions
RUN mkdir -p /home/node/.ssh && \
    chown -R node:node /home/node/.ssh && \
    chmod 700 /home/node/.ssh

WORKDIR /app

ARG VERSION=development

ENV DATABASE_URL=file:./db/prod.db
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV CHECKPOINT_DISABLE=1
ENV HOSTNAME="0.0.0.0"
ENV VERSION=$VERSION
ENV PORT=3000

EXPOSE 3000

# ---- Dependencies, Copy Files/Build ----
FROM base AS build

# Toolchain for native addons (better-sqlite3) when no prebuilt binary is
# available for this Node version/arch. Build stage only.
RUN apt-get update -y && \
    apt-get install -y --no-install-recommends python3 make g++ && \
    rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
# Build tooling (typescript, tailwind, ...) lives in devDependencies; the
# release stage only copies the standalone output, so they don't ship.
RUN npm ci --include=dev

COPY . .
ENV SKIP_ENV_VALIDATION=true
RUN npx prisma generate && npm run build

# ---- Migration tooling ----
# Prisma CLI only, pinned to the lockfile version, isolated from the app's
# standalone node_modules.
FROM base AS migrate-deps

WORKDIR /migrate
COPY package-lock.json /tmp/package-lock.json
RUN PRISMA_VERSION=$(node -p "require('/tmp/package-lock.json').packages['node_modules/prisma'].version") && \
    npm install --no-save --no-package-lock --no-audit --no-fund "prisma@${PRISMA_VERSION}"

# ---- Release ----
FROM base AS release

# Switch to node user
USER node

COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/prisma.docker.config.mjs ./
COPY --from=migrate-deps --chown=node:node /migrate/node_modules ./migrate/node_modules

ENV PATH=/app/migrate/node_modules/.bin:$PATH

# Run migrations with: prisma migrate deploy --config prisma.docker.config.mjs
CMD ["node", "server.js"]
