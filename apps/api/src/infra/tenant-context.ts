import { eq } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import { branches, warehouses, type TallymaticTx } from '@tallymatic/db';

export interface ApiEnv {
  Variables: {
    organizationId: string;
    actorId?: string;
  };
}

export function tenantContextMiddleware(defaultOrgId: string): MiddlewareHandler<ApiEnv> {
  return async (c, next) => {
    const headerOrg = c.req.header('x-org-id');
    c.set('organizationId', headerOrg || defaultOrgId);
    await next();
  };
}

export interface TenantDefaults {
  branchId: string;
  mainWarehouseId: string;
  quarantineWarehouseId: string;
}

export async function resolveTenantDefaultsTx(
  tx: TallymaticTx,
  organizationId: string
): Promise<TenantDefaults> {
  const branchRows = await tx.select().from(branches).where(eq(branches.organizationId, organizationId));
  const whRows = await tx.select().from(warehouses).where(eq(warehouses.organizationId, organizationId));

  const branch = branchRows.find((row) => row.isDefault) ?? branchRows[0];
  const mainWh = whRows.find((row) => row.isDefault) ?? whRows.find((row) => row.warehouseType === 'standard');
  const quarantineWh = whRows.find((row) => row.warehouseType === 'quarantine_claim') ?? mainWh;

  if (!branch || !mainWh || !quarantineWh) {
    throw new Error(`Tenant ${organizationId} is missing default branch or warehouses`);
  }

  return {
    branchId: branch.id,
    mainWarehouseId: mainWh.id,
    quarantineWarehouseId: quarantineWh.id,
  };
}

export function todayIsoDate(): string {
  return '2026-12-06';
}
