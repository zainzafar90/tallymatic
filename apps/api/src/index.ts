import { serve } from '@hono/node-server';
import { createDb } from '@tezaccount/db';
import { createApp } from './app.js';
import { loadApiConfig } from './config/env.js';
import { createJobQueue } from './infra/jobs.js';
import { configureLogger, logError, logInfo, logWarn } from './infra/logger.js';
import { registerRecurringWorker } from './modules/recurring/recurring.worker.js';
import { registerReconciliationWorker } from './modules/reconciliation/reconciliation.worker.js';
import { ensureDemoShopSeeded } from './modules/tenant/seed-demo-shop.js';

function registerProcessErrorHandlers(): void {
  process.on('unhandledRejection', (reason) => {
    logError('process.unhandled_rejection', 'Unhandled promise rejection; exiting process', reason);
    process.exit(1);
  });

  process.on('uncaughtException', (err) => {
    logError('process.uncaught_exception', 'Uncaught exception; exiting process', err);
    process.exit(1);
  });
}

async function startServer() {
  const config = loadApiConfig();

  configureLogger({ env: config.nodeEnv, silent: config.nodeEnv === 'test', revision: config.releaseSha });
  registerProcessErrorHandlers();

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
    releaseSha: config.releaseSha,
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
    .then(async (boss) => {
      await Promise.all([
        registerRecurringWorker(boss, adminDb, appDb),
        registerReconciliationWorker(boss, adminDb, appDb),
      ]);
      logInfo('worker.ready', 'Recurring and reconciliation jobs registered');
    })
    .catch((err) => {
      logWarn('worker.bootstrap_warning', 'Background worker registration failed', undefined, err);
    });

  serve({ fetch: app.fetch, port: config.port }, () => {
    logInfo('api.started', `TezAccount API listening on http://127.0.0.1:${config.port} (OpenAPI /docs)`, {
      port: config.port,
    });
  });
}

startServer().catch((err) => {
  logError('api.boot_failed', 'Failed to start TezAccount API', err);
  process.exit(1);
});
