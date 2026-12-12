import { useState } from 'react';
import { minorToNumber } from '@tezaccount/shared';
import { hasAnySessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { useProjectsBudgetsOverview } from '../projects-budgets/projects-budgets.queries';
import { JournalLineFields, type DraftLine } from './journal-line-fields';
import { useDocumentDraft } from '../drafts/use-document-draft';
import { DocumentDraftPanel } from '../drafts/document-draft-panel';
import { journalDraftTotals } from './journal-draft-totals';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { usePostingForm } from '../../components/ui/use-posting-form';
import type { JournalRegisterDto } from './accounting.api';
import { useManualJournalMutations } from './accounting.queries';
import { apiErrorMessage } from '../../app/api-error-message';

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

  const { t } = useTranslation(['accounting', 'common', 'projects']);
  const { currencyPrefix } = useLocale();
  const { postJournal } = useManualJournalMutations();

  const drafts = useDocumentDraft();
  const session = useSessionQuery().data;
  const enabled = useSmartSettings().data?.modules.projects && hasAnySessionPermission(session, ['project_master', 'project_expenses']);
  const projects = useProjectsBudgetsOverview(isOpen && enabled === true);
  const active = enabled ? projects.data?.projects.filter(p => p.status === 'active') : undefined;
  const projectOptions = (active ?? []).map(p => ({ value: p.id, label: p.code + ' · ' + p.name }));
  const missingProject = lines.some(line => line.projectId && !projectOptions.some(p => p.value === line.projectId));
  const { totalDr, totalCr, isBalanced } = journalDraftTotals(lines);
  const canPost = isBalanced && !missingProject && !drafts.open && memo.trim().length >= 2 && lines.every(l => l.accountCode);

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
          projectId: line.projectId,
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

        {enabled && projects.isLoading && <p role="status" className="text-sm">{t('projects:loading')}</p>}
        {enabled && projects.isError && (
          <div role="alert" className="flex items-center gap-2 text-sm">
            {t('projects:loadFailed')}
            <Button type="button" size="xs" onClick={() => void projects.refetch()}>{t('common:actions.retry')}</Button>
          </div>
        )}
        {active?.length === 0 && !missingProject && <p className="text-sm">{t('manual.noProjects')}</p>}
        {missingProject && !projects.isLoading && <p role="alert" className="text-sm text-rose-600">{t('manual.replaceProject')}</p>}

        <div className="space-y-3">
          {lines.map((line, idx) => (
            <JournalLineFields
              key={idx} line={line} first={idx === 0} canRemove={lines.length > 2}
              accountOptions={accountOptions} projectOptions={projectOptions}
              onChange={patch => updateLine(idx, patch)} onRemove={() => removeLine(idx)}
            />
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
