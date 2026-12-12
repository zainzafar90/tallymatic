import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { apiReference } from '@scalar/hono-api-reference';
import { sql } from 'drizzle-orm';
import { compress } from 'hono/compress';
import { cors } from 'hono/cors';
import type { TezAccountDb } from '@tezaccount/db';
import { loadApiConfig } from './config/env.js';
import { createPublicRateLimiter } from './infra/public-rate-limit.js';
import { createAuth, type TezAccountAuth } from './infra/auth.js';
import { createClientErrorRoutes } from './infra/client-error.routes.js';
import { createClientEventRoutes } from './infra/client-event.routes.js';
import { csrfOriginGuard } from './infra/csrf-origin.middleware.js';
import { handleApiError } from './infra/errors.js';
import { configureLogger } from './infra/logger.js';
import { observePosting } from './infra/posting-observability.js';
import { requestObservabilityMiddleware } from './infra/request-observability.middleware.js';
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
import { createChequePrintRoutes } from './modules/banking/cheque-print.routes.js';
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
import { createShipmentDocumentRoutes } from './modules/manufacturing/shipment-documents.routes.js';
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
import { createDocumentDraftRoutes } from './modules/drafts/document-draft.routes.js';
import { createDocumentReviewRoutes } from './modules/governance/document-review.routes.js';
import { createQuotationRoutes } from './modules/sales/quotation.routes.js';
import { createSalesActivityRoutes } from './modules/sales/sales-activity.routes.js';
import { createInvoiceLineContextRoutes } from './modules/sales/invoice-line-context.routes.js';
import { createSalesReturnsRoutes } from './modules/sales/sales-returns.routes.js';
import { createSalesRoutes } from './modules/sales/sales.routes.js';
import { createTradeRegisterRoutes } from './modules/registers/trade-register.routes.js';
import { createShellSummaryRoutes } from './modules/shell/shell-summary.routes.js';
import { createTaxRoutes } from './modules/tax/tax.routes.js';
import { createSessionOrganizationRoutes } from './modules/tenant/session-organizations.routes.js';
import { createSessionRoutes } from './modules/tenant/session.routes.js';
import { createTranchesRoutes } from './modules/tranches/tranches.routes.js';
import { createWorkforceRoutes } from './modules/workforce/workforce.routes.js';

export interface CreateAppOptions {
  releaseSha?: string;
  db: TezAccountDb;
  adminDb: TezAccountDb;
  nodeEnv?: 'development' | 'test' | 'production';
  corsOrigins?: string[];
  auth?: TezAccountAuth | null;
  authConfig?: { databaseUrl: string; secret: string; baseUrl: string; trustedOrigins?: string[]; isProduction?: boolean };
  resolveSession?: SessionResolver;
  devFallbackSession?: AuthenticatedContext;
  serveWebDist?: boolean;
}

export function createApp(options: CreateAppOptions) {
  const app = new OpenAPIHono<ApiEnv>();
  const resolvedEnv = options.nodeEnv ?? loadApiConfig().nodeEnv;
  const isProd = resolvedEnv === 'production';
  const allowedOrigins = options.corsOrigins ?? ['http://127.0.0.1:4000', 'http://localhost:4000'];
  const auth = options.auth ?? (options.authConfig ? createAuth({ ...options.authConfig, trustedOrigins: options.authConfig.trustedOrigins ?? allowedOrigins, isProduction: options.authConfig.isProduction ?? isProd }) : null);

  configureLogger({ env: resolvedEnv, silent: resolvedEnv === 'test', revision: options.releaseSha });

  app.onError(handleApiError);
  app.use('*', requestObservabilityMiddleware());
  app.use('/api/*', observePosting);
  app.use('*', securityHeaders());
  app.use('/api/*', noStoreApi());

  app.use(
    '*',
    cors({
      origin: (origin) => (allowedOrigins.includes(origin) ? origin : null),
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Branch-Id', 'X-Pos-Expected-Total-Minor', 'X-Billing-Admin-Token', 'X-Request-Id'],
      exposeHeaders: ['X-Request-Id'],
      credentials: true,
    })
  );

  app.use('/api/*', compress());
  app.use('/api/public/khata/*', createPublicRateLimiter());
  app.use('/api/*', csrfOriginGuard(allowedOrigins));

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
      await Promise.all([options.adminDb.execute(sql`SELECT 1`), options.db.execute(sql`SELECT 1`)]);

      if (options.releaseSha) {
        c.header('X-TezAccount-Revision', options.releaseSha);
      }

      return c.json({ ok: true, db: 'up', fiscalMode: 'off' });
    }
  );

  app.route('/', createClientErrorRoutes());
  app.route('/', createClientEventRoutes());
  app.route('/', createSessionRoutes({ auth, adminDb: options.adminDb, devFallbackSession: options.devFallbackSession }));
  app.route('/', createSessionOrganizationRoutes({ auth, adminDb: options.adminDb, db: options.db, devFallbackSession: options.devFallbackSession }));
  app.route('/', createMastersRoutes(options.db));
  app.route('/', createEntityCrudRoutes(options.db));
  app.route('/', createPurchasesRoutes(options.db));
  app.route('/', createBankingRoutes(options.db));
  app.route('/', createChequePrintRoutes(options.db));
  app.route('/', createBankReconciliationRoutes(options.db));
  app.route('/', createKhataRoutes(options.db, options.adminDb));
  app.route('/', createDocumentDraftRoutes(options.db));
  app.route('/', createSalesRoutes(options.db));
  app.route('/', createTradeRegisterRoutes(options.db));
  app.route('/', createDocumentReviewRoutes(options.db));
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
  app.route('/', createShipmentDocumentRoutes(options.db));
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
