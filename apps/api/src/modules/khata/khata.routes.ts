import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { isoDateSchema } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { parseListPageQuery } from '../../infra/pagination.helper.js';
import { requireAnyPermission, todayIsoDate, type ApiEnv } from '../../infra/tenant-context.js';
import { getKhataCustomerDetail } from './khata-customer-detail.query.js';
import { getKhataOverview } from './khata-overview.query.js';
import { getKhataOverviewSlim } from './khata-paginated.query.js';
import { getKhataPartyTimeline } from './khata-timeline.query.js';
import { getPublicKhataByToken } from './public-khata.query.js';

const KHATA_VIEW_RESOURCES = ['sales_invoices', 'tranche_receipts', 'combined_statements'] as const;
const TIMELINE_QUERY_SCHEMA = z.object({
  fromDate: isoDateSchema.optional(),
  toDate: isoDateSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
}).refine((q) => !q.fromDate || !q.toDate || q.fromDate <= q.toDate, {
  message: 'fromDate must be on or before toDate',
});

export function createKhataRoutes(db: TezAccountDb, adminDb: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/khata/overview', requireAnyPermission([...KHATA_VIEW_RESOURCES], 'view'));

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

  router.get('/api/khata/customers/:id', requireAnyPermission([...KHATA_VIEW_RESOURCES], 'view'), async (c) => {
    const id = c.req.param('id');

    if (!z.string().uuid().safeParse(id).success) {
      throw new DomainError('Invalid customer id', 400, 'INVALID_CUSTOMER_ID');
    }

    const actor = {
      actorId: c.get('actorId'),
      actorRole: c.get('actorRole'),
      isOrgAdmin: c.get('isOrgAdmin'),
      hideCostAndMargin: c.get('hideCostAndMargin'),
      permissions: c.get('permissions'),
    };

    return c.json(await getKhataCustomerDetail(db, c.get('organizationId'), id, actor));
  });

  router.get('/api/khata/customers/:id/timeline', requireAnyPermission([...KHATA_VIEW_RESOURCES], 'view'), async (c) => {
    const id = c.req.param('id');

    if (!z.string().uuid().safeParse(id).success) {
      throw new DomainError('Invalid customer id', 400, 'INVALID_CUSTOMER_ID');
    }

    const parsed = TIMELINE_QUERY_SCHEMA.safeParse({
      fromDate: c.req.query('fromDate') || undefined,
      toDate: c.req.query('toDate') || undefined,
      limit: c.req.query('limit') || undefined,
    });

    if (!parsed.success) {
      throw new DomainError(parsed.error.issues[0]?.message ?? 'Invalid timeline query', 400, 'INVALID_DATE_RANGE');
    }

    return c.json(await getKhataPartyTimeline(db, c.get('organizationId'), id, parsed.data));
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
