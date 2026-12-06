import { asc, eq } from 'drizzle-orm';
import {
  classifyShelfDeadline,
  computeAgingBuckets,
  computeProfitAndLoss,
  computeTrialBalance,
  type LedgerAccount,
} from '@tallymatic/accounting-core';
import {
  accounts,
  businessUnits,
  claims,
  customers,
  inventoryCostLayers,
  invoiceUnitSlices,
  journalEntries,
  journalLines,
  organizations,
  postDatedCheques,
  products,
  salesInvoices,
  salesOrders,
  stockLots,
  supplierBills,
  suppliers,
  warehouses,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber, type AccountCategory } from '@tallymatic/shared';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { assembleJournalEntries } from '../ledger/accounting-rows.helper.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';

export async function getExecutiveDashboard(db: TallymaticDb, organizationId: string, roleView = 'executive') {
  return withTenantTx(db, organizationId, async (tx) => {
    const today = todayIsoDate();
    const [
      [org], acctRows, entryRows, lineRows, invRows, billRows, custRows, suppRows,
      pdcRows, layerRows, lotRows, unitRows, sliceRows, prodRows, orderRows, claimRows, whRows,
    ] = await Promise.all([
      tx.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
      tx.select().from(accounts).orderBy(asc(accounts.code)),
      tx.select().from(journalEntries),
      tx.select().from(journalLines),
      tx.select().from(salesInvoices),
      tx.select().from(supplierBills),
      tx.select().from(customers),
      tx.select().from(suppliers),
      tx.select().from(postDatedCheques),
      tx.select().from(inventoryCostLayers),
      tx.select().from(stockLots),
      tx.select().from(businessUnits).orderBy(asc(businessUnits.priorityRank)),
      tx.select().from(invoiceUnitSlices).where(eq(invoiceUnitSlices.documentType, 'SI')),
      tx.select().from(products),
      tx.select().from(salesOrders),
      tx.select().from(claims),
      tx.select().from(warehouses),
    ]);

    const codeById = new Map(acctRows.map((a) => [a.id, a.code]));
    const catalog = new Map<string, LedgerAccount>(
      acctRows.map((a) => [a.code, { code: a.code, name: a.name, category: a.category as AccountCategory }])
    );
    const entries = assembleJournalEntries(entryRows, lineRows, codeById);
    const tb = computeTrialBalance(entries, catalog);
    const pnl = computeProfitAndLoss(entries, catalog);

    const arBuckets = computeAgingBuckets(
      invRows.filter((i) => i.docType === 'SI' && i.balanceDueMinor > 0n).map((i) => ({ dueDate: i.dueDate, balanceMinor: i.balanceDueMinor })),
      today
    );
    const apBuckets = computeAgingBuckets(
      billRows.filter((b) => b.docType === 'VI' && b.balanceDueMinor > 0n).map((b) => ({ dueDate: b.dueDate, balanceMinor: b.balanceDueMinor })),
      today
    );

    const tbByCode = new Map(tb.rows.map((r) => [r.accountCode, r.netDebitMinor - r.netCreditMinor]));
    const bankBalances = acctRows
      .filter((a) => a.isBankOrCash && a.status === 'active')
      .map((a) => ({
        code: a.code,
        name: a.name,
        balance: minorToNumber(tbByCode.get(a.code) ?? 0n),
      }));
    const totalCashAndBankMinor = acctRows
      .filter((a) => a.isBankOrCash && a.status === 'active')
      .reduce((acc, a) => acc + (tbByCode.get(a.code) ?? 0n), 0n);

    const quarantineWhIds = new Set(whRows.filter((w) => w.warehouseType === 'quarantine_claim').map((w) => w.id));
    const sellableLayers = layerRows.filter((l) => !quarantineWhIds.has(l.warehouseId) && Number(l.qtyRemainingBase) > 0);
    const stockValuationMinor = sellableLayers.reduce((acc, l) => {
      if (l.remainingCostMinor !== null && l.remainingCostMinor !== undefined) {
        return acc + l.remainingCostMinor;
      }

      return acc + (BigInt(Math.round(Number(l.qtyRemainingBase) * 10_000)) * (l.unitCostMinor + l.landedCostPerUnitMinor) + 5000n) / 10_000n;
    }, 0n);

    let atRiskLots = 0;

    for (const lot of lotRows) {
      if (Number(lot.qtyRemainingBase) <= 0) {
        continue;
      }

      const supRisk = classifyShelfDeadline(today, lot.supplierWarrantyUntil ?? null);
      const expRisk = classifyShelfDeadline(today, lot.shelfExpiryDate ?? null);

      if (supRisk.severity !== 'healthy' || expRisk.severity !== 'healthy') {
        atRiskLots += 1;
      }
    }

    const qtyByProd = new Map<string, number>();

    for (const layer of sellableLayers) {
      qtyByProd.set(layer.productId, (qtyByProd.get(layer.productId) ?? 0) + Number(layer.qtyRemainingBase));
    }

    const lowStockCount = prodRows.filter((p) => p.productType === 'stock' && (qtyByProd.get(p.id) ?? 0) <= Number(p.lowStockThreshold)).length;
    const pendingPdcs = pdcRows.filter((p) => p.status === 'received' || p.status === 'presented');
    const pdcrMinor = pendingPdcs.filter((p) => p.direction === 'PDCR').reduce((acc, p) => acc + p.amountMinor, 0n);
    const pdcpMinor = pendingPdcs.filter((p) => p.direction === 'PDCP').reduce((acc, p) => acc + p.amountMinor, 0n);

    const custById = new Map(custRows.map((c) => [c.id, c.businessName]));
    const suppById = new Map(suppRows.map((s) => [s.id, s.businessName]));
    const cmpDesc = (a: bigint, b: bigint): number => (b > a ? 1 : Number(b < a) * -1);
    const topOverdueDebtors = invRows
      .filter((i) => i.docType === 'SI' && i.balanceDueMinor > 0n)
      .sort((a, b) => cmpDesc(a.balanceDueMinor, b.balanceDueMinor))
      .slice(0, 5)
      .map((i) => ({
        invoiceNumber: i.invoiceNumber,
        customerName: custById.get(i.customerId) ?? 'Customer',
        dueDate: i.dueDate,
        balanceDue: minorToNumber(i.balanceDueMinor),
      }));

    const topOpenBills = billRows
      .filter((b) => b.docType === 'VI' && b.balanceDueMinor > 0n)
      .sort((a, b) => cmpDesc(a.balanceDueMinor, b.balanceDueMinor))
      .slice(0, 5)
      .map((b) => ({
        billNumber: b.billNumber,
        supplierName: suppById.get(b.supplierId) ?? 'Supplier',
        dueDate: b.dueDate,
        balanceDue: minorToNumber(b.balanceDueMinor),
      }));

    const unitSummary = unitRows.map((u) => {
      const slices = sliceRows.filter((s) => s.businessUnitId === u.id);

      return {
        id: u.id,
        code: u.code,
        name: u.name,
        collected: minorToNumber(slices.reduce((a, s) => a + s.paidAmountMinor, 0n)),
        receivable: minorToNumber(slices.reduce((a, s) => a + s.remainingAmountMinor, 0n)),
      };
    });

    const netCreditorsGl = minorToNumber(-(tbByCode.get(NOMINAL_CODES.TRADE_CREDITORS) ?? 0n));

    return {
      today,
      roleView,
      orgName: org?.name ?? 'Tallymatic ERP',
      baseCurrency: org?.baseCurrency ?? 'PKR',
      fiscalMode: org?.fiscalMode ?? 'off',
      kpis: {
        cashAndBank: minorToNumber(totalCashAndBankMinor),
        receivablesOpen: minorToNumber(arBuckets.totalMinor),
        payablesOpenBills: minorToNumber(apBuckets.totalMinor),
        netCreditorsGl,
        stockValuation: minorToNumber(stockValuationMinor),
        revenue: minorToNumber(pnl.revenueMinor),
        expenses: minorToNumber(pnl.costOfSalesMinor + pnl.operatingExpensesMinor),
        netProfit: minorToNumber(pnl.netProfitMinor),
        trialBalanceBalanced: tb.isBalanced,
        trialBalanceTotal: minorToNumber(tb.totalClosingDebitMinor),
        atRiskLots,
        lowStockCount,
        pendingPdcr: minorToNumber(pdcrMinor),
        pendingPdcp: minorToNumber(pdcpMinor),
        openOrdersCount: orderRows.filter((o) => o.status !== 'completed' && o.status !== 'cancelled').length,
        openClaimsCount: claimRows.filter((c) => c.claimStatus !== 'settled' && c.claimStatus !== 'rejected').length,
      },
      aging: {
        receivables: {
          current: minorToNumber(arBuckets.currentMinor),
          d1To30: minorToNumber(arBuckets.d1To30Minor),
          d31To60: minorToNumber(arBuckets.d31To60Minor),
          d61To90: minorToNumber(arBuckets.d61To90Minor),
          d90Plus: minorToNumber(arBuckets.d90PlusMinor),
          total: minorToNumber(arBuckets.totalMinor),
        },
        payables: {
          current: minorToNumber(apBuckets.currentMinor),
          d1To30: minorToNumber(apBuckets.d1To30Minor),
          d31To60: minorToNumber(apBuckets.d31To60Minor),
          d61To90: minorToNumber(apBuckets.d61To90Minor),
          d90Plus: minorToNumber(apBuckets.d90PlusMinor),
          total: minorToNumber(apBuckets.totalMinor),
        },
      },
      bankBalances,
      unitSummary,
      topOverdueDebtors,
      topOpenBills,
    };
  });
}
