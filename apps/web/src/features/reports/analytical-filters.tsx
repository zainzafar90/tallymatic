import { ReportMultiSelect } from './report-multi-select';
import type { AnalyticalMeasure, AnalyticalPreset } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui/select';
import { useChartOfAccounts } from '../accounting/accounts.queries';
import { useProjectsBudgetsOverview } from '../projects-budgets/projects-budgets.queries';
import type { RunReportPayload } from './reports.api';

type Values = Partial<RunReportPayload>;

interface Props {
  pivot?: AnalyticalPreset;
  values: Values;
  onChange: (patch: Values) => void;
}

export function ProjectFilter({ values, onChange }: Props) {
  const { t } = useTranslation(['reports', 'sales']);
  const { data } = useProjectsBudgetsOverview();

  return (
    <Select
      label={t('runner.project')} searchable value={values.projectId ?? ''} onChange={projectId => onChange({ projectId })}
      options={[{ value: '', label: t('sales:invoices.filters.all') },
        ...(data?.projects ?? []).map(p => ({ value: p.id, label: p.code + ' · ' + p.name }))]}
    />
  );
}

export function NominalFilters({ pivot, values, onChange }: Props) {
  const { t } = useTranslation(['reports', 'sales']);
  const { data } = useChartOfAccounts();
  const all = t('sales:invoices.filters.all');
  const accounts = (data?.accounts ?? []).filter(a => {
    if (!pivot) {
      return true;
    }

    if (pivot.source === 'bank') {
      return a.isBankOrCash;
    }

    if (pivot.source === 'expenses') {
      return a.category === 'expense';
    }

    if (pivot.source === 'profit' || pivot.source === 'projectProfit') {
      return ['income', 'expense'].includes(a.category);
    }

    return !a.isBankOrCash || pivot.source === 'nominal';
  });
  const sectionIds = new Set(accounts.map(a => a.sectionId));
  const sections = (data?.sections ?? []).filter(s => sectionIds.has(s.id));
  const nominals = accounts.filter(a => !values.sectionIds || values.sectionIds.includes(a.sectionId));

  return (
    <>
      <ReportMultiSelect
        label={t('runner.section')} allLabel={all} value={values.sectionIds}
        onChange={sectionIds => onChange({ sectionIds, nominalIds: undefined })}
        options={sections.map(s => ({ value: s.id, label: s.code + ' · ' + s.name }))}
      />
      <ReportMultiSelect
        label={t('runner.nominal')} allLabel={all} value={values.nominalIds} onChange={nominalIds => onChange({ nominalIds })}
        options={nominals.map(n => ({ value: n.id, label: n.code + ' · ' + n.name }))}
      />
    </>
  );
}

export function AnalyticalFilters(props: Props & { pivot: AnalyticalPreset }) {
  const { t } = useTranslation('reports');
  const { pivot, values, onChange } = props;
  const first = values.measureOne ?? pivot.measures[0];
  const options = pivot.measures.map(value => ({ value, label: t(`measures.${value}`) }));
  const other = options.filter(o => o.value !== first);
  const paired = pivot.paired;
  const nominal = pivot.group === 'nominal' || pivot.group === 'partyNominal';

  return (
    <>
      {nominal && <NominalFilters {...props} />}
      {pivot.source === 'projectProfit' && <ProjectFilter {...props} />}
      <Select
        label={t('runner.measureOne')} value={first} options={paired ? options.slice(0, 1) : options}
        onChange={value => onChange({ measureOne: value as AnalyticalMeasure, measureTwo: undefined })}
      />
      <Select
        label={t('runner.measureTwo')} value={values.measureTwo ?? (paired ? pivot.measures[1] : '')}
        options={paired ? other : [{ value: '', label: t('runner.annualOnly') }, ...other]}
        onChange={value => onChange({ measureTwo: value as AnalyticalMeasure })}
      />
    </>
  );
}
