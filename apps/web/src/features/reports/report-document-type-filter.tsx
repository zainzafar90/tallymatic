import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui/select';
import { ReportMultiSelect } from './report-multi-select';
import type { RunReportPayload } from './reports.api';

type Values = Pick<RunReportPayload, 'docType' | 'docTypes'>;

interface Props {
  bills: boolean;
  multiple: boolean;
  values: Values;
  onChange: (patch: Values) => void;
}

export function ReportDocumentTypeFilter({ bills, multiple, values, onChange }: Props) {
  const { t } = useTranslation(['reports', 'sales']);
  const label = t('runner.transactionType');
  const all = t('sales:invoices.filters.all');
  const options = [
    { value: bills ? 'VI' : 'SI', label: bills ? t('runner.bills') : t('sales:invoices.filters.invoices') },
    { value: bills ? 'VC' : 'SC', label: t('sales:invoices.filters.creditNotes') },
  ];

  if (multiple) {
    return (
      <ReportMultiSelect
        label={label} value={values.docTypes} allLabel={all} options={options}
        onChange={types => onChange({ docTypes: types as Values['docTypes'] })}
      />
    );
  }

  return (
    <Select
      label={label} value={values.docType ?? ''} options={[{ value: '', label: all }, ...options]}
      onChange={value => onChange({ docType: (value || undefined) as Values['docType'] })}
    />
  );
}
