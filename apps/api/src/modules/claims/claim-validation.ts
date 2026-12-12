import { and, eq, ne } from 'drizzle-orm';
import {
  evaluateClaimEligibility,
  prorateReturnMinor,
  type ClaimEligibilityCheck,
} from '@tezaccount/accounting-core';
import {
  claims,
  customers,
  products,
  salesInvoiceLines,
  salesInvoices,
  type TezAccountTx,
} from '@tezaccount/db';
import { minorStringToBigInt, toMinor, type LogWarrantyClaimInput, type MinorUnits } from '@tezaccount/shared';
import { DomainError, ForbiddenError, NotFoundError } from '../../infra/errors.js';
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
  creditedSoFar: MinorUnits;
  priorQtyScaled: bigint;
  qtyScaled: bigint;
  lineQtyScaled: bigint;
  baseCarryingCostMinor: MinorUnits;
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

export function resolveApprovedClaimAmountMinor(
  input: LogWarrantyClaimInput,
  line: typeof salesInvoiceLines.$inferSelect,
  qtyScaled: bigint,
  lineQtyScaled: bigint,
  creditedSoFar: MinorUnits,
  priorQtyScaled: bigint
): MinorUnits {
  let approvedAmountMinor: MinorUnits;

  if (input.approvedAmountMinor !== undefined) {
    approvedAmountMinor = minorStringToBigInt(input.approvedAmountMinor);
  } else if (input.approvedAmountMajor !== undefined) {
    approvedAmountMinor = toMinor(input.approvedAmountMajor);
  } else {
    approvedAmountMinor = prorateReturnMinor(line.lineTotalMinor, lineQtyScaled, qtyScaled, priorQtyScaled);
  }

  if (creditedSoFar + approvedAmountMinor > line.lineTotalMinor) {
    throw new DomainError('Cumulative claim credit exceeds original invoice line value', 400, 'CLAIM_AMOUNT_EXCEEDED');
  }

  return approvedAmountMinor;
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

  const priorClaims = await tx.select().from(claims)
    .where(and(eq(claims.sourceInvoiceLineId, line.id), ne(claims.claimStatus, 'rejected')));
  const claimedScaled = priorClaims.reduce((sum, item) => sum + toScaledQty(item.qtyBase), 0n);
  const creditedQtyScaled = toScaledQty(line.creditedQtyBase);
  const creditedSoFar = priorClaims.reduce((sum, item) => sum + item.approvedAmountMinor, 0n);
  const qtyScaled = toScaledQty(input.qty);
  const lineQtyScaled = toScaledQty(line.qtyBase);

  if (qtyScaled <= 0n || claimedScaled + creditedQtyScaled + qtyScaled > lineQtyScaled) {
    throw new DomainError('Claim quantity exceeds remaining claimable quantity on invoice line', 400, 'CLAIM_QTY_EXCEEDED');
  }

  /* Resolve exact FIFO consumed split first for accurate lot cost, supplier, and warranty */
  const provenance = await resolveClaimedStockProvenanceTx(tx, {
    invoiceDate: invoice.invoiceDate,
    line,
    product,
    skipScaled: claimedScaled + creditedQtyScaled,
    needScaled: qtyScaled,
  });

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
    eligibility, overrideAuthorized, creditedSoFar, qtyScaled, lineQtyScaled, priorQtyScaled: claimedScaled + creditedQtyScaled,
    baseCarryingCostMinor: provenance.carryingCostMinor,
    warrantyStatusAtClaim: resolveWarrantyStatusAtClaim(eligibility),
  };
}
