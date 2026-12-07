import { useState, type FormEvent } from 'react';
import { Eye, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { TableContainer } from '../../components/ui/table-container';
import type { JournalRegisterDto } from './accounting.api';
import { useManualJournalMutations } from './accounting.queries';
import { JournalDetailDrawer } from './journal-detail-drawer';

export interface JournalRegisterPanelProps {
  register: JournalRegisterDto;
}

const REVERSIBLE_TYPES = new Set(['JN', 'EP', 'ER', 'TRI', 'TRO']);

export function JournalRegisterPanel({ register }: JournalRegisterPanelProps) {
  const { t } = useLocale();
  const { reverseJournal } = useManualJournalMutations();
  const [detailId, setDetailId] = useState<string | null>(null);
  const [reverseTarget, setReverseTarget] = useState<{ id: string; voucherNo: string } | null>(null);
  const [reversalDate, setReversalDate] = useState(register.today);
  const [reason, setReason] = useState('');

  async function handleConfirmReverse(e: FormEvent) {
    e.preventDefault();

    if (!reverseTarget) {
      return;
    }

    try {
      const res = await reverseJournal.mutateAsync({
        journalId: reverseTarget.id,
        payload: {
          reversalDate: reversalDate || register.today,
          reason: reason.trim() || `Reversed ${reverseTarget.voucherNo}`,
        },
      });

      toast.success(`Posted reversing entry ${res.reversal.reversalVoucherNo}`);
      setReverseTarget(null);
      setReason('');
    } catch (error) {
      toast.error((error as Error).message);
    }
  }

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
        Posted Journal Entries (Click View to Inspect Lines)
      </h3>
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
          <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-2.5 text-start">Entry #</th>
              <th className="px-4 py-2.5 text-start">Date</th>
              <th className="px-4 py-2.5 text-start">Memo</th>
              <th className="px-4 py-2.5 text-end">Amount</th>
              <th className="px-4 py-2.5 text-start">Status</th>
              <th className="px-4 py-2.5 text-end">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {register.journals.map((entry) => (
              <tr key={entry.id} className="hover:bg-zinc-950/[2%] dark:hover:bg-white/[2%]">
                <td className="px-4 py-2.5 font-mono-num text-xs font-semibold text-zinc-950 dark:text-white">
                  {entry.voucherNo}
                </td>
                <td className="px-4 py-2.5 font-mono-num text-xs text-zinc-500"><DateText value={entry.entryDate} /></td>
                <td className="max-w-xs truncate px-4 py-2.5 text-xs text-zinc-700 dark:text-zinc-300">{entry.memo}</td>
                <td className="px-4 py-2.5 text-end font-mono-num text-xs">{formatCurrency(entry.totalDebit, t.currencyPrefix)}</td>
                <td className="px-4 py-2.5"><Badge color={entry.status === 'posted' ? 'emerald' : 'zinc'}>{entry.status}</Badge></td>
                <td className="px-4 py-2.5 text-end">
                  <div className="inline-flex items-center gap-1.5">
                    <Button size="xs" variant="ghost" onClick={() => setDetailId(entry.id)}>
                      <Eye className="size-3.5" />
                      <span>View</span>
                    </Button>
                    {entry.status === 'posted' && !entry.reversalOfEntryId && REVERSIBLE_TYPES.has(entry.voucherType) && (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => {
                          setReverseTarget({ id: entry.id, voucherNo: entry.voucherNo });
                          setReversalDate(register.today);
                          setReason('');
                        }}
                      >
                        <RotateCcw className="size-3.5" />
                        <span>Reverse</span>
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableContainer>

      <JournalDetailDrawer journalId={detailId} currencyPrefix={t.currencyPrefix} onClose={() => setDetailId(null)} />

      <SheetDialog
        isOpen={Boolean(reverseTarget)}
        title={reverseTarget ? `Reverse Journal — ${reverseTarget.voucherNo}` : 'Reverse Journal'}
        subtitle="Creates an opposite balancing entry so your audit trail stays intact."
        size="md"
        onClose={() => setReverseTarget(null)}
      >
        <form onSubmit={(e) => void handleConfirmReverse(e)} className="space-y-4">
          <Input type="date" label="Reversal Date" value={reversalDate} onChange={(e) => setReversalDate(e.target.value)} required />
          <Input label="Reason for Reversal" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Posted to wrong expense account" required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setReverseTarget(null)}>Cancel</Button>
            <Button type="submit" disabled={reverseJournal.isPending}>
              {reverseJournal.isPending ? 'Reversing...' : 'Confirm Reversal'}
            </Button>
          </div>
        </form>
      </SheetDialog>
    </div>
  );
}
