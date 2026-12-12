import { useState } from 'react';
import { minorToNumber } from '@tezaccount/shared';
import { useDocumentDraft } from '../drafts/use-document-draft';
import { DocumentDraftPanel } from '../drafts/document-draft-panel';
import { journalDraftTotals } from './journal-draft-totals';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { usePostingForm } from '../../components/ui/use-posting-form';
import type { JournalRegisterDto } from './accounting.api';
import { useManualJournalMutations } from './accounting.queries';
import { apiErrorMessage } from '../../app/api-error-message';

interface DraftLine {
  accountCode: string;
  debit: string;
  credit: string;
}

export interface ManualJournalDrawerProps {
  isOpen: boolean;
  register: JournalRegisterDto;
  onClose: () => void;
}

export function ManualJournalDrawer({ isOpen, register, onClose }: ManualJournalDrawerProps) {
  const [entryDate, setEntryDate] = useState(register.today);
  const [memo, setMemo] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([
    { accountCode: '', debit: '', credit: '' },
    { accountCode: '', debit: '', credit: '' },
  ]);

  const { t } = useTranslation(['accounting', 'common']);
  const { currencyPrefix } = useLocale();
  const { postJournal } = useManualJournalMutations();

  const drafts = useDocumentDraft();
  const { totalDr, totalCr, isBalanced } = journalDraftTotals(lines);
  const canPost = isBalanced && !drafts.open && memo.trim().length >= 2 && lines.every(l => l.accountCode);

  const accountOptions = register.accounts.map((a) => ({
    value: a.code,
    label: `${a.code} · ${a.name}`,
  }));

  function updateLine(index: number, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }

  function addLine() {
    setLines((prev) => [...prev, { accountCode: '', debit: '', credit: '' }]);
  }

  function removeLine(index: number) {
    setLines((prev) => (prev.length > 2 ? prev.filter((_, i) => i !== index) : prev));
  }

  const { formProps, postButtonProps } = usePostingForm(() => handlePost());

  async function handlePost() {
    if (!canPost || postJournal.isPending) {
      return;
    }

    try {
      const res = await postJournal.mutateAsync({
        entryDate, draft: drafts.source,
        memo,
        lines: lines.map((line) => ({
          accountCode: line.accountCode,
          debitMajor: line.debit ? line.debit : '0',
          creditMajor: line.credit ? line.credit : '0',
        })),
      });

      toast.success(t('manual.posted', { voucherNo: res.journal.voucherNo }));
      drafts.reset();
      setMemo('');
      setLines([{ accountCode: '', debit: '', credit: '' }, { accountCode: '', debit: '', credit: '' }]);
      setEntryDate(register.today);
      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <SheetDialog
      isOpen={isOpen}
      title={t('manual.title')}
      subtitle={t('manual.subtitle')}
      size="2xl"
      onClose={onClose}
    >
      <div className="mb-4">
        <DocumentDraftPanel
          state={drafts} payload={{ kind: 'journal', entryDate, memo, lines }} disabled={postJournal.isPending}
          onRestore={({ payload, template }) => {
            if (payload.kind !== 'journal') {
              throw new Error('Journal draft required');
            }

            setEntryDate(template ? register.today : payload.entryDate);
            setMemo(payload.memo);
            setLines(payload.lines);
          }}
        />
      </div>
      <form {...formProps} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Input id="jv-date" type="date" label={t('manual.entryDate')} value={entryDate} onChange={(e) => setEntryDate(e.target.value)} required />
          <div className="sm:col-span-2">
            <Input id="jv-memo" label={t('manual.memo')} placeholder={t('manual.memoPlaceholder')} value={memo} onChange={(e) => setMemo(e.target.value)} required />
          </div>
        </div>

        <div className="space-y-2">
          {lines.map((line, idx) => (
            <div key={idx} className="grid grid-cols-12 items-end gap-2">
              <div className="col-span-6">
                <Select
                  searchable
                  label={idx === 0 ? t('common:fields.account') : undefined}
                  placeholder={t('manual.accountSearch')}
                  value={line.accountCode}
                  options={accountOptions}
                  onChange={(v) => updateLine(idx, { accountCode: v })}
                />
              </div>
              <div className="col-span-2">
                <Input
                  label={idx === 0 ? t('common:fields.debit') : undefined}
                  placeholder="0.00"
                  value={line.debit}
                  onChange={(e) => updateLine(idx, { debit: e.target.value, credit: e.target.value ? '' : line.credit })}
                  isMono
                />
              </div>
              <div className="col-span-3">
                <Input
                  label={idx === 0 ? t('common:fields.credit') : undefined}
                  placeholder="0.00"
                  value={line.credit}
                  onChange={(e) => updateLine(idx, { credit: e.target.value, debit: e.target.value ? '' : line.debit })}
                  isMono
                />
              </div>
              <div className="col-span-1 pb-1">
                <button
                  type="button"
                  onClick={() => removeLine(idx)}
                  disabled={lines.length <= 2}
                  aria-label={t('manual.removeLine')}
                  className="cursor-pointer rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-rose-600 disabled:opacity-30 dark:hover:bg-white/10"
                >
                  <Trash2 className="size-4" />
                </button>
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-950/10 bg-zinc-50 px-3.5 py-2.5 text-xs dark:border-white/10 dark:bg-white/5">
          <Button type="button" size="xs" variant="outline" onClick={addLine}>
            <Plus className="size-3.5" /> {t('manual.addLine')}
          </Button>
          <div className="flex items-center gap-3 font-mono-num">
            <span>{t('manual.drTotal', { amount: formatDisplayCurrency(minorToNumber(totalDr), currencyPrefix) })}</span>
            <span>{t('manual.crTotal', { amount: formatDisplayCurrency(minorToNumber(totalCr), currencyPrefix) })}</span>
            <Badge color={isBalanced ? 'emerald' : 'rose'}>
              {isBalanced ? t('manual.balanced') : t('manual.outOfBalance')}
            </Badge>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button {...postButtonProps} variant="primary" disabled={!canPost || postJournal.isPending}>
            {postJournal.isPending ? t('common:states.posting') : t('manual.post')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
