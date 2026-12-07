import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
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
import { fetchMastersSearch, type SearchPartyHit, type SearchProductHit } from '../masters/masters-search.api';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { InlineReceiptPanel } from './inline-receipt-panel';
import { CreditLimitBanner, InvoiceHeaderCard } from './invoice-header-card';
import { InvoicePrintModal, type PrintTemplateKind } from './invoice-print-modal';
import { NewInvoiceLinesCard, type InvoiceDraftLine } from './new-invoice-lines-card';
import { useInvoicePreview } from './sales-preview.api';
import { useCreateFullInvoiceMutation, useCustomerStatement, useSalesInvoiceDetail, useSalesRegister } from './sales-register.queries';

export interface NewSalesInvoicePageProps {
  onNavigate: NavigateFn;
  initialCustomerId?: string;
  initialCopyInvoiceId?: string;
}

const FBR_PILL: Record<string, { label: string; color: 'zinc' | 'amber' | 'emerald' }> = {
  off: { label: 'FBR: Off', color: 'zinc' }, sandbox: { label: 'FBR: Test Mode', color: 'amber' }, live: { label: 'FBR: Live', color: 'emerald' },
};
const EMPTY_LINE = (key: string): InvoiceDraftLine => ({
  key, productId: '', lotId: '', businessUnitId: '', qty: '1', unitPrice: '', discountPct: '', taxRatePct: '0',
});

export function NewSalesInvoicePage({ onNavigate, initialCustomerId, initialCopyInvoiceId }: NewSalesInvoicePageProps) {
  const { t } = useLocale();
  const regQuery = useSalesRegister({ limit: 1, slim: true });
  const smartQuery = useSmartSettings();
  const sessionQuery = useSessionQuery();
  const copyQuery = useSalesInvoiceDetail(initialCopyInvoiceId ?? null);
  const createMut = useCreateFullInvoiceMutation();

  const [customerId, setCustomerId] = useState(initialCustomerId ?? '');
  const [selectedCustomer, setSelectedCustomer] = useState<SearchPartyHit | null>(null);
  const [selectedProducts, setSelectedProducts] = useState<Map<string, SearchProductHit>>(() => new Map());
  const [hdr, setHdr] = useState(() => ({ invoiceDate: todayPktIsoDate(), dueDate: '', reference: '', salespersonId: '', notes: '' }));
  const [lines, setLines] = useState<InvoiceDraftLine[]>([EMPTY_LINE('l-1')]);
  const [rcp, setRcp] = useState({ open: false, amount: '', bank: '', mode: 'cash' });
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [postedInvoiceId, setPostedInvoiceId] = useState<string | null>(null);
  const prefilledRef = useRef(false);
  const idemKeyRef = useRef(crypto.randomUUID());
  const initCustQuery = useCustomerStatement(initialCustomerId && !selectedCustomer ? initialCustomerId : null);

  useEffect(() => {
    if (!copyQuery.data || prefilledRef.current) {
      return;
    }

    prefilledRef.current = true;
    setCustomerId(copyQuery.data.customer.id);
    setHdr((h) => ({ ...h, reference: `Copy of ${copyQuery.data.invoice.invoiceNumber}`, notes: copyQuery.data.invoice.notes || '' }));

    if (copyQuery.data.lines.length > 0) {
      setLines(copyQuery.data.lines.map((l, idx) => ({
        key: `copy-${idx}-${l.id}`, productId: l.productId, lotId: '', businessUnitId: '',
        qty: String(l.qty), unitPrice: String(l.unitPrice), discountPct: '', taxRatePct: '0',
      })));
      const copyIds = [...new Set(copyQuery.data.lines.map((l) => l.productId))];

      void fetchMastersSearch<SearchProductHit>('products', '', 50, 0, { ids: copyIds })
        .then((res) => setSelectedProducts((prev) => new Map([...prev, ...res.items.map((it) => [it.id, it] as const)])))
        .catch(() => undefined);
    }
  }, [copyQuery.data]);

  const fallbackProductOptions = useMemo(
    () => new Map((copyQuery.data?.lines ?? []).map((l) => [l.productId, { value: l.productId, label: `${l.productCode} · ${l.productName}` }])),
    [copyQuery.data]
  );

  const fallbackParty = copyQuery.data?.customer ?? initCustQuery.data?.customer;
  const customerFallback = fallbackParty ? { value: fallbackParty.id, label: fallbackParty.name, description: fallbackParty.accountNumber } : undefined;
  const previewQuery = useInvoicePreview({
    customerId, invoiceDate: hdr.invoiceDate, inlineReceiptAmountMajor: rcp.open ? rcp.amount : undefined,
    lines: lines.map((l) => ({
      productId: l.productId, businessUnitId: l.businessUnitId || undefined, lotId: l.lotId || undefined,
      qty: Number(l.qty) || 0, unitPriceMajor: l.unitPrice.trim() || undefined,
      discountPct: l.discountPct.trim() ? Number(l.discountPct) : undefined, taxRatePct: Number(l.taxRatePct) || 0,
    })),
    enabled: Boolean(regQuery.data && customerId),
  });

  if (regQuery.isError && !regQuery.data) {
    return <QueryErrorState title="Failed to load invoice workspace" error={regQuery.error} onRetry={() => void regQuery.refetch()} />;
  }

  if (regQuery.isPending || !regQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading invoice workspace...</div>;
  }

  const data = regQuery.data;
  const prefs = smartQuery.data?.preferences;
  const defaultTpl = (prefs?.defaultInvoiceTemplate ?? 'mini') as PrintTemplateKind;
  const activeReceiptBank = rcp.bank || data.bankAccounts?.[0]?.code || '230901';
  const preview = previewQuery.data;
  const fbrPill = FBR_PILL[sessionQuery.data?.organization?.fiscalMode ?? 'off'] ?? { label: 'FBR: Off', color: 'zinc' as const };
  const fallbackCust = selectedCustomer ? { creditLimit: selectedCustomer.creditLimit ?? 0 } : null;
  const customerSummary = preview ? { creditLimit: preview.creditLimit, openBalance: preview.customerBalance } : fallbackCust;

  const fallbackTotal = lines.reduce((sum, line) => {
    const rate = line.unitPrice.trim() ? Number(line.unitPrice) : (selectedProducts.get(line.productId)?.salePrice ?? 0);
    const net = (Number(line.qty) || 0) * rate * (1 - (Number(line.discountPct) || 0) / 100);

    return sum + Math.max(0, net + net * ((Number(line.taxRatePct) || 0) / 100));
  }, 0);
  const rawTotal = preview ? preview.total : fallbackTotal;
  const estimatedTotal = prefs?.roundOffSales ? Math.round(rawTotal) : rawTotal;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const validLines = lines.filter((l) => l.productId && Number(l.qty) > 0);

    if (!customerId || validLines.length === 0) {
      toast.error('Select a customer and at least one product line');

      return;
    }

    const paidNow = rcp.open && Number(rcp.amount) > 0 ? rcp.amount.trim() : '';

    try {
      const res = await createMut.mutateAsync({
        customerId, invoiceDate: hdr.invoiceDate, dueDate: hdr.dueDate || undefined, reference: hdr.reference.trim() || undefined,
        notes: hdr.notes.trim() || undefined, salespersonId: hdr.salespersonId || undefined, overrideCreditLimit,
        idempotencyKey: idemKeyRef.current,
        inlineReceipt: paidNow ? { amountMajor: paidNow, paymentMode: rcp.mode, bankAccountCode: activeReceiptBank } : undefined,
        lines: validLines.map((l) => {
          const typed = l.unitPrice.trim();
          const unchanged = Boolean(typed && Math.abs(Number(typed) - (selectedProducts.get(l.productId)?.salePrice ?? -1)) < 0.005);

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

  function handleCustomerChange(id: string, hit?: SearchPartyHit) {
    setCustomerId(id);
    setSelectedCustomer(hit ?? null);
    setOverrideCreditLimit(false);
    idemKeyRef.current = crypto.randomUUID();
  }

  function handleSelectProduct(idx: number, productId: string, hit?: SearchProductHit) {
    if (hit) {
      setSelectedProducts((prev) => new Map(prev).set(productId, hit));
    }

    setLines((p) => p.map((r, i) => (i === idx ? { ...r, productId, lotId: '' } : r)));
  }

  function handleClosePrint() {
    setPostedInvoiceId(null);
    onNavigate('sales-invoices');
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      <SectionHeader
        title={initialCopyInvoiceId ? 'Duplicate Sales Invoice' : 'New Sales Invoice'}
        subtitle="Fast entry with automatic Wholesale Price List rates and optional immediate receipt."
        badge={<Badge color={fbrPill.color}>{fbrPill.label}</Badge>}
        actions={(
          <div className="flex items-center gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => onNavigate('sales-invoices')}><ArrowLeft className="size-3.5 rtl:rotate-180" /> Invoices</Button>
            <Button type="submit" size="xs" variant="primary" disabled={createMut.isPending}>{createMut.isPending ? 'Posting...' : 'Approve & Post'}</Button>
          </div>
        )}
      />
      <InvoiceHeaderCard
        salespeople={data.salespeople} activeCustomerId={customerId} selectedCustomer={customerSummary}
        customerFallback={customerFallback} invoiceDate={hdr.invoiceDate} dueDate={hdr.dueDate} reference={hdr.reference}
        salespersonId={hdr.salespersonId} notes={hdr.notes} currencyPrefix={t.currencyPrefix}
        onChangeCustomer={handleCustomerChange} onChangeDate={(invoiceDate) => setHdr((h) => ({ ...h, invoiceDate }))}
        onChangeDueDate={(dueDate) => setHdr((h) => ({ ...h, dueDate }))} onChangeRef={(reference) => setHdr((h) => ({ ...h, reference }))}
        onChangeSalesperson={(salespersonId) => setHdr((h) => ({ ...h, salespersonId }))} onChangeNotes={(notes) => setHdr((h) => ({ ...h, notes }))}
      />
      <NewInvoiceLinesCard
        lines={lines} selectedProducts={selectedProducts} fallbackProductOptions={fallbackProductOptions}
        businessUnits={data.businessUnits} currencyPrefix={t.currencyPrefix} estimatedTotal={estimatedTotal}
        preview={preview} warnOnOversale={prefs?.warnOnOversale ?? true}
        onAddLine={() => setLines((p) => [...p, EMPTY_LINE(`l-${Date.now()}-${p.length}`)])}
        onSelectProduct={handleSelectProduct}
        onUpdateLine={(idx, patch) => setLines((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
        onRemoveLine={(idx) => setLines((p) => p.filter((_, i) => i !== idx))}
      />
      {preview?.creditLimitExceeded && (
        <CreditLimitBanner projectedExposure={preview.projectedExposure} creditLimit={preview.creditLimit} currencyPrefix={t.currencyPrefix} override={overrideCreditLimit} onChangeOverride={setOverrideCreditLimit} />
      )}
      <InlineReceiptPanel
        isOpen={rcp.open} onToggle={() => setRcp((r) => ({ ...r, open: !r.open }))} bankAccounts={data.bankAccounts ?? []}
        activeBank={activeReceiptBank} mode={rcp.mode} amount={rcp.amount} estimatedTotal={estimatedTotal}
        currencyPrefix={t.currencyPrefix} onChangeBank={(bank) => setRcp((r) => ({ ...r, bank }))}
        onChangeMode={(mode) => setRcp((r) => ({ ...r, mode }))} onChangeAmount={(amount) => setRcp((r) => ({ ...r, amount }))}
      />
      <InvoicePrintModal invoiceId={postedInvoiceId} initialTemplate={defaultTpl} onClose={handleClosePrint} />
    </form>
  );
}
