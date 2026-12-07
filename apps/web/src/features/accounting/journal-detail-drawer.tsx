import { formatCurrency } from '../../app/format-currency';
import { Badge } from '../../components/ui/badge';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { TableContainer } from '../../components/ui/table-container';
import { useJournalDetail } from './accounting.queries';

export interface JournalDetailDrawerProps {
  journalId: string | null;
  currencyPrefix: string;
  onClose: () => void;
}

export function JournalDetailDrawer({ journalId, currencyPrefix, onClose }: JournalDetailDrawerProps) {
  const query = useJournalDetail(journalId);
  const data = query.data;
  const totalDebit = data?.lines.reduce((s, l) => s + l.debit, 0) ?? 0;
  const totalCredit = data?.lines.reduce((s, l) => s + l.credit, 0) ?? 0;

  return (
    <SheetDialog
      isOpen={Boolean(journalId)}
      title={data ? `Journal Entry — ${data.entry.voucherNo}` : 'Journal Entry Details'}
      subtitle={data ? `${data.entry.entryDate}${data.entry.memo ? ` · ${data.entry.memo}` : ''}` : undefined}
      size="lg"
      onClose={onClose}
    >
      {query.isPending && <p className="py-8 text-center text-sm text-zinc-500">Loading journal lines...</p>}
      {data && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge color={data.entry.status === 'posted' ? 'emerald' : 'zinc'}>{data.entry.status}</Badge>
            {data.entry.reference && <span className="text-zinc-500">Ref: {data.entry.reference}</span>}
          </div>

          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
                <tr>
                  <th className="px-3 py-2 text-start">Account</th>
                  <th className="px-3 py-2 text-start">Division</th>
                  <th className="px-3 py-2 text-start">Description</th>
                  <th className="px-3 py-2 text-end">Debit</th>
                  <th className="px-3 py-2 text-end">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {data.lines.map((line) => (
                  <tr key={line.id}>
                    <td className="px-3 py-2">
                      <span className="font-mono-num text-zinc-400">{line.accountCode}</span>{' '}
                      <span className="font-medium text-zinc-900 dark:text-white">{line.accountName}</span>
                    </td>
                    <td className="px-3 py-2 text-zinc-500">{line.divisionName}</td>
                    <td className="px-3 py-2 text-zinc-600 dark:text-zinc-300">{line.description}</td>
                    <td className="px-3 py-2 text-end font-mono-num">
                      {line.debit > 0 ? formatCurrency(line.debit, currencyPrefix) : '—'}
                    </td>
                    <td className="px-3 py-2 text-end font-mono-num">
                      {line.credit > 0 ? formatCurrency(line.credit, currencyPrefix) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-zinc-50 font-semibold dark:bg-white/5">
                <tr>
                  <td colSpan={3} className="px-3 py-2 text-end">Totals</td>
                  <td className="px-3 py-2 text-end font-mono-num">{formatCurrency(totalDebit, currencyPrefix)}</td>
                  <td className="px-3 py-2 text-end font-mono-num">{formatCurrency(totalCredit, currencyPrefix)}</td>
                </tr>
              </tfoot>
            </table>
          </TableContainer>
        </div>
      )}
    </SheetDialog>
  );
}
