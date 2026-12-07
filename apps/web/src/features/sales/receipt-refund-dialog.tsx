import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { requestJson } from '../../app/http-client';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useActiveBankAccounts } from '../accounting/accounts.queries';

export interface ReceiptRefundTarget {
  receiptId: string;
  voucherNo: string;
  customerName: string;
  defaultDate: string;
  suggestedAmount: number;
}

export function ReceiptRefundDialog({ target, onClose }: { target: ReceiptRefundTarget | null; onClose: () => void }) {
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
      toast.error('Select a bank or cash payout account first.');

      return;
    }

    const parsedAmount = Number(amountMajor);

    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      toast.error('Enter a positive refund amount.');

      return;
    }

    if (reason.trim().length < 3) {
      toast.error('Please enter a refund reason (at least 3 characters).');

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
      toast.success(`Posted Customer Receipt Refund ${res.voucherNo}`);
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
      title={`Refund Receipt (RSR) — ${target.voucherNo}`}
      subtitle={`Returns excess credit on ${target.customerName}'s ledger (230201) via cash or bank payout.`}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {banksQuery.isError && (
          <div className="flex items-center justify-between rounded-lg border border-rose-500/20 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
            <span>Could not load active bank/cash accounts.</span>
            <Button type="button" size="xs" variant="outline" onClick={() => void banksQuery.refetch()}>Retry</Button>
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input type="date" label="Refund Date" value={activeDate} onChange={(e) => setRefundDate(e.target.value)} required />
          <Input label="Refund Amount (PKR)" value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} isMono required />
        </div>
        <Select
          label="Pay From Account"
          value={activeBankCode}
          options={banks.map((b) => ({ value: b.code, label: `${b.code} · ${b.name}` }))}
          onChange={setBankCode}
        />
        <Input label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Returned excess customer advance" required />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" size="sm" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" size="sm" variant="primary" disabled={submitting || !activeBankCode || banksQuery.isPending}>
            {submitting ? 'Refunding...' : 'Post RSR Refund'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
