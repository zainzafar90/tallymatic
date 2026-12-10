import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import {
  accounts, businessUnits, invoiceUnitSlices, products, purchaseOrderLines,
  purchaseOrders, supplierBills, supplierPayments, suppliers, withTenantTx, type TallymaticDb,
} from '@tallymatic/db';
import { CURRENCY_BY_CODE, minorToNumber } from '@tallymatic/shared';
import { todayIsoDate, type ActorRole } from '../../infra/tenant-context.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';

export async function getPurchasesOverview(
  db: TallymaticDb,
  organizationId: string,
  actor?: { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> },
  opts?: { limit?: number; offset?: number; slim?: boolean }
) {
  const limit = opts?.limit !== undefined ? Math.min(Math.max(opts.limit, 1), 500) : undefined;
  const offset = Math.max(opts?.offset ?? 0, 0);
  const slim = Boolean(opts?.slim);

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const hideCost = actor
        ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
        : false;
      const poBase = tx.select().from(purchaseOrders).where(eq(purchaseOrders.organizationId, organizationId)).orderBy(desc(purchaseOrders.orderDate), desc(purchaseOrders.createdAt), desc(purchaseOrders.id));
      const billBase = tx.select().from(supplierBills).where(eq(supplierBills.organizationId, organizationId)).orderBy(desc(supplierBills.billDate), desc(supplierBills.createdAt), desc(supplierBills.id));
      const payBase = tx.select().from(supplierPayments).where(eq(supplierPayments.organizationId, organizationId)).orderBy(desc(supplierPayments.paymentDate), desc(supplierPayments.createdAt), desc(supplierPayments.id));

      const [supRows, poRows, billRows, payRows, prodRows, unitRows, acctRows, payableBySup, [billSummary], [poSummary], [paySummary], [payAllCount]] =
        await Promise.all([
          tx.select().from(suppliers).where(eq(suppliers.organizationId, organizationId)).orderBy(asc(suppliers.businessName)),
          limit !== undefined ? poBase.limit(limit).offset(offset) : poBase,
          limit !== undefined ? billBase.limit(limit).offset(offset) : billBase,
          limit !== undefined ? payBase.limit(limit).offset(offset) : payBase,
          slim ? Promise.resolve([]) : tx.select().from(products).where(eq(products.organizationId, organizationId)).orderBy(asc(products.name)),
          tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank)),
          tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)).orderBy(asc(accounts.code)),
          queryPartyBalancesAsOfTx(tx, organizationId, 'supplier'),
          tx.select({ openBills: sql<number>`COUNT(*) FILTER (WHERE ${supplierBills.docType} = 'VI' AND ${supplierBills.status} NOT IN ('voided', 'draft') AND ${supplierBills.balanceDueMinor} > 0)::int`, totalBills: sql<number>`COUNT(*)::int` }).from(supplierBills).where(eq(supplierBills.organizationId, organizationId)),
          tx.select({ openOrders: sql<number>`COUNT(*) FILTER (WHERE ${purchaseOrders.status} NOT IN ('fulfilled', 'voided'))::int`, totalOrders: sql<number>`COUNT(*)::int` }).from(purchaseOrders).where(eq(purchaseOrders.organizationId, organizationId)),
          tx.select({ totalPaid: sql<string>`COALESCE(SUM(${supplierPayments.totalSettledMinor}), 0)::text`, totalPayments: sql<number>`COUNT(*)::int` }).from(supplierPayments).where(and(eq(supplierPayments.organizationId, organizationId), ne(supplierPayments.status, 'voided'))),
          tx.select({ totalPayments: sql<number>`COUNT(*)::int` }).from(supplierPayments).where(eq(supplierPayments.organizationId, organizationId)),
        ]);

      const poIds = poRows.map((p) => p.id);
      const billIds = billRows.map((b) => b.id);
      const [poLineRows, sliceRows] = await Promise.all([
        poIds.length > 0
          ? tx.select().from(purchaseOrderLines).where(and(eq(purchaseOrderLines.organizationId, organizationId), limit !== undefined ? inArray(purchaseOrderLines.purchaseOrderId, poIds) : sql`true`))
          : Promise.resolve([]),
        billIds.length > 0
          ? tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'VI'), limit !== undefined ? inArray(invoiceUnitSlices.documentId, billIds) : sql`true`))
          : Promise.resolve([]),
      ]);

      const poProdIds = slim ? [...new Set(poLineRows.map((l) => l.productId))] : [];
      const slimPoProds =
        poProdIds.length > 0
          ? await tx
              .select({ id: products.id, name: products.name })
              .from(products)
              .where(and(eq(products.organizationId, organizationId), inArray(products.id, poProdIds)))
          : [];

    const supNameById = new Map(supRows.map((s) => [s.id, s.businessName]));
    const prodNameById = new Map(
      (slim ? slimPoProds : prodRows).map((p) => [p.id, p.name])
    );
    const unitMap = new Map(unitRows.map((u) => [u.id, u]));

    const linesByPo = new Map<string, Array<typeof purchaseOrderLines.$inferSelect>>();

    for (const line of poLineRows) {
      const list = linesByPo.get(line.purchaseOrderId) ?? [];

      list.push(line);
      linesByPo.set(line.purchaseOrderId, list);
    }

    const slicesByBill = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();

    for (const slice of sliceRows) {
      const list = slicesByBill.get(slice.documentId) ?? [];

      list.push(slice);
      slicesByBill.set(slice.documentId, list);
    }

    let totalPayablesMinor = 0n;

    for (const bal of payableBySup.values()) {
      totalPayablesMinor += bal;
    }

    const totalPaidMinor = BigInt(paySummary?.totalPaid ?? '0');

    return {
      today: todayIsoDate(),
      totalBills: billSummary?.totalBills ?? billRows.length,
      totalOrders: poSummary?.totalOrders ?? poRows.length,
      totalPayments: payAllCount?.totalPayments ?? payRows.length,
      summary: {
        totalPayables: minorToNumber(totalPayablesMinor),
        totalPayablesMinor: totalPayablesMinor.toString(),
        totalPaid: minorToNumber(totalPaidMinor),
        openBills: billSummary?.openBills ?? 0,
        openOrders: poSummary?.openOrders ?? 0,
      },
      suppliers: supRows.map((s) => {
        const balanceMinor = payableBySup.get(s.id) ?? 0n;

        return {
          id: s.id,
          accountNumber: s.accountNumber,
          businessName: s.businessName,
          phone: s.phone,
          termDays: s.termDays,
          defaultSupplierWarrantyDays: s.defaultSupplierWarrantyDays,
          balanceDueMinor: balanceMinor.toString(),
          balanceDue: minorToNumber(balanceMinor),
          status: s.status,
        };
      }),
      purchaseOrders: poRows.map((po) => ({
        id: po.id,
        poNumber: po.poNumber,
        supplierId: po.supplierId,
        supplierName: supNameById.get(po.supplierId) ?? 'Supplier',
        orderDate: po.orderDate,
        expectedDate: po.expectedDate,
        total: minorToNumber(po.totalMinor),
        totalMinor: po.totalMinor.toString(),
        status: po.status,
        lines: (linesByPo.get(po.id) ?? []).map((l) => ({
          id: l.id,
          productId: l.productId,
          productName: prodNameById.get(l.productId) ?? 'Product',
          qtyOrdered: Number(l.qtyOrderedBase),
          qtyReceived: Number(l.qtyReceivedBase),
          qtyBilled: Number(l.qtyBilledBase),
          unitCost: hideCost ? 0 : minorToNumber(l.unitCostMinor),
          unitCostMinor: hideCost ? '0' : l.unitCostMinor.toString(),
        })),
      })),
      bills: billRows.map((bill) => ({
        id: bill.id,
        docType: bill.docType,
        billNumber: bill.billNumber,
        sourcePoId: bill.sourcePoId,
        supplierId: bill.supplierId,
        supplierName: supNameById.get(bill.supplierId) ?? 'Supplier',
        billDate: bill.billDate,
        dueDate: bill.dueDate,
        currencyCode: bill.currencyCode,
        exchangeRate: Number(bill.exchangeRate),
        shipmentRef: bill.shipmentRef,
        totalTxn: minorToNumber(bill.totalTxnMinor || bill.totalMinor, CURRENCY_BY_CODE.get(bill.currencyCode.toUpperCase())?.minorDigits ?? 2),
        balanceDueTxn: minorToNumber(bill.balanceDueTxnMinor || bill.balanceDueMinor, CURRENCY_BY_CODE.get(bill.currencyCode.toUpperCase())?.minorDigits ?? 2),
        total: minorToNumber(bill.totalMinor),
        totalMinor: bill.totalMinor.toString(),
        paid: minorToNumber(bill.paidMinor),
        balanceDue: minorToNumber(bill.balanceDueMinor),
        balanceDueMinor: bill.balanceDueMinor.toString(),
        status: bill.status,
        slices: (slicesByBill.get(bill.id) ?? []).map((sl) => {
          const unit = unitMap.get(sl.businessUnitId);

          return {
            businessUnitId: sl.businessUnitId, unitCode: unit?.code ?? 'GEN', unitName: unit?.name ?? 'General',
            colorHex: unit?.colorHex ?? '#0F766E', original: minorToNumber(sl.originalAmountMinor),
            paid: minorToNumber(sl.paidAmountMinor), remaining: minorToNumber(sl.remainingAmountMinor),
            remainingMinor: sl.remainingAmountMinor.toString(), remainingTxn: minorToNumber(sl.remainingTxnMinor || sl.remainingAmountMinor, CURRENCY_BY_CODE.get(bill.currencyCode.toUpperCase())?.minorDigits ?? 2),
          };
        }),
      })),
      payments: payRows.map((p) => ({
        id: p.id, docType: p.docType, status: p.status, voucherNo: p.voucherNo, supplierId: p.supplierId,
        supplierName: supNameById.get(p.supplierId) ?? 'Supplier', paymentDate: p.paymentDate,
        currencyCode: p.currencyCode, exchangeRate: Number(p.exchangeRate),
        cashAmountTxn: minorToNumber(p.cashAmountTxnMinor || p.cashAmountMinor, CURRENCY_BY_CODE.get(p.currencyCode.toUpperCase())?.minorDigits ?? 2),
        realizedFxGainLoss: minorToNumber(p.realizedFxGainLossMinor),
        cashAmount: minorToNumber(p.cashAmountMinor), whtAmount: minorToNumber(p.whtAmountMinor),
        totalSettled: minorToNumber(p.totalSettledMinor), unallocated: minorToNumber(p.unallocatedMinor),
      })),
      products: prodRows.map((p) => ({
        id: p.id,
        code: p.code,
        name: p.name,
        defaultBusinessUnitId: p.defaultBusinessUnitId,
        purchaseCost: hideCost ? 0 : minorToNumber(p.purchaseCostMinor),
        purchaseCostMinor: hideCost ? '0' : p.purchaseCostMinor.toString(),
        defaultShelfLifeDays: p.defaultShelfLifeDays,
        defaultSupplierWarrantyDays: p.defaultSupplierWarrantyDays,
      })),
      businessUnits: unitRows.map((u) => ({
        id: u.id,
        code: u.code,
        name: u.name,
        colorHex: u.colorHex,
        priorityRank: u.priorityRank,
      })),
      bankAccounts: acctRows
        .filter((a) => a.isBankOrCash && a.status === 'active' && a.allowPaymentReceipt)
        .map((a) => ({ id: a.id, code: a.code, name: a.name, currencyCode: a.currencyCode })),
      expenseAccounts: acctRows
        .filter((a) => a.category === 'expense' && a.status === 'active' && !a.isControlAccount)
        .map((a) => ({ id: a.id, code: a.code, name: a.name })),
      fixedAssetAccounts: acctRows
        .filter((a) => a.category === 'asset' && a.status === 'active' && !a.isControlAccount && !a.isBankOrCash)
        .map((a) => ({ id: a.id, code: a.code, name: a.name })),
      clearingAccountCode: NOMINAL_CODES.LANDED_COST_CLEARING,
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
