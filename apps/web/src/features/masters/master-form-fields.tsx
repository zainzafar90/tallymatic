import { useTranslation } from 'react-i18next';
import type { WarrantyCapPolicy } from '@tezaccount/shared';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import type { ComboboxOption } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { categoryOptionLabel, orderedCategoriesOf } from './category-options';
import type { MasterEntityTab } from './master-create-drawer';
import type { MasterFormState } from './master-form-state';
import { useMastersSearch, type SearchPartyHit } from './masters-search.api';
import type { MastersOverviewDto } from './masters.types';

export { buildInitialMasterState, type MasterFormState } from './master-form-state';

const CAP_POLICIES: WarrantyCapPolicy[] = ['capped_by_supplier', 'sale_relative', 'lot_fixed', 'none'];
const PRODUCT_TYPES: Array<MasterFormState['productType']> = ['stock', 'service', 'assembly'];

export interface MasterFormFieldsProps {
  entity: MasterEntityTab;
  data: MastersOverviewDto;
  form: MasterFormState;
  onChange: <K extends keyof MasterFormState>(key: K, value: MasterFormState[K]) => void;
}

const mapSupplierOption = (s: SearchPartyHit): ComboboxOption => ({
  value: s.id,
  label: s.businessName,
  description: s.accountNumber,
  keywords: `${s.accountNumber} ${s.phone}`,
});

export function MasterFormFields({ entity, data, form, onChange }: MasterFormFieldsProps) {
  const { t } = useTranslation(['masters', 'common']);
  const localSupplier = data.suppliers.find((s) => s.id === form.preferredSupplierId);
  const missingSupQuery = useMastersSearch<SearchPartyHit>(
    'suppliers',
    '',
    entity === 'products' && Boolean(form.preferredSupplierId) && !localSupplier,
    1,
    { ids: form.preferredSupplierId ? [form.preferredSupplierId] : undefined }
  );
  const resolvedSup = localSupplier ?? missingSupQuery.data?.items[0];
  const supplierFallback: ComboboxOption | undefined = resolvedSup
    ? { value: resolvedSup.id, label: resolvedSup.businessName, description: resolvedSup.accountNumber }
    : undefined;
  const unitOptions = data.businessUnits.map((u) => ({ value: u.id, label: `${u.code} · ${u.name}` }));
  const categoryOptions = [
    { value: '', label: t('masters:form.uncategorized') },
    ...orderedCategoriesOf(data.categories ?? [])
      .filter((c) => c.status === 'active' || c.id === form.categoryId)
      .map((c) => ({ value: c.id, label: categoryOptionLabel(c) })),
  ];
  const capPolicyOptions = CAP_POLICIES.map((policy) => ({ value: policy, label: t(`masters:form.capPolicy.${policy}`) }));
  const cashOptions = [
    { value: '', label: t('masters:form.sharedCashbox') },
    ...data.bankAccounts
      .filter((acct) => acct.allowPaymentReceipt)
      .map((acct) => ({ value: acct.id, label: `${acct.code} · ${acct.name}` })),
  ];
  const priceListOptions = [
    { value: '', label: t('masters:form.organizationDefaultTier') },
    ...(data.priceLists ?? []).map((pl) => ({ value: pl.id, label: pl.name })),
  ];

  return (
    <>
      <Input id="master-name" label={t(`masters:form.name.${entity}`)} value={form.name} onChange={(e) => onChange('name', e.target.value)} required />

      {(entity === 'products' || entity === 'units') && (
        <div className={entity === 'products' ? 'grid grid-cols-1 gap-3 sm:grid-cols-3' : 'grid grid-cols-2 gap-3'}>
          <Input
            id="master-code"
            label={entity === 'units' ? t('masters:form.shortCode') : t('masters:form.itemCode')}
            value={form.code}
            onChange={(e) => onChange('code', e.target.value)}
            required={entity === 'units'}
          />
          {entity === 'products' && (
            <>
              <Select
                label={t('masters:form.itemType')}
                value={form.productType}
                options={PRODUCT_TYPES.map((type) => ({ value: type, label: t(`masters:form.types.${type}`) }))}
                onChange={(v) => onChange('productType', v as MasterFormState['productType'])}
              />
              <Select searchable label={t('masters:form.category')} placeholder={t('masters:form.categoryPlaceholder')} value={form.categoryId} options={categoryOptions} onChange={(v) => onChange('categoryId', v)} />
            </>
          )}
        </div>
      )}

      {(entity === 'customers' || entity === 'suppliers') && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Input id="master-phone" label={t('masters:form.phone')} value={form.phone} onChange={(e) => onChange('phone', e.target.value)} />
            <Input id="master-email" type="email" label={t('masters:form.email')} value={form.email} onChange={(e) => onChange('email', e.target.value)} />
          </div>
          <Input id="master-addr" label={t('masters:form.address')} value={form.billingAddress} onChange={(e) => onChange('billingAddress', e.target.value)} />
          <div className="grid grid-cols-3 gap-3">
            <Input id="master-ntn" label={t('masters:form.ntn')} value={form.ntn} onChange={(e) => onChange('ntn', e.target.value)} />
            <Input id="master-stn" label={t('masters:form.strn')} value={form.stn} onChange={(e) => onChange('stn', e.target.value)} />
            <Input id="master-terms" type="number" min={0} label={t('masters:form.terms')} value={form.termDays} onChange={(e) => onChange('termDays', e.target.value)} isMono />
          </div>
        </>
      )}

      {entity === 'customers' && (
        <div className={(data.priceLists?.length ?? 0) > 0 ? 'grid grid-cols-1 gap-3 sm:grid-cols-3' : 'grid grid-cols-2 gap-3'}>
          <Input id="master-credit" label={t('masters:form.creditLimit')} value={form.creditOrSale} onChange={(e) => onChange('creditOrSale', e.target.value)} isMono />
          <Input id="master-disc" type="number" min={0} max={100} step="0.1" label={t('masters:form.defaultDiscount')} value={form.defaultDiscountPct} onChange={(e) => onChange('defaultDiscountPct', e.target.value)} isMono />
          {(data.priceLists?.length ?? 0) > 0 && (
            <Select
              label={t('masters:form.priceTier')}
              value={form.priceListId}
              options={priceListOptions}
              onChange={(v) => onChange('priceListId', v)}
            />
          )}
        </div>
      )}

      {entity === 'suppliers' && (
        <Input id="master-sup-warr" type="number" min={0} label={t('masters:form.defaultSupplierWarranty')} value={form.supplierWarrantyDays} onChange={(e) => onChange('supplierWarrantyDays', e.target.value)} isMono />
      )}

      {entity === 'products' && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Input id="prod-sale" label={t('masters:form.salePrice')} value={form.creditOrSale} onChange={(e) => onChange('creditOrSale', e.target.value)} isMono />
            <Input id="prod-cost" label={t('masters:form.purchaseCost')} value={form.purchaseCost} onChange={(e) => onChange('purchaseCost', e.target.value)} isMono />
            <Input id="prod-low-stock" type="number" min={0} label={t('masters:form.lowStock')} value={form.lowStockThreshold} onChange={(e) => onChange('lowStockThreshold', e.target.value)} isMono />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Input id="prod-barcode" label={t('masters:form.barcode')} value={form.barcode} onChange={(e) => onChange('barcode', e.target.value)} isMono />
            <Input id="prod-hs" label={t('masters:form.hsCode')} value={form.hsCode} onChange={(e) => onChange('hsCode', e.target.value)} isMono />
            <Select label={t('masters:form.division')} value={form.unitId} options={unitOptions} onChange={(v) => onChange('unitId', v)} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <AsyncEntityCombobox<SearchPartyHit>
                label={t('masters:form.preferredSupplier')}
                entityType="suppliers"
                value={form.preferredSupplierId}
                fallbackOption={supplierFallback}
                placeholder={t('masters:form.supplierPlaceholder')}
                mapOption={mapSupplierOption}
                onSelect={(v) => onChange('preferredSupplierId', v)}
              />
            </div>
            <Select label={t('masters:form.warrantyRule')} value={form.capPolicy} options={capPolicyOptions} onChange={(v) => onChange('capPolicy', v as WarrantyCapPolicy)} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end">
            <Input id="prod-sup-w" type="number" min={0} label={t('masters:form.supplierWarranty')} value={form.supplierWarrantyDays} onChange={(e) => onChange('supplierWarrantyDays', e.target.value)} isMono />
            <Input id="prod-cus-w" type="number" min={0} label={t('masters:form.customerWarranty')} value={form.customerWarrantyDays} onChange={(e) => onChange('customerWarrantyDays', e.target.value)} isMono />
            <label className="flex cursor-pointer items-center gap-2 pb-2 text-xs text-zinc-700 dark:text-zinc-300">
              <input type="checkbox" checked={form.trackShelfExpiry} onChange={(e) => onChange('trackShelfExpiry', e.target.checked)} className="size-4 accent-emerald-600" />
              <span>{t('masters:form.trackExpiry')}</span>
            </label>
          </div>
          {form.productType === 'stock' && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
              <input type="checkbox" checked={form.trackSerials} onChange={e => onChange('trackSerials', e.target.checked)} className="size-4 accent-emerald-600" />
              <span>{t('masters:form.trackSerials')}</span>
            </label>
          )}
        </>
      )}

      {entity === 'units' && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Input id="unit-rank" type="number" min={1} label={t('masters:form.priority')} value={form.priorityRank} onChange={(e) => onChange('priorityRank', e.target.value)} isMono />
            <Input id="unit-color" label={t('masters:form.colorHex')} value={form.colorHex} onChange={(e) => onChange('colorHex', e.target.value)} isMono />
          </div>
          <Select label={t('masters:form.defaultCash')} value={form.cashAccountId} options={cashOptions} onChange={(v) => onChange('cashAccountId', v)} />
        </>
      )}
      {entity !== 'units' && (
        <details className="text-sm text-zinc-800 dark:text-zinc-100">
          <summary className="cursor-pointer font-medium">{t('masters:form.reportFields')}</summary>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {form.customFields.map((value, index) => (
              <Input
                key={index} label={t('masters:form.field', { index: index + 1 })} value={value} maxLength={80}
                onChange={event => onChange('customFields', form.customFields.map((v, i) => i === index ? event.target.value : v))}
              />
            ))}
          </div>
        </details>
      )}
    </>
  );
}
