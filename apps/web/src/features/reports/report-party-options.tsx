import { statementDirections, type reportFilters } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui/select';
import { canViewPurchaseAmounts, hasSessionPermission } from '../auth/auth.api';
import { useSessionQuery } from '../auth/auth.queries';
import type { RunReportPayload } from './reports.api';

type Values = Partial<RunReportPayload>;

interface Props {
  fields: ReturnType<typeof reportFilters>;
  values: Values;
  onChange: (patch: Values) => void;
}

export function ReportPartyOptions({ fields, values, onChange }: Props) {
  const { t } = useTranslation('reports');
  const { data: session } = useSessionQuery();
  const { incoming, outgoing } = statementDirections(fields.variant, values.accountRole);
  const canShow = (!incoming || hasSessionPermission(session, 'pdc_receivable', 'view')) &&
    (!outgoing || (hasSessionPermission(session, 'pdc_payable', 'view') && canViewPurchaseAmounts(session)));

  function selectRole(role: string) {
    onChange({
      accountRole: role as Values['accountRole'], includePdc: undefined,
      customerIds: role === 'supplier' ? undefined : values.customerIds,
      supplierIds: role === 'customer' ? undefined : values.supplierIds,
    });
  }

  return (
    <>
      {fields.combined && (
        <Select
          label={t('runner.accountRole')} value={values.accountRole ?? ''} onChange={selectRole}
          options={[
            { value: '', label: t('runner.linkedParties') },
            { value: 'customer', label: t('columns.customer') },
            { value: 'supplier', label: t('columns.supplier') },
          ]}
        />
      )}
      {fields.partyActivity && (
        <Select
          label={t('runner.activityRows')} value={values.activityRows ?? ''}
          onChange={v => onChange({ activityRows: v as Values['activityRows'] })}
          options={[
            { value: '', label: t('runner.allParties') },
            { value: 'moving', label: t('runner.withMovement') },
            { value: 'nonzero', label: t('runner.nonzeroClosing') },
          ]}
        />
      )}
      {fields.excludeZero && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox" checked={Boolean(values.excludeZero)} className="size-4 accent-emerald-600"
            onChange={e => onChange({ excludeZero: e.target.checked })}
          />
          {fields.fieldSummary ? t('runner.excludeNetZero') : t('runner.excludeZero')}
        </label>
      )}
      {fields.includePdc && (canShow || values.includePdc) && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox" checked={Boolean(values.includePdc)} className="size-4 accent-emerald-600"
            onChange={e => onChange({ includePdc: e.target.checked })}
          />
          {t('runner.includePdc')}
        </label>
      )}
      {values.includePdc && <p className="col-span-full text-xs text-zinc-700 dark:text-zinc-300">{t('runner.pdcHint')}</p>}
    </>
  );
}
