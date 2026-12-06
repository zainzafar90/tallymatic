import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { apiReference } from '@scalar/hono-api-reference';
import { eq } from 'drizzle-orm';
import { cors } from 'hono/cors';
import { organizations, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { createAuth } from './infra/auth.js';
import { tenantContextMiddleware, type ApiEnv } from './infra/tenant-context.js';
import { createClaimsRoutes } from './modules/claims/claims.routes.js';
import { createInventoryRoutes } from './modules/inventory/inventory.routes.js';
import { createKhataRoutes } from './modules/khata/khata.routes.js';
import { createAccountingRoutes } from './modules/ledger/accounting.routes.js';
import { createReportsRoutes } from './modules/reports/reports.routes.js';
import { createSalesRoutes } from './modules/sales/sales.routes.js';
import { createTranchesRoutes } from './modules/tranches/tranches.routes.js';

export interface CreateAppOptions {
  db: TallymaticDb;
  adminDb: TallymaticDb;
  defaultOrgId: string;
  databaseUrl?: string;
}

export function createApp(options: CreateAppOptions) {
  const app = new OpenAPIHono<ApiEnv>();
  const auth = options.databaseUrl ? createAuth(options.databaseUrl) : null;

  app.use('*', cors({ origin: '*', allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'], allowHeaders: ['Content-Type', 'Authorization', 'X-Org-Id'] }));
  app.use('/api/*', tenantContextMiddleware(options.defaultOrgId));

  if (auth) {
    app.on(['POST', 'GET'], '/api/auth/*', (c) => auth.handler(c.req.raw));
  }

  app.openapi(
    createRoute({
      method: 'get', path: '/api/health', tags: ['System'],
      responses: { 200: { description: 'API health', content: { 'application/json': { schema: z.object({ ok: z.boolean(), org: z.string(), fiscalMode: z.string() }) } } } },
    }),
    async (c) => {
      const orgId = c.get('organizationId');
      const [org] = await withTenantTx(options.db, orgId, (tx) => tx.select().from(organizations).where(eq(organizations.id, orgId)));
      return c.json({ ok: true, org: org?.name ?? 'Unknown', fiscalMode: org?.fiscalMode ?? 'off' });
    }
  );

  app.route('/', createKhataRoutes(options.db, options.adminDb));
  app.route('/', createSalesRoutes(options.db));
  app.route('/', createTranchesRoutes(options.db));
  app.route('/', createClaimsRoutes(options.db));
  app.route('/', createInventoryRoutes(options.db));
  app.route('/', createAccountingRoutes(options.db));
  app.route('/', createReportsRoutes());

  app.doc('/api/openapi.json', {
    openapi: '3.1.0',
    info: { title: 'Tallymatic ERP & Multi-Division Khata API', version: '0.1.0' },
  });
  app.get('/docs', apiReference({ url: '/api/openapi.json', theme: 'kepler' }));

  return app;
}
