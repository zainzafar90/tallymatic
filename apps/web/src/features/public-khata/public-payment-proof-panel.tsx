import { useState } from 'react';
import { Send } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';

export interface PublicPaymentProofPanelProps {
  token: string;
}

export function PublicPaymentProofPanel({ token }: PublicPaymentProofPanelProps) {
  const [provider, setProvider] = useState('bank_transfer');
  const [referenceNo, setReferenceNo] = useState('');
  const [amountMajor, setAmountMajor] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setStatusMsg(null);

    try {
      const res = await fetch(`/api/public/khata/${encodeURIComponent(token)}/notify-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, referenceNo, amountMajor }),
      });

      if (!res.ok) {
        throw new Error(`Submission failed (${res.status})`);
      }

      setReferenceNo('');
      setAmountMajor('');
      setStatusMsg('Payment proof submitted to shop ledger for verification.');
    } catch (err) {
      setStatusMsg((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3 rounded-xl border border-zinc-950/10 bg-zinc-50 p-4 print:hidden dark:border-white/10 dark:bg-white/[3%]">
      <p className="text-xs font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
        Paid Online? Submit Transfer Reference
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Select
          value={provider}
          onChange={setProvider}
          options={[
            { value: 'bank_transfer', label: 'Bank / Raast' },
            { value: 'jazzcash', label: 'JazzCash' },
            { value: 'easypaisa', label: 'EasyPaisa' },
            { value: 'card', label: 'Card' },
          ]}
        />
        <Input value={referenceNo} onChange={(e) => setReferenceNo(e.target.value)} placeholder="TID / Ref #" required />
        <Input type="number" step="0.01" min="1" value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} placeholder="Amount" required />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="submit" size="xs" variant="dark" disabled={submitting}>
          <Send className="size-3" /> {submitting ? 'Sending...' : 'Notify Shop'}
        </Button>
        {statusMsg && <span className="text-xs text-emerald-600 dark:text-emerald-400">{statusMsg}</span>}
      </div>
    </form>
  );
}
