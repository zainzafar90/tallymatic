import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft } from 'lucide-react';
import { toast } from 'sonner';
import { todayPktIsoDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { useSessionQuery } from '../auth/auth.queries';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { InlineReceiptPanel } from './inline-receipt-panel';
import { CreditLimitBanner, InvoiceHeaderCard } from './invoice-header-card';
import { InvoicePrintModal, type PrintTemplateKind } from './invoice-print-modal';
import { NewInvoiceLinesCard, type InvoiceDraftLine } from './new-invoice-lines-card';
import { useInvoicePreview } from './sales-preview.api';
import { useCreateFullInvoiceMutation, useSalesInvoiceDetail, useSalesRegister } from './sales-register.queries';

export interface NewSalesInvoicePageProps {
  onNavigate: NavigateFn;
  initialCustomerId?: string;
  initialCopyInvoiceId?: string;
}

const FBR_PILL: Record<string, { label: string; color: 'zinc' | 'amber' | 'emerald' }> = {
  off: { label: 'FBR: Off', color: 'zinc' },
  sandbox: { label: 'FBR: Test Mode', color: 'amber' },
  live: { label: 'FBR: Live', color: 'emerald' },
};

const EMPTY_LINE = (key: string): InvoiceDraftLine => ({
  key, productId: '', lotId: '', businessUnitId: '', qty: '1', unitPrice: '', discountPct: '', taxRatePct: '0',
});

export function NewSalesInvoicePage({ onNavigate, initialCustomerId, initialCopyInvoiceId }: NewSalesInvoicePageProps) {
  const { t } = useLocale();
  const regQuery = useSalesRegister();
  const smartQuery = useSmartSettings();
  const sessionQuery = useSessionQuery();
  const copyQuery = useSalesInvoiceDetail(initialCopyInvoiceId ?? null);
  const createMut = useCreateFullInvoiceMutation();

  const [customerId, setCustomerId] = useState(initialCustomerId ?? '');
  const [invoiceDate, setInvoiceDate] = useState(() => todayPktIsoDate());
  const [dueDate, setDueDate] = useState('');
  const [reference, setReference] = useState('');
  const [salespersonId, setSalespersonId] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<InvoiceDraftLine[]>([EMPTY_LINE('l-1')]);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receiptAmount, setReceiptAmount] = useState('');
  const [receiptBank, setReceiptBank] = useState('');
  const [receiptMode, setReceiptMode] = useState('cash');
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [postedInvoiceId, setPostedInvoiceId] = useState<string | null>(null);
  const prefilledRef = useRef(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  useEffect(() => {
    if (!copyQuery.data || prefilledRef.current) {
      return;
    }

    prefilledRef.current = true;
    setCustomerId(copyQuery.data.customer.id);
    setReference(`Copy of ${copyQuery.data.invoice.invoiceNumber}`);
    setNotes(copyQuery.data.invoice.notes || '');
    const catById = new Map((regQuery.data?.products ?? []).map((p) => [p.id, p.salePrice]));

    if (copyQuery.data.lines.length > 0) {
      setLines(
        copyQuery.data.lines.map((l, idx) => ({
          key: `copy-${idx}-${l.id}`, productId: l.productId, lotId: '', businessUnitId: '', qty: String(l.qty),
          unitPrice: Math.abs((catById.get(l.productId) ?? -1) - l.unitPrice) < 0.005 ? '' : String(l.unitPrice),
          discountPct: '', taxRatePct: '0',
        }))
      );
    }
  }, [copyQuery.data, regQuery.data]);

  const activeCustomerId = customerId || regQuery.data?.customers[0]?.id || '';
  const previewQuery = useInvoicePreview({
    customerId: activeCustomerId,
    invoiceDate,
    inlineReceiptAmountMajor: receiptOpen ? receiptAmount : undefined,
    lines: lines.map((l) => ({
      productId: l.productId, businessUnitId: l.businessUnitId || undefined, lotId: l.lotId || undefined,
      qty: Number(l.qty) || 0, unitPriceMajor: l.unitPrice.trim() || undefined,
      discountPct: l.discountPct.trim() ? Number(l.discountPct) : undefined, taxRatePct: Number(l.taxRatePct) || 0,
    })),
    enabled: Boolean(regQuery.data),
  });

  if (regQuery.isError && !regQuery.data) {
    return <QueryErrorState title="Failed to load invoice workspace" error={regQuery.error} onRetry={() => void regQuery.refetch()} />;
  }

  if (regQuery.isPending || !regQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading invoice workspace...</div>;
  }

  const data = regQuery.data;
  const prodById = new Map(data.products.map((p) => [p.id, p]));
  const prefs = smartQuery.data?.preferences;
  const defaultTpl = (prefs?.defaultInvoiceTemplate ?? 'mini') as PrintTemplateKind;
  const activeReceiptBank = receiptBank || data.bankAccounts?.[0]?.code || '230901';
  const preview = previewQuery.data;
  const fbrPill = FBR_PILL[sessionQuery.data?.organization?.fiscalMode ?? 'off'] ?? { label: 'FBR: Off', color: 'zinc' as const };

  const fallbackTotal = lines.reduce((sum, line) => {
    const rate = line.unitPrice.trim() ? Number(line.unitPrice) : (prodById.get(line.productId)?.salePrice ?? 0);
    const net = (Number(line.qty) || 0) * rate * (1 - (Number(line.discountPct) || 0) / 100);

    return sum + Math.max(0, net + net * ((Number(line.taxRatePct) || 0) / 100));
  }, 0);
  const rawTotal = preview ? preview.total : fallbackTotal;
  const estimatedTotal = prefs?.roundOffSales ? Math.round(rawTotal) : rawTotal;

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
        customerId: activeCustomerId, invoiceDate, dueDate: dueDate || undefined,
        reference: reference.trim() || undefined, notes: notes.trim() || undefined,
        salespersonId: salespersonId || undefined, overrideCreditLimit, idempotencyKey: idemKeyRef.current,
        inlineReceipt: paidNow ? { amountMajor: paidNow, paymentMode: receiptMode, bankAccountCode: activeReceiptBank } : undefined,
        lines: validLines.map((l) => {
          const typed = l.unitPrice.trim();
          const unchanged = Boolean(typed && Math.abs(Number(typed) - (prodById.get(l.productId)?.salePrice ?? -1)) < 0.005);

          return {
            productId: l.productId, lotId: l.lotId || undefined, businessUnitId: l.businessUnitId || undefined,
            qty: Number(l.qty), unitPriceMajor: typed && !unchanged ? typed : undefined,
            discountPct: l.discountPct.trim() ? Number(l.discountPct) : undefined, taxRatePct: Number(l.taxRatePct) || 0,
          };
        }),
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
        title={initialCopyInvoiceId ? 'Duplicate Sales Invoice' : 'New Sales Invoice'}
        subtitle="Fast entry with automatic Wholesale Price List rates and optional immediate receipt."
        badge={<Badge color={fbrPill.color}>{fbrPill.label}</Badge>}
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

      <InvoiceHeaderCard
        customers={data.customers} salespeople={data.salespeople} activeCustomerId={activeCustomerId}
        invoiceDate={invoiceDate} dueDate={dueDate} reference={reference} salespersonId={salespersonId}
        notes={notes} currencyPrefix={t.currencyPrefix}
        onChangeCustomer={(id) => {
          setCustomerId(id);
          setOverrideCreditLimit(false);
          idemKeyRef.current = crypto.randomUUID();
        }}
        onChangeDate={setInvoiceDate} onChangeDueDate={setDueDate} onChangeRef={setReference}
        onChangeSalesperson={setSalespersonId} onChangeNotes={setNotes}
      />

      <NewInvoiceLinesCard
        lines={lines} products={data.products} businessUnits={data.businessUnits}
        currencyPrefix={t.currencyPrefix} estimatedTotal={estimatedTotal} preview={preview}
        warnOnOversale={prefs?.warnOnOversale ?? true}
        onAddLine={() => setLines((p) => [...p, EMPTY_LINE(`l-${Date.now()}-${p.length}`)])}
        onUpdateLine={(idx, patch) => setLines((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
        onRemoveLine={(idx) => setLines((p) => p.filter((_, i) => i !== idx))}
      />

      {preview?.creditLimitExceeded && (
        <CreditLimitBanner
          projectedExposure={preview.projectedExposure} creditLimit={preview.creditLimit}
          currencyPrefix={t.currencyPrefix} override={overrideCreditLimit} onChangeOverride={setOverrideCreditLimit}
        />
      )}

      <InlineReceiptPanel
        isOpen={receiptOpen} onToggle={() => setReceiptOpen((v) => !v)} bankAccounts={data.bankAccounts ?? []}
        activeBank={activeReceiptBank} mode={receiptMode} amount={receiptAmount} estimatedTotal={estimatedTotal}
        currencyPrefix={t.currencyPrefix} onChangeBank={setReceiptBank} onChangeMode={setReceiptMode} onChangeAmount={setReceiptAmount}
      />

      <InvoicePrintModal
        invoiceId={postedInvoiceId} initialTemplate={defaultTpl}
        onClose={() => {
          setPostedInvoiceId(null);
          onNavigate('sales-invoices');
        }}
      />
    </form>
  );
}
