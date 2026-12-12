import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { EditableLines } from '../../components/ui/editable-lines';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { useSessionQuery } from '../auth/auth.queries';
import type { ProjectsBudgetsOverviewDto } from './projects-budgets.api';
import { useProjectsBudgetsMutations } from './projects-budgets.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export type ProjectBudgetDrawerKind = 'project' | 'budget';

function newBudgetLine() {
  return { key: crypto.randomUUID(), accountCode: '', annualBudgetMajor: '' };
}

export function ProjectBudgetDrawer({
  kind,
  data,
  onClose,
}: {
  kind: ProjectBudgetDrawerKind | null;
  data: ProjectsBudgetsOverviewDto;
  onClose: () => void;
}) {
  const { t } = useTranslation(['projects', 'common']);
  const yearNum = Number(data.today.slice(0, 4));
  const fiscalStart = Number(data.currentFiscalYear.slice(2, 6));
  const currency = useSessionQuery().data?.organization?.baseCurrency;
  const [code, setCode] = useState(`PRJ-${yearNum}-01`);
  const [name, setName] = useState('Hall Road Showroom Expansion');
  const [budgetMajor, setBudgetMajor] = useState('500000');
  const [budgetName, setBudgetName] = useState(t('drawer.defaultBudgetName', { fiscalYear: data.currentFiscalYear }));
  const [startDate, setStartDate] = useState(`${fiscalStart}-07-01`);
  const [endDate, setEndDate] = useState(`${fiscalStart + 1}-06-30`);
  const [lines, setLines] = useState(() => [newBudgetLine()]);
  const { createProject, createBudget } = useProjectsBudgetsMutations();
  const { formProps, postButtonProps } = usePostingForm(handleSubmit);
  const selected = new Set(lines.map(line => line.accountCode));
  const accounts = data.pnlAccounts.map(a => ({ value: a.code, label: `${a.code} — ${a.name} (${a.category})` }));
  const missingAccount = lines.some(line => !accounts.some(account => account.value === line.accountCode));

  async function handleSubmit() {
    try {
      if (kind === 'project') {
        await createProject.mutateAsync({ code, name, budgetMajor, startDate: data.today });
        toast.success(t('drawer.toast.projectCreated', { code }));
      } else if (kind === 'budget') {
        await createBudget.mutateAsync({
          name: budgetName,
          fiscalYear: data.currentFiscalYear,
          startDate,
          endDate,
          lines: lines.map(({ accountCode, annualBudgetMajor }) => ({ accountCode, annualBudgetMajor })),
        });
        toast.success(t('drawer.toast.budgetCreated', { name: budgetName }));
        setLines([newBudgetLine()]);
        setBudgetName(t('drawer.defaultBudgetName', { fiscalYear: data.currentFiscalYear }));
      }

      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
    }
  }

  return (
    <SheetDialog
      isOpen={kind !== null}
      onClose={onClose}
      title={kind === 'project' ? t('drawer.titles.project') : t('drawer.titles.budget')}
      subtitle={t('drawer.subtitle')}
    >
      <form className="space-y-4" {...formProps}>
        {kind === 'project' ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('drawer.projectCode')} value={code} onChange={(e) => setCode(e.target.value)} required />
              <Input label={t('drawer.budgetCap')} isMono value={budgetMajor} onChange={(e) => setBudgetMajor(e.target.value)} required />
            </div>
            <Input label={t('drawer.projectName')} value={name} onChange={(e) => setName(e.target.value)} required />
          </>
        ) : (
          <>
            <Input label={t('drawer.budgetName')} value={budgetName} onChange={(e) => setBudgetName(e.target.value)} required />
            <div className="grid grid-cols-2 gap-3">
              <Input label={t('drawer.startDate')} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
              <Input label={t('drawer.endDate')} type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
            </div>
            <EditableLines
              lines={lines} onChange={setLines} newLine={newBudgetLine} canAdd={lines.length < accounts.length}
              addLabel={t('drawer.addLine')} removeLabel={number => t('drawer.removeLine', { number })}
            >
              {(line, number, change) => (
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_11rem]">
                  <Select
                    searchable clearable label={t('drawer.account', { number })} placeholder={t('drawer.searchAccount')}
                    value={line.accountCode} onChange={accountCode => change({ accountCode })}
                    options={accounts.filter(a => !selected.has(a.value) || a.value === line.accountCode)}
                  />
                  <Input
                    label={t('drawer.targetBudget', { number, currency })} isMono inputMode="decimal" pattern="[0-9]+([.][0-9]{1,4})?"
                    value={line.annualBudgetMajor} onChange={e => change({ annualBudgetMajor: e.target.value })} required
                  />
                </div>
              )}
            </EditableLines>
            {accounts.length === 0 && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{t('drawer.noAccounts')}</p>}
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button {...postButtonProps} disabled={createProject.isPending || createBudget.isPending || (kind === 'budget' && missingAccount)}>
            {kind === 'project' ? t('drawer.createProject') : t('drawer.saveBudget')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
