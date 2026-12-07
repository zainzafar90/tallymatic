import { and, asc, desc, eq } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  invoiceUnitSlices,
  products,
  purchaseOrderLines,
  purchaseOrders,
  supplierBills,
  supplierPayments,
  suppliers,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { todayIsoDate, type ActorRole } from '../../infra/tenant-context.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';

export async function getPurchasesOverview(
  db: TallymaticDb,
  organizationId: string,
  actor?: { actorId?: string; actorRole: ActorRole; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> }
) {
  return withTenantTx(db, organizationId, async (tx) => {
    const hideCost = actor
      ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
      : false;
    const [supRows, poRows, poLineRows, billRows, sliceRows, payRows, prodRows, unitRows, acctRows, payableBySup] =
      await Promise.all([
        tx.select().from(suppliers).orderBy(asc(suppliers.businessName)),
        tx.select().from(purchaseOrders).orderBy(desc(purchaseOrders.orderDate), desc(purchaseOrders.createdAt)),
        tx.select().from(purchaseOrderLines),
        tx.select().from(supplierBills).orderBy(desc(supplierBills.billDate), desc(supplierBills.createdAt)),
        tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.documentType, 'VI'))),
        tx.select().from(supplierPayments).orderBy(desc(supplierPayments.paymentDate), desc(supplierPayments.createdAt)),
        tx.select().from(products).orderBy(asc(products.name)),
        tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
        tx.select().from(accounts).orderBy(asc(accounts.code)),
        queryPartyBalancesAsOfTx(tx, organizationId, 'supplier'),
      ]);

    const supNameById = new Map(supRows.map((s) => [s.id, s.businessName]));
    const prodNameById = new Map(prodRows.map((p) => [p.id, p.name]));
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

    const totalPaidMinor = payRows
      .filter((p) => p.status !== 'voided')
      .reduce((sum, p) => sum + p.totalSettledMinor, 0n);

    return {
      today: todayIsoDate(),
      summary: {
        totalPayables: minorToNumber(totalPayablesMinor),
        totalPayablesMinor: totalPayablesMinor.toString(),
        totalPaid: minorToNumber(totalPaidMinor),
        openBills: billRows.filter((b) => b.docType === 'VI' && b.status !== 'voided' && b.status !== 'draft' && b.balanceDueMinor > 0n).length,
        openOrders: poRows.filter((p) => p.status !== 'fulfilled' && p.status !== 'voided').length,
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
        total: minorToNumber(bill.totalMinor),
        totalMinor: bill.totalMinor.toString(),
        paid: minorToNumber(bill.paidMinor),
        balanceDue: minorToNumber(bill.balanceDueMinor),
        balanceDueMinor: bill.balanceDueMinor.toString(),
        status: bill.status,
        slices: (slicesByBill.get(bill.id) ?? []).map((sl) => {
          const unit = unitMap.get(sl.businessUnitId);

          return {
            businessUnitId: sl.businessUnitId,
            unitCode: unit?.code ?? 'GEN',
            unitName: unit?.name ?? 'General',
            colorHex: unit?.colorHex ?? '#0F766E',
            original: minorToNumber(sl.originalAmountMinor),
            paid: minorToNumber(sl.paidAmountMinor),
            remaining: minorToNumber(sl.remainingAmountMinor),
            remainingMinor: sl.remainingAmountMinor.toString(),
          };
        }),
      })),
      payments: payRows.map((p) => ({
        id: p.id,
        docType: p.docType,
        status: p.status,
        voucherNo: p.voucherNo,
        supplierId: p.supplierId,
        supplierName: supNameById.get(p.supplierId) ?? 'Supplier',
        paymentDate: p.paymentDate,
        cashAmount: minorToNumber(p.cashAmountMinor),
        whtAmount: minorToNumber(p.whtAmountMinor),
        totalSettled: minorToNumber(p.totalSettledMinor),
        unallocated: minorToNumber(p.unallocatedMinor),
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
        .map((a) => ({ id: a.id, code: a.code, name: a.name })),
      expenseAccounts: acctRows
        .filter((a) => a.category === 'expense' && a.status === 'active' && !a.isControlAccount)
        .map((a) => ({ id: a.id, code: a.code, name: a.name })),
    };
  });
}
