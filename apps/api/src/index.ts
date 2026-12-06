import { serve } from '@hono/node-server';
import { createDb } from '@tallymatic/db';
import { createApp } from './app.js';
import { ensureDemoShopSeeded } from './modules/tenant/seed-demo-shop.js';

const APP_DB_URL =
  process.env.DATABASE_URL ?? 'postgresql://tallymatic_app:tallymatic_app_dev@127.0.0.1:5435/tallymatic';
const ADMIN_DB_URL =
  process.env.DATABASE_ADMIN_URL ?? 'postgresql://tallymatic_admin@127.0.0.1:5435/tallymatic';

async function startServer() {
  const appDb = createDb(APP_DB_URL);
  const adminDb = createDb(ADMIN_DB_URL);
  const { orgId } = await ensureDemoShopSeeded(adminDb, appDb);
  const app = createApp({ db: appDb, adminDb, defaultOrgId: orgId, databaseUrl: APP_DB_URL });
  const port = Number(process.env.PORT ?? 4001);

  serve({ fetch: app.fetch, port }, () => {
    process.stdout.write(`Tallymatic API listening on http://127.0.0.1:${port} (OpenAPI /docs)\n`);
  });
}

startServer().catch((err) => {
  process.stderr.write(`Failed to start Tallymatic API: ${String(err)}\n`);
  process.exit(1);
});
