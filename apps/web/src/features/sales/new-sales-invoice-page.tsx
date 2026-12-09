import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { todayPktIsoDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { useSessionQuery } from '../auth/auth.queries';
import { fetchMastersSearch, type SearchPartyHit, type SearchProductHit } from '../masters/masters-search.api';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { InlineReceiptPanel } from './inline-receipt-panel';
import { CASH_ACCOUNT_CODE, resolvePayAccount } from './payment-method-account';
import { sumDraftLinesTotal } from './sales-invoice-fallback-total';
import { CreditLimitBanner, InvoiceHeaderCard } from './invoice-header-card';
import { InvoicePrintModal, type PrintTemplateKind } from './invoice-print-modal';
import { NewSalesInvoiceHeader } from './new-sales-invoice-header';
import { createEmptySalesLine, type SalesDraftLine } from './sales-lines/sales-line-draft.reducer';
import { SalesLinesEditor } from './sales-lines/sales-lines-editor';
import { useInvoicePreview } from './sales-preview.api';
import { useCreateFullInvoiceMutation, useCustomerStatement, useSalesInvoiceDetail, useSalesRegister } from './sales-register.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export interface NewSalesInvoicePageProps {
  onNavigate: NavigateFn;
  initialCustomerId?: string;
  initialCopyInvoiceId?: string;
}

const EMPTY_LINE = (key: string): SalesDraftLine => createEmptySalesLine(key);

export function NewSalesInvoicePage({ onNavigate, initialCustomerId, initialCopyInvoiceId }: NewSalesInvoicePageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('sales');
  const regQuery = useSalesRegister({ limit: 1, slim: true });
  const smartQuery = useSmartSettings();
  const sessionQuery = useSessionQuery();
  const copyQuery = useSalesInvoiceDetail(initialCopyInvoiceId ?? null);
  const createMut = useCreateFullInvoiceMutation();

  const [customerId, setCustomerId] = useState(initialCustomerId ?? '');
  const [selectedCustomer, setSelectedCustomer] = useState<SearchPartyHit | null>(null);
  const [selectedProducts, setSelectedProducts] = useState<Map<string, SearchProductHit>>(() => new Map());
  const [hdr, setHdr] = useState(() => ({ invoiceDate: todayPktIsoDate(), dueDate: '', reference: '', salespersonId: '', notes: '' }));
  const [lines, setLines] = useState<SalesDraftLine[]>([EMPTY_LINE('l-1')]);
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
    setHdr((h) => ({ ...h, reference: t('newInvoice.copyOf', { number: copyQuery.data.invoice.invoiceNumber }), notes: copyQuery.data.invoice.notes || '' }));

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
  }, [copyQuery.data, t]);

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
    return <QueryErrorState title={t('newInvoice.loadFailed')} error={regQuery.error} onRetry={() => void regQuery.refetch()} />;
  }

  if (regQuery.isPending || !regQuery.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">{t('newInvoice.loading')}</div>;
  }

  const data = regQuery.data;
  const { formProps } = usePostingForm(() => void handlePost());
  const prefs = smartQuery.data?.preferences;
  const defaultTpl = (prefs?.defaultInvoiceTemplate ?? 'mini') as PrintTemplateKind;
  const receiptAccount = resolvePayAccount(rcp.mode, rcp.bank);
  const preview = previewQuery.data;
  const fallbackCust = selectedCustomer ? { creditLimit: selectedCustomer.creditLimit ?? 0 } : null;
  const customerSummary = preview ? { creditLimit: preview.creditLimit, openBalance: preview.customerBalance } : fallbackCust;

  const fallbackTotal = sumDraftLinesTotal(lines, (id) => selectedProducts.get(id)?.salePrice ?? 0);
  const rawTotal = preview ? preview.total : fallbackTotal;
  const estimatedTotal = prefs?.roundOffSales ? Math.round(rawTotal) : rawTotal;

  async function handlePost() {
    const validLines = lines.filter((l) => l.productId && Number(l.qty) > 0);

    if (!customerId || validLines.length === 0) {
      toast.error(t('newInvoice.selectCustomerAndLine'));

      return;
    }

    const paidNow = rcp.open && Number(rcp.amount) > 0 ? rcp.amount.trim() : '';

    if (paidNow && !receiptAccount) {
      toast.error(t('inlineReceipt.selectBank'));

      return;
    }

    try {
      const res = await createMut.mutateAsync({
        customerId, invoiceDate: hdr.invoiceDate, dueDate: hdr.dueDate || undefined, reference: hdr.reference.trim() || undefined,
        notes: hdr.notes.trim() || undefined, salespersonId: hdr.salespersonId || undefined, overrideCreditLimit,
        idempotencyKey: idemKeyRef.current,
        inlineReceipt: paidNow ? { amountMajor: paidNow, paymentMode: rcp.mode, bankAccountCode: receiptAccount } : undefined,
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
      toast.success(paidNow ? t('newInvoice.toast.postedWithReceipt', { invoiceNumber: res.invoiceNumber }) : t('newInvoice.toast.posted', { invoiceNumber: res.invoiceNumber }));
      setPostedInvoiceId(res.invoiceId);
    } catch (err) {
      toast.error(apiErrorMessage(err));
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
    <form {...formProps} className="space-y-5">
      <NewSalesInvoiceHeader
        isDuplicate={Boolean(initialCopyInvoiceId)}
        fiscalMode={sessionQuery.data?.organization?.fiscalMode ?? 'off'}
        isPosting={createMut.isPending}
        onBack={() => onNavigate('sales-invoices')}
      />
      <InvoiceHeaderCard
        salespeople={data.salespeople} activeCustomerId={customerId} selectedCustomer={customerSummary}
        customerFallback={customerFallback} invoiceDate={hdr.invoiceDate} dueDate={hdr.dueDate} reference={hdr.reference}
        salespersonId={hdr.salespersonId} notes={hdr.notes} currencyPrefix={currencyPrefix}
        onChangeCustomer={handleCustomerChange} onChangeDate={(invoiceDate) => setHdr((h) => ({ ...h, invoiceDate }))}
        onChangeDueDate={(dueDate) => setHdr((h) => ({ ...h, dueDate }))} onChangeRef={(reference) => setHdr((h) => ({ ...h, reference }))}
        onChangeSalesperson={(salespersonId) => setHdr((h) => ({ ...h, salespersonId }))} onChangeNotes={(notes) => setHdr((h) => ({ ...h, notes }))}
      />
      <SalesLinesEditor
        kind="invoice"
        lines={lines}
        selectedProducts={selectedProducts}
        fallbackProductOptions={fallbackProductOptions}
        businessUnits={data.businessUnits}
        currencyPrefix={currencyPrefix}
        roundOffSales={Boolean(prefs?.roundOffSales)}
        preview={preview}
        warnOnOversale={prefs?.warnOnOversale ?? true}
        canViewCost={Boolean(sessionQuery.data?.canViewCost)}
        onAddLine={() => setLines((p) => [...p, EMPTY_LINE(`l-${Date.now()}-${p.length}`)])}
        onSelectProduct={handleSelectProduct}
        onUpdateLine={(idx, patch) => setLines((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
        onRemoveLine={(idx) => setLines((p) => p.filter((_, i) => i !== idx))}
      />
      {preview?.creditLimitExceeded && (
        <CreditLimitBanner projectedExposure={preview.projectedExposure} creditLimit={preview.creditLimit} currencyPrefix={currencyPrefix} override={overrideCreditLimit} onChangeOverride={setOverrideCreditLimit} />
      )}
      <InlineReceiptPanel
        isOpen={rcp.open} onToggle={() => setRcp((r) => ({ ...r, open: !r.open }))} bankAccounts={data.bankAccounts ?? []}
        activeBank={rcp.bank} cashAccountCode={CASH_ACCOUNT_CODE} mode={rcp.mode} amount={rcp.amount} estimatedTotal={estimatedTotal}
        currencyPrefix={currencyPrefix} onChangeBank={(bank) => setRcp((r) => ({ ...r, bank }))}
        onChangeMode={(mode) => setRcp((r) => ({ ...r, mode }))} onChangeAmount={(amount) => setRcp((r) => ({ ...r, amount }))}
      />
      <InvoicePrintModal invoiceId={postedInvoiceId} initialTemplate={defaultTpl} onClose={handleClosePrint} />
    </form>
  );
}
