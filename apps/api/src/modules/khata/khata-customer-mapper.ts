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
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';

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
  lots: Array<typeof stockLots.$inferSelect>;
  ledgerBalanceByPartyId?: Map<string, bigint>;
}

function resolveSupplierRmaStatus(claim: typeof claims.$inferSelect): string {
  if (claim.claimStatus === 'settled') {
    return claim.resolution;
  }

  if (claim.warrantyStatusAtClaim === 'valid') {
    return 'open_with_supplier';
  }

  return 'unrecoverable';
}

export function mapCustomersForKhata(tables: CustomerMapperTables) {
  const unitById = new Map(tables.units.map((u) => [u.id, u]));
  const prodById = new Map(tables.products.map((p) => [p.id, p]));
  const lotById = new Map(tables.lots.map((l) => [l.id, l]));

  return tables.customers.map((customer) => {
    const custInvoices = tables.invoices.filter(
      (inv) => inv.customerId === customer.id && inv.docType === 'SI' && inv.status !== 'draft' && inv.status !== 'voided'
    );
    const custReceipts = tables.receipts.filter((rec) => rec.customerId === customer.id && rec.status !== 'voided');
    const custClaims = tables.claims.filter((cl) => cl.customerId === customer.id);

    const openByUnitMap = new Map<string, bigint>();
    const invoices = custInvoices.map((inv) => {
      const invSlices = tables.slices.filter((s) => s.documentType === 'SI' && s.documentId === inv.id);

      for (const slice of invSlices) {
        openByUnitMap.set(
          slice.businessUnitId,
          (openByUnitMap.get(slice.businessUnitId) ?? 0n) + slice.remainingAmountMinor
        );
      }

      const lines = tables.invoiceLines
        .filter((line) => line.invoiceId === inv.id)
        .map((line) => {
          const product = prodById.get(line.productId);
          const unit = unitById.get(line.businessUnitId);
          const lot = line.lotId ? lotById.get(line.lotId) : null;

          return {
            id: line.id,
            productId: line.productId,
            productName: product?.name ?? 'Product',
            businessUnitId: line.businessUnitId,
            businessUnitName: unit?.name ?? 'Division',
            lotCode: lot?.lotCode ?? null,
            qty: Number(line.qtyBase),
            unitPrice: minorToNumber(line.unitPriceMinor),
            lineTotal: minorToNumber(line.lineTotalMinor),
            claimExpiresAt: line.claimExpiresAt,
            lotSupplierWarrantyUntil: line.lotSupplierWarrantyUntil,
            warrantyWarning: null as string | null,
          };
        });

      return {
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.invoiceDate,
        dueDate: inv.dueDate,
        reference: inv.reference ?? undefined,
        total: minorToNumber(inv.totalMinor),
        paid: minorToNumber(inv.paidMinor),
        credited: minorToNumber(inv.creditedMinor),
        balanceDue: minorToNumber(inv.balanceDueMinor),
        status: inv.status,
        fiscalStatus: inv.fiscalStatus,
        lines,
        unitSlices: invSlices.map((slice) => {
          const unit = unitById.get(slice.businessUnitId);

          return {
            businessUnitId: slice.businessUnitId,
            businessUnitName: unit?.name,
            priorityRank: unit?.priorityRank ?? 100,
            original: minorToNumber(slice.originalAmountMinor),
            credited: minorToNumber(slice.creditedAmountMinor),
            paid: minorToNumber(slice.paidAmountMinor),
            remaining: minorToNumber(slice.remainingAmountMinor),
            originalMinor: slice.originalAmountMinor.toString(),
            creditedMinor: slice.creditedAmountMinor.toString(),
            paidMinor: slice.paidAmountMinor.toString(),
            remainingMinor: slice.remainingAmountMinor.toString(),
          };
        }),
      };
    });

    const receipts = custReceipts.map((rec) => {
      const recAllocs = tables.allocations.filter((a) => a.settlementId === rec.id);

      return {
        id: rec.id,
        voucherNo: rec.voucherNo,
        invoiceId: recAllocs[0]?.documentId,
        paymentDate: rec.receiptDate,
        paymentMode: rec.paymentMode,
        allocationMode: rec.allocationMode as 'pro_rata' | 'priority_waterfall' | 'manual',
        cashAmount: minorToNumber(rec.cashAmountMinor),
        whtAmount: minorToNumber(rec.whtAmountMinor),
        totalSettled: minorToNumber(rec.totalSettledMinor),
        unallocated: minorToNumber(rec.unallocatedMinor),
        allocations: recAllocs.map((alloc) => ({
          invoiceId: alloc.documentId,
          businessUnitId: alloc.businessUnitId,
          businessUnitName: unitById.get(alloc.businessUnitId)?.name ?? 'Division',
          allocated: minorToNumber(alloc.allocatedAmountMinor),
        })),
        notes: rec.notes ?? undefined,
      };
    });

    const mappedClaims = custClaims.map((claim) => {
      const claimClearings = tables.clearings.filter(
        (entry) => entry.sourceEntityType === 'claim' && entry.sourceEntityId === claim.id
      );

      return {
        id: claim.id,
        claimNumber: claim.claimNumber,
        claimDate: claim.claimDate,
        productName: prodById.get(claim.productId)?.name ?? 'Product',
        businessUnitName: unitById.get(claim.businessUnitId)?.name ?? 'Division',
        resolution: claim.resolution,
        approvedAmount: minorToNumber(claim.approvedAmountMinor),
        eligibilityStatus: claim.warrantyStatusAtClaim,
        supplierRmaStatus: resolveSupplierRmaStatus(claim),
        interUnitClearings: claimClearings.map((entry) => ({
          fromUnitName: entry.fromUnitId ? (unitById.get(entry.fromUnitId)?.name ?? 'Division') : 'Shared Shop Till',
          toUnitName: entry.toUnitId ? (unitById.get(entry.toUnitId)?.name ?? 'Division') : 'Shared Shop Till',
          amount: minorToNumber(entry.amountMinor),
        })),
        reason: claim.reason,
      };
    });

    const activeReceipts = custReceipts.filter((rec) => rec.status !== 'voided');
    const invoiceDueMinor = custInvoices
      .filter((inv) => inv.docType === 'SI' && inv.status !== 'voided' && inv.status !== 'draft')
      .reduce((sum, inv) => sum + inv.balanceDueMinor, 0n);
    const openReceivable = tables.ledgerBalanceByPartyId
      ? (tables.ledgerBalanceByPartyId.get(customer.id) ?? 0n)
      : invoiceDueMinor;
    const totalBilled = custInvoices
      .filter((inv) => inv.docType === 'SI' && inv.status !== 'voided' && inv.status !== 'draft')
      .reduce((sum, inv) => sum + inv.totalMinor, 0n);
    const totalCollected = activeReceipts.reduce((sum, rec) => sum + rec.totalSettledMinor, 0n);
    const unallocatedCredit = openReceivable < 0n ? -openReceivable : 0n;

    return {
      id: customer.id,
      accountNumber: customer.accountNumber,
      businessName: customer.businessName,
      phone: customer.phone ?? '',
      liveKhataToken: customer.liveKhataToken ?? '',
      openReceivable: minorToNumber(openReceivable),
      totalBilled: minorToNumber(totalBilled),
      totalCollected: minorToNumber(totalCollected),
      unallocatedCredit: minorToNumber(unallocatedCredit),
      openByUnit: tables.units
        .map((unit) => ({
          unitId: unit.id,
          unitName: unit.name,
          colorHex: unit.colorHex,
          remaining: minorToNumber(openByUnitMap.get(unit.id) ?? 0n),
        }))
        .filter((item) => item.remaining > 0),
      invoices,
      receipts,
      claims: mappedClaims,
    };
  });
}
