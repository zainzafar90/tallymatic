import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatDisplayCurrency, isolateLtr } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { useActiveBankAccounts } from '../accounting/accounts.queries';
import { useKhataOverview } from '../khata/khata.queries';
import type { TrancheMode } from '../khata/khata.types';
import { ReceiptAllocationsTable } from './receipt-allocations-table';
import { ReceiptFormCard } from './receipt-form-card';
import { useRecordReceiptMutation } from './sales-register.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export interface RecordReceiptPageProps {
  onNavigate: NavigateFn;
  initialCustomerId?: string;
  initialInvoiceId?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function RecordReceiptPage({ onNavigate, initialCustomerId, initialInvoiceId }: RecordReceiptPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['sales', 'common']);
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

    return <QueryErrorState title={t('record.loadFailed')} error={khataQuery.error ?? banksQuery.error} onRetry={retry} />;
  }

  if (khataQuery.isPending || !data || banksQuery.isPending || !banksQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">{t('record.loading')}</div>;
  }

  const activeDate = paymentDate || data.today;
  const bankAccounts = banksQuery.data.accounts;
  const activeBankCode = bankAccountCode || bankAccounts[0]?.code || '';
  const cashNum = Math.max(0, Number(amountMajor) || 0);
  const whtNum = Math.max(0, Number(whtMajor) || 0);
  const totalReceipt = cashNum + whtNum;

  function handleAutoAllocate() {
    if (openInvoices.length === 0) {
      toast.info(t('record.toast.noOpenInvoices'));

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
    toast.success(t('record.toast.allocated', { amount: isolateLtr(formatDisplayCurrency(Object.values(next).reduce((s, v) => s + Number(v), 0), currencyPrefix)) }));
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
      toast.error(t('record.toast.invalidAmount'));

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
      toast.success(t('record.toast.posted', { voucherNo: res.voucherNo }));
      onNavigate('sales-receipts');
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      <SectionHeader
        title={t('record.title')}
        subtitle={t('record.subtitle')}
        actions={
          <div className="flex items-center gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => onNavigate('sales-invoices')}>
              <ArrowLeft className="size-3.5 rtl:rotate-180" /> {t('newInvoice.backToInvoices')}
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={handleAutoAllocate}>
              <Sparkles className="size-3.5" /> {t('record.autoAllocate')}
            </Button>
            <Button type="submit" size="xs" variant="primary" disabled={receiptMut.isPending || !activeBankCode}>
              {receiptMut.isPending ? t('common:states.posting') : t('record.postReceipt')}
            </Button>
          </div>
        }
      />

      <ReceiptFormCard
        activeCustId={activeCustId} activeDate={activeDate} activeBankCode={activeBankCode} bankAccounts={bankAccounts}
        customerFallback={activeCustomer ? { value: activeCustomer.id, label: activeCustomer.businessName, description: activeCustomer.accountNumber } : undefined}
        amountMajor={amountMajor} whtMajor={whtMajor} paymentMode={paymentMode} allocationMode={allocationMode} reference={reference}
        onSelectCustomer={handleSelectCustomer} onChangeDate={setPaymentDate} onChangeBank={setBankAccountCode}
        onChangeAmount={setAmountMajor} onChangeWht={setWhtMajor} onChangeMode={setPaymentMode}
        onChangeAllocationMode={setAllocationMode} onChangeReference={setReference}
      />

      <ReceiptAllocationsTable
        customer={activeCustomer} openInvoices={openInvoices} allocations={allocations}
        totalReceipt={totalReceipt} cashAmount={cashNum} whtAmount={whtNum} currencyPrefix={currencyPrefix}
        onChangeAllocation={handleChangeAllocation} onPayFullInvoice={handlePayFull}
      />
    </form>
  );
}
