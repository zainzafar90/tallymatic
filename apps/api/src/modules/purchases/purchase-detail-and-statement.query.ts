import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  costLayerConsumptions,
  inventoryCostLayers,
  invoiceUnitSlices,
  journalLines,
  organizations,
  products,
  receiptUnitAllocations,
  stockLots,
  supplierBillExpenseLines,
  supplierBills,
  supplierPayments,
  suppliers,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import { CURRENCY_BY_CODE, minorToNumber, mulQtyMinor } from '@tezaccount/shared';
import { NotFoundError } from '../../infra/errors.js';
import { assertActorPermission } from '../../infra/tenant-context.js';
import { mapOrgLetterhead } from '../pdf/pdf-core.helper.js';

export async function getSupplierBillDetail(
  db: TezAccountDb,
  organizationId: string,
  billId: string,
  actor?: { isOrgAdmin?: boolean; permissions?: Record<string, string[]> }
) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [[org], [bill]] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx.select().from(supplierBills).where(and(eq(supplierBills.id, billId), eq(supplierBills.organizationId, organizationId))).limit(1),
      ]);

      if (!bill) {
        throw new NotFoundError('Supplier bill not found');
      }

      const isVc = bill.docType === 'VC';

      if (actor) {
        assertActorPermission(actor.permissions, actor.isOrgAdmin, isVc ? 'supplier_credits' : 'supplier_bills', 'view');
      }

      const [[sup], layerRows, vcConsumptions, expRows, sliceRows, jLines] = await Promise.all([
        tx.select().from(suppliers).where(and(eq(suppliers.id, bill.supplierId), eq(suppliers.organizationId, organizationId))).limit(1),
        isVc ? Promise.resolve([]) : tx.select().from(inventoryCostLayers).where(and(eq(inventoryCostLayers.organizationId, organizationId), eq(inventoryCostLayers.sourceType, 'VI'), eq(inventoryCostLayers.sourceId, bill.id))),
        isVc ? tx.select().from(costLayerConsumptions).where(and(eq(costLayerConsumptions.organizationId, organizationId), eq(costLayerConsumptions.consumerType, 'VC'), eq(costLayerConsumptions.consumerId, bill.id))) : Promise.resolve([]),
        tx.select().from(supplierBillExpenseLines).where(and(eq(supplierBillExpenseLines.organizationId, organizationId), eq(supplierBillExpenseLines.billId, bill.id))),
        tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, bill.docType), eq(invoiceUnitSlices.documentId, bill.id))),
        bill.journalEntryId ? tx.select().from(journalLines).where(and(eq(journalLines.journalEntryId, bill.journalEntryId), eq(journalLines.organizationId, organizationId))).orderBy(asc(journalLines.lineNo)) : Promise.resolve([]),
      ]);

      const vcLayerIds = [...new Set(vcConsumptions.map((c) => c.costLayerId))];
      const vcLayers = vcLayerIds.length > 0
        ? await tx.select({ id: inventoryCostLayers.id, productId: inventoryCostLayers.productId, lotId: inventoryCostLayers.lotId }).from(inventoryCostLayers).where(and(eq(inventoryCostLayers.organizationId, organizationId), inArray(inventoryCostLayers.id, vcLayerIds)))
        : [];
      const vcLayerById = new Map(vcLayers.map((l) => [l.id, l]));

      const prodIds = [...new Set([...layerRows.map((l) => l.productId), ...vcLayers.map((l) => l.productId)])];
      const lotIds = [...new Set([...layerRows.map((l) => l.lotId), ...vcLayers.map((l) => l.lotId)].filter((id): id is string => Boolean(id)))];
      const unitIds = [...new Set(sliceRows.map((s) => s.businessUnitId))];
      const acctIds = [...new Set([...expRows.map((e) => e.accountId), ...jLines.map((jl) => jl.accountId)])];

      const [prodRows, lotRows, unitRows, acctRows] = await Promise.all([
        prodIds.length > 0 ? tx.select({ id: products.id, code: products.code, name: products.name }).from(products).where(and(eq(products.organizationId, organizationId), inArray(products.id, prodIds))) : Promise.resolve([]),
        lotIds.length > 0 ? tx.select({ id: stockLots.id, lotCode: stockLots.lotCode, shelfExpiryDate: stockLots.shelfExpiryDate, supplierWarrantyUntil: stockLots.supplierWarrantyUntil }).from(stockLots).where(and(eq(stockLots.organizationId, organizationId), inArray(stockLots.id, lotIds))) : Promise.resolve([]),
        unitIds.length > 0 ? tx.select({ id: businessUnits.id, name: businessUnits.name }).from(businessUnits).where(and(eq(businessUnits.organizationId, organizationId), inArray(businessUnits.id, unitIds))) : Promise.resolve([]),
        acctIds.length > 0 ? tx.select({ id: accounts.id, code: accounts.code, name: accounts.name }).from(accounts).where(and(eq(accounts.organizationId, organizationId), inArray(accounts.id, acctIds))) : Promise.resolve([]),
      ]);

      const prodById = new Map(prodRows.map((p) => [p.id, p]));
      const lotById = new Map(lotRows.map((l) => [l.id, l]));
      const unitById = new Map(unitRows.map((u) => [u.id, u.name]));
      const acctById = new Map(acctRows.map((a) => [a.id, a]));
      const creditedMinor = bill.totalMinor > bill.paidMinor + bill.balanceDueMinor
        ? bill.totalMinor - bill.paidMinor - bill.balanceDueMinor
        : 0n;

      const lines = isVc
        ? vcConsumptions.map((c) => {
            const layer = vcLayerById.get(c.costLayerId);
            const prod = layer ? prodById.get(layer.productId) : undefined;
            const lot = layer?.lotId ? lotById.get(layer.lotId) : undefined;

            return {
              productCode: prod?.code ?? '', productName: prod?.name ?? 'Returned Inventory Item',
              lotCode: lot?.lotCode ?? '', qty: Number(c.qtyConsumedBase), unitCost: minorToNumber(c.unitTotalCostMinor),
              lineTotal: minorToNumber(c.totalCostMinor), shelfExpiryDate: lot?.shelfExpiryDate ?? null,
              supplierWarrantyUntil: lot?.supplierWarrantyUntil ?? null,
            };
          })
        : layerRows.map((layer) => {
            const prod = prodById.get(layer.productId);
            const lot = layer.lotId ? lotById.get(layer.lotId) : undefined;
            const lineMinor = mulQtyMinor(Number(layer.qtyInBase), layer.unitCostMinor);

            return {
              productCode: prod?.code ?? '', productName: prod?.name ?? 'Inventory Item',
              lotCode: lot?.lotCode ?? '', qty: Number(layer.qtyInBase), unitCost: minorToNumber(layer.unitCostMinor),
              lineTotal: minorToNumber(lineMinor), shelfExpiryDate: lot?.shelfExpiryDate ?? null,
              supplierWarrantyUntil: lot?.supplierWarrantyUntil ?? null,
            };
          });

      return {
        org: mapOrgLetterhead(org),
        bill: {
          id: bill.id, docType: bill.docType, billNumber: bill.billNumber, billDate: bill.billDate,
          dueDate: bill.dueDate, status: bill.status,
          currencyCode: bill.currencyCode, exchangeRate: Number(bill.exchangeRate), shipmentRef: bill.shipmentRef,
          reference: bill.reference ?? '', notes: bill.notes ?? '',
          totalTxn: minorToNumber(bill.totalTxnMinor || bill.totalMinor, CURRENCY_BY_CODE.get(bill.currencyCode.toUpperCase())?.minorDigits ?? 2),
          balanceDueTxn: minorToNumber(bill.balanceDueMinor === 0n ? 0n : (bill.balanceDueTxnMinor || bill.balanceDueMinor), CURRENCY_BY_CODE.get(bill.currencyCode.toUpperCase())?.minorDigits ?? 2),
          subtotal: minorToNumber(bill.subtotalMinor), tax: minorToNumber(bill.taxMinor),
          total: minorToNumber(bill.totalMinor), paid: minorToNumber(bill.paidMinor),
          credited: minorToNumber(creditedMinor), balanceDue: minorToNumber(bill.balanceDueMinor),
        },
        supplier: {
          id: sup?.id ?? '', name: sup?.businessName ?? 'Supplier', accountNumber: sup?.accountNumber ?? '',
          phone: sup?.phone ?? '', address: sup?.billingAddress ?? '',
        },
        lines,
        expenseLines: expRows.map((e) => {
          const acct = acctById.get(e.accountId);

          return {
            accountCode: acct?.code ?? '', accountName: acct?.name ?? 'Expense',
            description: e.description, amount: minorToNumber(e.amountMinor), tax: minorToNumber(e.taxMinor),
          };
        }),
        slices: sliceRows.map((s) => ({
          unitName: unitById.get(s.businessUnitId) ?? 'General',
          original: minorToNumber(s.originalAmountMinor), paid: minorToNumber(s.paidAmountMinor),
          remaining: minorToNumber(s.remainingAmountMinor),
        })),
        journalLines: jLines.map((jl) => {
          const acct = acctById.get(jl.accountId);

          return { code: acct?.code ?? '', account: acct?.name ?? '', description: jl.description ?? '', debit: minorToNumber(jl.debitBaseMinor), credit: minorToNumber(jl.creditBaseMinor) };
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}

export async function getSupplierPaymentDetail(db: TezAccountDb, organizationId: string, paymentId: string) {
  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const [[org], [pay]] = await Promise.all([
        tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
        tx.select().from(supplierPayments).where(and(eq(supplierPayments.id, paymentId), eq(supplierPayments.organizationId, organizationId))).limit(1),
      ]);

      if (!pay) {
        throw new NotFoundError('Supplier payment not found');
      }

      const [[sup], [bank], allocRows, jLines] = await Promise.all([
        tx.select().from(suppliers).where(and(eq(suppliers.id, pay.supplierId), eq(suppliers.organizationId, organizationId))).limit(1),
        tx.select({ code: accounts.code, name: accounts.name }).from(accounts).where(and(eq(accounts.id, pay.bankAccountId), eq(accounts.organizationId, organizationId))).limit(1),
        tx.select().from(receiptUnitAllocations).where(and(eq(receiptUnitAllocations.organizationId, organizationId), eq(receiptUnitAllocations.settlementType, 'VP'), eq(receiptUnitAllocations.settlementId, pay.id))),
        pay.journalEntryId ? tx.select().from(journalLines).where(and(eq(journalLines.journalEntryId, pay.journalEntryId), eq(journalLines.organizationId, organizationId))).orderBy(asc(journalLines.lineNo)) : Promise.resolve([]),
      ]);

      const billIds = [...new Set(allocRows.map((a) => a.documentId))];
      const unitIds = [...new Set(allocRows.map((a) => a.businessUnitId))];
      const acctIds = [...new Set(jLines.map((jl) => jl.accountId))];

      const [billRows, unitRows, acctRows] = await Promise.all([
        billIds.length > 0 ? tx.select({ id: supplierBills.id, billNumber: supplierBills.billNumber }).from(supplierBills).where(and(eq(supplierBills.organizationId, organizationId), inArray(supplierBills.id, billIds))) : Promise.resolve([]),
        unitIds.length > 0 ? tx.select({ id: businessUnits.id, name: businessUnits.name }).from(businessUnits).where(and(eq(businessUnits.organizationId, organizationId), inArray(businessUnits.id, unitIds))) : Promise.resolve([]),
        acctIds.length > 0 ? tx.select({ id: accounts.id, code: accounts.code, name: accounts.name }).from(accounts).where(and(eq(accounts.organizationId, organizationId), inArray(accounts.id, acctIds))) : Promise.resolve([]),
      ]);

      const billById = new Map(billRows.map((b) => [b.id, b.billNumber]));
      const unitById = new Map(unitRows.map((u) => [u.id, u.name]));
      const acctById = new Map(acctRows.map((a) => [a.id, a]));

      return {
        org: mapOrgLetterhead(org),
        payment: {
          id: pay.id, voucherNo: pay.voucherNo, docType: pay.docType, paymentDate: pay.paymentDate,
          currencyCode: pay.currencyCode, exchangeRate: Number(pay.exchangeRate),
          cashAmountTxn: minorToNumber(pay.cashAmountTxnMinor || pay.cashAmountMinor, CURRENCY_BY_CODE.get(pay.currencyCode.toUpperCase())?.minorDigits ?? 2),
          realizedFxGainLoss: minorToNumber(pay.realizedFxGainLossMinor),
          bankCode: bank?.code ?? '', bankName: bank?.name ?? 'Bank',
          paymentMode: pay.paymentMode, reference: pay.reference ?? '', notes: pay.notes ?? '',
          cashAmount: minorToNumber(pay.cashAmountMinor), whtAmount: minorToNumber(pay.whtAmountMinor),
          totalSettled: minorToNumber(pay.totalSettledMinor), unallocated: minorToNumber(pay.unallocatedMinor),
        },
        supplier: {
          id: sup?.id ?? '', name: sup?.businessName ?? 'Supplier', accountNumber: sup?.accountNumber ?? '',
          phone: sup?.phone ?? '', address: sup?.billingAddress ?? '',
        },
        allocations: allocRows.map((a) => ({
          billNumber: billById.get(a.documentId) ?? 'Bill',
          unitName: unitById.get(a.businessUnitId) ?? 'General',
          allocated: minorToNumber(a.allocatedAmountMinor),
        })),
        journalLines: jLines.map((jl) => {
          const acct = acctById.get(jl.accountId);

          return { code: acct?.code ?? '', account: acct?.name ?? '', description: jl.description ?? '', debit: minorToNumber(jl.debitBaseMinor), credit: minorToNumber(jl.creditBaseMinor) };
        }),
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
