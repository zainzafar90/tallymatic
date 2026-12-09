import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { apiReference } from '@scalar/hono-api-reference';
import { sql } from 'drizzle-orm';
import { compress } from 'hono/compress';
import { cors } from 'hono/cors';
import type { TallymaticDb } from '@tallymatic/db';
import { loadApiConfig } from './config/env.js';
import { createPublicRateLimiter } from './infra/public-rate-limit.js';
import { createAuth, type TallymaticAuth } from './infra/auth.js';
import { ForbiddenError, handleApiError } from './infra/errors.js';
import { enforceRoutePermissions } from './infra/route-permissions.middleware.js';
import { noStoreApi, securityHeaders } from './infra/security-headers.middleware.js';
import { registerWebSpaFallback } from './infra/serve-web-spa.js';
import {
  tenantContextMiddleware,
  type ApiEnv,
  type AuthenticatedContext,
  type SessionResolver,
} from './infra/tenant-context.js';
import { createBankReconciliationRoutes } from './modules/banking/bank-reconciliation.routes.js';
import { createBankingRoutes } from './modules/banking/banking.routes.js';
import { createClaimsRoutes } from './modules/claims/claims.routes.js';
import { createDashboardRoutes } from './modules/dashboard/dashboard.routes.js';
import { createFixedAssetsRoutes } from './modules/fixed-assets/fixed-assets.routes.js';
import { createFxRoutes } from './modules/fx/fx.routes.js';
import { createGovernanceExtRoutes } from './modules/governance/governance-ext.routes.js';
import { createGovernanceRoutes } from './modules/governance/governance.routes.js';
import { createInventoryRoutes } from './modules/inventory/inventory.routes.js';
import { createInventoryListRoutes } from './modules/inventory/inventory-lists.routes.js';
import { createWarehouseRoutes } from './modules/inventory/warehouses.routes.js';
import { createPriceListsRoutes } from './modules/inventory/price-lists.routes.js';
import { createKhataRoutes } from './modules/khata/khata.routes.js';
import { createAccountingRoutes } from './modules/ledger/accounting.routes.js';
import { createVoidRefundRoutes } from './modules/ledger/void-refund.routes.js';
import { createManufacturingRoutes } from './modules/manufacturing/manufacturing.routes.js';
import { createEntityCrudRoutes } from './modules/masters/entity-crud.routes.js';
import { createMastersRoutes } from './modules/masters/masters.routes.js';
import { createPdfRoutes } from './modules/pdf/pdf.routes.js';
import { createPlatformRoutes } from './modules/platform/platform.routes.js';
import { createSmartSettingsRoutes } from './modules/platform/smart-settings.routes.js';
import { createPosRoutes } from './modules/pos/pos.routes.js';
import { createProjectsBudgetsRoutes } from './modules/projects-budgets/projects-budgets.routes.js';
import { createPurchasesRoutes } from './modules/purchases/purchases.routes.js';
import { createRecurringRoutes } from './modules/recurring/recurring.routes.js';
import { createReportsRoutes } from './modules/reports/reports.routes.js';
import { createQuotationRoutes } from './modules/sales/quotation.routes.js';
import { createSalesActivityRoutes } from './modules/sales/sales-activity.routes.js';
import { createInvoiceLineContextRoutes } from './modules/sales/invoice-line-context.routes.js';
import { createSalesReturnsRoutes } from './modules/sales/sales-returns.routes.js';
import { createSalesRoutes } from './modules/sales/sales.routes.js';
import { createShellSummaryRoutes } from './modules/shell/shell-summary.routes.js';
import { createTaxRoutes } from './modules/tax/tax.routes.js';
import { createSessionOrganizationRoutes } from './modules/tenant/session-organizations.routes.js';
import { createSessionRoutes } from './modules/tenant/session.routes.js';
import { createTranchesRoutes } from './modules/tranches/tranches.routes.js';
import { createWorkforceRoutes } from './modules/workforce/workforce.routes.js';

export interface CreateAppOptions {
  db: TallymaticDb;
  adminDb: TallymaticDb;
  nodeEnv?: 'development' | 'test' | 'production';
  corsOrigins?: string[];
  auth?: TallymaticAuth | null;
  authConfig?: { databaseUrl: string; secret: string; baseUrl: string; trustedOrigins?: string[]; isProduction?: boolean };
  resolveSession?: SessionResolver;
  devFallbackSession?: AuthenticatedContext;
  serveWebDist?: boolean;
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function createApp(options: CreateAppOptions) {
  const app = new OpenAPIHono<ApiEnv>();
  const isProd = (options.nodeEnv ?? loadApiConfig().nodeEnv) === 'production';
  const allowedOrigins = options.corsOrigins ?? ['http://127.0.0.1:4000', 'http://localhost:4000'];
  const auth = options.auth ?? (options.authConfig ? createAuth({ ...options.authConfig, trustedOrigins: options.authConfig.trustedOrigins ?? allowedOrigins, isProduction: options.authConfig.isProduction ?? isProd }) : null);

  app.onError(handleApiError);
  app.use('*', securityHeaders());
  app.use('/api/*', noStoreApi());

  app.use(
    '*',
    cors({
      origin: (origin) => (allowedOrigins.includes(origin) ? origin : null),
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Branch-Id', 'X-Billing-Admin-Token'],
      credentials: true,
    })
  );

  app.use('/api/*', compress());
  app.use('/api/public/khata/*', createPublicRateLimiter());

  /* CSRF origin guard for browser state-changing API calls */
  app.use('/api/*', async (c, next) => {
    const path = c.req.path;

    if (STATE_CHANGING_METHODS.has(c.req.method) && !path.startsWith('/api/public/webhooks/') && !path.startsWith('/api/auth/')) {
      const origin = c.req.header('Origin');
      const secFetchSite = c.req.header('Sec-Fetch-Site');
      const hasCookie = Boolean(c.req.header('Cookie'));

      if (origin && !allowedOrigins.includes(origin)) {
        throw new ForbiddenError('Cross-origin state-changing request rejected by CSRF guard');
      }

      if (!origin && secFetchSite === 'cross-site') {
        throw new ForbiddenError('Cross-site state-changing request rejected by CSRF guard');
      }

      if (hasCookie && !origin) {
        const referer = c.req.header('Referer') ?? '';
        let refererOrigin = '';

        if (referer) {
          try {
            refererOrigin = new URL(referer).origin;
          } catch {
            /* Invalid Referer URL fails closed via empty refererOrigin */
          }
        }

        if (secFetchSite !== 'same-origin' || !allowedOrigins.includes(refererOrigin)) {
          throw new ForbiddenError('Cookie-authenticated mutation requires trusted Origin or same-origin Referer');
        }
      }
    }

    await next();
  });

  app.use(
    '/api/*',
    tenantContextMiddleware({
      auth,
      adminDb: options.adminDb,
      resolveSession: options.resolveSession,
      devFallbackSession: options.devFallbackSession,
    })
  );
  app.use('/api/*', enforceRoutePermissions());

  if (auth) {
    app.on(['POST', 'GET'], '/api/auth/*', (c) => auth.handler(c.req.raw));
  }

  app.openapi(
    createRoute({
      method: 'get',
      path: '/api/health',
      tags: ['System'],
      responses: {
        200: {
          description: 'API health',
          content: {
            'application/json': {
              schema: z.object({ ok: z.boolean(), db: z.string(), fiscalMode: z.string() }),
            },
          },
        },
      },
    }),
    async (c) => {
      await options.adminDb.execute(sql`SELECT 1`);

      return c.json({ ok: true, db: 'up', fiscalMode: 'off' });
    }
  );

  app.route('/', createSessionRoutes({ auth, adminDb: options.adminDb, devFallbackSession: options.devFallbackSession }));
  app.route('/', createSessionOrganizationRoutes({ auth, adminDb: options.adminDb, db: options.db, devFallbackSession: options.devFallbackSession }));
  app.route('/', createMastersRoutes(options.db));
  app.route('/', createEntityCrudRoutes(options.db));
  app.route('/', createPurchasesRoutes(options.db));
  app.route('/', createBankingRoutes(options.db));
  app.route('/', createBankReconciliationRoutes(options.db));
  app.route('/', createKhataRoutes(options.db, options.adminDb));
  app.route('/', createSalesRoutes(options.db));
  app.route('/', createQuotationRoutes(options.db));
  app.route('/', createSalesReturnsRoutes(options.db));
  app.route('/', createSalesActivityRoutes(options.db));
  app.route('/', createInvoiceLineContextRoutes(options.db));
  app.route('/', createVoidRefundRoutes(options.db));
  app.route('/', createPdfRoutes(options.db, options.adminDb));
  app.route('/', createTranchesRoutes(options.db));
  app.route('/', createClaimsRoutes(options.db));
  app.route('/', createInventoryRoutes(options.db));
  app.route('/', createWarehouseRoutes(options.db));
  app.route('/', createInventoryListRoutes(options.db));
  app.route('/', createPriceListsRoutes(options.db));
  app.route('/', createAccountingRoutes(options.db));
  app.route('/', createTaxRoutes(options.db));
  app.route('/', createShellSummaryRoutes(options.db));
  app.route('/', createFxRoutes(options.db));
  app.route('/', createGovernanceRoutes(options.db));
  app.route('/', createGovernanceExtRoutes(options.db, options.adminDb));
  app.route('/', createPosRoutes(options.db));
  app.route('/', createManufacturingRoutes(options.db));
  app.route('/', createFixedAssetsRoutes(options.db));
  app.route('/', createProjectsBudgetsRoutes(options.db));
  app.route('/', createWorkforceRoutes(options.db));
  app.route('/', createRecurringRoutes(options.db));
  app.route('/', createDashboardRoutes(options.db));
  app.route('/', createReportsRoutes(options.db));
  app.route('/', createPlatformRoutes(options.db, options.adminDb));
  app.route('/', createSmartSettingsRoutes(options.db, options.adminDb));

  if (!isProd) {
    app.doc('/api/openapi.json', {
      openapi: '3.1.0',
      info: { title: 'TezAccount — Multi-Division Ledger & Accounting API', version: '0.1.0' },
    });
    app.get('/docs', apiReference({ url: '/api/openapi.json', theme: 'kepler' }));
  }

  registerWebSpaFallback(app, isProd || Boolean(options.serveWebDist));

  return app;
}
