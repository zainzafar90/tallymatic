import { useTranslation } from 'react-i18next';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { RunReportPayload } from './reports.api';

type Values = Partial<RunReportPayload>;

export function MemberReportFilters({ values, onChange }: { values: Values; onChange: (patch: Values) => void }) {
  const { t } = useTranslation(['reports', 'sales']);

  return (
    <>
      <Input
        type="search" label={t('columns.name')} maxLength={180} value={values.memberName ?? ''}
        onChange={e => onChange({ memberName: e.target.value.trimStart() })}
      />
      <Select
        label={t('columns.fixed_sale_price')} value={values.salePriceMode ?? ''}
        onChange={v => onChange({ salePriceMode: v as Values['salePriceMode'] })}
        options={[
          { value: '', label: t('sales:invoices.filters.all') },
          { value: 'fixed', label: t('runner.fixedPrice') },
          { value: 'editable', label: t('runner.editablePrice') },
        ]}
      />
    </>
  );
}
