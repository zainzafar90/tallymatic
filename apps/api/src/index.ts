import { serve } from '@hono/node-server';
import { createDb } from '@tallymatic/db';
import { createApp } from './app.js';
import { loadApiConfig } from './config/env.js';
import { createJobQueue } from './infra/jobs.js';
import { registerRecurringWorker } from './modules/recurring/recurring.worker.js';
import { ensureDemoShopSeeded } from './modules/tenant/seed-demo-shop.js';

async function startServer() {
  const config = loadApiConfig();
  const appDb = createDb(config.databaseUrl);
  const adminDb = createDb(config.databaseAdminUrl);

  let devFallbackSession:
    | {
        organizationId: string;
        actorId: string;
        actorRole: 'owner';
        canOverrideWarranty: true;
        isOrgAdmin: true;
      }
    | undefined;

  if (config.seedDemoShop || config.allowDevSessionFallback) {
    const { orgId, ownerUserId } = await ensureDemoShopSeeded(adminDb, appDb);

    if (config.allowDevSessionFallback) {
      devFallbackSession = {
        organizationId: orgId,
        actorId: ownerUserId,
        actorRole: 'owner',
        canOverrideWarranty: true,
        isOrgAdmin: true,
      };
    }
  }

  const app = createApp({
    db: appDb,
    adminDb,
    nodeEnv: config.nodeEnv,
    corsOrigins: config.corsOrigins,
    authConfig: {
      databaseUrl: config.databaseAuthUrl,
      secret: config.betterAuthSecret,
      baseUrl: config.betterAuthUrl,
      trustedOrigins: config.corsOrigins,
      isProduction: config.nodeEnv === 'production',
    },
    devFallbackSession,
    serveWebDist: config.serveWebDist,
  });

  createJobQueue(config.databaseAdminUrl)
    .then((boss) => registerRecurringWorker(boss, adminDb, appDb))
    .catch((err) => {
      process.stderr.write(`pg-boss recurring worker warning: ${String(err)}\n`);
    });

  serve({ fetch: app.fetch, port: config.port }, () => {
    process.stdout.write(`TezAccount API listening on http://127.0.0.1:${config.port} (OpenAPI /docs)\n`);
  });
}

startServer().catch((err) => {
  process.stderr.write(`Failed to start TezAccount API: ${String(err)}\n`);
  process.exit(1);
});
