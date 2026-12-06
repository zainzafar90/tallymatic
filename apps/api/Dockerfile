FROM node:22-alpine AS base
RUN corepack enable && corepack prepare pnpm@10.0.0 --activate
WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/accounting-core/package.json ./packages/accounting-core/
COPY packages/db/package.json ./packages/db/
COPY apps/api/package.json ./apps/api/

RUN pnpm install --frozen-lockfile --filter @tallymatic/api...

COPY packages ./packages
COPY apps/api ./apps/api

ENV NODE_ENV=production
EXPOSE 4001
CMD ["pnpm", "--filter", "@tallymatic/api", "start"]
