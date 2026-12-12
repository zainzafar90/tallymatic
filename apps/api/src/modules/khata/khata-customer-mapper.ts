import { prorateReturnMinor } from '@tezaccount/accounting-core';
import type {
  businessUnits,
  claims,
  customers,
  interUnitClearingEntries,
  invoiceUnitSlices,
  products,
  receiptUnitAllocations,
  salesInvoiceLines,
  salesInvoices,
  salesReceipts,
  stockLots,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { toScaledQty } from '../claims/claim-validation.js';
import { resolveSupplierRmaStatus } from '../claims/supplier-rma-status.js';

export interface CustomerMapperTables {
  customers: Array<typeof customers.$inferSelect>;
  units: Array<typeof businessUnits.$inferSelect>;
  invoices: Array<typeof salesInvoices.$inferSelect>;
  invoiceLines: Array<typeof salesInvoiceLines.$inferSelect>;
  slices: Array<typeof invoiceUnitSlices.$inferSelect>;
  receipts: Array<typeof salesReceipts.$inferSelect>;
  allocations: Array<typeof receiptUnitAllocations.$inferSelect>;
  claims: Array<typeof claims.$inferSelect>;
  clearings: Array<typeof interUnitClearingEntries.$inferSelect>;
  products: Array<typeof products.$inferSelect>;
  lots: Array<Pick<typeof stockLots.$inferSelect, 'id' | 'lotCode'>>;
  ledgerBalanceByPartyId?: Map<string, bigint>;
}

function groupBy<T>(items: T[], keyFn: (item: T) => string | null | undefined): Map<string, T[]> {
  const map = new Map<string, T[]>();

  for (const item of items) {
    const key = keyFn(item);

    if (!key) {
      continue;
    }

    const list = map.get(key);

    if (list) {
      list.push(item);
    } else {
      map.set(key, [item]);
    }
  }

  return map;
}

export function mapCustomersForKhata(tables: CustomerMapperTables) {
  const unitById = new Map(tables.units.map((u) => [u.id, u]));
  const prodById = new Map(tables.products.map((p) => [p.id, p]));
  const lotById = new Map(tables.lots.map((l) => [l.id, l]));
  const invoicesByCust = groupBy(
    tables.invoices.filter((inv) => inv.docType === 'SI' && inv.status !== 'draft' && inv.status !== 'voided'),
    (inv) => inv.customerId
  );
  const receiptsByCust = groupBy(
    tables.receipts.filter((rec) => rec.status !== 'voided'),
    (rec) => rec.customerId
  );
  const claimed = new Map<string, bigint>();

  for (const claim of tables.claims) {
    const id = claim.sourceInvoiceLineId;

    if (id && claim.claimStatus !== 'rejected') {
      claimed.set(id, (claimed.get(id) ?? 0n) + toScaledQty(claim.qtyBase));
    }
  }

  const claimsByCust = groupBy(tables.claims, (cl) => cl.customerId);
  const slicesByInv = groupBy(
    tables.slices.filter((s) => s.documentType === 'SI'),
    (s) => s.documentId
  );
  const linesByInv = groupBy(tables.invoiceLines, (l) => l.invoiceId);
  const nameByLine = new Map(tables.invoiceLines.map(line => [line.id, line.soldProductName]));
  const allocsByRcp = groupBy(tables.allocations, (a) => a.settlementId);
  const clearingsByClaim = groupBy(
    tables.clearings.filter((c) => c.sourceEntityType === 'claim'),
    (c) => c.sourceEntityId
  );

  return tables.customers.map((customer) => {
    const custInvoices = invoicesByCust.get(customer.id) ?? [];
    const custReceipts = receiptsByCust.get(customer.id) ?? [];
    const custClaims = claimsByCust.get(customer.id) ?? [];
    const openByUnitMap = new Map<string, bigint>();
    let invoiceDueMinor = 0n;
    let totalBilled = 0n;

    const invoices = custInvoices.map((inv) => {
      invoiceDueMinor += inv.balanceDueMinor;
      totalBilled += inv.totalMinor;
      const invSlices = slicesByInv.get(inv.id) ?? [];

      for (const slice of invSlices) {
        openByUnitMap.set(slice.businessUnitId, (openByUnitMap.get(slice.businessUnitId) ?? 0n) + slice.remainingAmountMinor);
      }

      const lines = (linesByInv.get(inv.id) ?? []).map(line => {
        const sold = toScaledQty(line.qtyBase);
        const prior = toScaledQty(line.creditedQtyBase) + (claimed.get(line.id) ?? 0n);

        return {
          id: line.id,
          productId: line.productId,
          productName: line.soldProductName ?? prodById.get(line.productId)?.name ?? 'Product',
          businessUnitId: line.businessUnitId,
          businessUnitName: unitById.get(line.businessUnitId)?.name ?? 'Division',
          serialNumber: line.serialNumber,
          lotCode: line.lotId ? (lotById.get(line.lotId)?.lotCode ?? null) : null,
          qty: Number(line.qtyBase),
          claimableQty: Number(sold - prior) / 10000,
          claimUnitCredit: minorToNumber(prorateReturnMinor(line.lineTotalMinor, sold, 10000n, prior)),
          unitPrice: minorToNumber(line.unitPriceMinor),
          lineTotal: minorToNumber(line.lineTotalMinor),
          claimExpiresAt: line.claimExpiresAt,
          lotSupplierWarrantyUntil: line.lotSupplierWarrantyUntil,
          warrantyWarning: null as string | null,
        };
      });

      return {
        id: inv.id, invoiceNumber: inv.invoiceNumber, invoiceDate: inv.invoiceDate, dueDate: inv.dueDate,
        reference: inv.reference ?? undefined, total: minorToNumber(inv.totalMinor),
        paid: minorToNumber(inv.paidMinor), credited: minorToNumber(inv.creditedMinor),
        balanceDue: minorToNumber(inv.balanceDueMinor), status: inv.status, fiscalStatus: inv.fiscalStatus,
        lines,
        unitSlices: invSlices.map((slice) => {
          const unit = unitById.get(slice.businessUnitId);

          return {
            businessUnitId: slice.businessUnitId, businessUnitName: unit?.name, priorityRank: unit?.priorityRank ?? 100,
            original: minorToNumber(slice.originalAmountMinor), credited: minorToNumber(slice.creditedAmountMinor),
            paid: minorToNumber(slice.paidAmountMinor), remaining: minorToNumber(slice.remainingAmountMinor),
            originalMinor: slice.originalAmountMinor.toString(), creditedMinor: slice.creditedAmountMinor.toString(),
            paidMinor: slice.paidAmountMinor.toString(), remainingMinor: slice.remainingAmountMinor.toString(),
          };
        }),
      };
    });

    const receipts = custReceipts.map((rec) => {
      const recAllocs = allocsByRcp.get(rec.id) ?? [];

      return {
        id: rec.id, voucherNo: rec.voucherNo, invoiceId: recAllocs[0]?.documentId,
        paymentDate: rec.receiptDate, paymentMode: rec.paymentMode,
        allocationMode: rec.allocationMode as 'pro_rata' | 'priority_waterfall' | 'manual',
        cashAmount: minorToNumber(rec.cashAmountMinor), whtAmount: minorToNumber(rec.whtAmountMinor),
        totalSettled: minorToNumber(rec.totalSettledMinor), unallocated: minorToNumber(rec.unallocatedMinor),
        allocations: recAllocs.map((alloc) => ({
          invoiceId: alloc.documentId, businessUnitId: alloc.businessUnitId,
          businessUnitName: unitById.get(alloc.businessUnitId)?.name ?? 'Division',
          allocated: minorToNumber(alloc.allocatedAmountMinor),
        })),
        notes: rec.notes ?? undefined,
      };
    });

    const mappedClaims = custClaims.map((claim) => ({
      id: claim.id, claimNumber: claim.claimNumber, claimDate: claim.claimDate,
      productName: nameByLine.get(claim.sourceInvoiceLineId ?? '') ?? prodById.get(claim.productId)?.name ?? 'Product',
      businessUnitName: unitById.get(claim.businessUnitId)?.name ?? 'Division',
      resolution: claim.resolution, approvedAmount: minorToNumber(claim.approvedAmountMinor),
      eligibilityStatus: claim.warrantyStatusAtClaim, supplierRmaStatus: resolveSupplierRmaStatus(claim),
      interUnitClearings: (clearingsByClaim.get(claim.id) ?? []).map((entry) => ({
        fromUnitName: entry.fromUnitId ? (unitById.get(entry.fromUnitId)?.name ?? 'Division') : 'Shared Shop Till',
        toUnitName: entry.toUnitId ? (unitById.get(entry.toUnitId)?.name ?? 'Division') : 'Shared Shop Till',
        amount: minorToNumber(entry.amountMinor),
      })),
      reason: claim.reason,
    }));

    const openReceivable = tables.ledgerBalanceByPartyId
      ? (tables.ledgerBalanceByPartyId.get(customer.id) ?? 0n)
      : invoiceDueMinor;
    const totalCollected = custReceipts.reduce((sum, rec) => sum + rec.totalSettledMinor, 0n);
    const unallocatedCredit = openReceivable < 0n ? -openReceivable : 0n;

    const shareableToken = customer.portalEnabled && customer.status === 'active' ? (customer.liveKhataToken ?? '') : '';

    return {
      id: customer.id, accountNumber: customer.accountNumber, businessName: customer.businessName,
      phone: customer.phone ?? '', liveKhataToken: shareableToken,
      openReceivable: minorToNumber(openReceivable), totalBilled: minorToNumber(totalBilled),
      totalCollected: minorToNumber(totalCollected), unallocatedCredit: minorToNumber(unallocatedCredit),
      openByUnit: tables.units
        .map((unit) => ({
          unitId: unit.id, unitName: unit.name, colorHex: unit.colorHex,
          remaining: minorToNumber(openByUnitMap.get(unit.id) ?? 0n),
        }))
        .filter((item) => item.remaining > 0),
      invoices, receipts, claims: mappedClaims,
    };
  });
}
