FROM node:22-alpine AS builder
ENV COREPACK_HOME=/usr/local/share/corepack
RUN mkdir -p "${COREPACK_HOME}" && corepack enable && corepack prepare pnpm@10.0.0 --activate && chmod -R a+rX "${COREPACK_HOME}"
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/accounting-core/package.json ./packages/accounting-core/
COPY packages/db/package.json ./packages/db/
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN pnpm install --frozen-lockfile

COPY packages ./packages
COPY apps ./apps
COPY ops ./ops

ARG RAILWAY_GIT_COMMIT_SHA
RUN if [ ! -s ops/REVISION ]; then printf '%s' "${RAILWAY_GIT_COMMIT_SHA:-}" > ops/REVISION; fi && \
    VITE_RELEASE_SHA="$(cat ops/REVISION)" pnpm --filter @tezaccount/web build && \
    pnpm --filter @tezaccount/api... build

FROM node:22-alpine AS runner
RUN apk add --no-cache postgresql17-client
WORKDIR /app

COPY --from=builder --chown=node:node /app/package.json /app/pnpm-workspace.yaml /app/pnpm-lock.yaml /app/tsconfig.base.json ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages ./packages
COPY --from=builder --chown=node:node /app/apps/api ./apps/api
COPY --from=builder --chown=node:node /app/apps/web/dist ./apps/web/dist
COPY --from=builder --chown=node:node /app/ops/railway-start.sh ./ops/railway-start.sh
COPY --from=builder --chown=node:node /app/ops/REVISION ./ops/REVISION
RUN chmod +x ./ops/railway-start.sh

ENV NODE_ENV=production
USER node
EXPOSE 4001

CMD ["/bin/sh", "ops/railway-start.sh"]
