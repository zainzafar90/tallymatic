import { and, eq, ne } from 'drizzle-orm';
import {
  evaluateClaimEligibility,
  type ClaimEligibilityCheck,
} from '@tallymatic/accounting-core';
import {
  claims,
  costLayerConsumptions,
  products,
  salesInvoiceLines,
  salesInvoices,
  type TallymaticTx,
} from '@tallymatic/db';
import { minorStringToBigInt, toMinor, type LogWarrantyClaimInput, type MinorUnits } from '@tallymatic/shared';
import { DomainError, ForbiddenError, NotFoundError } from '../../infra/errors.js';

const QTY_SCALE = 10000n;

export function toScaledQty(qty: string | number): bigint {
  const numeric = typeof qty === 'string' ? Number(qty) : qty;

  return BigInt(Math.round(numeric * Number(QTY_SCALE)));
}

export interface ValidatedClaimTarget {
  invoice: typeof salesInvoices.$inferSelect;
  line: typeof salesInvoiceLines.$inferSelect;
  product: typeof products.$inferSelect;
  eligibility: ClaimEligibilityCheck;
  overrideAuthorized: boolean;
  creditedSoFar: MinorUnits;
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
  creditedSoFar: MinorUnits
): MinorUnits {
  let approvedAmountMinor: MinorUnits;

  if (input.approvedAmountMinor !== undefined) {
    approvedAmountMinor = minorStringToBigInt(input.approvedAmountMinor);
  } else if (input.approvedAmountMajor !== undefined) {
    approvedAmountMinor = toMinor(input.approvedAmountMajor);
  } else {
    approvedAmountMinor = (line.lineTotalMinor * qtyScaled + lineQtyScaled / 2n) / lineQtyScaled;
  }

  if (creditedSoFar + approvedAmountMinor > line.lineTotalMinor) {
    throw new DomainError(
      'Cumulative claim credit exceeds original invoice line value',
      400,
      'CLAIM_AMOUNT_EXCEEDED'
    );
  }

  return approvedAmountMinor;
}

export async function loadAndValidateClaimTargetTx(
  tx: TallymaticTx,
  input: LogWarrantyClaimInput & { actorCanOverrideWarranty?: boolean }
): Promise<ValidatedClaimTarget> {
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
    throw new DomainError(
      `Claim date ${input.claimDate} cannot precede invoice date ${invoice.invoiceDate}`,
      400,
      'CLAIM_BEFORE_INVOICE'
    );
  }

  const [line] = await tx
    .select()
    .from(salesInvoiceLines)
    .where(and(eq(salesInvoiceLines.id, input.invoiceLineId), eq(salesInvoiceLines.invoiceId, invoice.id)));

  if (!line) {
    throw new NotFoundError(`Invoice line not found: ${input.invoiceLineId}`);
  }

  const [product] = await tx.select().from(products).where(eq(products.id, line.productId));

  if (!product) {
    throw new NotFoundError(`Product not found: ${line.productId}`);
  }

  const priorClaims = await tx
    .select()
    .from(claims)
    .where(and(eq(claims.sourceInvoiceLineId, line.id), ne(claims.claimStatus, 'rejected')));
  const claimedScaled = priorClaims.reduce((sum, item) => sum + toScaledQty(item.qtyBase), 0n);
  const creditedQtyScaled = toScaledQty(line.creditedQtyBase);
  const creditedSoFar = priorClaims.reduce((sum, item) => sum + item.approvedAmountMinor, 0n);
  const qtyScaled = toScaledQty(input.qty);
  const lineQtyScaled = toScaledQty(line.qtyBase);

  if (qtyScaled <= 0n || claimedScaled + creditedQtyScaled + qtyScaled > lineQtyScaled) {
    throw new DomainError(
      'Claim quantity exceeds remaining claimable quantity on invoice line',
      400,
      'CLAIM_QTY_EXCEEDED'
    );
  }

  const eligibility = evaluateClaimEligibility(
    input.claimDate,
    line.claimExpiresAt,
    line.lotSupplierWarrantyUntil
  );
  const overrideAuthorized = Boolean(input.managerOverrideExpired && input.actorCanOverrideWarranty);

  if (!eligibility.customerWarrantyValid && !overrideAuthorized) {
    if (input.managerOverrideExpired && !input.actorCanOverrideWarranty) {
      throw new ForbiddenError('Expired warranty override requires manager or owner role');
    }

    throw new DomainError(eligibility.summary, 400, 'WARRANTY_EXPIRED');
  }

  /* Value returned stock at actual FIFO sold cost when available */
  const lineConsumptions = await tx
    .select({ totalCostMinor: costLayerConsumptions.totalCostMinor })
    .from(costLayerConsumptions)
    .where(eq(costLayerConsumptions.invoiceLineId, line.id));
  const soldCostTotal = lineConsumptions.reduce((sum, row) => sum + row.totalCostMinor, 0n);
  const baseCarryingCostMinor =
    soldCostTotal > 0n
      ? (soldCostTotal * qtyScaled + lineQtyScaled / 2n) / lineQtyScaled
      : (product.purchaseCostMinor * qtyScaled + QTY_SCALE / 2n) / QTY_SCALE;

  return {
    invoice,
    line,
    product,
    eligibility,
    overrideAuthorized,
    creditedSoFar,
    qtyScaled,
    lineQtyScaled,
    baseCarryingCostMinor,
    warrantyStatusAtClaim: resolveWarrantyStatusAtClaim(eligibility),
  };
}
