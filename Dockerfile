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
ENV HOSTNAME="0.0.0.0"
ENV VERSION=$VERSION
ENV PORT=3000

EXPOSE 3000

# ---- Dependencies, Copy Files/Build ----
FROM base AS build

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY . .
ENV SKIP_ENV_VALIDATION=true
RUN npx prisma generate && npm run build

# ---- Migrator ----
FROM build AS migrator

CMD ["npm", "run", "db:deploy"]

# ---- Release ----
FROM base AS release  

# Switch to node user
USER node

COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/prisma ./prisma

CMD ["node", "server.js"]