import { useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { AppSection } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SectionHeader } from '../../components/ui/section-header';
import { Select } from '../../components/ui/select';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import { useKhataOverview } from '../khata/khata.queries';
import type { TrancheMode } from '../khata/khata.types';
import { useRecordReceiptMutation } from './sales-register.queries';

export interface RecordReceiptPageProps {
  onNavigate: (section: AppSection) => void;
}

export function RecordReceiptPage({ onNavigate }: RecordReceiptPageProps) {
  const { t } = useLocale();
  const khataQuery = useKhataOverview(true);
  const banksQuery = useActiveBankAccounts();
  const receiptMut = useRecordReceiptMutation();

  const [customerId, setCustomerId] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [paymentDate, setPaymentDate] = useState('');
  const [amountMajor, setAmountMajor] = useState('');
  const [whtMajor, setWhtMajor] = useState('0');
  const [paymentMode, setPaymentMode] = useState('cash');
  const [bankAccountCode, setBankAccountCode] = useState('');
  const [allocationMode, setAllocationMode] = useState<TrancheMode>('pro_rata');
  const [notes, setNotes] = useState('');
  const idemKeyRef = useRef(crypto.randomUUID());

  if (khataQuery.isError || banksQuery.isError) {
    const err = (khataQuery.error ?? banksQuery.error) as Error | null;

    return (
      <div className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
        <span>Failed to load customer receipt accounts: {err?.message ?? 'Unknown error'}</span>
        <Button size="xs" variant="outline" onClick={() => {
 void khataQuery.refetch(); void banksQuery.refetch(); 
}}>Retry</Button>
      </div>
    );
  }

  if (khataQuery.isPending || !khataQuery.data || banksQuery.isPending || !banksQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">Loading customer receivables...</div>;
  }

  const data = khataQuery.data;
  const activeDate = paymentDate || data.today;
  const activeCustId = customerId || data.customers[0]?.id || '';
  const activeCustomer = data.customers.find((c) => c.id === activeCustId);
  const openInvoices = (activeCustomer?.invoices ?? []).filter((i) => i.balanceDue > 0);
  const totalOpen = activeCustomer?.openReceivable ?? 0;
  const bankAccounts = banksQuery.data.accounts;
  const activeBankCode = bankAccountCode || bankAccounts[0]?.code || '230901';

  function handleAutoAllocate() {
    const selected = openInvoices.find((i) => i.id === invoiceId);
    const target = selected ? selected.balanceDue : totalOpen;

    if (target <= 0) {
      toast.info('No open balance to auto-allocate');

      return;
    }

    setAmountMajor(String(target));
    toast.success(`Allocated ${formatCurrency(target, t.currencyPrefix)}`);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (receiptMut.isPending) {
      return;
    }

    if (!activeCustId || !Number(amountMajor)) {
      toast.error('Enter a valid receipt amount');

      return;
    }

    try {
      const res = await receiptMut.mutateAsync({
        customerId: activeCustId, invoiceId: invoiceId || undefined, paymentDate: activeDate,
        amountMajor, whtMajor: Number(whtMajor) > 0 ? whtMajor : undefined,
        paymentMode, bankAccountCode: activeBankCode, allocationMode,
        notes: notes.trim() || undefined, idempotencyKey: idemKeyRef.current,
      });

      idemKeyRef.current = crypto.randomUUID();
      toast.success(`Posted Customer Receipt ${res.voucherNo}`);
      setAmountMajor('');
      onNavigate('sales-invoices');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      <SectionHeader
        title="Record Customer Receipt"
        subtitle="Apply cash, bank transfer, or withholding tax against open invoices with Multi-Division tranche splitting."
        actions={
          <div className="flex items-center gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => onNavigate('sales-invoices')}>
              <ArrowLeft className="size-3.5" /> Invoices
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={handleAutoAllocate}>
              <Sparkles className="size-3.5" /> Auto Allocate
            </Button>
            <Button type="submit" size="xs" variant="primary" disabled={receiptMut.isPending}>
              {receiptMut.isPending ? 'Posting...' : 'Post Receipt'}
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-950/10 bg-white p-5 md:grid-cols-3 dark:border-white/10 dark:bg-zinc-900/60">
        <Select
          label="Customer"
          value={activeCustId}
          options={data.customers.map((c) => ({ value: c.id, label: c.businessName, description: `Open: ${formatCurrency(c.openReceivable, t.currencyPrefix)}` }))}
          onChange={(id) => {
 setCustomerId(id); setInvoiceId(''); setAmountMajor(''); setWhtMajor('0'); idemKeyRef.current = crypto.randomUUID(); 
}}
        />
        <Input type="date" label="Receipt Date" value={activeDate} onChange={(e) => setPaymentDate(e.target.value)} required />
        <Select
          label="Apply To Invoice (Optional)"
          value={invoiceId}
          options={[
            { value: '', label: openInvoices.length > 0 ? `Oldest First / Lump Sum (${openInvoices.length} open)` : 'On-Account Advance (0 open invoices)' },
            ...openInvoices.map((i) => ({ value: i.id, label: `${i.invoiceNumber} — Due ${formatCurrency(i.balanceDue, t.currencyPrefix)}` })),
          ]}
          onChange={setInvoiceId}
        />
        <Input label="Cash / Bank Received" value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} placeholder="0.00" isMono required />
        <Input label="WHT Deducted by Customer" value={whtMajor} onChange={(e) => setWhtMajor(e.target.value)} isMono />
        <Select label="Payment Mode" value={paymentMode} options={[{ value: 'cash', label: 'Cash' }, { value: 'bank_transfer', label: 'Bank Transfer / IBFT' }, { value: 'cheque', label: 'Cheque' }]} onChange={setPaymentMode} />
        <Select label="Deposit Account" value={activeBankCode} options={bankAccounts.map((b) => ({ value: b.code, label: `${b.code} · ${b.name}` }))} onChange={setBankAccountCode} />
        <Select label="Division Split Mode" value={allocationMode} options={[{ value: 'pro_rata', label: 'Pro-Rata Across Divisions' }, { value: 'priority_waterfall', label: 'Priority Waterfall' }]} onChange={(m) => setAllocationMode(m as TrancheMode)} />
        <Input label="Reference / Slip #" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional memo..." />
      </div>

      <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Open Invoices &amp; Division Balances</h3>
            {activeCustomer && activeCustomer.openByUnit.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1.5">
                {activeCustomer.openByUnit.map((u) => (
                  <Badge key={u.unitId} color="zinc" className="font-mono-num text-[11px]">
                    {u.unitName}: {formatCurrency(u.remaining, t.currencyPrefix)}
                  </Badge>
                ))}
              </div>
            )}
          </div>
          <Badge color="emerald">Total Open: {formatCurrency(totalOpen, t.currencyPrefix)}</Badge>
        </div>
        {openInvoices.length === 0 ? (
          <p className="py-4 text-center text-xs text-zinc-500 dark:text-zinc-400">No open invoices — posting this receipt will credit the customer&apos;s ledger (230201) as an on-account advance.</p>
        ) : (
          <div className="divide-y divide-zinc-950/5 text-xs dark:divide-white/5">
            {openInvoices.map((inv) => (
              <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div>
                  <span className="font-mono-num font-semibold text-zinc-950 dark:text-white">{inv.invoiceNumber}</span>
                  <span className="ms-2 text-zinc-500 dark:text-zinc-400">Due {inv.dueDate}</span>
                </div>
                <div className="flex items-center gap-3">
                  <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400">{formatCurrency(inv.balanceDue, t.currencyPrefix)}</span>
                  <Button type="button" size="xs" variant="outline" onClick={() => {
 setInvoiceId(inv.id); setAmountMajor(String(inv.balanceDue)); 
}}>
                    Select Full
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </form>
  );
}
