import { useState, type FormEvent } from 'react';
import { Eye, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { UrlPagedList } from '../../app/use-url-paged-list';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { ListSearchInput } from '../../components/ui/list-search-input';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { TableContainer } from '../../components/ui/table-container';
import type { JournalRegisterDto } from './accounting.api';
import { journalStatusLabel } from './accounting-labels';
import { useManualJournalMutations } from './accounting.queries';
import { JournalDetailDrawer } from './journal-detail-drawer';
import { apiErrorMessage } from '../../app/api-error-message';

export interface JournalRegisterPanelProps {
  register: JournalRegisterDto;
  list: UrlPagedList;
}

const REVERSIBLE_TYPES = new Set(['JN', 'EP', 'ER', 'TRI', 'TRO']);

export function JournalRegisterPanel({ register, list }: JournalRegisterPanelProps) {
  const { t } = useTranslation(['accounting', 'common']);
  const { currencyPrefix } = useLocale();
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

      toast.success(t('journal.reversed', { voucherNo: res.reversal.reversalVoucherNo }));
      setReverseTarget(null);
      setReason('');
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">
          {t('journal.registerTitle')}
        </h3>
        <ListSearchInput value={list.search} onChange={list.setSearch} />
      </div>
      {register.filteredTotalDebit !== null && (
        <p className="font-mono-num text-xs text-zinc-500">
          {t('journal.filteredTotal', { count: register.totalEntries, amount: formatDisplayCurrency(register.filteredTotalDebit, currencyPrefix) })}
        </p>
      )}
      <TableContainer>
        <table className="min-w-full divide-y divide-zinc-950/10 text-sm dark:divide-white/10">
          <thead className="bg-zinc-50 text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
            <tr>
              <th className="px-4 py-2.5 text-start">{t('journal.entryNo')}</th>
              <th className="px-4 py-2.5 text-start">{t('common:fields.date')}</th>
              <th className="px-4 py-2.5 text-start">{t('common:fields.memo')}</th>
              <th className="px-4 py-2.5 text-end">{t('common:fields.amount')}</th>
              <th className="px-4 py-2.5 text-start">{t('common:fields.status')}</th>
              <th className="px-4 py-2.5 text-end">{t('common:fields.actions')}</th>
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
                <td className="px-4 py-2.5 text-end font-mono-num text-xs">{formatDisplayCurrency(entry.totalDebit, currencyPrefix)}</td>
                <td className="px-4 py-2.5"><Badge color={entry.status === 'posted' ? 'emerald' : 'zinc'}>{journalStatusLabel(t, entry.status)}</Badge></td>
                <td className="px-4 py-2.5 text-end">
                  <div className="inline-flex items-center gap-1.5">
                    <Button size="xs" variant="ghost" onClick={() => setDetailId(entry.id)}>
                      <Eye className="size-3.5" />
                      <span>{t('journal.view')}</span>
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
                        <span>{t('journal.reverse')}</span>
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableContainer>

      <PaginationBar page={list.page} pageSize={list.pageSize} total={register.totalEntries} onPageChange={list.setPage} />

      <JournalDetailDrawer journalId={detailId} currencyPrefix={currencyPrefix} onClose={() => setDetailId(null)} />

      <SheetDialog
        isOpen={Boolean(reverseTarget)}
        title={reverseTarget ? t('journal.reverseTitle', { voucherNo: reverseTarget.voucherNo }) : t('journal.reverseTitleBare')}
        subtitle={t('journal.reverseSubtitle')}
        size="md"
        onClose={() => setReverseTarget(null)}
      >
        <form onSubmit={(e) => void handleConfirmReverse(e)} className="space-y-4">
          <Input type="date" label={t('journal.reversalDate')} value={reversalDate} onChange={(e) => setReversalDate(e.target.value)} required />
          <Input label={t('journal.reason')} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('journal.reasonPlaceholder')} required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setReverseTarget(null)}>{t('common:actions.cancel')}</Button>
            <Button type="submit" disabled={reverseJournal.isPending}>
              {reverseJournal.isPending ? t('journal.reversing') : t('journal.confirmReversal')}
            </Button>
          </div>
        </form>
      </SheetDialog>
    </div>
  );
}
