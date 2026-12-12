import { and, eq, inArray, sql } from 'drizzle-orm';
import { receiptUnitAllocations as a, salesReceipts, supplierPayments, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

interface Document {
  id: string;
  partyId: string;
  party: string;
  number: string;
  docType: string;
  date: string;
  reference: string | null;
  dueDate: string;
  totalMinor: bigint;
  balanceDueMinor: bigint;
}

async function allocations(tx: TezAccountTx, req: ReportRunRequest, docs: Document[]) {
  const customer = req.engineId === 'sales_register';
  const payment = customer ? salesReceipts : supplierPayments;
  const date = customer ? salesReceipts.receiptDate : supplierPayments.paymentDate;
  const links = new Map<string, { date: string; voucher: string; amount: bigint }[]>();

  for (let i = 0; i < docs.length; i += 10000) {
    const chunk = docs.slice(i, i + 10000).map(d => d.id);
    const data = await tx.select({
      id: a.documentId, date, voucher: payment.voucherNo, amount: sql`sum(${a.allocatedAmountMinor})`.mapWith(BigInt),
    }).from(a).innerJoin(payment, and(eq(payment.id, a.settlementId), eq(payment.organizationId, req.organizationId)))
      .where(and(
        eq(a.organizationId, req.organizationId), inArray(a.documentId, chunk), eq(a.settlementType, customer ? 'SR' : 'VP'),
        eq(payment.status, 'posted'), req.businessUnitId ? eq(a.businessUnitId, req.businessUnitId) : undefined
      )).groupBy(a.documentId, payment.id).orderBy(date, payment.voucherNo, payment.id);

    for (const item of data) {
      const existing = links.get(item.id) ?? [];

      existing.push(item);
      links.set(item.id, existing);
    }
  }

  return links;
}

export async function documentLinksReport(tx: TezAccountTx, req: ReportRunRequest, variant: string, docs: Document[], digits?: number) {
  const baseDigits = digits ?? (await resolveOrgBaseCurrencyTx(tx, req.organizationId)).baseDigits;
  const opening = variant.endsWith('_opening');
  const byParty = variant.endsWith('_customer') || variant.endsWith('_supplier');

  if (byParty) {
    docs.sort((a, b) => a.party.localeCompare(b.party) || a.partyId.localeCompare(b.partyId));
  }

  const signed = docs.map(doc => {
    const sign = ['SC', 'VC'].includes(doc.docType) ? -1n : 1n;

    return { ...doc, total: doc.totalMinor * sign, balance: doc.balanceDueMinor * sign };
  });
  const totals = { count: signed.length, total: sumMinor(signed, doc => doc.total, baseDigits) };
  const date = { key: 'date', label: 'Date' };
  const party = { key: 'party', label: 'Party' };
  const docCols = [
    ...byParty ? [party, date] : [date, party], { key: 'docType', label: 'Type' }, { key: 'number', label: 'Document #' },
    { key: 'dueDate', label: 'Due Date' }, { key: 'total', label: 'Total', type: 'number' },
    { key: 'balance', label: 'Open Balance', type: 'number' },
  ] as const;
  const details = (d: typeof signed[number], first = true) => ({
    date: d.date, party: d.party, docType: d.docType, number: d.number, dueDate: d.dueDate,
    total: first ? minorToNumber(d.total, baseDigits) : null, balance: first ? minorToNumber(d.balance, baseDigits) : null,
  });

  if (opening) {
    return reportTable(req, [...docCols, { key: 'reference', label: 'Reference' }],
      signed.map(d => ({ ...details(d), reference: d.reference })), totals);
  }

  const links = await allocations(tx, req, docs);
  const rows = signed.flatMap(d => (links.get(d.id) ?? [null]).map((link, i) => ({
    ...details(d, i === 0), voucher: link?.voucher ?? null, settlementDate: link?.date ?? null,
    allocated: link ? minorToNumber(link.amount, baseDigits) : null,
  })));

  return reportTable(req, [
    ...docCols, { key: 'voucher', label: 'Voucher #' }, { key: 'settlementDate', label: 'Settlement Date' },
    { key: 'allocated', label: 'Allocated', type: 'number' },
  ], rows, totals);
}
