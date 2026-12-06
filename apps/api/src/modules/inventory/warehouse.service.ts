import { auditLogs, warehouses, withTenantTx, type TallymaticDb } from '@tallymatic/db';
import type { CreateWarehouseInput } from '@tallymatic/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';

export async function createWarehouse(
  db: TallymaticDb,
  input: CreateWarehouseInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/inventory/warehouses',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const defaults = await resolveTenantDefaultsTx(tx, organizationId);
        const [wh] = await tx
          .insert(warehouses)
          .values({
            organizationId,
            branchId: defaults.branchId,
            code: payload.code.toUpperCase(),
            name: payload.name,
            warehouseType: payload.warehouseType,
            isDefault: false,
          })
          .returning();

        if (!wh) {
          throw new DomainError('Failed to create warehouse', 500, 'WAREHOUSE_CREATE_FAILED');
        }

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'create',
          entityType: 'warehouse',
          entityId: wh.id,
          diffJson: { code: wh.code, name: wh.name, warehouseType: wh.warehouseType },
        });

        return { id: wh.id, code: wh.code, name: wh.name, warehouseType: wh.warehouseType };
      },
    });

    return { warehouse: result, replayed };
  });
}
