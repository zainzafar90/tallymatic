import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { requestJson } from '../../app/http-client';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { Button } from './button';
import { Input } from './input';
import { SheetDialog } from './sheet-dialog';

export interface VoidDocumentTarget {
  title: string;
  endpoint: string;
  voucherNo: string;
  defaultDate: string;
}

export interface VoidDocumentDialogProps {
  target: VoidDocumentTarget | null;
  onClose: () => void;
}

export function VoidDocumentDialog({ target, onClose }: VoidDocumentDialogProps) {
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
      toast.error('Please enter a brief audit reason (min 3 characters)');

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
          ? `Voided ${target.voucherNo} (Reversal ${res.reversalVoucherNo})`
          : `Voided ${target.voucherNo}`
      );
      setReason('');
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SheetDialog
      isOpen={Boolean(target)}
      onClose={onClose}
      title={target.title}
      subtitle={`Posts an immutable reversing General Ledger entry for ${target.voucherNo} and restores sub-ledger balances.`}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <Input type="date" label="Void / Reversal Date" value={activeDate} onChange={(e) => setVoidDate(e.target.value)} required />
        <Input label="Audit Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong party or duplicate entry" required />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" size="sm" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" size="sm" variant="danger" disabled={submitting}>
            {submitting ? 'Voiding...' : `Confirm Void ${target.voucherNo}`}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
