import { and, asc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import {
  accounts, businessUnits, invoiceUnitSlices, products, purchaseOrderLines,
  purchaseOrders, supplierBills, supplierPayments, suppliers, withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { CURRENCY_BY_CODE, minorToNumber } from '@tezaccount/shared';
import { hasActorPermission, todayIsoDate, type ActorRole } from '../../infra/tenant-context.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { isCostHiddenForActorTx } from '../pdf/pdf-access.helper.js';
import { purchaseSuppliersTx } from './purchase-suppliers.query.js';
import { printableBillReceiptIdsTx } from './supplier-bill-receipt.query.js';
import {
  buildPurchaseBillsWhere, buildPurchaseOrdersWhere, buildPurchasePaymentsWhere, buildPurchasesOrders, type PurchasesFilterOpts,
} from './purchases-query-filters.helper.js';

export async function getPurchasesOverview(
  db: TezAccountDb, organizationId: string,
  actor?: { actorId?: string; actorRole: ActorRole; isOrgAdmin?: boolean; hideCostAndMargin?: boolean; permissions?: Record<string, string[]> },
  opts?: PurchasesFilterOpts
) {
  const limit = opts?.limit !== undefined ? Math.min(Math.max(opts.limit, 1), 500) : undefined;
  const offset = Math.max(opts?.offset ?? 0, 0);
  const slim = Boolean(opts?.slim);
  const tab = opts?.tab;
  const register = slim && opts?.registerOnly && tab && limit !== undefined;
  const units = !register || tab === 'bills';
  const bankFilter = register && tab === 'payments';
  const canSup = hasActorPermission(actor, 'suppliers', 'view');
  const canPo = hasActorPermission(actor, 'purchase_orders', 'view');
  const canVi = hasActorPermission(actor, 'supplier_bills', 'view');
  const canVc = hasActorPermission(actor, 'supplier_credits', 'view');
  const canPay = hasActorPermission(actor, 'supplier_payments', 'view');
  const canProd = hasActorPermission(actor, 'products', 'view');
  const canUnits = canPo || canVi || canVc || hasActorPermission(actor, 'divisions', 'view');
  const canBanks = hasActorPermission(actor, 'bank_accounts', 'view') || hasActorPermission(actor, 'supplier_payments', 'add') || hasActorPermission(actor, 'supplier_bills', 'add');
  const canExpAccts = canVi || hasActorPermission(actor, 'coa_nominals', 'view');
  const canFaAccts = hasActorPermission(actor, 'asset_register', 'add') || hasActorPermission(actor, 'coa_nominals', 'view');
  const billTypes: Array<'VI' | 'VC'> = [...(canVi ? ['VI' as const] : []), ...(canVc ? ['VC' as const] : [])];
  const loadPoRows = canPo && (!slim || !tab || tab === 'orders');
  const loadBillRows = billTypes.length > 0 && (!slim || !tab || tab === 'bills');
  const loadPayRows = canPay && (!slim || !tab || tab === 'payments');

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const hideCost = actor
        ? await isCostHiddenForActorTx(tx, organizationId, actor.actorId, actor.actorRole, actor.permissions, actor.hideCostAndMargin)
        : false;
      const filters = hideCost ? { ...opts, minAmount: undefined, maxAmount: undefined, minBalance: undefined, maxBalance: undefined } : opts;
      const poWhere = buildPurchaseOrdersWhere(organizationId, filters);
      const billWhere = buildPurchaseBillsWhere(organizationId, billTypes, filters);
      const payWhere = buildPurchasePaymentsWhere(organizationId, filters);
      const { billOrder, payOrder, poOrder } = buildPurchasesOrders(hideCost, opts);
      const joinSupplier = (table: typeof supplierBills | typeof supplierPayments | typeof purchaseOrders) =>
        and(eq(suppliers.organizationId, organizationId), eq(suppliers.id, table.supplierId));
      const poBase = tx.select(getTableColumns(purchaseOrders)).from(purchaseOrders).leftJoin(suppliers, joinSupplier(purchaseOrders)).where(poWhere).orderBy(...poOrder);
      const billBase = tx.select(getTableColumns(supplierBills)).from(supplierBills).leftJoin(suppliers, joinSupplier(supplierBills)).where(billWhere).orderBy(...billOrder);
      const payBase = tx.select(getTableColumns(supplierPayments)).from(supplierPayments).leftJoin(suppliers, joinSupplier(supplierPayments)).where(payWhere).orderBy(...payOrder);
      const poQ = limit !== undefined && (!tab || tab === 'orders') ? poBase.limit(limit).offset(offset) : poBase;
      const billQ = limit !== undefined && (!tab || tab === 'bills') ? billBase.limit(limit).offset(offset) : billBase;
      const payQ = limit !== undefined && (!tab || tab === 'payments') ? payBase.limit(limit).offset(offset) : payBase;

      const [poRows, billRows, payRows, prodRows, unitRows, acctRows, [billSummary], [poSummary], [paySummary]] =
        await Promise.all([
          loadPoRows ? poQ : Promise.resolve([]),
          loadBillRows ? billQ : Promise.resolve([]),
          loadPayRows ? payQ : Promise.resolve([]),
          slim || !canProd ? Promise.resolve([]) : tx.select().from(products).where(eq(products.organizationId, organizationId)).orderBy(asc(products.name)),
          units && canUnits ? tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank)) : Promise.resolve([]),
          (bankFilter && canBanks) || (!register && (canBanks || canExpAccts || canFaAccts))
            ? tx.select().from(accounts).where(and(eq(accounts.organizationId, organizationId), bankFilter ? eq(accounts.isBankOrCash, true) : undefined)).orderBy(asc(accounts.code))
            : Promise.resolve([]),
          billTypes.length > 0
            ? tx.select({
                openBills: sql<number>`COUNT(*) FILTER (WHERE ${supplierBills.docType} = 'VI' AND ${supplierBills.status} NOT IN ('voided', 'draft') AND ${supplierBills.balanceDueMinor} > 0)::int`,
                totalBills: sql<number>`COUNT(*)::int`,
                payable: sql<string>`COALESCE(SUM(CASE WHEN ${supplierBills.docType} = 'VC' THEN -${supplierBills.balanceDueMinor}
                  ELSE ${supplierBills.balanceDueMinor} END) FILTER (WHERE ${supplierBills.status} NOT IN ('voided', 'draft')), 0)::text`,
              }).from(supplierBills).where(billWhere)
            : Promise.resolve([{ openBills: 0, totalBills: 0, payable: '0' }]),
          canPo
            ? tx.select({ openOrders: sql<number>`COUNT(*) FILTER (WHERE ${purchaseOrders.status} NOT IN ('fulfilled', 'voided', 'rejected', 'pending_approval'))::int`, totalOrders: sql<number>`COUNT(*)::int` }).from(purchaseOrders).where(poWhere)
            : Promise.resolve([{ openOrders: 0, totalOrders: 0 }]),
          canPay
            ? tx.select({
                totalPaid: sql<string>`COALESCE(SUM(${supplierPayments.totalSettledMinor}) FILTER (WHERE ${supplierPayments.status} <> 'voided'), 0)::text`,
                totalPayments: sql<number>`COUNT(*)::int`,
              }).from(supplierPayments).where(payWhere)
            : Promise.resolve([{ totalPaid: '0', totalPayments: 0 }]),
        ]);

      const poIds = poRows.map((p) => p.id);
      const billIds = billRows.map((b) => b.id);
      const supplierIds = register ? [...poRows, ...billRows, ...payRows].map(row => row.supplierId).concat(opts?.supplierId ?? []) : undefined;
      const [{ supRows, payableBySup }, receiptIds, poLineRows, sliceRows] = await Promise.all([
        purchaseSuppliersTx(tx, organizationId, !hideCost && canSup && (canVi || canVc || canPay), supplierIds),
        canVi && hasActorPermission(actor, 'grn', 'view') && hasActorPermission(actor, 'grn', 'print') ? printableBillReceiptIdsTx(tx, billRows) : new Set<string>(),
        poIds.length > 0 ? tx.select().from(purchaseOrderLines).where(and(eq(purchaseOrderLines.organizationId, organizationId), limit !== undefined ? inArray(purchaseOrderLines.purchaseOrderId, poIds) : sql`true`)) : Promise.resolve([]),
        billIds.length > 0 ? tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'VI'), limit !== undefined ? inArray(invoiceUnitSlices.documentId, billIds) : sql`true`)) : Promise.resolve([]),
      ]);

      const poProdIds = slim || !canProd ? [...new Set(poLineRows.map((l) => l.productId))] : [];
      const slimPoProds = poProdIds.length > 0 ? await tx.select({ id: products.id, name: products.name, productType: products.productType }).from(products).where(and(eq(products.organizationId, organizationId), inArray(products.id, poProdIds))) : [];
      const supNameById = new Map(supRows.map((s) => [s.id, s.businessName]));
      const prodById = new Map((slim || !canProd ? slimPoProds : prodRows).map((p) => [p.id, p]));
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

      const filteredBills = filters?.q || filters?.supplierId || filters?.dateFrom || filters?.dateTo || (filters?.statusFilter && filters.statusFilter !== 'all')
        || filters?.docNo || filters?.numberFrom || filters?.numberTo || filters?.minAmount || filters?.maxAmount || filters?.minBalance || filters?.maxBalance;
      const totalPayablesMinor = register || tab === 'bills' || (!tab && filteredBills)
        ? BigInt(billSummary?.payable ?? '0')
        : [...payableBySup.values()].reduce((total, balance) => total + balance, 0n);
      const totalPaidMinor = BigInt(paySummary?.totalPaid ?? '0');
      const m = (v: bigint, d = 2) => (hideCost ? 0 : minorToNumber(v, d));
      const ms = (v: bigint) => (hideCost ? '0' : v.toString());
      const digits = (currency: string) => CURRENCY_BY_CODE.get(currency.toUpperCase())?.minorDigits ?? 2;

      return {
        today: todayIsoDate(), hideCostAndMargin: hideCost,
        totalBills: billSummary?.totalBills ?? billRows.length,
        totalOrders: poSummary?.totalOrders ?? poRows.length,
        totalPayments: paySummary?.totalPayments ?? payRows.length,
        summary: {
          totalPayables: m(totalPayablesMinor), totalPayablesMinor: ms(totalPayablesMinor),
          totalPaid: m(totalPaidMinor), openBills: billSummary?.openBills ?? 0, openOrders: poSummary?.openOrders ?? 0,
        },
        suppliers: canSup
          ? supRows.map((s) => {
              const balanceMinor = payableBySup.get(s.id) ?? 0n;

              return {
                id: s.id, accountNumber: s.accountNumber, businessName: s.businessName, phone: s.phone,
                termDays: s.termDays, defaultSupplierWarrantyDays: s.defaultSupplierWarrantyDays,
                balanceDueMinor: ms(balanceMinor), balanceDue: m(balanceMinor), status: s.status,
              };
            })
          : [],
        purchaseOrders: poRows.map((po) => ({
          id: po.id, poNumber: po.poNumber, supplierId: po.supplierId,
          supplierName: supNameById.get(po.supplierId) ?? 'Supplier',
          currencyCode: po.currencyCode, exchangeRate: po.exchangeRate,
          orderDate: po.orderDate, expectedDate: po.expectedDate, notes: po.notes ?? '',
          total: m(po.totalMinor, digits(po.currencyCode)), totalMinor: ms(po.totalMinor), status: po.status,
          lines: (linesByPo.get(po.id) ?? []).map((l) => ({
            id: l.id, productId: l.productId, productName: prodById.get(l.productId)?.name ?? 'Product',
            isStock: prodById.get(l.productId)?.productType !== 'service',
            qtyOrdered: Number(l.qtyOrderedBase), qtyReceived: Number(l.qtyReceivedBase), qtyBilled: Number(l.qtyBilledBase),
            unitCost: m(l.unitCostMinor, digits(po.currencyCode)), unitCostMinor: ms(l.unitCostMinor),
          })),
        })),
        bills: billRows.map((bill) => {
          const ccyDigits = digits(bill.currencyCode);

          return {
            id: bill.id, docType: bill.docType, origin: bill.origin, billNumber: bill.billNumber, sourcePoId: bill.sourcePoId,
            supplierId: bill.supplierId, supplierName: supNameById.get(bill.supplierId) ?? 'Supplier',
            billDate: bill.billDate, dueDate: bill.dueDate, currencyCode: bill.currencyCode, canPrintGoodsReceipt: receiptIds.has(bill.id),
            exchangeRate: Number(bill.exchangeRate), shipmentRef: bill.shipmentRef, reference: bill.reference ?? '', notes: bill.notes ?? '',
            totalTxn: m(bill.totalTxnMinor || bill.totalMinor, ccyDigits),
            balanceDueTxn: m(bill.balanceDueTxnMinor || bill.balanceDueMinor, ccyDigits),
            total: m(bill.totalMinor), totalMinor: ms(bill.totalMinor), paid: m(bill.paidMinor),
            balanceDue: m(bill.balanceDueMinor), balanceDueMinor: ms(bill.balanceDueMinor), status: bill.status,
            slices: (slicesByBill.get(bill.id) ?? []).map((sl) => {
              const unit = unitMap.get(sl.businessUnitId);

              return {
                businessUnitId: sl.businessUnitId, unitCode: unit?.code ?? 'GEN', unitName: unit?.name ?? 'General',
                colorHex: unit?.colorHex ?? '#0F766E', original: m(sl.originalAmountMinor),
                paid: m(sl.paidAmountMinor), remaining: m(sl.remainingAmountMinor),
                remainingMinor: ms(sl.remainingAmountMinor), remainingTxn: m(sl.remainingTxnMinor || sl.remainingAmountMinor, ccyDigits),
              };
            }),
          };
        }),
        payments: payRows.map((p) => {
          const ccyDigits = digits(p.currencyCode);

          return {
            id: p.id, docType: p.docType, status: p.status, voucherNo: p.voucherNo, supplierId: p.supplierId,
            supplierName: supNameById.get(p.supplierId) ?? 'Supplier', paymentDate: p.paymentDate,
            paymentMode: p.paymentMode, reference: p.reference ?? '', notes: p.notes ?? '',
            currencyCode: p.currencyCode, exchangeRate: Number(p.exchangeRate),
            cashAmountTxn: m(p.cashAmountTxnMinor || p.cashAmountMinor, ccyDigits),
            realizedFxGainLoss: m(p.realizedFxGainLossMinor), cashAmount: m(p.cashAmountMinor),
            whtAmount: m(p.whtAmountMinor), totalSettled: m(p.totalSettledMinor), unallocated: m(p.unallocatedMinor),
          };
        }),
        products: canProd ? prodRows.map((p) => ({
          id: p.id, code: p.code, name: p.name, defaultBusinessUnitId: p.defaultBusinessUnitId,
          purchaseCost: m(p.purchaseCostMinor), purchaseCostMinor: ms(p.purchaseCostMinor),
          defaultShelfLifeDays: p.defaultShelfLifeDays, defaultSupplierWarrantyDays: p.defaultSupplierWarrantyDays,
        })) : [],
        businessUnits: canUnits ? unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name, colorHex: u.colorHex, priorityRank: u.priorityRank })) : [],
        bankAccounts: canBanks ? acctRows.filter((a) => a.isBankOrCash && a.status === 'active' && a.allowPaymentReceipt).map((a) => ({ id: a.id, code: a.code, name: a.name, currencyCode: a.currencyCode })) : [],
        expenseAccounts: canExpAccts ? acctRows.filter((a) => a.category === 'expense' && a.status === 'active' && !a.isControlAccount).map((a) => ({ id: a.id, code: a.code, name: a.name })) : [],
        fixedAssetAccounts: canFaAccts ? acctRows.filter((a) => a.category === 'asset' && a.status === 'active' && !a.isControlAccount && !a.isBankOrCash).map((a) => ({ id: a.id, code: a.code, name: a.name })) : [],
        clearingAccountCode: NOMINAL_CODES.LANDED_COST_CLEARING,
      };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
