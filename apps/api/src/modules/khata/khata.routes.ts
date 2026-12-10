import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { parseListPageQuery } from '../../infra/pagination.helper.js';
import { requireAnyPermission, todayIsoDate, type ApiEnv } from '../../infra/tenant-context.js';
import { getKhataOverview } from './khata-overview.query.js';
import { getKhataOverviewSlim } from './khata-paginated.query.js';
import { getKhataPartyTimeline } from './khata-timeline.query.js';
import { getPublicKhataByToken } from './public-khata.query.js';

export function createKhataRoutes(db: TezAccountDb, adminDb: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/khata/overview', requireAnyPermission(['sales_invoices', 'tranche_receipts', 'combined_statements'], 'view'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/khata/overview',
      tags: ['Customer Ledger & Multi-Division'],
      responses: {
        200: { description: 'Complete customer ledger, invoice, division, and shelf-warranty summary' },
      },
    }),
    async (c) => {
      const page = parseListPageQuery(c.req.query());
      const actor = {
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        isOrgAdmin: c.get('isOrgAdmin'),
        hideCostAndMargin: c.get('hideCostAndMargin'),
        permissions: c.get('permissions'),
      };
      const overview = page.isActive
        ? await getKhataOverviewSlim(db, c.get('organizationId'), todayIsoDate(), { limit: page.limit ?? 50, offset: page.offset, q: page.q, slim: page.slim, customerId: page.customerId, showZero: c.req.query('showZero') === '1' }, actor)
        : await getKhataOverview(db, c.get('organizationId'), todayIsoDate(), actor);

      return c.json(overview);
    }
  );

  router.get('/api/khata/customers/:id/timeline', requireAnyPermission(['sales_invoices', 'tranche_receipts', 'combined_statements'], 'view'), async (c) => {
    const id = c.req.param('id');

    if (!z.string().uuid().safeParse(id).success) {
      throw new DomainError('Invalid customer id', 400, 'INVALID_CUSTOMER_ID');
    }

    return c.json(await getKhataPartyTimeline(db, c.get('organizationId'), id));
  });

  router.get('/api/public/khata/:token', async (c) => {
    const token = c.req.param('token');
    const result = await getPublicKhataByToken(adminDb, db, token);

    if (!result) {
      throw new NotFoundError('Statement link not found');
    }

    c.header('Cache-Control', 'no-store');

    return c.json(result);
  });

  return router;
}
