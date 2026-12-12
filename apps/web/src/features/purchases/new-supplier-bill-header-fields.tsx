import { ChevronDown, ChevronRight } from 'lucide-react';
import { CURRENCIES_148 } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { formatPurchaseAmount } from './supplier-bill-rows';
import { Combobox } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { PurchaseOrderDto, PurchasesOverviewDto } from './purchases.types';

const BILL_CURRENCY_OPTIONS = CURRENCIES_148.map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` }));

export interface NewSupplierBillHeaderFieldsProps {
  suppliers: PurchasesOverviewDto['suppliers'];
  openPos: PurchaseOrderDto[];
  currencyPrefix: string;
  fxEnabled?: boolean;
  currencyCode?: string;
  exchangeRate?: string;
  shipmentRef?: string;
  supplierId: string;
  sourcePoId: string;
  billDate: string;
  dueDate: string;
  reference: string;
  notes: string;
  allowOverbilling: boolean;
  moreOpen: boolean;
  onToggleMore: () => void;
  onCreateSupplier: (query: string) => void;
  onSupplierChange: (id: string) => void;
  onSelectPo: (id: string) => void;
  onBillDateChange: (value: string) => void;
  onDueDateChange: (value: string) => void;
  onReferenceChange: (value: string) => void;
  onNotesChange: (value: string) => void;
  onOverbillingChange: (value: boolean) => void;
  onCurrencyChange?: (code: string) => void;
  onExchangeRateChange?: (value: string) => void;
  onShipmentRefChange?: (value: string) => void;
}

export function NewSupplierBillHeaderFields(props: NewSupplierBillHeaderFieldsProps) {
  const { t } = useTranslation(['purchases', 'common']);

  return (
    <div className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-950/10 bg-white p-5 md:grid-cols-3 dark:border-white/10 dark:bg-zinc-900/60">
      <Combobox
        label={t('common:fields.supplier')}
        value={props.supplierId}
        placeholder={t('newBill.searchSupplier')}
        options={props.suppliers.map((s) => ({ value: s.id, label: s.businessName, description: s.accountNumber, keywords: `${s.accountNumber} ${s.phone ?? ''}` }))}
        createLabel={t('newBill.addSupplier')}
        onCreate={props.onCreateSupplier}
        onChange={props.onSupplierChange}
      />
      <Input type="date" label={t('newBill.billDate')} value={props.billDate} onChange={(e) => props.onBillDateChange(e.target.value)} required />
      <Input label={t('newBill.notes')} placeholder={t('newBill.notesPlaceholder')} value={props.notes} onChange={(e) => props.onNotesChange(e.target.value)} />
      {props.fxEnabled && props.onCurrencyChange && props.onExchangeRateChange && props.onShipmentRefChange && (
        <>
          <Select searchable label="Bill Currency" value={props.currencyCode ?? 'PKR'} options={BILL_CURRENCY_OPTIONS} onChange={props.onCurrencyChange} />
          <Input
            label={props.currencyCode && props.currencyCode !== 'PKR' ? `Exchange Rate (1 ${props.currencyCode} = PKR)` : 'Exchange Rate'}
            placeholder={props.currencyCode && props.currencyCode !== 'PKR' ? 'e.g. 280.00 (optional if saved)' : '1.000000'}
            value={props.currencyCode && props.currencyCode !== 'PKR' ? (props.exchangeRate ?? '') : '1'}
            disabled={!props.currencyCode || props.currencyCode === 'PKR'}
            onChange={(e) => props.onExchangeRateChange?.(e.target.value)}
            isMono
          />
          <Input
            label="Shipment / Container Ref"
            placeholder="e.g. SHP-2026-01"
            value={props.shipmentRef ?? ''}
            onChange={(e) => props.onShipmentRefChange?.(e.target.value)}
            isMono
          />
        </>
      )}
      <div className="md:col-span-3">
        <button
          type="button"
          onClick={props.onToggleMore}
          aria-expanded={props.moreOpen}
          className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-white"
        >
          {props.moreOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4 rtl:rotate-180" />}
          {t('newBill.moreOptions')}
        </button>
      </div>
      {props.moreOpen && (
        <>
          <Select
            searchable
            label={t('newBill.linkedPo')}
            placeholder={t('newBill.searchPo')}
            value={props.sourcePoId}
            options={[{ value: '', label: t('newBill.directBill') }, ...props.openPos.map((po) => ({ value: po.id, label: `${po.poNumber} · ${formatPurchaseAmount(po.total, po.currencyCode, props.currencyPrefix)}` }))]}
            onChange={props.onSelectPo}
          />
          <Input type="date" label={t('newBill.dueDate')} value={props.dueDate} onChange={(e) => props.onDueDateChange(e.target.value)} />
          <Input label={t('newBill.supplierInvoice')} placeholder={t('newBill.refPlaceholder')} value={props.reference} onChange={(e) => props.onReferenceChange(e.target.value)} />
          {props.sourcePoId && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-amber-700 md:col-span-3 dark:text-amber-300">
              <input type="checkbox" checked={props.allowOverbilling} onChange={(e) => props.onOverbillingChange(e.target.checked)} className="size-4 accent-emerald-600" />
              <span>{t('newBill.overbilling')}</span>
            </label>
          )}
        </>
      )}
    </div>
  );
}
