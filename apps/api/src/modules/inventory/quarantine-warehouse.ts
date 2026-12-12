import { and, asc, eq } from 'drizzle-orm';
import { warehouses, type TezAccountTx } from '@tezaccount/db';
import { StateConflictError } from '../../infra/errors.js';

export async function resolveBranchQuarantineWarehouseTx(
  tx: TezAccountTx, organizationId: string, branchId: string, requestedId?: string
) {
  const [warehouse] = await tx.select({ id: warehouses.id }).from(warehouses)
    .where(and(
      eq(warehouses.organizationId, organizationId), eq(warehouses.branchId, branchId),
      eq(warehouses.warehouseType, 'quarantine_claim'), eq(warehouses.status, 'active'),
      requestedId ? eq(warehouses.id, requestedId) : undefined
    )).orderBy(asc(warehouses.id)).limit(1).for('share');

  if (!warehouse) {
    throw new StateConflictError('An active quarantine Warehouse is required for this Branch', 'QUARANTINE_WAREHOUSE_REQUIRED');
  }

  return warehouse.id;
}
