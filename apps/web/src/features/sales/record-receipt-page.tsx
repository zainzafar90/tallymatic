import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import { Button } from '../../components/ui/button';
import type { ComboboxOption } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { Select } from '../../components/ui/select';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import { useKhataOverview } from '../khata/khata.queries';
import type { TrancheMode } from '../khata/khata.types';
import type { SearchPartyHit } from '../masters/masters-search.api';
import { ReceiptAllocationsTable } from './receipt-allocations-table';
import { useRecordReceiptMutation } from './sales-register.queries';

export interface RecordReceiptPageProps {
  onNavigate: NavigateFn;
  initialCustomerId?: string;
  initialInvoiceId?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mapCustomerOption = (c: SearchPartyHit): ComboboxOption => ({
  value: c.id, label: c.businessName, description: c.accountNumber, keywords: `${c.accountNumber} ${c.phone}`,
});

export function RecordReceiptPage({ onNavigate, initialCustomerId, initialInvoiceId }: RecordReceiptPageProps) {
  const { t } = useLocale();
  const [customerId, setCustomerId] = useState(initialCustomerId ?? '');
  const safeCustomerId = UUID_RE.test(customerId) ? customerId : undefined;
  const khataQuery = useKhataOverview(true, { limit: 1, slim: true, customerId: safeCustomerId });
  const banksQuery = useActiveBankAccounts();
  const receiptMut = useRecordReceiptMutation();
  const [allocations, setAllocations] = useState<Record<string, string>>({});
  const [paymentDate, setPaymentDate] = useState('');
  const [amountMajor, setAmountMajor] = useState('');
  const [whtMajor, setWhtMajor] = useState('0');
  const [paymentMode, setPaymentMode] = useState('cash');
  const [bankAccountCode, setBankAccountCode] = useState('');
  const [allocationMode, setAllocationMode] = useState<TrancheMode>('pro_rata');
  const [reference, setReference] = useState('');
  const prefilledInvRef = useRef(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  const data = khataQuery.data;
  const activeCustId = customerId || data?.customers[0]?.id || '';
  const activeCustomer = data?.customers.find((c) => c.id === activeCustId);
  const openInvoices = (activeCustomer?.invoices ?? []).filter((i) => i.balanceDue > 0);

  useEffect(() => {
    if (!initialInvoiceId || prefilledInvRef.current || openInvoices.length === 0) {
      return;
    }

    const match = openInvoices.find((i) => i.id === initialInvoiceId);

    if (match) {
      prefilledInvRef.current = true;
      setAllocations({ [match.id]: String(match.balanceDue) });
      setAmountMajor(String(match.balanceDue));
    }
  }, [initialInvoiceId, openInvoices]);

  if (khataQuery.isError || banksQuery.isError) {
    const retry = () => {
      void khataQuery.refetch();
      void banksQuery.refetch();
    };

    return <QueryErrorState title="Failed to load customer receipt accounts" error={khataQuery.error ?? banksQuery.error} onRetry={retry} />;
  }

  if (khataQuery.isPending || !data || banksQuery.isPending || !banksQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">Loading customer receivables...</div>;
  }

  const activeDate = paymentDate || data.today;
  const bankAccounts = banksQuery.data.accounts;
  const activeBankCode = bankAccountCode || bankAccounts[0]?.code || '';
  const cashNum = Math.max(0, Number(amountMajor) || 0);
  const whtNum = Math.max(0, Number(whtMajor) || 0);
  const totalReceipt = cashNum + whtNum;

  function handleAutoAllocate() {
    if (openInvoices.length === 0) {
      toast.info('No open invoices to allocate');

      return;
    }

    let pool = totalReceipt > 0 ? totalReceipt : (activeCustomer?.openReceivable ?? 0);

    if (totalReceipt <= 0) {
      setAmountMajor(String(pool));
    }

    const next: Record<string, string> = {};

    for (const inv of openInvoices) {
      if (pool <= 0) {
        break;
      }

      const apply = Math.min(pool, inv.balanceDue);

      next[inv.id] = String(Math.round(apply * 100) / 100);
      pool = Math.round((pool - apply) * 100) / 100;
    }

    setAllocations(next);
    toast.success(`Allocated ${formatCurrency(Object.values(next).reduce((s, v) => s + Number(v), 0), t.currencyPrefix)}`);
  }

  function handleChangeAllocation(invId: string, val: string) {
    const next = { ...allocations, [invId]: val };

    setAllocations(next);
    const sum = openInvoices.reduce((acc, inv) => acc + Math.max(0, Number(next[inv.id]) || 0), 0);

    if (sum > totalReceipt && sum > 0) {
      setAmountMajor(String(Math.max(0, Math.round((sum - whtNum) * 100) / 100)));
    }
  }

  function handlePayFull(invId: string, balanceDue: number) {
    handleChangeAllocation(invId, String(balanceDue));
  }

  function handleSelectCustomer(id: string) {
    setCustomerId(id);
    setAllocations({});
    setAmountMajor('');
    setWhtMajor('0');
    idemKeyRef.current = crypto.randomUUID();
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (receiptMut.isPending) {
      return;
    }

    if (!activeCustId || cashNum <= 0) {
      toast.error('Enter a valid positive amount received');

      return;
    }

    const explicitList = openInvoices
      .map((inv) => ({ invoiceId: inv.id, amountMajor: (allocations[inv.id] ?? '').trim() }))
      .filter((item) => Number(item.amountMajor) > 0);

    try {
      const res = await receiptMut.mutateAsync({
        customerId: activeCustId, invoiceAllocations: explicitList.length > 0 ? explicitList : undefined,
        holdAsAdvance: explicitList.length === 0 ? true : undefined, paymentDate: activeDate,
        amountMajor, whtMajor: whtNum > 0 ? whtMajor : undefined, paymentMode,
        bankAccountCode: activeBankCode, allocationMode,
        reference: reference.trim() || undefined, idempotencyKey: idemKeyRef.current,
      });

      idemKeyRef.current = crypto.randomUUID();
      toast.success(`Posted Customer Receipt ${res.voucherNo}`);
      onNavigate('sales-receipts');
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      <SectionHeader
        title="Record Customer Receipt"
        subtitle="Collect cash, bank transfer, or withholding tax and apply across one or multiple open invoices."
        actions={
          <div className="flex items-center gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => onNavigate('sales-invoices')}>
              <ArrowLeft className="size-3.5 rtl:rotate-180" /> Invoices
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={handleAutoAllocate}>
              <Sparkles className="size-3.5" /> Auto Allocate
            </Button>
            <Button type="submit" size="xs" variant="primary" disabled={receiptMut.isPending || !activeBankCode}>
              {receiptMut.isPending ? 'Posting...' : 'Post Receipt'}
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-950/10 bg-white p-5 md:grid-cols-3 dark:border-white/10 dark:bg-zinc-900/60">
        <AsyncEntityCombobox<SearchPartyHit>
          label="Customer" entityType="customers" value={activeCustId}
          fallbackOption={activeCustomer ? { value: activeCustomer.id, label: activeCustomer.businessName, description: activeCustomer.accountNumber } : undefined}
          placeholder="Type to search customer..." mapOption={mapCustomerOption} onSelect={handleSelectCustomer}
        />
        <Input type="date" label="Receipt Date" value={activeDate} onChange={(e) => setPaymentDate(e.target.value)} required />
        <Select label="Deposit To Account" value={activeBankCode} options={bankAccounts.map((b) => ({ value: b.code, label: `${b.code} · ${b.name}` }))} onChange={setBankAccountCode} />
        <Input label="Amount Received (Cash / Bank)" value={amountMajor} onChange={(e) => setAmountMajor(e.target.value)} placeholder="0.00" isMono required />
        <Input label="Tax Withheld by Customer" value={whtMajor} onChange={(e) => setWhtMajor(e.target.value)} isMono />
        <Select label="Payment Method" value={paymentMode} options={[{ value: 'cash', label: 'Cash' }, { value: 'bank_transfer', label: 'Bank Transfer / IBFT' }, { value: 'cheque', label: 'Cheque' }]} onChange={setPaymentMode} />
        <Select label="Division Split Method" value={allocationMode} options={[{ value: 'pro_rata', label: 'Split Proportionally (By Balance Owed)' }, { value: 'priority_waterfall', label: 'By Division Priority Order' }]} onChange={(m) => setAllocationMode(m as TrancheMode)} />
        <div className="md:col-span-2">
          <Input label="Reference / Slip #" value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Optional cheque or bank deposit slip number..." />
        </div>
      </div>

      <ReceiptAllocationsTable
        customer={activeCustomer} openInvoices={openInvoices} allocations={allocations}
        totalReceipt={totalReceipt} cashAmount={cashNum} whtAmount={whtNum} currencyPrefix={t.currencyPrefix}
        onChangeAllocation={handleChangeAllocation} onPayFullInvoice={handlePayFull}
      />
    </form>
  );
}
