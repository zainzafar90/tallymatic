import { MemberReportFilters } from './member-report-filters';
import { ReportMultiSelect } from './report-multi-select';
import { createCatalogLookup, reportFilters } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../app/locale-context';
import { Input } from '../../components/ui/input';
import { MultiSelect } from '../../components/ui/multi-select';
import { Select } from '../../components/ui/select';
import { useFixedAssetsOverview } from '../fixed-assets/fixed-assets.queries';
import { NominalFilters, ProjectFilter } from './analytical-filters';
import { useWarehousesOverview } from '../inventory/warehouses.queries';
import { useMastersOverview } from '../masters/masters.queries';
import { useWorkforceOverview } from '../workforce-recurring/workforce-recurring.queries';
import { AuditFilters } from '../governance/audit-filters';
import { BankFilters } from './bank-filters';
import { ReportDocumentTypeFilter } from './report-document-type-filter';
import { ReportDateRange } from './report-date-range';
import { ReportMasterFields } from './report-master-fields';
import type { RunReportPayload } from './reports.api';

type Values = Partial<RunReportPayload>;
type Filters = ReturnType<typeof reportFilters>;

interface FilterProps {
  fields: Filters;
  values: Values;
  invalidRange: boolean;
  onChange: (patch: Values) => void;
}

function SellerFilter({ value, onChange }: { value?: string; onChange: (value: string) => void }) {
  const { t } = useTranslation(['reports', 'sales']);
  const query = useWorkforceOverview();

  return (
    <Select
      label={t('columns.salesperson')} value={value ?? ''} onChange={onChange} searchable
      options={[{ value: '', label: t('sales:invoices.filters.all') },
        ...(query.data?.employees ?? []).map(e => ({ value: e.id, label: e.code + ' · ' + e.name }))]}
    />
  );
}

function WarehouseFilter({ value, onChange }: { value?: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('reports');
  const query = useWarehousesOverview();

  return (
    <Select
      label={t('columns.warehouse')} value={value ?? ''} onChange={onChange} searchable
      options={[{ value: '', label: t('runner.allWarehouses') },
        ...(query.data?.warehouses ?? []).map(w => ({ value: w.id, label: w.code + ' · ' + w.name }))]}
    />
  );
}

function AssetFilters({ values, onChange }: Pick<FilterProps, 'values' | 'onChange'>) {
  const { t } = useTranslation(['reports', 'sales']);
  const { data } = useFixedAssetsOverview();
  const groups = new Set([...(data?.assets ?? []), ...(data?.depreciationRuns ?? [])].map(a => a.category));
  const options = [...groups].flatMap(name => name ? [{ value: name, label: name }] : []);
  const all = t('sales:invoices.filters.all');

  return (
    <>
      <ReportMultiSelect
        label={t('runner.assetCategory')} value={values.assetCategories} allLabel={all}
        onChange={assetCategories => onChange({ assetCategories })} options={options}
      />
      <ReportMultiSelect
        label={t('columns.method')} value={values.depreciationMethods} allLabel={all}
        onChange={v => onChange({ depreciationMethods: v as Values['depreciationMethods'] })}
        options={[{ value: 'slm', label: t('values.method.slm') }, { value: 'wdv', label: t('values.method.wdv') }]}
      />
    </>
  );
}

export function ReportFilters({ fields, values, invalidRange, onChange }: FilterProps) {
  const { t } = useTranslation(['reports', 'common', 'sales']);
  const { locale } = useLocale();
  const { data } = useMastersOverview({ status: 'all' }, Boolean(fields.fieldSource || fields.party || fields.product || fields.businessUnit || fields.bank));
  const { party, sales, bills } = fields;
  const lookup = createCatalogLookup(locale);
  const customers = data?.customers ?? [];
  const suppliers = data?.suppliers ?? [];
  const trade = fields.pivot?.source === 'trade';
  const multiScopes = [
    sales || trade || (fields.combined && values.accountRole !== 'supplier'),
    bills || trade || (fields.combined && values.accountRole !== 'customer'),
  ];
  const all = t('sales:invoices.filters.all');
  const range = fields.dates && (!fields.asOf || fields.datedBalance);

  return (
    <>
      {fields.variant === 'organization_users' && <MemberReportFilters values={values} onChange={onChange} />}
      {range && <ReportDateRange comparative={fields.comparative} fromDate={values.fromDate} toDate={values.toDate} onChange={onChange} />}
      {range && (
        <Input type="date" label={t('common:fields.from')} value={values.fromDate ?? ''} onChange={e => onChange({ fromDate: e.target.value, includeOpening: e.target.value ? values.includeOpening : undefined })} />
      )}
      {fields.dates && (
        <Input type="date" label={fields.asOf ? t('runner.asOf') : t('common:fields.to')} value={values.toDate ?? ''} onChange={e => onChange({ toDate: e.target.value })} />
      )}
      {fields.variant === 'audit_log' && <AuditFilters values={values} onChange={onChange} />}
      {fields.regionCode && (
        <Input label={t('columns.region_code')} maxLength={16} value={values.regionCode ?? ''} onChange={e => onChange({ regionCode: e.target.value })} />
      )}
      {fields.rateCode && (
        <Input label={t('columns.rate_code')} maxLength={32} value={values.rateCode ?? ''} onChange={e => onChange({ rateCode: e.target.value })} />
      )}
      {fields.project && <ProjectFilter values={values} onChange={onChange} />}
      {fields.nominal && <NominalFilters values={values} onChange={onChange} />}
      {fields.assets && <AssetFilters values={values} onChange={onChange} />}
      {fields.includeOpening && values.fromDate && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox" checked={Boolean(values.includeOpening)} className="size-4 accent-emerald-600"
            onChange={e => onChange({ includeOpening: e.target.checked })}
          />
          {t('runner.includeOpening')}
        </label>
      )}
      {fields.assemblyMovement && (
        <Select
          label={t('runner.transactionType')} value={values.movementType ?? ''}
          onChange={v => onChange({ movementType: v as Values['movementType'] })}
          options={[{ value: '', label: all }, { value: 'consumed', label: t('runner.consumed') }, { value: 'produced', label: t('runner.produced') }]}
        />
      )}
      {fields.businessUnit && (
        <Select
          label={t('runner.businessDivision')} value={values.businessUnitId ?? ''} onChange={businessUnitId => onChange({ businessUnitId })}
          options={[{ value: '', label: t('runner.allDivisions') }, ...(data?.businessUnits ?? []).map(u => ({ value: u.id, label: u.name }))]}
        />
      )}
      {fields.workforce && <SellerFilter value={values.salespersonId} onChange={salespersonId => onChange({ salespersonId })} />}
      {multiScopes.map((enabled, i) => {
        const customer = i === 0;
        const multiLabel = customer ? t('sales:customers.title') : t('runner.suppliers');

        return enabled && (
          <div key={multiLabel} className="flex min-w-0 flex-col gap-1.5">
            <span className="text-sm/6 font-medium text-zinc-950 sm:text-xs/5 dark:text-white">{multiLabel}</span>
            <MultiSelect
              ariaLabel={multiLabel} value={(customer ? values.customerIds : values.supplierIds) ?? []}
              onChange={ids => onChange(customer ? { customerIds: ids } : { supplierIds: ids })}
              options={(customer ? customers : suppliers).map(c => ({ value: c.id, label: c.businessName + ' · ' + c.accountNumber }))}
              allLabel={customer ? t('sales:invoices.filters.allCustomers') : t('runner.allSuppliers')}
              searchPlaceholder={customer ? t('sales:invoices.filters.customerSearch') : t('runner.searchSupplier')}
              countLabel={count => customer ? t('sales:invoices.filters.customersCount', { count }) : t('runner.supplierCount', { count })}
              clearLabel={t('common:actions.clear')}
            />
          </div>
        );
      })}
      {(fields.docType || fields.saleType) && (
        <ReportDocumentTypeFilter bills={bills} multiple={fields.docType} values={values} onChange={onChange} />
      )}
      {party && !fields.combined && !sales && !bills && (
        <Select
          searchable label={t('runner.party')} placeholder={t('runner.searchParty')}
          value={values.partyId ?? ''} onChange={partyId => onChange({ partyId })}
          options={[
            { value: '', label: t('runner.allParties') },
            ...party === 'supplier' ? [] : customers.map(c => ({ value: c.id, label: t('runner.partyCustomer', { name: c.businessName }) })),
            ...party === 'customer' ? [] : suppliers.map(s => ({ value: s.id, label: t('runner.partySupplier', { name: s.businessName }) })),
          ]}
        />
      )}
      {fields.numbers && (
        <>
          <Input label={sales ? t('runner.invoiceFrom') : t('runner.numberFrom')} isMono maxLength={80} value={values.numberFrom ?? ''} onChange={e => onChange({ numberFrom: e.target.value })} />
          <Input label={sales ? t('runner.invoiceTo') : t('runner.numberTo')} isMono maxLength={80} value={values.numberTo ?? ''} onChange={e => onChange({ numberTo: e.target.value })} aria-invalid={invalidRange} />
        </>
      )}
      {fields.inventory && (
        <ReportMultiSelect
          label={t('columns.category')} value={values.categoryIds} allLabel={all} onChange={categoryIds => onChange({ categoryIds })}
          options={(data?.categories ?? []).map(c => ({ value: c.id, label: c.name }))}
        />
      )}
      {fields.product && (
        <ReportMultiSelect
          label={t('columns.product')} value={values.productIds} allLabel={t('runner.allProducts')} onChange={productIds => onChange({ productIds })}
          options={(data?.products ?? []).map(p => ({ value: p.id, label: p.code + ' · ' + p.name }))}
        />
      )}
      {fields.warehouse && <WarehouseFilter value={values.warehouseId} onChange={warehouseId => onChange({ warehouseId })} />}
      {fields.serial && (
        <Input label={t('runner.serialNumber')} maxLength={120} value={values.serialNumber ?? ''} onChange={e => onChange({ serialNumber: e.target.value })} />
      )}
      {fields.bank && <BankFilters grouped={fields.variant === 'bank_grouped'} values={values} onChange={onChange}
        options={(data?.bankAccounts ?? []).map(b => ({ value: b.id, label: b.code + ' · ' + b.name }))} />}
      {fields.detailGroup && (
        <Select
          label={t('runner.groupBy')} value={values.groupBy ?? ''}
          onChange={groupBy => onChange({ groupBy: groupBy as Values['groupBy'] })}
          options={[
            { value: '', label: t('runner.noGrouping') }, { value: 'party', label: t('columns.party') },
            ...fields.productGroup ? [{ value: 'product', label: t('columns.product') }] : [],
          ]}
        />
      )}
      {fields.fieldSource && (
        <ReportMasterFields
          records={fields.fieldSource === 'parties' ? [...customers, ...suppliers] : data?.[fields.fieldSource] ?? []}
          value={values.masterFields} onChange={masterFields => onChange({ masterFields })}
        />
      )}
      {fields.statuses.length > 0 && (
        <Select
          label={t('columns.status')} value={values.status ?? ''} onChange={status => onChange({ status })}
          options={[{ value: '', label: all }, ...fields.statuses.map(s => ({ value: s, label: lookup('values.status.' + s, s) }))]}
        />
      )}
    </>
  );
}
