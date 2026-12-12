import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { formatDisplayDate } from '../../app/format-date';
import { Badge } from '../../components/ui/badge';
import { useDateFormat } from '../../components/ui/date-text';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { TableContainer } from '../../components/ui/table-container';
import { DocumentPrintButton } from '../settings/document-print-button';
import { journalStatusLabel } from './accounting-labels';
import { useJournalDetail } from './accounting.queries';

export interface JournalDetailDrawerProps {
  journalId: string | null;
  currencyPrefix: string;
  onClose: () => void;
}

export function JournalDetailDrawer({ journalId, currencyPrefix, onClose }: JournalDetailDrawerProps) {
  const { t } = useTranslation(['accounting', 'common']);
  const dateFormat = useDateFormat();
  const query = useJournalDetail(journalId);
  const data = query.data;
  const totalDebit = data?.lines.reduce((s, l) => s + l.debit, 0) ?? 0;
  const totalCredit = data?.lines.reduce((s, l) => s + l.credit, 0) ?? 0;

  return (
    <SheetDialog
      isOpen={Boolean(journalId)}
      title={data ? t('journal.detailTitle', { voucherNo: data.entry.voucherNo }) : t('journal.detailTitleBare')}
      subtitle={data ? `${formatDisplayDate(data.entry.entryDate, dateFormat)}${data.entry.memo ? ` · ${data.entry.memo}` : ''}` : undefined}
      size="xl"
      onClose={onClose}
    >
      {query.isPending && <p className="py-8 text-center text-sm text-zinc-500">{t('journal.detailLoading')}</p>}
      {data && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge color={data.entry.status === 'posted' ? 'emerald' : 'zinc'}>{journalStatusLabel(t, data.entry.status)}</Badge>
            {data.canPrint && <DocumentPrintButton template="journalTemplate" id={data.entry.id} number={data.entry.voucherNo} />}
            {data.entry.reference && <span className="text-zinc-500">{t('journal.ref', { reference: data.entry.reference })}</span>}
          </div>

          <TableContainer>
            <table className="min-w-full divide-y divide-zinc-950/10 text-xs dark:divide-white/10">
              <thead className="bg-zinc-50 uppercase text-zinc-500 dark:bg-white/5 dark:text-zinc-400">
                <tr>
                  <th className="px-3 py-2 text-start">{t('common:fields.account')}</th>
                  <th className="px-3 py-2 text-start">{t('journal.detailDivisionColumn')}</th>
                  <th className="px-3 py-2 text-start">{t('common:fields.description')}</th>
                  <th className="px-3 py-2 text-end">{t('common:fields.debit')}</th>
                  <th className="px-3 py-2 text-end">{t('common:fields.credit')}</th>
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
                      {line.debit > 0 ? formatDisplayCurrency(line.debit, currencyPrefix) : '—'}
                    </td>
                    <td className="px-3 py-2 text-end font-mono-num">
                      {line.credit > 0 ? formatDisplayCurrency(line.credit, currencyPrefix) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-zinc-50 font-semibold dark:bg-white/5">
                <tr>
                  <td colSpan={3} className="px-3 py-2 text-end">{t('journal.totals')}</td>
                  <td className="px-3 py-2 text-end font-mono-num">{formatDisplayCurrency(totalDebit, currencyPrefix)}</td>
                  <td className="px-3 py-2 text-end font-mono-num">{formatDisplayCurrency(totalCredit, currencyPrefix)}</td>
                </tr>
              </tfoot>
            </table>
          </TableContainer>
        </div>
      )}
    </SheetDialog>
  );
}
