import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { requestJson } from '../../app/http-client';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { Button } from './button';
import { Input } from './input';
import { SheetDialog } from './sheet-dialog';
import { apiErrorMessage } from '../../app/api-error-message';

export interface VoidDocumentTarget {
  title: string;
  subtitle?: string;
  endpoint: string;
  voucherNo: string;
  defaultDate: string;
}

export interface VoidDocumentDialogProps {
  target: VoidDocumentTarget | null;
  onClose: () => void;
}

export function VoidDocumentDialog({ target, onClose }: VoidDocumentDialogProps) {
  const { t } = useTranslation(['ui', 'common']);
  const queryClient = useQueryClient();
  const [voidDate, setVoidDate] = useState(target?.defaultDate ?? '');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  if (!target) {
    return null;
  }

  const activeDate = voidDate || target.defaultDate;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (submitting || !target) {
      return;
    }

    if (reason.trim().length < 3) {
      toast.error(t('voidDocument.reasonTooShort'));

      return;
    }

    setSubmitting(true);

    try {
      const res = await requestJson<{ reversalVoucherNo?: string }>(target.endpoint, {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKeyRef.current },
        body: JSON.stringify({ voidDate: activeDate, reason: reason.trim() }),
      });

      idemKeyRef.current = crypto.randomUUID();
      await invalidateLedgerQueries(queryClient);
      toast.success(
        res.reversalVoucherNo
          ? t('voidDocument.successWithReversal', { voucherNo: target.voucherNo, reversalNo: res.reversalVoucherNo })
          : t('voidDocument.success', { voucherNo: target.voucherNo })
      );
      setReason('');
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
      title={target.title}
      subtitle={target.subtitle ?? t('voidDocument.subtitle', { voucherNo: target.voucherNo })}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <Input type="date" label={t('voidDocument.dateLabel')} value={activeDate} onChange={(e) => setVoidDate(e.target.value)} required />
        <Input label={t('voidDocument.reasonLabel')} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('voidDocument.reasonPlaceholder')} required />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" size="sm" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="submit" size="sm" variant="danger" disabled={submitting}>
            {submitting ? t('voidDocument.voiding') : t('voidDocument.confirm', { voucherNo: target.voucherNo })}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
