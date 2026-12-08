import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { ProjectsBudgetsOverviewDto } from './projects-budgets.api';
import { useProjectsBudgetsMutations } from './projects-budgets.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export type ProjectBudgetDrawerKind = 'project' | 'budget';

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
  const [code, setCode] = useState(`PRJ-${yearNum}-01`);
  const [name, setName] = useState('Hall Road Showroom Expansion');
  const [budgetMajor, setBudgetMajor] = useState('500000');
  const [budgetName, setBudgetName] = useState(t('drawer.defaultBudgetName', { fiscalYear: data.currentFiscalYear }));
  const [startDate, setStartDate] = useState(`${yearNum}-07-01`);
  const [endDate, setEndDate] = useState(`${yearNum + 1}-06-30`);
  const [accountCode, setAccountCode] = useState(data.pnlAccounts[0]?.code ?? '410101');
  const [lineBudgetMajor, setLineBudgetMajor] = useState('1200000');
  const { createProject, createBudget } = useProjectsBudgetsMutations();

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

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
          lines: [{ accountCode, annualBudgetMajor: lineBudgetMajor }],
        });
        toast.success(t('drawer.toast.budgetCreated', { name: budgetName }));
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
      <form className="space-y-4" onSubmit={(e) => void handleSubmit(e)}>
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
            <Select
              searchable
              label={t('drawer.account')}
              placeholder={t('drawer.searchAccount')}
              value={accountCode}
              onChange={setAccountCode}
              options={data.pnlAccounts.map((a) => ({ value: a.code, label: `${a.code} — ${a.name} (${a.category})` }))}
            />
            <Input label={t('drawer.targetBudget')} isMono value={lineBudgetMajor} onChange={(e) => setLineBudgetMajor(e.target.value)} required />
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:actions.cancel')}
          </Button>
          <Button type="submit" disabled={createProject.isPending || createBudget.isPending}>
            {kind === 'project' ? t('drawer.createProject') : t('drawer.saveBudget')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
