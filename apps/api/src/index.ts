import { serve } from '@hono/node-server';
import { createDb } from '@tallymatic/db';
import { createApp } from './app.js';
import { loadApiConfig } from './config/env.js';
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
      };
    }
  }

  const app = createApp({
    db: appDb,
    adminDb,
    corsOrigins: config.corsOrigins,
    authConfig: {
      databaseUrl: config.databaseUrl,
      secret: config.betterAuthSecret,
      baseUrl: config.betterAuthUrl,
    },
    devFallbackSession,
  });

  serve({ fetch: app.fetch, port: config.port }, () => {
    process.stdout.write(`Tallymatic API listening on http://127.0.0.1:${config.port} (OpenAPI /docs)\n`);
  });
}

startServer().catch((err) => {
  process.stderr.write(`Failed to start Tallymatic API: ${String(err)}\n`);
  process.exit(1);
});
