import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { todayPktIsoDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import type { ComboboxOption } from '../../components/ui/combobox';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { useSessionQuery } from '../auth/auth.queries';
import type { SearchPartyHit, SearchProductHit } from '../masters/masters-search.api';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { defaultSettlement } from './default-settlement';
import { InlineReceiptPanel } from './inline-receipt-panel';
import { previewLinesOf } from './invoice-post-payload';
import { InvoicePostSave, type PostedInvoice } from './invoice-post-save';
import { InvoiceQuickCreate } from './invoice-quick-create';
import { CASH_ACCOUNT_CODE } from './payment-method-account';
import { sumDraftLinesTotal } from './sales-invoice-fallback-total';
import { CreditLimitBanner, InvoiceHeaderCard } from './invoice-header-card';
import type { PrintTemplateKind } from './invoice-print-modal';
import { NewSalesInvoiceHeader } from './new-sales-invoice-header';
import { createEmptySalesLine, type SalesDraftLine } from './sales-lines/sales-line-draft.reducer';
import { SalesLinesEditor } from './sales-lines/sales-lines-editor';
import { toPriceListOverride, useInvoicePreview } from './sales-preview.api';
import { useCustomerStatement, useSalesInvoiceDetail, useSalesRegister } from './sales-register.queries';
import type { Settlement } from './settlement-plan';
import { SettlementToggle } from './settlement-toggle';
import { useInvoiceCopyPrefill } from './use-invoice-copy-prefill';
import { useInvoicePost } from './use-invoice-post';
import { useInvoiceQuickCreate } from './use-invoice-quick-create';

export interface NewSalesInvoicePageProps {
  onNavigate: NavigateFn;
  initialCustomerId?: string;
  initialCopyInvoiceId?: string;
}

const EMPTY_HDR = () => ({ invoiceDate: todayPktIsoDate(), dueDate: '', reference: '', salespersonId: '', notes: '', priceListId: '' });
const EMPTY_RCP = { amount: '', bank: '', mode: 'cash' };

export function NewSalesInvoicePage({ onNavigate, initialCustomerId, initialCopyInvoiceId }: NewSalesInvoicePageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('sales');
  const regQuery = useSalesRegister({ limit: 1, slim: true });
  const smartQuery = useSmartSettings();
  const sessionQuery = useSessionQuery();
  const copyQuery = useSalesInvoiceDetail(initialCopyInvoiceId ?? null);

  const [customerId, setCustomerId] = useState(initialCustomerId ?? '');
  const [selectedCustomer, setSelectedCustomer] = useState<SearchPartyHit | null>(null);
  const [selectedProducts, setSelectedProducts] = useState<Map<string, SearchProductHit>>(() => new Map());
  const [hdr, setHdr] = useState(EMPTY_HDR);
  const [lines, setLines] = useState<SalesDraftLine[]>([createEmptySalesLine('l-1')]);
  const [settlementChoice, setSettlementChoice] = useState<Settlement | null>(null);
  const [rcp, setRcp] = useState(EMPTY_RCP);
  const [moreOpen, setMoreOpen] = useState(false);
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [posted, setPosted] = useState<PostedInvoice | null>(null);
  const quick = useInvoiceQuickCreate();
  const idemKeyRef = useRef(crypto.randomUUID());
  const initCustQuery = useCustomerStatement(initialCustomerId && !selectedCustomer ? initialCustomerId : null);

  useInvoiceCopyPrefill(copyQuery.data, { setCustomerId, setHdr, setLines, setSelectedProducts });

  const fallbackProductOptions = useMemo(
    () => new Map<string, ComboboxOption>([
      ...(copyQuery.data?.lines ?? []).map((l): [string, ComboboxOption] => [l.productId, { value: l.productId, label: `${l.productCode} · ${l.productName}` }]),
      ...quick.extraProductOptions,
    ]),
    [copyQuery.data, quick.extraProductOptions]
  );

  const fallbackParty = copyQuery.data?.customer ?? initCustQuery.data?.customer;
  const customerFallback = selectedCustomer
    ? { value: selectedCustomer.id, label: selectedCustomer.businessName, description: selectedCustomer.accountNumber }
    : fallbackParty && { value: fallbackParty.id, label: fallbackParty.name, description: fallbackParty.accountNumber };
  const settlement = settlementChoice ?? defaultSettlement({ customerId, customerName: selectedCustomer?.businessName ?? fallbackParty?.name });
  const typedReceipt = settlement === 'now' ? rcp.amount.trim() : '';
  const previewQuery = useInvoicePreview({
    customerId, priceListId: toPriceListOverride(hdr.priceListId), invoiceDate: hdr.invoiceDate,
    inlineReceiptAmountMajor: typedReceipt || undefined, lines: previewLinesOf(lines),
    enabled: Boolean(regQuery.data && customerId),
  });

  const prefs = smartQuery.data?.preferences;
  const org = sessionQuery.data?.organization;
  const hasTaxId = Boolean(org?.ntn?.trim() || org?.stn?.trim());
  const preview = previewQuery.data;
  const balanceQuery = useCustomerStatement(customerId || null, todayPktIsoDate(), todayPktIsoDate());
  const fallbackCust = selectedCustomer
    ? { creditLimit: selectedCustomer.creditLimit ?? 0, openBalance: balanceQuery.data?.closingBalance }
    : null;
  const customerSummary = preview ? { creditLimit: preview.creditLimit, openBalance: preview.customerBalance } : fallbackCust;
  const estimatedTotal = preview ? preview.total : sumDraftLinesTotal(lines, (id) => selectedProducts.get(id)?.salePrice ?? 0);
  const { post, isPending } = useInvoicePost(
    {
      customerId, hdr, lines, settlement, receipt: rcp, overrideCreditLimit, total: estimatedTotal,
      totalIsStale: previewQuery.isFetching || previewQuery.isPlaceholderData,
      partyName: selectedCustomer?.businessName ?? customerFallback?.label ?? '', phone: selectedCustomer?.phone ?? '',
    },
    idemKeyRef,
    { onSaveAndNew: () => resetForm(true), onPosted: setPosted }
  );

  const { formProps } = usePostingForm(() => post('sheet'));

  if (regQuery.isError && !regQuery.data) {
    return <QueryErrorState title={t('newInvoice.loadFailed')} error={regQuery.error} onRetry={() => void regQuery.refetch()} />;
  }

  if (regQuery.isPending || !regQuery.data) {
    return <PageSkeleton variant="form" label={t('newInvoice.loading')} />;
  }

  const data = regQuery.data;

  function resetForm(keepParty: boolean) {
    idemKeyRef.current = crypto.randomUUID();
    setLines([createEmptySalesLine(`l-${Date.now()}`)]);
    setHdr((h) => ({ ...EMPTY_HDR(), invoiceDate: keepParty ? h.invoiceDate : todayPktIsoDate() }));
    setRcp(EMPTY_RCP);
    setOverrideCreditLimit(false);
    setPosted(null);

    if (!keepParty) {
      setCustomerId('');
      setSelectedCustomer(null);
      setSettlementChoice(null);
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

  return (
    <>
      <form {...formProps} className="space-y-5">
        <NewSalesInvoiceHeader
          isDuplicate={Boolean(initialCopyInvoiceId)}
          fiscalMode={org?.fiscalMode ?? 'off'}
          isPosting={isPending}
          onBack={() => onNavigate('sales-invoices')}
          onSaveAndNew={() => void post('new')}
        />
        <SettlementToggle value={settlement} nowLabel={t('settlement.cash')} laterLabel={t('settlement.credit')} ariaLabel={t('settlement.label')} onChange={setSettlementChoice} />
        <InvoiceHeaderCard
          salespeople={data.salespeople} priceLists={data.priceLists} activeCustomerId={customerId} selectedCustomer={customerSummary}
          customerFallback={customerFallback || undefined} invoiceDate={hdr.invoiceDate} dueDate={hdr.dueDate} reference={hdr.reference}
          salespersonId={hdr.salespersonId} priceListId={hdr.priceListId} appliedPriceListName={preview?.priceListName} notes={hdr.notes} currencyPrefix={currencyPrefix}
          moreOpen={moreOpen} onToggleMore={() => setMoreOpen((v) => !v)} onCreateCustomer={quick.setCustomerName}
          onChangeCustomer={handleCustomerChange} onChangeDate={(invoiceDate) => setHdr((h) => ({ ...h, invoiceDate }))}
          onChangeDueDate={(dueDate) => setHdr((h) => ({ ...h, dueDate }))} onChangeRef={(reference) => setHdr((h) => ({ ...h, reference }))}
          onChangeSalesperson={(salespersonId) => setHdr((h) => ({ ...h, salespersonId }))}
          onChangePriceList={(priceListId) => setHdr((h) => ({ ...h, priceListId }))} onChangeNotes={(notes) => setHdr((h) => ({ ...h, notes }))}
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
          customerId={customerId}
          showDiscount={moreOpen}
          showTax={moreOpen && hasTaxId}
          onCreateProduct={(idx, name) => quick.setProductTarget({ idx, name })}
          onAddLine={() => setLines((p) => [...p, createEmptySalesLine(`l-${Date.now()}-${p.length}`)])}
          onSelectProduct={handleSelectProduct}
          onUpdateLine={(idx, patch) => setLines((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
          onRemoveLine={(idx) => setLines((p) => p.filter((_, i) => i !== idx))}
        />
        {preview?.creditLimitExceeded && (
          <CreditLimitBanner projectedExposure={preview.projectedExposure} creditLimit={preview.creditLimit} currencyPrefix={currencyPrefix} override={overrideCreditLimit} onChangeOverride={setOverrideCreditLimit} />
        )}
        {settlement === 'now' && (
          <InlineReceiptPanel
            alwaysOpen isOpen title={t('settlement.receivedInto')} bankAccounts={data.bankAccounts ?? []}
            activeBank={rcp.bank} cashAccountCode={CASH_ACCOUNT_CODE} mode={rcp.mode} amount={rcp.amount} estimatedTotal={estimatedTotal}
            currencyPrefix={currencyPrefix} onToggle={() => undefined} onChangeBank={(bank) => setRcp((r) => ({ ...r, bank }))}
            onChangeMode={(mode) => setRcp((r) => ({ ...r, mode }))} onChangeAmount={(amount) => setRcp((r) => ({ ...r, amount }))}
          />
        )}
      </form>
      <InvoiceQuickCreate
        customerName={quick.customerName} productTarget={quick.productTarget} businessUnits={data.businessUnits}
        onCloseCustomer={() => quick.setCustomerName(null)} onCloseProduct={() => quick.setProductTarget(null)}
        onCustomerCreated={handleCustomerChange}
        onProductCreated={(idx, hit, label) => {
          quick.rememberProduct(hit.id, label);
          handleSelectProduct(idx, hit.id, hit);
        }}
      />
      <InvoicePostSave
        key={posted?.id ?? 'none'} posted={posted} currencyPrefix={currencyPrefix}
        template={(prefs?.defaultInvoiceTemplate ?? 'mini') as PrintTemplateKind}
        onNew={() => resetForm(false)} onClose={() => onNavigate('sales-invoices')}
      />
    </>
  );
}
