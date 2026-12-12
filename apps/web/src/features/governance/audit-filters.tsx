import { useQuery } from '@tanstack/react-query';
import type { RunReportInput } from '@tezaccount/shared';
import type { ParseKeys } from 'i18next';
import { useTranslation } from 'react-i18next';
import { requestJson } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { Select } from '../../components/ui/select';

type Values = Pick<RunReportInput, 'auditType' | 'auditEntityType' | 'auditUserId'>;

interface AuditOptions {
  types: string[];
  entities: string[];
  users: { id: string; name: string | null }[];
}

type SettingsKey = ParseKeys<'settings'>;

const ENTITY_OPTIONS: Array<{ value: string; labelKey: SettingsKey }> = [
  { value: '', labelKey: 'activity.entities.all' },
  { value: 'sales_invoice', labelKey: 'activity.entities.salesInvoice' },
  { value: 'supplier_bill', labelKey: 'activity.entities.supplierBill' },
  { value: 'bank_reconciliation', labelKey: 'activity.entities.bankReconciliation' },
  { value: 'org_member_policy', labelKey: 'activity.entities.orgMemberPolicy' },
  { value: 'role', labelKey: 'activity.entities.role' },
  { value: 'task', labelKey: 'activity.entities.task' },
  { value: 'account', labelKey: 'activity.entities.account' },
];

const EVENT_OPTIONS: Array<{ value: string; labelKey: SettingsKey }> = [
  { value: '', labelKey: 'activity.events.all' },
  { value: 'post', labelKey: 'activity.events.post' },
  { value: 'create', labelKey: 'activity.events.create' },
  { value: 'update', labelKey: 'activity.events.update' },
  { value: 'void', labelKey: 'activity.events.void' },
  { value: 'reconcile', labelKey: 'activity.events.reconcile' },
  { value: 'delete', labelKey: 'activity.events.delete' },
];

function formatEntity(raw: string): string {
  return raw.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function useAuditLabels() {
  const { t } = useTranslation('settings');

  function labelFor(options: typeof ENTITY_OPTIONS, raw: string): string {
    const match = options.find(o => o.value === raw);

    return match ? t(match.labelKey) : formatEntity(raw);
  }

  return {
    entity: (raw: string) => labelFor(ENTITY_OPTIONS, raw),
    event: (raw: string) => labelFor(EVENT_OPTIONS, raw),
  };
}

export function AuditFilters({ values, onChange }: { values: Values; onChange: (patch: Values) => void }) {
  const { t } = useTranslation('settings');
  const labels = useAuditLabels();
  const query = useQuery({
    queryKey: [...queryKeys.governanceOverview, 'audit-options'],
    queryFn: ({ signal }) => requestJson<AuditOptions>('/api/governance/audit-options', { signal }),
    retry: false,
  });
  const types = new Set(['', ...(query.data?.types ?? []), values.auditType ?? '']);
  const entities = new Set(['', ...(query.data?.entities ?? []), values.auditEntityType ?? '']);
  const users = (query.data?.users ?? []).map(user => {
    const label = user.id === 'system' ? t('activity.system') : user.name ?? user.id;
    const duplicate = query.data?.users.some(other => other.id !== user.id && other.name === label);

    return { value: user.id, label: duplicate ? label + ' · ' + user.id : label };
  });

  if (values.auditUserId && !users.some(user => user.value === values.auditUserId)) {
    users.push({ value: values.auditUserId, label: values.auditUserId });
  }

  return (
    <>
      <Select label={t('activity.recordType')} value={values.auditEntityType ?? ''} searchable
        options={[...entities].map(value => ({ value, label: labels.entity(value) }))}
        onChange={auditEntityType => onChange({ auditEntityType })} />
      <Select label={t('activity.action')} value={values.auditType ?? ''} searchable
        options={[...types].map(value => ({ value, label: labels.event(value) }))}
        onChange={auditType => onChange({ auditType })} />
      <Select label={t('activity.columns.user')} value={values.auditUserId ?? ''} searchable
        options={[{ value: '', label: t('activity.allUsers') }, ...users]} onChange={auditUserId => onChange({ auditUserId })} />
      <p className="col-span-full text-xs text-zinc-500 dark:text-zinc-400">{t('activity.period')}</p>
      {query.isError && (
        <div className="col-span-full">
          <QueryErrorState title={t('activity.optionsFailed')} error={query.error} onRetry={() => void query.refetch()} />
        </div>
      )}
    </>
  );
}
