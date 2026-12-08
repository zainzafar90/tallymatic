import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { Combobox } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { PurchaseOrderDto, PurchasesOverviewDto } from './purchases.types';

export interface NewSupplierBillHeaderFieldsProps {
  suppliers: PurchasesOverviewDto['suppliers'];
  openPos: PurchaseOrderDto[];
  currencyPrefix: string;
  supplierId: string;
  sourcePoId: string;
  billDate: string;
  dueDate: string;
  reference: string;
  allowOverbilling: boolean;
  onSupplierChange: (id: string) => void;
  onSelectPo: (id: string) => void;
  onBillDateChange: (value: string) => void;
  onDueDateChange: (value: string) => void;
  onReferenceChange: (value: string) => void;
  onOverbillingChange: (value: boolean) => void;
}

export function NewSupplierBillHeaderFields(props: NewSupplierBillHeaderFieldsProps) {
  const { t } = useTranslation(['purchases', 'common']);

  return (
    <div className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-950/10 bg-white p-5 md:grid-cols-5 dark:border-white/10 dark:bg-zinc-900/60">
      <Combobox
        label={t('common:fields.supplier')}
        value={props.supplierId}
        placeholder={t('newBill.searchSupplier')}
        options={props.suppliers.map((s) => ({ value: s.id, label: s.businessName, description: s.accountNumber }))}
        onChange={props.onSupplierChange}
      />
      <Select
        searchable
        label={t('newBill.linkedPo')}
        placeholder={t('newBill.searchPo')}
        value={props.sourcePoId}
        options={[{ value: '', label: t('newBill.directBill') }, ...props.openPos.map((po) => ({ value: po.id, label: `${po.poNumber} · ${formatDisplayCurrency(po.total, props.currencyPrefix)}` }))]}
        onChange={props.onSelectPo}
      />
      <Input type="date" label={t('newBill.billDate')} value={props.billDate} onChange={(e) => props.onBillDateChange(e.target.value)} required />
      <Input type="date" label={t('newBill.dueDate')} value={props.dueDate} onChange={(e) => props.onDueDateChange(e.target.value)} />
      <Input label={t('newBill.supplierInvoice')} placeholder={t('newBill.refPlaceholder')} value={props.reference} onChange={(e) => props.onReferenceChange(e.target.value)} />
      {props.sourcePoId && (
        <label className="flex cursor-pointer items-center gap-2 text-xs text-amber-700 md:col-span-5 dark:text-amber-300">
          <input type="checkbox" checked={props.allowOverbilling} onChange={(e) => props.onOverbillingChange(e.target.checked)} className="size-4 accent-emerald-600" />
          <span>{t('newBill.overbilling')}</span>
        </label>
      )}
    </div>
  );
}
