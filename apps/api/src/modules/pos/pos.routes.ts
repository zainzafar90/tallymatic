import { OpenAPIHono, createRoute, z } from '@hono/zod-openapi';
import type { TezAccountDb } from '@tezaccount/db';
import { posCheckoutSchema } from '@tezaccount/shared';
import {
  assertPermissionOrRole,
  requireAnyPermission,
  requireRoles,
  type ApiEnv,
} from '../../infra/tenant-context.js';
import { getPriceListRatesById } from '../inventory/price-lists-helpers.js';
import { runPosCheckout } from './pos-checkout.service.js';
import { getPosCustomerPrices } from './pos-prices.query.js';

const customerIdParam = z.object({ customerId: z.union([z.literal('walk-in'), z.string().uuid()]) });
const priceListIdParam = z.object({ priceListId: z.string().uuid() });
const productIdsQuery = z.object({
  productIds: z
    .string()
    .max(2000)
    .refine((val) => val.split(',').every((s) => z.string().uuid().safeParse(s.trim()).success))
    .optional(),
  priceListId: z.union([z.literal('none'), z.string().uuid()]).optional(),
});

export function createPosRoutes(db: TezAccountDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.get('/api/pos/customer-prices/:customerId', requireAnyPermission(['pos_counter', 'sales_invoices'], 'view'));
  router.get('/api/pos/price-list-rates/:priceListId', requireAnyPermission(['pos_counter', 'sales_invoices'], 'view'));
  router.post('/api/pos/*', requireRoles('owner', 'manager', 'clerk'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/pos/customer-prices/{customerId}',
      tags: ['POS Counter'],
      request: { params: customerIdParam, query: productIdsQuery },
      responses: { 200: { description: 'Active customer price list rates for POS cart display' } },
    }),
    async (c) => {
      const { customerId } = c.req.valid('param');
      const { productIds, priceListId } = c.req.valid('query');
      const scopedIds = productIds ? productIds.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      const resolvedOverride = priceListId === 'none' ? null : priceListId;

      return c.json(
        await getPosCustomerPrices(db, c.get('organizationId'), customerId === 'walk-in' ? undefined : customerId, scopedIds, resolvedOverride)
      );
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/pos/price-list-rates/{priceListId}',
      tags: ['POS Counter'],
      request: { params: priceListIdParam, query: productIdsQuery.pick({ productIds: true }) },
      responses: { 200: { description: 'Active price list rates for walk-in POS tier override' } },
    }),
    async (c) => {
      const { priceListId } = c.req.valid('param');
      const { productIds } = c.req.valid('query');
      const scopedIds = productIds ? productIds.split(',').map((s) => s.trim()).filter(Boolean) : undefined;

      return c.json(await getPriceListRatesById(db, c.get('organizationId'), priceListId, scopedIds));
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/pos/checkout',
      tags: ['POS Counter'],
      request: { body: { content: { 'application/json': { schema: posCheckoutSchema } } } },
      responses: { 201: { description: 'Atomic POS sale (paid SI+SR or credit SI with optional partial SR) with thermal receipt payload' } },
    }),
    async (c) => {
      const body = c.req.valid('json');

      if (body.saleType === 'credit' && body.overrideCreditLimit) {
        assertPermissionOrRole(
          c.get('permissions'),
          c.get('isOrgAdmin'),
          c.get('actorRole'),
          'credit_limit_override',
          'approve',
          'owner',
          'manager'
        );
      }

      const res = await runPosCheckout(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
        idempotencyKey: c.req.header('Idempotency-Key'),
        legacyTotalMinor: c.req.header('X-Pos-Expected-Total-Minor'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  return router;
}
