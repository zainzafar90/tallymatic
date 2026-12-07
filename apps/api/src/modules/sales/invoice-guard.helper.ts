import { and, eq } from 'drizzle-orm';
import { branches, type TallymaticTx } from '@tallymatic/db';
import { toMinor } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';

export async function resolveInvoiceBranchIdTx(
  tx: TallymaticTx,
  orgId: string,
  defaultBranchId: string,
  requestedBranchId?: string
): Promise<string> {
  if (!requestedBranchId) {
    return defaultBranchId;
  }

  const [branchRow] = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.id, requestedBranchId), eq(branches.organizationId, orgId)));

  if (!branchRow) {
    throw new NotFoundError(`Branch not found: ${requestedBranchId}`);
  }

  return branchRow.id;
}

export async function assertCustomerCreditLimitTx(
  tx: TallymaticTx,
  params: {
    organizationId: string;
    customerId: string;
    customerName: string;
    creditLimitMinor: bigint;
    invoiceTotalMinor: bigint;
    inlineReceiptMajor?: string | number;
    overrideCreditLimit?: boolean;
  }
): Promise<void> {
  if (params.creditLimitMinor <= 0n || params.overrideCreditLimit) {
    return;
  }

  const balMap = await queryPartyBalancesAsOfTx(tx, params.organizationId, 'customer');
  const currentNet = balMap.get(params.customerId) ?? 0n;
  const paidNow = params.inlineReceiptMajor ? toMinor(params.inlineReceiptMajor) : 0n;

  if (currentNet + params.invoiceTotalMinor - paidNow > params.creditLimitMinor) {
    throw new DomainError(
      `Invoice exceeds ${params.customerName}'s credit limit; manager override or immediate payment required`,
      400,
      'CREDIT_LIMIT_EXCEEDED'
    );
  }
}
