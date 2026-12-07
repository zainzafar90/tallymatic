import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import {
  evaluateClaimEligibility,
  type ClaimEligibilityCheck,
} from '@tallymatic/accounting-core';
import {
  claims,
  costLayerConsumptions,
  inventoryCostLayers,
  products,
  salesInvoiceLines,
  salesInvoices,
  stockLots,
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
  actualSupplierId: string | null;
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
    throw new DomainError('Cumulative claim credit exceeds original invoice line value', 400, 'CLAIM_AMOUNT_EXCEEDED');
  }

  return approvedAmountMinor;
}

function resolveSplitSupplier(params: {
  consumptions: Array<{ costLayerId: string; qtyConsumedBase: string }>;
  layerLotById: Map<string, string | null>;
  lotSupById: Map<string, string | null>;
  skipScaled: bigint;
  needScaled: bigint;
}): { coveredLotId: string | null; coveredSupplierId: string | null } {
  let skipScaled = params.skipScaled;
  let needScaled = params.needScaled;
  const coveredSuppliers = new Set<string>();
  let coveredLotId: string | null = null;

  for (const c of params.consumptions) {
    if (needScaled <= 0n) {
      break;
    }

    const cScaled = toScaledQty(c.qtyConsumedBase);

    if (skipScaled >= cScaled) {
      skipScaled -= cScaled;
      continue;
    }

    const avail = cScaled - skipScaled;
    const take = needScaled < avail ? needScaled : avail;

    skipScaled = 0n;
    needScaled -= take;
    const lid = params.layerLotById.get(c.costLayerId) ?? null;

    coveredLotId = coveredLotId ?? lid;
    const sup = lid ? (params.lotSupById.get(lid) ?? null) : null;

    if (sup) {
      coveredSuppliers.add(sup);
    }
  }

  if (coveredSuppliers.size > 1) {
    throw new DomainError('Claim spans multiple supplier lots on this invoice line; file separate claims per lot quantity', 400, 'MULTI_SUPPLIER_SPLIT_CLAIM');
  }

  return { coveredLotId, coveredSupplierId: [...coveredSuppliers][0] ?? null };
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

  const eligibility = evaluateClaimEligibility(input.claimDate, line.claimExpiresAt, line.lotSupplierWarrantyUntil);
  const overrideAuthorized = Boolean(input.managerOverrideExpired && input.actorCanOverrideWarranty);

  if (!eligibility.customerWarrantyValid && !overrideAuthorized) {
    if (input.managerOverrideExpired && !input.actorCanOverrideWarranty) {
      throw new ForbiddenError('Expired warranty override requires manager or owner role');
    }

    throw new DomainError(eligibility.summary, 400, 'WARRANTY_EXPIRED');
  }

  /* Value returned stock at actual FIFO sold cost & trace exact split supplier */
  const lineConsumptions = await tx
    .select({ costLayerId: costLayerConsumptions.costLayerId, qtyConsumedBase: costLayerConsumptions.qtyConsumedBase, totalCostMinor: costLayerConsumptions.totalCostMinor })
    .from(costLayerConsumptions)
    .where(eq(costLayerConsumptions.invoiceLineId, line.id))
    .orderBy(asc(costLayerConsumptions.createdAt), asc(costLayerConsumptions.id));
  const soldCostTotal = lineConsumptions.reduce((sum, row) => sum + row.totalCostMinor, 0n);
  const baseCarryingCostMinor =
    soldCostTotal > 0n
      ? (soldCostTotal * qtyScaled + lineQtyScaled / 2n) / lineQtyScaled
      : (product.purchaseCostMinor * qtyScaled + QTY_SCALE / 2n) / QTY_SCALE;
  const layerIds = [...new Set(lineConsumptions.map((c) => c.costLayerId))];
  const layerRows = layerIds.length > 0
    ? await tx.select({ id: inventoryCostLayers.id, lotId: inventoryCostLayers.lotId }).from(inventoryCostLayers).where(inArray(inventoryCostLayers.id, layerIds))
    : [];
  const layerLotById = new Map(layerRows.map((l) => [l.id, l.lotId]));
  const lotIds = [...new Set([line.lotId, ...layerRows.map((l) => l.lotId)].filter((id): id is string => Boolean(id)))];
  const lotRows = lotIds.length > 0
    ? await tx.select({ id: stockLots.id, supplierId: stockLots.supplierId }).from(stockLots).where(inArray(stockLots.id, lotIds))
    : [];
  const lotSupById = new Map(lotRows.map((l) => [l.id, l.supplierId]));
  const { coveredLotId, coveredSupplierId } = resolveSplitSupplier({
    consumptions: lineConsumptions, layerLotById, lotSupById,
    skipScaled: claimedScaled + creditedQtyScaled, needScaled: qtyScaled,
  });
  const fallbackLotSup = line.lotId ? (lotSupById.get(line.lotId) ?? null) : null;
  const actualSupplierId = coveredSupplierId ?? fallbackLotSup ?? product.preferredSupplierId ?? null;

  return {
    invoice, line: coveredLotId ? { ...line, lotId: coveredLotId } : line, product, actualSupplierId,
    eligibility, overrideAuthorized, creditedSoFar, qtyScaled, lineQtyScaled, baseCarryingCostMinor,
    warrantyStatusAtClaim: resolveWarrantyStatusAtClaim(eligibility),
  };
}
