import { and, desc, eq, gt, sql } from 'drizzle-orm';
import {
  customers, receiptUnitAllocations as a, salesInvoices, salesReceipts,
  supplierBills, supplierPayments, suppliers, type TezAccountTx,
} from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { listNumberRange } from '../../infra/list-range.helper.js';
import { groupRows, reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

export async function runSettlementReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const customer = variant.startsWith('receipts_');
  const settlement = customer ? salesReceipts : supplierPayments;
  const party = customer ? customers : suppliers;
  const partyId = customer ? salesReceipts.customerId : supplierPayments.supplierId;
  const date = customer ? salesReceipts.receiptDate : supplierPayments.paymentDate;
  const partyJoin = and(eq(party.id, partyId), eq(party.organizationId, req.organizationId));
  const where = and(
    eq(settlement.organizationId, req.organizationId), eq(settlement.status, 'posted'),
    req.partyId ? eq(partyId, req.partyId) : undefined, reportPeriod(date, req),
    listNumberRange(settlement.voucherNo, req.numberFrom, req.numberTo),
    variant.endsWith('_unallocated') ? gt(settlement.unallocatedMinor, 0n) : undefined
  );
  const columns = [{ key: 'date', label: 'Date' }, { key: 'number', label: 'Voucher #' }, { key: 'party', label: 'Party' }];
  const order = [desc(date), desc(settlement.createdAt), settlement.id];

  if (variant.endsWith('_allocations')) {
    const doc = customer ? salesInvoices : supplierBills;
    const number = customer ? salesInvoices.invoiceNumber : supplierBills.billNumber;
    const allocated = await tx.select({
      date, number: settlement.voucherNo, party: party.businessName, document: number,
      amount: sql`sum(${a.allocatedAmountMinor})`.mapWith(BigInt),
    }).from(settlement).innerJoin(party, partyJoin)
      .innerJoin(a, and(eq(a.organizationId, req.organizationId), eq(a.settlementId, settlement.id), eq(a.settlementType, customer ? 'SR' : 'VP')))
      .innerJoin(doc, and(eq(doc.organizationId, req.organizationId), eq(doc.id, a.documentId)))
      .where(where).groupBy(settlement.id, party.id, doc.id).orderBy(...order, number, doc.id);

    return reportTable(req, [
      ...columns, { key: 'document', label: 'Document #' }, { key: 'amount', label: 'Allocated', type: 'number' },
    ], allocated.map(r => ({ ...r, amount: minorToNumber(r.amount) })), { count: allocated.length, total: sumMinor(allocated, r => r.amount) });
  }

  const data = await tx.select({
    date, number: settlement.voucherNo, partyId, party: party.businessName, mode: settlement.paymentMode,
    cash: settlement.cashAmountMinor, wht: settlement.whtAmountMinor, total: settlement.totalSettledMinor,
    unallocated: settlement.unallocatedMinor,
  }).from(settlement).innerJoin(party, partyJoin).where(where).orderBy(...order);
  const amounts = [
    { key: 'cash', label: 'Cash Amount', type: 'number' }, { key: 'wht', label: 'WHT', type: 'number' },
    { key: 'total', label: 'Settled', type: 'number' }, { key: 'unallocated', label: 'Unallocated', type: 'number' },
  ] as const;
  const totals = {
    count: data.length, total: sumMinor(data, r => r.total), unallocated: sumMinor(data, r => r.unallocated),
  };

  if (variant === 'receipts_daily' || variant === 'receipts_by_customer') {
    const byDate = variant === 'receipts_daily';
    const rows = groupRows(data, r => byDate ? r.date : r.partyId).map(group => ({
      dimension: byDate ? group[0].date : group[0].party, count: group.length,
      cash: sumMinor(group, r => r.cash), wht: sumMinor(group, r => r.wht),
      total: sumMinor(group, r => r.total), unallocated: sumMinor(group, r => r.unallocated),
    }));

    return reportTable(req, [
      byDate ? { key: 'dimension', label: 'Date' } : { key: 'dimension', label: 'Customer' },
      { key: 'count', label: 'Receipts', type: 'number' }, ...amounts,
    ], rows, totals);
  }

  return reportTable(req, [...columns, { key: 'mode', label: 'Payment Mode' }, ...amounts], data.map(r => ({
    date: r.date, number: r.number, party: r.party, mode: r.mode, cash: minorToNumber(r.cash),
    wht: minorToNumber(r.wht), total: minorToNumber(r.total), unallocated: minorToNumber(r.unallocated),
  })), totals);
}
