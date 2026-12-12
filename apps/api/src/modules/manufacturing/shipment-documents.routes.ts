import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import { and, asc, count, desc, eq, ilike, or } from 'drizzle-orm';
import { landedCosts, lettersOfCredit, suppliers, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { escapeLikeToken } from '../../infra/pagination.helper.js';
import { requirePermission, type ApiEnv } from '../../infra/tenant-context.js';

const query = z.object({
  q: z.string().trim().max(120).default(''),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  order: z.enum(['newest', 'oldest']).default('newest'),
});

function shipmentDocuments(db: TezAccountDb, organizationId: string, kind: 'LC' | 'LND', filters: z.infer<typeof query>) {
  const { q, offset, limit, order } = filters;
  const pattern = '%' + escapeLikeToken(q) + '%';
  const sort = order === 'oldest' ? asc : desc;

  return withTenantTx(db, organizationId, async tx => {
    const base = kind === 'LC'
      ? tx.select({
        id: lettersOfCredit.id, date: lettersOfCredit.openDate, number: lettersOfCredit.lcNumber,
        reference: suppliers.businessName, shipment: lettersOfCredit.shipmentRef,
      }).from(lettersOfCredit).innerJoin(suppliers, and(
        eq(suppliers.organizationId, organizationId), eq(suppliers.id, lettersOfCredit.supplierId)
      )).where(eq(lettersOfCredit.organizationId, organizationId))
      : tx.select({
        id: landedCosts.id, date: landedCosts.date, number: landedCosts.voucherNo,
        reference: landedCosts.reference, shipment: landedCosts.shipmentRef,
      }).from(landedCosts).where(eq(landedCosts.organizationId, organizationId));
    const records = base.as('documents');
    const where = q ? or(
      ilike(records.number, pattern), ilike(records.shipment, pattern), ilike(records.reference, pattern)
    ) : undefined;

    const [summary] = await tx.select({ total: count() }).from(records).where(where);
    const rows = await tx.select().from(records).where(where)
      .orderBy(sort(records.date), sort(records.id)).limit(limit).offset(offset);

    return { rows, total: summary?.total ?? 0 };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

export function createShipmentDocumentRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  for (const kind of ['LC', 'LND'] as const) {
    const grant = kind === 'LC' ? 'lc_register' : 'landed_cost_vouchers';

    router.openapi(createRoute({
      method: 'get', path: '/api/manufacturing/shipment-documents/' + kind, tags: ['Manufacturing & Imports'],
      middleware: [requirePermission(grant, 'view')] as const, request: { query },
      responses: { 200: { description: 'Shipment references and individual source documents' } },
    }), async c => c.json(await shipmentDocuments(db, c.var.organizationId, kind, c.req.valid('query'))));
  }

  return router;
}
