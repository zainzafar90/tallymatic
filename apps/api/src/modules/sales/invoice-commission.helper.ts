import { and, eq } from 'drizzle-orm';
import { computeSalesCommission } from '@tallymatic/accounting-core';
import { employees, organizations, type TallymaticTx } from '@tallymatic/db';
import type { CommissionTaxBasis } from '@tallymatic/shared';
import { NotFoundError } from '../../infra/errors.js';

export async function resolveInvoiceCommissionTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    salespersonId?: string;
    subtotalMinor: bigint;
    discountMinor: bigint;
    taxMinor: bigint;
  }
): Promise<{ salespersonId: string | null; commissionMinor: bigint }> {
  if (!params.salespersonId) {
    return { salespersonId: null, commissionMinor: 0n };
  }

  const [[emp], [org]] = await Promise.all([
    tx
      .select()
      .from(employees)
      .where(and(eq(employees.id, params.salespersonId), eq(employees.organizationId, params.organizationId)))
      .limit(1),
    tx
      .select({ commissionTaxBasis: organizations.commissionTaxBasis })
      .from(organizations)
      .where(eq(organizations.id, params.organizationId))
      .limit(1),
  ]);

  if (!emp) {
    throw new NotFoundError(`Salesperson not found: ${params.salespersonId}`);
  }

  if (!emp.commissionEligible || emp.commissionRateBps <= 0) {
    return { salespersonId: emp.id, commissionMinor: 0n };
  }

  const calc = computeSalesCommission({
    subtotalMinor: params.subtotalMinor,
    discountMinor: params.discountMinor,
    taxMinor: params.taxMinor,
    taxBasis: (org?.commissionTaxBasis ?? 'ex_tax') as CommissionTaxBasis,
    commissionRateBps: emp.commissionRateBps,
  });

  return { salespersonId: emp.id, commissionMinor: calc.commissionMinor };
}
