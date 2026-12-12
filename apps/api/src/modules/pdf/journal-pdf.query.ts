import type { TezAccountTx } from '@tezaccount/db';
import { ForbiddenError } from '../../infra/errors.js';
import type { AuthenticatedContext } from '../../infra/tenant-context.js';
import { journalDetailTx } from '../ledger/journal-detail.query.js';
import type { PrintDocument } from './document-pdf.renderer.js';
import { documentAmount } from './order-pdf.query.js';
import { A4_CONTENT_W, type OrgLetterhead } from './pdf-core.helper.js';

export async function journalPrintTx(
  tx: TezAccountTx, actor: AuthenticatedContext, id: string, org: OrgLetterhead
): Promise<PrintDocument> {
  const { entry, lines, canPrint } = await journalDetailTx(tx, actor.organizationId, id, actor);

  if (!canPrint) {
    throw new ForbiddenError('Printing requires access to the full Journal Entry');
  }

  const money = (amount: bigint) => documentAmount(amount, org.currency);
  const debit = lines.reduce((sum, line) => sum + line.debitMinor, 0n);
  const credit = lines.reduce((sum, line) => sum + line.creditMinor, 0n);

  return {
    title: entry.reversalOfEntryId ? 'JOURNAL REVERSAL' : 'JOURNAL ENTRY',
    number: entry.voucherNo, date: entry.entryDate, status: entry.status,
    subject: entry.memo || entry.voucherNo, details: [entry.reference && 'Reference   ' + entry.reference],
    columns: [
      { label: 'Nominal', width: 140 }, { label: 'Business Unit', width: 80 },
      { label: 'Description', width: A4_CONTENT_W - 380 },
      { label: 'Debit', width: 80, align: 'right' }, { label: 'Credit', width: 80, align: 'right' },
    ],
    rows: lines.map(l => [
      l.accountCode + '   ' + l.accountName, l.divisionName, l.description || '-',
      l.debitMinor ? money(l.debitMinor) : '-', l.creditMinor ? money(l.creditMinor) : '-',
    ]),
    totals: [['Total debit', org.currency + ' ' + money(debit)], ['Total credit', org.currency + ' ' + money(credit)]],
    signatures: ['Prepared by', 'Authorized by'],
  };
}
