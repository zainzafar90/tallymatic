import { useTranslation } from 'react-i18next';
import { Select, type SelectOption } from '../../components/ui/select';
import { ReportMultiSelect } from './report-multi-select';
import type { RunReportPayload } from './reports.api';

type Values = Partial<RunReportPayload>;
type Props = { grouped: boolean; values: Values; options: SelectOption[]; onChange: (patch: Values) => void };

export function BankFilters({ grouped, values, options, onChange }: Props) {
  const { t } = useTranslation('reports');
  const label = t('columns.bank_cash_account');
  const allLabel = t('runner.allBanks');

  const accounts = (
    <ReportMultiSelect
      label={label} value={values.bankAccountIds} onChange={bankAccountIds => onChange({ bankAccountIds })} options={options} allLabel={allLabel}
    />
  );

  if (!grouped) {
    return accounts;
  }

  return (
    <>
      {accounts}
      <Select
        label={t('runner.groupBy')} value={values.bankGroup ?? 'account'}
        onChange={bankGroup => onChange({ bankGroup: bankGroup as Values['bankGroup'], bankDisplay: undefined })}
        options={[
          { value: 'account', label: t('columns.account') }, { value: 'bank', label: t('runner.datasets.bank') },
          { value: 'section', label: t('columns.section') },
        ]}
      />
      {values.bankGroup !== 'bank' && (
        <Select
          label={t('runner.bankDisplay')} value={values.bankDisplay ?? 'both'}
          onChange={bankDisplay => onChange({ bankDisplay: bankDisplay as Values['bankDisplay'] })}
          options={[
            { value: 'both', label: t('runner.codeName') }, { value: 'code', label: t('columns.code') },
            { value: 'name', label: t('columns.name') },
          ]}
        />
      )}
      <label className="flex items-center gap-2 text-sm dark:text-white">
        <input type="checkbox" checked={Boolean(values.includePending)} className="size-4 accent-emerald-600"
          onChange={e => onChange({ includePending: e.target.checked })} />
        {t('runner.includePending')}
      </label>
    </>
  );
}
