import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { groupDetailRows } from './report-groups.js';
import { masterFieldFilter } from './master-field-filter.js';
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import {
  customers, receiptUnitAllocations as a, salesInvoices, salesReceipts,
  supplierBills, supplierPayments, suppliers, type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { listNumberRange } from '../../infra/list-range.helper.js';
import { groupRows, reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';
import { recoveryComparative } from './recovery-comparative.js';
import { invoiceRecoveryReport } from './product-attribution-report.js';

export async function runSettlementReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);

  if (variant === 'recovery_comparative') {
    return recoveryComparative(tx, req, baseDigits);
  }

  if (variant.startsWith('receipts_invoice_recovery')) {
    return invoiceRecoveryReport(tx, req, baseDigits, variant.endsWith('_by_invoice_date'));
  }

  const byCreation = variant === 'receipts_by_creation';
  const customer = variant.startsWith('receipts_');
  const settlement = customer ? salesReceipts : supplierPayments;
  const party = customer ? customers : suppliers;
  const partyId = customer ? salesReceipts.customerId : supplierPayments.supplierId;
  const date = customer ? salesReceipts.receiptDate : supplierPayments.paymentDate;
  const period = byCreation ? and(
    req.fromDate ? sql`${settlement.createdAt} >= ${req.fromDate}::date::timestamp at time zone 'Asia/Karachi'` : undefined,
    req.toDate ? sql`${settlement.createdAt} < (${req.toDate}::date + 1)::timestamp at time zone 'Asia/Karachi'` : undefined
  ) : reportPeriod(date, req);
  const partyJoin = and(eq(party.id, partyId), eq(party.organizationId, req.organizationId));
  const where = and(
    eq(settlement.organizationId, req.organizationId), eq(settlement.status, 'posted'),
    masterFieldFilter(party.customFields, req), req.partyId ? eq(partyId, req.partyId) : undefined, period,
    req.customerIds ? inArray(partyId, req.customerIds) : undefined,
    listNumberRange(settlement.voucherNo, req.numberFrom, req.numberTo),
    variant.endsWith('_unallocated') ? gt(settlement.unallocatedMinor, 0n) : undefined
  );
  const columns = [{ key: 'date', label: 'Date' }, { key: 'number', label: 'Voucher #' }, { key: 'party', label: 'Party' }];
  const order = byCreation ? [desc(settlement.createdAt), settlement.id] : [desc(date), desc(settlement.createdAt), settlement.id];

  if (byCreation) {
    columns[0] = { key: 'date', label: 'Receipt Date' };
    columns.unshift({ key: 'creationDate', label: 'Creation Date' });
  }

  if (variant.endsWith('_allocations')) {
    const doc = customer ? salesInvoices : supplierBills;
    const number = customer ? salesInvoices.invoiceNumber : supplierBills.billNumber;
    const allocated = await tx.select({
      date, number: settlement.voucherNo, party: party.businessName, account: party.accountNumber, document: number,
      amount: sql`sum(${a.allocatedAmountMinor})`.mapWith(BigInt),
    }).from(settlement).innerJoin(party, partyJoin)
      .innerJoin(a, and(eq(a.organizationId, req.organizationId), eq(a.settlementId, settlement.id), eq(a.settlementType, customer ? 'SR' : 'VP')))
      .innerJoin(doc, and(eq(doc.organizationId, req.organizationId), eq(doc.id, a.documentId)))
      .where(where).groupBy(settlement.id, party.id, doc.id).orderBy(...order, number, doc.id);

    return groupDetailRows(req, reportTable(req, [
      ...columns, { key: 'document', label: 'Document #' }, { key: 'amount', label: 'Allocated', type: 'number' },
    ], allocated.map(({ account: _account, ...r }) => ({ ...r, amount: minorToNumber(r.amount, baseDigits) })), {
      count: allocated.length, total: sumMinor(allocated, r => r.amount, baseDigits),
    }), allocated, r => ({ key: r.account, label: r.account, scale: baseDigits, amount: r.amount }));
  }

  const data = await tx.select({
    ...(byCreation && { creationDate: sql<string>`to_char(${settlement.createdAt} at time zone 'Asia/Karachi', 'YYYY-MM-DD')` }),
    date, number: settlement.voucherNo, partyId, party: party.businessName, account: party.accountNumber, mode: settlement.paymentMode,
    cash: settlement.cashAmountMinor, wht: settlement.whtAmountMinor, total: settlement.totalSettledMinor,
    unallocated: settlement.unallocatedMinor,
  }).from(settlement).innerJoin(party, partyJoin).where(where).orderBy(...order);
  const amounts = [
    { key: 'cash', label: 'Cash Amount', type: 'number' }, { key: 'wht', label: 'WHT', type: 'number' },
    { key: 'total', label: 'Settled', type: 'number' }, { key: 'unallocated', label: 'Unallocated', type: 'number' },
  ] as const;
  const totals = {
    count: data.length, total: sumMinor(data, r => r.total, baseDigits), unallocated: sumMinor(data, r => r.unallocated, baseDigits),
  };

  if (variant === 'receipts_daily' || variant === 'receipts_by_customer') {
    const byDate = variant === 'receipts_daily';
    const rows = groupRows(data, r => byDate ? r.date : r.partyId).map(group => ({
      dimension: byDate ? group[0].date : group[0].party, count: group.length,
      cash: sumMinor(group, r => r.cash, baseDigits), wht: sumMinor(group, r => r.wht, baseDigits),
      total: sumMinor(group, r => r.total, baseDigits), unallocated: sumMinor(group, r => r.unallocated, baseDigits),
    }));

    return reportTable(req, [
      byDate ? { key: 'dimension', label: 'Date' } : { key: 'dimension', label: 'Customer' },
      { key: 'count', label: 'Receipts', type: 'number' }, ...amounts,
    ], rows, totals);
  }

  const open = variant.endsWith('_unallocated');

  return groupDetailRows(req, reportTable(req, [...columns, { key: 'mode', label: 'Payment Mode' }, ...amounts], data.map(r => ({
    ...(byCreation && { creationDate: r.creationDate }),
    date: r.date, number: r.number, party: r.party, mode: r.mode, cash: minorToNumber(r.cash, baseDigits),
    wht: minorToNumber(r.wht, baseDigits), total: minorToNumber(r.total, baseDigits), unallocated: minorToNumber(r.unallocated, baseDigits),
  })), totals), data, r => ({ key: r.partyId, label: r.account, scale: baseDigits, amount: open ? r.unallocated : r.total }), open ? 'unallocated' : 'total');
}
