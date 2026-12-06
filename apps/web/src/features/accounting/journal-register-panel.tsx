import { RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { TableContainer } from '../../components/ui/table-container';
import type { JournalRegisterDto } from './accounting.api';
import { useManualJournalMutations } from './accounting.queries';

export interface JournalRegisterPanelProps {
  register: JournalRegisterDto;
}

const REVERSIBLE_TYPES = new Set(['JN', 'EP', 'ER', 'TRI', 'TRO']);

export function JournalRegisterPanel({ register }: JournalRegisterPanelProps) {
  const { t } = useLocale();
  const { reverseJournal } = useManualJournalMutations();

  async function handleReverse(journalId: string, voucherNo: string) {
    try {
      const res = await reverseJournal.mutateAsync({
        journalId,
        payload: { reversalDate: register.today, reason: `Reversed ${voucherNo} from GL register` },
      });

      toast.success(`Posted reversing entry ${res.reversal.reversalVoucherNo}`);
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
        Posted Journal Register (Immutable · Reversal Only)
      </h3>
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
          <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-2.5 text-start">Voucher</th>
              <th className="px-4 py-2.5 text-start">Date</th>
              <th className="px-4 py-2.5 text-start">Memo</th>
              <th className="px-4 py-2.5 text-end">Total</th>
              <th className="px-4 py-2.5 text-start">Status</th>
              <th className="px-4 py-2.5 text-end">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {register.journals.map((entry) => (
              <tr key={entry.id}>
                <td className="px-4 py-2.5 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                  {entry.voucherNo}
                </td>
                <td className="px-4 py-2.5 font-mono-num text-xs text-zinc-500">{entry.entryDate}</td>
                <td className="max-w-xs truncate px-4 py-2.5 text-xs text-zinc-700 dark:text-zinc-300">
                  {entry.memo}
                </td>
                <td className="px-4 py-2.5 text-end font-mono-num text-xs">
                  {formatCurrency(entry.totalDebit, t.currencyPrefix)}
                </td>
                <td className="px-4 py-2.5">
                  <Badge color={entry.status === 'posted' ? 'emerald' : 'zinc'}>{entry.status}</Badge>
                </td>
                <td className="px-4 py-2.5 text-end">
                  {entry.status === 'posted' &&
                    !entry.reversalOfEntryId &&
                    REVERSIBLE_TYPES.has(entry.voucherType) && (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={reverseJournal.isPending}
                      onClick={() => void handleReverse(entry.id, entry.voucherNo)}
                    >
                      <RotateCcw className="size-3.5" />
                      <span>Reverse</span>
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableContainer>
    </div>
  );
}
