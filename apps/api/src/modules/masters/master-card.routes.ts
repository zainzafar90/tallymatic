import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { and, eq } from 'drizzle-orm';
import { customers, organizations, products, suppliers, withTenantTx, type TezAccountDb, type TezAccountTx } from '@tezaccount/db';
import { documentTemplateSchema } from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { requirePermission, type ApiEnv } from '../../infra/tenant-context.js';
import { buildPdfHeaders } from '../pdf/pdf-core.helper.js';
import { renderMasterCard, type MasterCard } from './master-card.renderer.js';

const directories = ['customers', 'suppliers', 'products'] as const;

async function readCard(tx: TezAccountTx, organizationId: string, entity: typeof directories[number], id: string): Promise<MasterCard> {
  if (entity === 'products') {
    const [row] = await tx.select({
      organization: organizations.name, name: products.name, code: products.code,
      status: products.status, sku: products.sku, productType: products.productType,
    }).from(products).innerJoin(organizations, eq(products.organizationId, organizations.id))
      .where(and(eq(products.organizationId, organizationId), eq(products.id, id)));

    if (!row) {
      throw new NotFoundError('Product not found');
    }

    return { ...row, kind: 'Product' };
  }

  const party = entity === 'customers' ? customers : suppliers;
  const kind = entity === 'customers' ? 'Customer' : 'Supplier';
  const [row] = await tx.select({
    organization: organizations.name, name: party.businessName, code: party.accountNumber, status: party.status,
  }).from(party).innerJoin(organizations, eq(party.organizationId, organizations.id))
    .where(and(eq(party.organizationId, organizationId), eq(party.id, id)));

  if (!row) {
    throw new NotFoundError(kind + ' not found');
  }

  return { ...row, kind };
}

export function createMasterCardRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  for (const entity of directories) {
    router.openapi(createRoute({
      method: 'get', path: `/api/masters/${entity}/{id}/card.pdf`, tags: ['Masters'],
      middleware: [requirePermission(entity, 'view')] as const,
      request: {
        params: z.object({ id: z.string().uuid() }),
        query: z.object({ template: documentTemplateSchema.optional() }),
      },
      responses: { 200: { description: 'Single record card on A4 or 80 mm paper' }, 404: { description: 'Record not found' } },
    }), async c => {
      const { id } = c.req.valid('param');
      const { template } = c.req.valid('query');
      const card = await withTenantTx(db, c.var.organizationId, tx => readCard(tx, c.var.organizationId, entity, id), {
        accessMode: 'read only',
      });
      const bytes = await renderMasterCard(card, template ?? 'a4');

      return new Response(new Uint8Array(bytes), { headers: buildPdfHeaders(card.kind + '-' + card.code, false) });
    });
  }

  return router;
}
