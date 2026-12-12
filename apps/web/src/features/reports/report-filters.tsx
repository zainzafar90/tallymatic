import { createCatalogLookup, reportFilters } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../app/locale-context';
import { Input } from '../../components/ui/input';
import { MultiSelect } from '../../components/ui/multi-select';
import { Select } from '../../components/ui/select';
import { useWarehousesOverview } from '../inventory/warehouses.queries';
import { useMastersOverview } from '../masters/masters.queries';
import type { RunReportPayload } from './reports.api';

type Values = Partial<RunReportPayload>;
type Filters = ReturnType<typeof reportFilters>;

interface FilterProps {
  fields: Filters;
  values: Values;
  invalidRange: boolean;
  onChange: (patch: Values) => void;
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

export function ReportFilters({ fields, values, invalidRange, onChange }: FilterProps) {
  const { t } = useTranslation(['reports', 'common', 'sales']);
  const { locale } = useLocale();
  const { data } = useMastersOverview(undefined, Boolean(fields.party || fields.product || fields.businessUnit || fields.bank));
  const { party, sales, bills } = fields;
  const lookup = createCatalogLookup(locale);
  const customers = data?.customers ?? [];
  const suppliers = data?.suppliers ?? [];
  const multiLabel = sales ? t('sales:customers.title') : t('runner.suppliers');
  const all = t('sales:invoices.filters.all');

  return (
    <>
      {fields.dates && !fields.asOf && (
        <Input type="date" label={t('common:fields.from')} value={values.fromDate ?? ''} onChange={e => onChange({ fromDate: e.target.value })} />
      )}
      {fields.dates && (
        <Input type="date" label={fields.asOf ? t('runner.asOf') : t('common:fields.to')} value={values.toDate ?? ''} onChange={e => onChange({ toDate: e.target.value })} />
      )}
      {fields.businessUnit && (
        <Select
          label={t('runner.businessDivision')} value={values.businessUnitId ?? ''} onChange={businessUnitId => onChange({ businessUnitId })}
          options={[{ value: '', label: t('runner.allDivisions') }, ...(data?.businessUnits ?? []).map(u => ({ value: u.id, label: u.name }))]}
        />
      )}
      {(sales || bills) && (
        <>
          <div className="flex min-w-0 flex-col gap-1.5">
            <span className="text-sm/6 font-medium text-zinc-950 sm:text-xs/5 dark:text-white">{multiLabel}</span>
            <MultiSelect
              ariaLabel={multiLabel} value={(sales ? values.customerIds : values.supplierIds) ?? []}
              onChange={ids => onChange(sales ? { customerIds: ids } : { supplierIds: ids })}
              options={(sales ? customers : suppliers).map(c => ({ value: c.id, label: c.businessName + ' · ' + c.accountNumber }))}
              allLabel={sales ? t('sales:invoices.filters.allCustomers') : t('runner.allSuppliers')}
              searchPlaceholder={sales ? t('sales:invoices.filters.customerSearch') : t('runner.searchSupplier')}
              countLabel={count => sales ? t('sales:invoices.filters.customersCount', { count }) : t('runner.supplierCount', { count })}
              clearLabel={t('common:actions.clear')}
            />
          </div>
          <Select
            label={t('runner.transactionType')} value={values.docType ?? 'all'}
            onChange={value => onChange({ docType: value === 'all' ? undefined : value as Values['docType'] })}
            options={[
              { value: 'all', label: all },
              { value: sales ? 'SI' : 'VI', label: sales ? t('sales:invoices.filters.invoices') : t('runner.bills') },
              { value: sales ? 'SC' : 'VC', label: t('sales:invoices.filters.creditNotes') },
            ]}
          />
        </>
      )}
      {party && !sales && !bills && (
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
        <Select
          label={t('columns.category')} searchable value={values.categoryId ?? ''} onChange={categoryId => onChange({ categoryId })}
          options={[{ value: '', label: all }, ...(data?.categories ?? []).map(c => ({ value: c.id, label: c.name }))]}
        />
      )}
      {fields.product && (
        <Select
          label={t('columns.product')} searchable value={values.productId ?? ''} onChange={productId => onChange({ productId })}
          options={[{ value: '', label: t('runner.allProducts') }, ...(data?.products ?? []).map(p => ({ value: p.id, label: p.code + ' · ' + p.name }))]}
        />
      )}
      {fields.warehouse && <WarehouseFilter value={values.warehouseId} onChange={warehouseId => onChange({ warehouseId })} />}
      {fields.serial && (
        <Input label={t('runner.serialNumber')} maxLength={120} value={values.serialNumber ?? ''} onChange={e => onChange({ serialNumber: e.target.value })} />
      )}
      {fields.bank && (
        <Select
          label={t('columns.bank_cash_account')} searchable value={values.bankAccountId ?? ''} onChange={bankAccountId => onChange({ bankAccountId })}
          options={[{ value: '', label: t('runner.allBanks') }, ...(data?.bankAccounts ?? []).map(b => ({ value: b.id, label: b.code + ' · ' + b.name }))]}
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
