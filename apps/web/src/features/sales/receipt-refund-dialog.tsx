import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { requestJson } from '../../app/http-client';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export interface ReceiptRefundTarget {
  receiptId: string;
  voucherNo: string;
  customerName: string;
  defaultDate: string;
  suggestedAmount: number;
}

export function ReceiptRefundDialog({ target, onClose }: { target: ReceiptRefundTarget | null; onClose: () => void }) {
  const { t } = useTranslation(['sales', 'common']);
  const queryClient = useQueryClient();
  const banksQuery = useActiveBankAccounts();
  const [refundDate, setRefundDate] = useState('');
  const [amountMajor, setAmountMajor] = useState(target?.suggestedAmount ? String(target.suggestedAmount) : '');
  const [bankCode, setBankCode] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  if (!target) {
    return null;
  }

  const banks = banksQuery.data?.accounts ?? [];
  const activeBankCode = bankCode || banks[0]?.code || '';
  const activeDate = refundDate || banksQuery.data?.today || target.defaultDate;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (submitting || !target) {
      return;
    }

    if (!activeBankCode) {
      toast.error(t('refund.toast.selectAccount'));

      return;
    }

    const parsedAmount = Number(amountMajor);

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toast.error(t('refund.toast.positiveAmount'));

      return;
    }

    if (reason.trim().length < 3) {
      toast.error(t('refund.toast.reasonRequired'));

      return;
    }

    setSubmitting(true);

    try {
      const res = await requestJson<{ voucherNo: string }>(`/api/sales/receipts/${encodeURIComponent(target.receiptId)}/refund`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKeyRef.current },
        body: JSON.stringify({ refundDate: activeDate, amountMajor, bankAccountCode: activeBankCode, reason: reason.trim() }),
      });

      idemKeyRef.current = crypto.randomUUID();
      await invalidateLedgerQueries(queryClient);
      toast.success(t('refund.toast.posted', { voucherNo: res.voucherNo }));
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SheetDialog
      isOpen={Boolean(target)}
      onClose={onClose}
      title={t('refund.title', { voucherNo: target.voucherNo })}
      subtitle={t('refund.subtitle', { customer: target.customerName })}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {banksQuery.isError && (
          <div className="flex items-center justify-between rounded-lg border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            <span>{t('refund.loadAccountsFailed')}</span>
            <Button type="button" size="xs" variant="outline" onClick={() => void banksQuery.refetch()}>{t('common:actions.retry')}</Button>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input type="date" label={t('refund.refundDate')} value={activeDate} onChange={(e) => setRefundDate(e.target.value)} required />
          <Input label={t('refund.refundAmount')} value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} isMono required />
        </div>
        <Select
          label={t('inlineReceipt.payFromAccount')}
          value={activeBankCode}
          options={banks.map((b) => ({ value: b.code, label: `${b.code} · ${b.name}` }))}
          onChange={setBankCode}
        />
        <Input label={t('refund.reason')} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('refund.reasonPlaceholder')} required />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" size="sm" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="submit" size="sm" variant="primary" disabled={submitting || !activeBankCode || banksQuery.isPending}>
            {submitting ? t('refund.refunding') : t('refund.postRefund')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
