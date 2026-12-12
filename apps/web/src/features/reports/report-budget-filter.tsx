import { MAX_PROJECT_BUDGETS } from '@tezaccount/shared';
import { ReportMultiSelect } from './report-multi-select';
import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui/select';
import { useProjectsBudgetsOverview } from '../projects-budgets/projects-budgets.queries';
import type { RunReportPayload } from './reports.api';

interface BudgetProps {
  variant: string;
  values: Partial<RunReportPayload>;
  onChange: (patch: Partial<RunReportPayload>) => void;
}

export function ReportBudgetFilter({ variant, values, onChange }: BudgetProps) {
  const { t } = useTranslation('reports');
  const { data } = useProjectsBudgetsOverview();
  const byProject = variant === 'project_budget_comparative';
  const plannedOnly = variant === 'budget_variance' || variant === 'budget_profit_detail';
  const multiple = byProject && !values.projectId;
  const budgets = data?.budgets ?? [];
  const selected = new Set(values.budgetIds);
  const chosen = new Set(budgets.filter(b => selected.has(b.id)).map(b => b.projectId));
  const projects = new Map(data?.projects.map(p => [p.id, p.code + ' · ' + p.name]));
  const options = budgets
    .filter(b => !byProject || (b.projectId && (!values.projectId || b.projectId === values.projectId)))
    .filter(b => !multiple || selected.has(b.id) || (selected.size < MAX_PROJECT_BUDGETS && !chosen.has(b.projectId)))
    .map(b => {
      const name = multiple && b.projectId ? projects.get(b.projectId) : undefined;
      const label = [name, b.name, b.startDate + ' – ' + b.endDate].filter(Boolean).join(' · ');

      return { value: b.id, label };
    });

  if (multiple) {
    return (
      <div className="col-span-full space-y-2">
        <ReportMultiSelect
          label={t('columns.budget_name')} value={values.budgetIds} onChange={budgetIds => onChange({ budgetIds })}
          allLabel={t('runner.firstBudget')} options={options}
        />
        <p className="text-sm text-zinc-600 dark:text-zinc-300">{t('runner.compareProjects', { limit: MAX_PROJECT_BUDGETS })}</p>
      </div>
    );
  }

  return (
    <div className="col-span-full grid gap-2 sm:grid-cols-2">
      <Select
        label={t('columns.budget_name')} value={values.budgetId ?? ''} onChange={budgetId => onChange({ budgetId })} searchable
        options={[{ value: '', label: t('runner.firstBudget') }, ...options]}
      />
      <p className="self-end text-sm text-zinc-600 dark:text-zinc-300">
        {t('runner.actualPeriod')} {byProject && t('runner.projectBudget')} {plannedOnly && t('runner.plannedOnly')}
      </p>
    </div>
  );
}
