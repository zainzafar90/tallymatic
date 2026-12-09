import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatDisplayCurrency } from '../../app/format-currency';
import { requestJson } from '../../app/http-client';
import { useLocale } from '../../app/locale-context';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { Combobox } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { PurchasesOverviewDto } from './purchases.types';
import { apiErrorMessage } from '../../app/api-error-message';

export interface SupplierCreditDrawerProps {
  isOpen: boolean;
  data: PurchasesOverviewDto;
  onClose: () => void;
}

export function SupplierCreditDrawer({ isOpen, data, onClose }: SupplierCreditDrawerProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['purchases', 'common']);
  const qc = useQueryClient();
  const [supplierId, setSupplierId] = useState('');
  const [billId, setBillId] = useState('');
  const [productId, setProductId] = useState('');
  const [creditDate, setCreditDate] = useState(data.today);
  const [qty, setQty] = useState('1');
  const [taxRatePct, setTaxRatePct] = useState('0');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  const supplierBills = data.bills.filter((b) => b.supplierId === supplierId && b.docType === 'VI' && b.status !== 'voided');

  async function handlePost() {
    if (submitting) {
      return;
    }

    if (!supplierId || !productId || !reason.trim() || !(Number(qty) > 0)) {
      toast.error(t('credit.validation'));

      return;
    }

    setSubmitting(true);

    try {
      const res = await requestJson<{ credit: { voucherNo: string } }>('/api/purchases/credits', {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKeyRef.current },
        body: JSON.stringify({
          supplierId,
          billId: billId || undefined,
          creditDate,
          productId,
          qty: Number(qty),
          taxRatePct: Number(taxRatePct) || 0,
          reason: reason.trim(),
        }),
      });

      idemKeyRef.current = crypto.randomUUID();
      await invalidateLedgerQueries(qc);
      toast.success(t('credit.posted', { number: res.credit.voucherNo }));
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const { formProps, postButtonProps } = usePostingForm(() => void handlePost());

  return (
    <SheetDialog isOpen={isOpen} onClose={onClose} size="md" title={t('credit.title')} subtitle={t('credit.subtitle')}>
      <form {...formProps} className="space-y-4">
        <Combobox
          label={t('common:fields.supplier')}
          value={supplierId}
          options={data.suppliers.map((s) => ({ value: s.id, label: s.businessName, description: s.accountNumber }))}
          onChange={(id) => {
            setSupplierId(id);
            setBillId('');
          }}
        />
        <Select
          searchable
          label={t('credit.linkBill')}
          placeholder={t('credit.searchBill')}
          value={billId}
          onChange={setBillId}
          options={[
            { value: '', label: t('credit.generalReturn') },
            ...supplierBills.map((b) => ({ value: b.id, label: t('credit.billOption', { number: b.billNumber, balance: formatDisplayCurrency(b.balanceDue, currencyPrefix) }) })),
          ]}
        />
        <Combobox
          label={t('credit.productReturned')}
          value={productId}
          options={data.products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
          onChange={setProductId}
        />
        <div className="grid grid-cols-3 gap-3">
          <Input type="date" label={t('credit.returnDate')} value={creditDate} onChange={(e) => setCreditDate(e.target.value)} required />
          <Input type="number" min="1" step="1" inputMode="numeric" label={t('credit.qtyReturned')} value={qty} onChange={(e) => setQty(e.target.value)} isMono required />
          <Input type="number" min="0" max="100" step="any" label={t('credit.taxPct')} value={taxRatePct} onChange={(e) => setTaxRatePct(e.target.value)} isMono />
        </div>
        <Input label={t('credit.reason')} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('credit.reasonPlaceholder')} required />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" size="sm" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button {...postButtonProps} size="sm" variant="primary" disabled={submitting}>
            {submitting ? t('common:states.posting') : t('actions.postPurchaseReturn')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
