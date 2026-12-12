import { groupDetailRows } from './report-groups.js';
import { minorToNumber } from '@tezaccount/shared';
import { groupRows, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

interface Document {
  docType: string;
  number: string;
  partyId: string;
  account: string;
  party: string;
  date: string;
  dueDate: string;
  subtotalMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  balanceDueMinor: bigint;
}

function sign(doc: Document) {
  return doc.docType === 'SC' || doc.docType === 'VC' ? -1n : 1n;
}

export function documentSummary(req: ReportRunRequest, docs: Document[], bySupplier: boolean, baseDigits: number) {
  const rows = groupRows(docs, d => bySupplier ? d.partyId : d.date).map(group => ({
    dimension: bySupplier ? group[0].party : group[0].date,
    documents: group.length,
    subtotal: sumMinor(group, d => d.subtotalMinor * sign(d), baseDigits),
    tax: sumMinor(group, d => d.taxMinor * sign(d), baseDigits),
    total: sumMinor(group, d => d.totalMinor * sign(d), baseDigits),
    balance: sumMinor(group, d => d.balanceDueMinor * sign(d), baseDigits),
  }));

  return reportTable(req, [
    bySupplier ? { key: 'dimension', label: 'Supplier' } : { key: 'dimension', label: 'Date' },
    { key: 'documents', label: 'Documents', type: 'number' }, { key: 'subtotal', label: 'Subtotal', type: 'number' },
    { key: 'tax', label: 'Tax', type: 'number' }, { key: 'total', label: 'Total', type: 'number' },
    { key: 'balance', label: 'Open Balance', type: 'number' },
  ], rows, { count: docs.length, total: sumMinor(docs, d => d.totalMinor * sign(d), baseDigits) });
}

export function outstandingDocuments(req: ReportRunRequest, docs: Document[], partial: boolean, baseDigits: number) {
  const active = docs.filter(d => d.balanceDueMinor > 0n && (d.balanceDueMinor < d.totalMinor) === partial);
  const rows = active.map(d => ({
    date: d.date, number: d.number, docType: d.docType, party: d.party, dueDate: d.dueDate,
    total: minorToNumber(d.totalMinor * sign(d), baseDigits), balance: minorToNumber(d.balanceDueMinor * sign(d), baseDigits),
  }));

  return groupDetailRows(req, reportTable(req, [
    { key: 'date', label: 'Date' }, { key: 'number', label: 'Document #' }, { key: 'docType', label: 'Type' },
    { key: 'party', label: 'Party' }, { key: 'dueDate', label: 'Due Date' },
    { key: 'total', label: 'Total', type: 'number' }, { key: 'balance', label: 'Open Balance', type: 'number' },
  ], rows, { count: rows.length, grandTotal: sumMinor(active, d => d.balanceDueMinor * sign(d), baseDigits) }),
  active, d => ({ key: d.partyId, label: d.account, amount: d.balanceDueMinor * sign(d), scale: baseDigits }), 'balance');
}
