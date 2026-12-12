import { and, eq, gt, inArray, lte, or, sql } from 'drizzle-orm';
import { journalEntries, receiptUnitAllocations as a, salesReceipts, supplierPayments, type TezAccountTx } from '@tezaccount/db';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { minorToNumber } from '@tezaccount/shared';
import { queryTaxDocumentsTx } from '../tax/tax-documents.query.js';
import { groupRows, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

async function withholdingAllocations(tx: TezAccountTx, req: ReportRunRequest, sales: boolean, ids: string[]) {
  const settlement = sales ? salesReceipts : supplierPayments;
  const date = sales
    ? sql<string>`coalesce(nullif(split_part(${a.allocationMode}, '@', 2), ''), ${salesReceipts.receiptDate})`
    : sql<string>`${supplierPayments.paymentDate}`;
  const active = req.toDate ? or(
    eq(settlement.status, 'posted'), and(eq(settlement.status, 'voided'), gt(journalEntries.entryDate, req.toDate))
  ) : eq(settlement.status, 'posted');
  const rows = [];

  for (let i = 0; i < ids.length; i += 10000) {
    const allocations = await tx.select({
      id: a.documentId, date, voucher: settlement.voucherNo,
      rateCode: sales ? sql<null>`null` : supplierPayments.whtRateCode,
      allocated: a.allocatedAmountMinor, cash: a.cashAmountMinor, settlementId: settlement.id,
    }).from(a)
      .innerJoin(settlement, and(eq(settlement.organizationId, req.organizationId), eq(a.settlementId, settlement.id)))
      .leftJoin(journalEntries, and(eq(journalEntries.organizationId, req.organizationId), eq(journalEntries.id, settlement.voidedByJournalId)))
      .where(and(
        eq(a.organizationId, req.organizationId), eq(a.settlementType, sales ? 'SR' : 'VP'), inArray(a.documentId, ids.slice(i, i + 10000)),
        active, gt(settlement.whtAmountMinor, 0n), req.toDate ? lte(date, req.toDate) : undefined,
        !sales && req.rateCode ? sql`upper(${supplierPayments.whtRateCode}) = ${req.rateCode.toUpperCase()}` : undefined
      )).orderBy(date, settlement.voucherNo);

    rows.push(...allocations);
  }

  const links = groupRows(rows, r => r.id + r.settlementId + r.date).map(group => {
    const { id, voucher, date, rateCode } = group[0];
    const allocated = group.reduce((sum, r) => sum + r.allocated, 0n);
    const wht = group.some(r => r.cash === null) ? null : group.reduce((sum, r) => sum + r.allocated - (r.cash ?? 0n), 0n);

    return { id, voucher, date, rateCode, allocated, wht };
  }).filter(l => l.wht !== 0n);

  return new Map(groupRows(links, l => l.id).map(group => [group[0].id, group]));
}

export async function whtDocumentsReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
  const sales = variant.startsWith('wht_sales_');
  const byDate = variant.endsWith('_date');
  const deductions = variant.includes('_deductions_');
  const docs = await queryTaxDocumentsTx(tx, sales ? 'sales' : 'purchases', req);
  const links = await withholdingAllocations(tx, req, sales, docs.map(d => d.id));
  const filtered = docs.filter(d => !deductions || links.has(d.id));

  filtered.sort((a, b) => (byDate ? 0 : a.account.localeCompare(b.account))
    || a.date.localeCompare(b.date) || a.docNumber.localeCompare(b.docNumber) || a.id.localeCompare(b.id));

  const date = { key: 'date', label: 'Date' };
  const party = [{ key: 'account', label: 'Account #' }, { key: 'party', label: sales ? 'Customer' : 'Supplier' }];
  const columns = [
    ...byDate ? [date, ...party] : [...party, date], { key: 'ntn', label: 'NTN' },
    { key: 'docType', label: 'Type' }, { key: 'docNumber', label: 'Document #' },
    { key: 'total', label: 'Gross Total', type: 'number' },
  ] as const;
  const wht = { key: 'allocatedWht', label: 'Allocated WHT', type: 'number' } as const;
  const detail = (d: typeof docs[number]) => ({
    date: d.date, account: d.account, party: d.party, ntn: d.ntn, docType: d.docType, docNumber: d.docNumber, total: minorToNumber(d.total, baseDigits),
  });
  const groups = [...links.values()];
  const allocatedWht = sumMinor(groups.flat(), l => l.wht ?? 0n, baseDigits);
  const totals = {
    count: filtered.length, total: sumMinor(filtered, d => d.total, baseDigits),
    allocatedWht, unknownWht: groups.filter(group => group.some(l => l.wht === null)).length,
  };

  if (deductions) {
    const rows = filtered.flatMap(d => (links.get(d.id) ?? []).map((l, i) => ({
      ...detail(d), total: i === 0 ? minorToNumber(d.total, baseDigits) : null, voucher: l.voucher, settlementDate: l.date,
      rateCode: l.rateCode, allocated: minorToNumber(l.allocated, baseDigits), allocatedWht: l.wht === null ? null : minorToNumber(l.wht, baseDigits),
    })));

    return reportTable(req, [
      ...columns, { key: 'voucher', label: 'Voucher #' }, { key: 'settlementDate', label: 'Settlement Date' },
      ...sales ? [] : [{ key: 'rateCode', label: 'Rate Code' }], { key: 'allocated', label: 'Allocated', type: 'number' }, wht,
    ], rows, totals);
  }

  return reportTable(req, [
    ...columns, { key: 'reference', label: 'Reference' }, { key: 'tax', label: 'Tax Amount', type: 'number' }, wht,
  ], filtered.map(d => {
    const group = links.get(d.id) ?? [];

    return {
      ...detail(d), reference: d.reference, tax: minorToNumber(d.tax, baseDigits),
      allocatedWht: group.some(l => l.wht === null) ? null : sumMinor(group, l => l.wht ?? 0n, baseDigits),
    };
  }), totals);
}
