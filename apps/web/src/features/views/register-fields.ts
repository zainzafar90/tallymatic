import { useTranslation } from 'react-i18next';
import { TRADE_SORTS } from '@tezaccount/shared';
import { SECTION_LABELS } from '../../app/section-labels';
import { hasAnySessionPermission, type SessionResponse } from '../auth/auth.api';
import { REGISTERS, type Register } from './view-preferences';

export interface RegisterField {
  key: string;
  label: string;
  align?: 'end';
  sortable?: boolean;
  required?: boolean;
}

export function sectionOf(surface: Register) {
  return surface === 'supplier-bills' ? 'purchases' : surface;
}

export function allowedRegisters(session: SessionResponse | null | undefined) {
  return REGISTERS.filter(surface =>
    hasAnySessionPermission(session, SECTION_LABELS[sectionOf(surface)].viewResources ?? [])
  );
}

export function useRegisterFields() {
  const { t } = useTranslation(['nav', 'common', 'sales', 'purchases']);

  return (surface: Register, hideCost: boolean): RegisterField[] => {
    const supplier = { key: 'supplier', label: t('common:fields.supplier') };
    const customer = { key: 'customer', label: t('common:fields.customer') };
    const date = { key: 'date', label: t('common:fields.date') };
    const status = { key: 'status', label: t('common:fields.status') };
    const total = { key: 'total', label: t('common:fields.total'), align: 'end' } as const;

    switch (surface) {
      case 'sales-invoices':
      case 'sales-returns':
        return [
          { key: 'date', label: t('sales:invoices.columns.dateNumber') }, customer, total,
          { key: 'balanceDue', label: t('sales:invoices.columns.balanceDue'), align: 'end' }, status,
        ];
      case 'sales-receipts':
        return [
          { key: 'date', label: t('sales:receipts.columns.dateReceipt') }, customer,
          { key: 'paymentMode', label: t('sales:receipts.columns.accountMethod') },
          { key: 'invoices', label: t('sales:receipts.columns.invoicesSettled'), sortable: false },
          { key: 'cashAmount', label: t('sales:receipts.columns.received'), align: 'end' },
          { key: 'whtAmount', label: t('sales:receipts.columns.taxWithheld'), align: 'end' },
          { key: 'totalSettled', label: t('sales:receipts.columns.totalSettled'), align: 'end' },
        ];
      case 'supplier-bills':
        return [
          { key: 'number', label: t('purchases:bills.columns.number') }, supplier, date,
          ...hideCost ? [] : [total, { key: 'balanceDue', label: t('purchases:bills.columns.balanceDue'), align: 'end' as const }],
          status,
        ];
      case 'purchase-payments':
        return [
          { key: 'voucherNo', label: t('purchases:payments.columns.voucher') }, supplier, date,
          ...hideCost ? [] : [
            { key: 'cashAmount', label: t('purchases:payments.columns.cashBank'), align: 'end' as const },
            { key: 'wht', label: t('purchases:payments.columns.wht'), align: 'end' as const },
            { key: 'totalSettled', label: t('purchases:payments.columns.totalSettled'), align: 'end' as const },
          ],
        ];
      case 'sales-all':
      case 'purchases-all':
        return TRADE_SORTS.filter(key => key !== 'reference' && key !== 'account')
          .filter(key => surface === 'sales-all' || !hideCost || (key !== 'total' && key !== 'remaining'))
          .map(key => ({
            key, label: t(`trade.${key}`), required: key === 'number',
            align: key === 'total' || key === 'remaining' ? 'end' : undefined,
          }));
    }
  };
}
