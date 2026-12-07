import { useRef, useState, type FormEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { todayPktIsoDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Combobox } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { Money } from '../../components/ui/money';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { Select } from '../../components/ui/select';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { InlineReceiptPanel } from './inline-receipt-panel';
import { InvoicePrintModal, type PrintTemplateKind } from './invoice-print-modal';
import { NewInvoiceLinesCard, type InvoiceDraftLine } from './new-invoice-lines-card';
import { useCreateFullInvoiceMutation, useSalesRegister } from './sales-register.queries';

export interface NewSalesInvoicePageProps {
  onNavigate: NavigateFn;
  initialCustomerId?: string;
}

export function NewSalesInvoicePage({ onNavigate, initialCustomerId }: NewSalesInvoicePageProps) {
  const { t } = useLocale();
  const regQuery = useSalesRegister();
  const smartQuery = useSmartSettings();
  const createMut = useCreateFullInvoiceMutation();

  const [customerId, setCustomerId] = useState(initialCustomerId ?? '');
  const [invoiceDate, setInvoiceDate] = useState(() => todayPktIsoDate());
  const [reference, setReference] = useState('');
  const [salespersonId, setSalespersonId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<InvoiceDraftLine[]>([
    { key: 'l-1', productId: '', lotId: '', businessUnitId: '', qty: '1', unitPrice: '', discountPct: '', taxRatePct: '0' },
  ]);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptAmount, setReceiptAmount] = useState('');
  const [receiptBank, setReceiptBank] = useState('');
  const [receiptMode, setReceiptMode] = useState('cash');
  const [postedInvoiceId, setPostedInvoiceId] = useState<string | null>(null);
  const idemKeyRef = useRef(crypto.randomUUID());

  if (regQuery.isError && !regQuery.data) {
    return (
      <QueryErrorState
        title="Failed to load invoice workspace"
        error={regQuery.error}
        onRetry={() => void regQuery.refetch()}
      />
    );
  }

  if (regQuery.isPending || !regQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading invoice workspace...</div>;
  }

  const data = regQuery.data;
  const activeCustomerId = customerId || data.customers[0]?.id || '';
  const customer = data.customers.find((c) => c.id === activeCustomerId);
  const prodById = new Map(data.products.map((p) => [p.id, p]));
  const prefs = smartQuery.data?.preferences;
  const defaultTpl = (prefs?.defaultInvoiceTemplate ?? 'mini') as PrintTemplateKind;
  const warnOnOversale = prefs?.warnOnOversale ?? true;
  const activeReceiptBank = receiptBank || data.bankAccounts?.[0]?.code || '230901';

  const estimatedTotal = lines.reduce((sum, line) => {
    const prod = prodById.get(line.productId);
    const rate = line.unitPrice.trim() ? Number(line.unitPrice) : (prod?.salePrice ?? 0);
    const gross = (Number(line.qty) || 0) * rate;
    const net = gross * (1 - (Number(line.discountPct) || 0) / 100);

    return sum + Math.max(0, net + net * ((Number(line.taxRatePct) || 0) / 100));
  }, 0);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const validLines = lines.filter((l) => l.productId && Number(l.qty) > 0);

    if (!activeCustomerId || validLines.length === 0) {
      toast.error('Select a customer and at least one product line');

      return;
    }

    const paidNow = receiptOpen && Number(receiptAmount) > 0 ? receiptAmount.trim() : '';

    try {
      const res = await createMut.mutateAsync({
        customerId: activeCustomerId,
        invoiceDate,
        reference: reference.trim() || undefined,
        notes: notes.trim() || undefined,
        salespersonId: salespersonId || undefined,
        idempotencyKey: idemKeyRef.current,
        inlineReceipt: paidNow
          ? { amountMajor: paidNow, paymentMode: receiptMode, bankAccountCode: activeReceiptBank }
          : undefined,
        lines: validLines.map((l) => ({
          productId: l.productId,
          lotId: l.lotId || undefined,
          businessUnitId: l.businessUnitId || undefined,
          qty: Number(l.qty),
          unitPriceMajor: l.unitPrice.trim() ? l.unitPrice.trim() : undefined,
          discountPct: l.discountPct.trim() ? Number(l.discountPct) : undefined,
          taxRatePct: Number(l.taxRatePct) || 0,
        })),
      });

      idemKeyRef.current = crypto.randomUUID();
      toast.success(paidNow ? `Posted ${res.invoiceNumber} + Immediate Receipt` : `Posted Sales Invoice ${res.invoiceNumber}`);
      setPostedInvoiceId(res.invoiceId);
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      <SectionHeader
        title="New Sales Invoice"
        subtitle="Spreadsheet-fast entry with automatic Wholesale Price List rates and optional immediate receipt."
        actions={
          <div className="flex items-center gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => onNavigate('sales-invoices')}>
              <ArrowLeft className="size-3.5 rtl:rotate-180" /> Invoices
            </Button>
            <Button type="submit" size="xs" variant="primary" disabled={createMut.isPending}>
              {createMut.isPending ? 'Posting...' : 'Approve & Post'}
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 rounded-xl border border-zinc-950/10 bg-white p-5 md:grid-cols-4 dark:border-white/10 dark:bg-zinc-900/60">
        <div className="md:col-span-2">
          <Combobox
            label="Customer"
            value={activeCustomerId}
            placeholder="Search customer..."
            options={data.customers.map((c) => ({
              value: c.id,
              label: c.name,
              description: `${c.accountNumber} · Term ${c.termDays}d`,
              keywords: `${c.accountNumber} ${c.phone}`,
            }))}
            onChange={(id) => {
              setCustomerId(id);
              idemKeyRef.current = crypto.randomUUID();
            }}
          />
          {customer && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-zinc-500">Balance:</span>
              <Money amount={customer.openBalance} prefix={t.currencyPrefix} mode="party" />
              {customer.creditLimit > 0 && <Badge color="sky">Limit: {formatCurrency(customer.creditLimit, t.currencyPrefix)}</Badge>}
            </div>
          )}
        </div>
        <Input type="date" label="Invoice Date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required />
        <Input label="Ref / PO #" placeholder="Optional" value={reference} onChange={(e) => setReference(e.target.value)} />
        {data.salespeople.length > 0 && (
          <Select
            label="Salesperson"
            value={salespersonId}
            options={[{ value: '', label: 'None' }, ...data.salespeople.map((s) => ({ value: s.id, label: s.name }))]}
            onChange={setSalespersonId}
          />
        )}
        <div className="md:col-span-3">
          <Input label="Invoice Notes" placeholder="Shown on printed slip..." value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </div>

      <NewInvoiceLinesCard
        lines={lines}
        products={data.products}
        businessUnits={data.businessUnits}
        currencyPrefix={t.currencyPrefix}
        estimatedTotal={estimatedTotal}
        warnOnOversale={warnOnOversale}
        onAddLine={() => setLines((p) => [...p, { key: `l-${Date.now()}-${p.length}`, productId: '', lotId: '', businessUnitId: '', qty: '1', unitPrice: '', discountPct: '', taxRatePct: '0' }])}
        onUpdateLine={(idx, patch) => setLines((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
        onRemoveLine={(idx) => setLines((p) => p.filter((_, i) => i !== idx))}
      />

      <InlineReceiptPanel
        isOpen={receiptOpen}
        onToggle={() => setReceiptOpen((v) => !v)}
        bankAccounts={data.bankAccounts ?? []}
        activeBank={activeReceiptBank}
        mode={receiptMode}
        amount={receiptAmount}
        estimatedTotal={estimatedTotal}
        currencyPrefix={t.currencyPrefix}
        onChangeBank={setReceiptBank}
        onChangeMode={setReceiptMode}
        onChangeAmount={setReceiptAmount}
      />

      <InvoicePrintModal
        invoiceId={postedInvoiceId}
        initialTemplate={defaultTpl}
        onClose={() => {
          setPostedInvoiceId(null);
          onNavigate('sales-invoices');
        }}
      />
    </form>
  );
}
