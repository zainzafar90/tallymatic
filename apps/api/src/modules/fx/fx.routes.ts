import { OpenAPIHono, createRoute } from '@hono/zod-openapi';
import { withTenantTx, type TallymaticDb } from '@tallymatic/db';
import { postFxRevaluationSchema, runMonthEndRevaluationSchema, upsertExchangeRateSchema } from '@tallymatic/shared';
import { ForbiddenError } from '../../infra/errors.js';
import { assertPermissionOrRole, requireRoles, type ApiEnv } from '../../infra/tenant-context.js';
import { canActorViewBankDetails, isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { listFxExposures, runMonthEndFxRevaluation } from './fx-month-end.service.js';
import { getFxOverview } from './fx.query.js';
import { postFxRevaluation, upsertExchangeRate } from './fx.service.js';

export function createFxRoutes(db: TallymaticDb) {
  const router = new OpenAPIHono<ApiEnv>();

  router.post('/api/fx/*', requireRoles('owner', 'manager'));

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/fx/overview',
      tags: ['Multi-Currency & FX'],
      responses: { 200: { description: '148 currencies, spot exchange rates, and FX revaluations' } },
    }),
    async (c) => {
      assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), 'currencies_fx', 'view', 'owner', 'manager');

      return c.json(
        await getFxOverview(db, c.get('organizationId'), {
          actorId: c.get('actorId'),
          actorRole: c.get('actorRole'),
          isOrgAdmin: c.get('isOrgAdmin'),
          hideCostAndMargin: c.get('hideCostAndMargin'),
          permissions: c.get('permissions'),
        })
      );
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/fx/rates',
      tags: ['Multi-Currency & FX'],
      request: { body: { content: { 'application/json': { schema: upsertExchangeRateSchema } } } },
      responses: { 201: { description: 'Upserted spot exchange rate' } },
    }),
    async (c) => {
      const body = c.req.valid('json');
      const res = await upsertExchangeRate(db, {
        ...body,
        organizationId: c.get('organizationId'),
        actorId: c.get('actorId'),
      });

      return c.json({ ok: true, ...res }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/fx/revalue',
      tags: ['Multi-Currency & FX'],
      request: { body: { content: { 'application/json': { schema: postFxRevaluationSchema } } } },
      responses: { 201: { description: 'Posted period-end FX revaluation journal (FXR)' } },
    }),
    async (c) => {
      const orgId = c.get('organizationId');
      const hideCost = await withTenantTx(
        db, orgId,
        (tx) => isCostHiddenForActorTx(tx, orgId, c.get('actorId'), c.get('actorRole'), c.get('permissions'), c.get('hideCostAndMargin')),
        { accessMode: 'read only' }
      );

      if (hideCost) {
        throw new ForbiddenError('FX revaluation is restricted by role or member cost policy');
      }

      const canViewBanks = canActorViewBankDetails({
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        isOrgAdmin: c.get('isOrgAdmin'),
        permissions: c.get('permissions'),
      });
      const body = c.req.valid('json');
      const { revaluation, replayed } = await postFxRevaluation(db, {
        ...body,
        organizationId: orgId,
        actorId: c.get('actorId'),
        canViewBanks,
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, revaluation, replayed }, 201);
    }
  );

  router.openapi(
    createRoute({
      method: 'get',
      path: '/api/fx/exposures',
      tags: ['Multi-Currency & FX'],
      responses: { 200: { description: 'Open foreign-currency bank and AP exposures' } },
    }),
    async (c) => {
      assertPermissionOrRole(c.get('permissions'), c.get('isOrgAdmin'), c.get('actorRole'), 'currencies_fx', 'view', 'owner', 'manager');
      const orgId = c.get('organizationId');
      const hideCost = await withTenantTx(
        db,
        orgId,
        (tx) => isCostHiddenForActorTx(tx, orgId, c.get('actorId'), c.get('actorRole'), c.get('permissions'), c.get('hideCostAndMargin')),
        { accessMode: 'read only' }
      );

      if (hideCost) {
        throw new ForbiddenError('FX exposures are restricted by role or member cost policy');
      }

      const canViewBanks = canActorViewBankDetails({
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        isOrgAdmin: c.get('isOrgAdmin'),
        permissions: c.get('permissions'),
      });

      return c.json(
        await listFxExposures(db, {
          organizationId: orgId,
          asOfDate: c.req.query('asOfDate'),
          canViewBanks,
        })
      );
    }
  );

  router.openapi(
    createRoute({
      method: 'post',
      path: '/api/fx/revalue-month-end',
      tags: ['Multi-Currency & FX'],
      request: { body: { content: { 'application/json': { schema: runMonthEndRevaluationSchema } } } },
      responses: { 201: { description: 'Posted auto-reversing month-end FX revaluations across foreign banks and AP' } },
    }),
    async (c) => {
      const orgId = c.get('organizationId');
      const hideCost = await withTenantTx(
        db, orgId,
        (tx) => isCostHiddenForActorTx(tx, orgId, c.get('actorId'), c.get('actorRole'), c.get('permissions'), c.get('hideCostAndMargin')),
        { accessMode: 'read only' }
      );

      if (hideCost) {
        throw new ForbiddenError('FX revaluation is restricted by role or member cost policy');
      }

      const canViewBanks = canActorViewBankDetails({
        actorId: c.get('actorId'),
        actorRole: c.get('actorRole'),
        isOrgAdmin: c.get('isOrgAdmin'),
        permissions: c.get('permissions'),
      });
      const body = c.req.valid('json');
      const { batch, replayed } = await runMonthEndFxRevaluation(db, {
        ...body,
        organizationId: orgId,
        actorId: c.get('actorId'),
        canViewBanks,
        idempotencyKey: c.req.header('Idempotency-Key'),
      });

      return c.json({ ok: true, batch, replayed }, 201);
    }
  );

  return router;
}
