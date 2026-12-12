import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui/select';
import { useProjectsBudgetsOverview } from '../projects-budgets/projects-budgets.queries';
import type { RunReportPayload } from './reports.api';

interface BudgetProps {
  byProject: boolean;
  values: Partial<RunReportPayload>;
  onChange: (id: string) => void;
}

export function ReportBudgetFilter({ byProject, values, onChange }: BudgetProps) {
  const { t } = useTranslation('reports');
  const { data } = useProjectsBudgetsOverview();
  const options = (data?.budgets ?? [])
    .filter(b => !byProject || (b.projectId && (!values.projectId || b.projectId === values.projectId)))
    .map(b => ({ value: b.id, label: b.name + ' · ' + b.startDate + ' – ' + b.endDate }));

  return (
    <div className="col-span-full grid gap-2 sm:grid-cols-2">
      <Select
        label={t('columns.budget_name')} value={values.budgetId ?? ''} onChange={onChange} searchable
        options={[{ value: '', label: t('runner.firstBudget') }, ...options]}
      />
      <p className="self-end text-sm text-zinc-600 dark:text-zinc-300">
        {t('runner.actualPeriod')} {byProject && t('runner.projectBudget')}
      </p>
    </div>
  );
}
