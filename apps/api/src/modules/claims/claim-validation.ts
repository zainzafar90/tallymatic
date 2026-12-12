import { and, eq } from 'drizzle-orm';
import {
  evaluateClaimEligibility,
  type ClaimEligibilityCheck,
} from '@tezaccount/accounting-core';
import {
  customers,
  products,
  salesInvoiceLines,
  salesInvoices,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorStringToBigInt, toMinor, type LogWarrantyClaimInput, type MinorUnits } from '@tezaccount/shared';
import { DomainError, ForbiddenError, NotFoundError } from '../../infra/errors.js';
import { loadReturnHistoryTx, returnQuantity, validateReturn } from '../sales/return-limits.js';
import { resolveClaimedStockProvenanceTx } from './claim-provenance.helper.js';

export function toScaledQty(qty: string | number): bigint {
  return toMinor(qty, 4);
}

export interface ValidatedClaimTarget {
  invoice: typeof salesInvoices.$inferSelect;
  line: typeof salesInvoiceLines.$inferSelect;
  product: typeof products.$inferSelect;
  actualSupplierId: string | null;
  eligibility: ClaimEligibilityCheck;
  overrideAuthorized: boolean;
  approvedAmountMinor: MinorUnits;
  carryingCostMinor: MinorUnits;
  warrantyStatusAtClaim: 'valid' | 'supplier_expired' | 'expired_override';
}

export function resolveWarrantyStatusAtClaim(
  eligibility: ClaimEligibilityCheck
): 'valid' | 'supplier_expired' | 'expired_override' {
  if (!eligibility.customerWarrantyValid) {
    return 'expired_override';
  }

  if (eligibility.supplierRmaRecoverable) {
    return 'valid';
  }

  return 'supplier_expired';
}

function requestedAmount(input: LogWarrantyClaimInput) {
  if (input.resolution === 'direct_swap') {
    return 0n;
  }

  if (input.approvedAmountMinor !== undefined) {
    return minorStringToBigInt(input.approvedAmountMinor);
  }

  return input.approvedAmountMajor === undefined ? undefined : toMinor(input.approvedAmountMajor);
}

export async function loadAndValidateClaimTargetTx(
  tx: TezAccountTx,
  input: LogWarrantyClaimInput & { organizationId: string; actorCanOverrideWarranty?: boolean }
): Promise<ValidatedClaimTarget> {
  /* Lock customer before invoice */
  await tx
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.id, input.customerId), eq(customers.organizationId, input.organizationId)))
    .for('no key update');
  const [invoice] = await tx
    .select()
    .from(salesInvoices)
    .where(and(eq(salesInvoices.id, input.invoiceId), eq(salesInvoices.customerId, input.customerId)))
    .for('update');

  if (!invoice || invoice.docType !== 'SI') {
    throw new NotFoundError(`Sales invoice not found: ${input.invoiceId}`);
  }

  if (invoice.status === 'voided' || invoice.status === 'draft' || invoice.status === 'pending_approval') {
    throw new DomainError(`Cannot file warranty claim against ${invoice.status} invoice`, 400, 'INVALID_INVOICE_STATUS');
  }

  if (input.claimDate < invoice.invoiceDate) {
    throw new DomainError(`Claim date ${input.claimDate} cannot precede invoice date ${invoice.invoiceDate}`, 400, 'CLAIM_BEFORE_INVOICE');
  }

  const [line] = await tx.select().from(salesInvoiceLines)
    .where(and(eq(salesInvoiceLines.id, input.invoiceLineId), eq(salesInvoiceLines.invoiceId, invoice.id)));

  if (!line) {
    throw new NotFoundError(`Invoice line not found: ${input.invoiceLineId}`);
  }

  const [product] = await tx.select().from(products).where(eq(products.id, line.productId));

  if (!product) {
    throw new NotFoundError(`Product not found: ${line.productId}`);
  }

  const qtyScaled = returnQuantity(line, input.qty);
  const history = await loadReturnHistoryTx(tx, input.organizationId, invoice.invoiceNumber, [line]);
  const { prior, amount } = validateReturn(line, history.get(line.id), qtyScaled, 'claim', requestedAmount(input));

  const provenance = await resolveClaimedStockProvenanceTx(tx, {
    line,
    product,
    claimDate: input.claimDate,
    skipScaled: prior,
    needScaled: qtyScaled,
  });

  if (input.resolution === 'direct_swap' && !provenance.isStockItem) {
    throw new DomainError('A Direct Swap requires a sale of stock', 400, 'SWAP_REQUIRES_STOCK');
  }

  const eligibility = evaluateClaimEligibility(input.claimDate, provenance.claimExpiresAt, provenance.lotSupplierWarrantyUntil);
  const overrideAuthorized = Boolean(input.managerOverrideExpired && input.actorCanOverrideWarranty);

  if (!eligibility.customerWarrantyValid && !overrideAuthorized) {
    if (input.managerOverrideExpired && !input.actorCanOverrideWarranty) {
      throw new ForbiddenError('Expired warranty override requires manager or owner role');
    }

    throw new DomainError(eligibility.summary, 400, 'WARRANTY_EXPIRED');
  }

  const effectiveLine = {
    ...line,
    lotId: provenance.coveredLotId,
    claimExpiresAt: provenance.claimExpiresAt,
    lotSupplierWarrantyUntil: provenance.lotSupplierWarrantyUntil,
  };

  return {
    invoice, line: effectiveLine, product, actualSupplierId: provenance.coveredSupplierId,
    eligibility, overrideAuthorized, approvedAmountMinor: amount,
    carryingCostMinor: provenance.carryingCostMinor,
    warrantyStatusAtClaim: resolveWarrantyStatusAtClaim(eligibility),
  };
}
