FROM node:22-alpine AS builder
ENV COREPACK_HOME=/usr/local/share/corepack
RUN mkdir -p "${COREPACK_HOME}" && corepack enable && corepack prepare pnpm@10.0.0 --activate && chmod -R a+rX "${COREPACK_HOME}"
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/accounting-core/package.json ./packages/accounting-core/
COPY packages/db/package.json ./packages/db/
COPY apps/api/package.json ./apps/api/

RUN pnpm install --frozen-lockfile --filter @tezaccount/api...

COPY packages ./packages
COPY apps/api ./apps/api

RUN pnpm --filter @tezaccount/api... build

FROM node:22-alpine AS runner
WORKDIR /app

COPY --from=builder --chown=node:node /app/package.json /app/pnpm-workspace.yaml /app/pnpm-lock.yaml /app/tsconfig.base.json ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages ./packages
COPY --from=builder --chown=node:node /app/apps/api ./apps/api

ENV NODE_ENV=production
USER node
EXPOSE 4001

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4001/api/health || exit 1

# Run tsx binary directly as USER node (zero runtime corepack/network fetches)
CMD ["./apps/api/node_modules/.bin/tsx", "apps/api/src/index.ts"]
