import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { todayPktIsoDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import type { ComboboxOption } from '../../components/ui/combobox';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { useSessionQuery } from '../auth/auth.queries';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { defaultSettlement } from './default-settlement';
import { minorToDecimalString } from '@tezaccount/shared';
import { InlineReceiptRows } from './inline-receipt-rows';
import { buildInvoiceLines, receiptMinor } from './invoice-post-payload';
import { InvoicePostSave } from './invoice-post-save';
import { InvoicePreviewFeedback } from './invoice-preview-feedback';
import { InvoiceQuickCreate } from './invoice-quick-create';
import { CreditLimitBanner, InvoiceHeaderCard } from './invoice-header-card';
import type { PrintTemplateKind } from './invoice-print-modal';
import { NewSalesInvoiceHeader } from './new-sales-invoice-header';
import { createEmptySalesLine } from './sales-lines/sales-line-draft.reducer';
import { SalesLinesEditor } from './sales-lines/sales-lines-editor';
import { toPriceListOverride, useInvoicePreview } from './sales-preview.api';
import { useCustomerStatement, useSalesInvoiceDetail, useSalesRegister } from './sales-register.queries';
import { SettlementToggle } from './settlement-toggle';
import { DocumentDraftPanel } from '../drafts/document-draft-panel';
import { useInvoiceForm } from './use-invoice-form';
import { useInvoicePost } from './use-invoice-post';

export interface NewSalesInvoicePageProps {
  onNavigate: NavigateFn;
  initialCustomerId?: string;
  initialCopyInvoiceId?: string;
}

export function NewSalesInvoicePage({ onNavigate, initialCustomerId, initialCopyInvoiceId }: NewSalesInvoicePageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('sales');
  const regQuery = useSalesRegister({ limit: 1, slim: true });
  const smartQuery = useSmartSettings();
  const sessionQuery = useSessionQuery();
  const copyQuery = useSalesInvoiceDetail(initialCopyInvoiceId ?? null);

  const {
    customerId, selectedCustomer, selectedProducts, hdr, setHdr, lines, setLines, settlementChoice, setSettlementChoice,
    receipts, setReceipts, moreOpen, setMoreOpen, overrideCreditLimit, setOverrideCreditLimit, posted, setPosted, quick,
    idemKeyRef, drafts, resetForm, restore, handleCustomerChange, handleSelectProduct,
  } = useInvoiceForm(initialCustomerId, copyQuery.data);
  const initCustQuery = useCustomerStatement(initialCustomerId && !selectedCustomer ? initialCustomerId : null);

  const fallbackProductOptions = useMemo(
    () => new Map<string, ComboboxOption>([
      ...(copyQuery.data?.lines ?? []).map((l): [string, ComboboxOption] => [l.productId, { value: l.productId, label: `${l.productCode} · ${l.productName}` }]),
      ...quick.extraProductOptions,
      ...Array.from(selectedProducts.values(), (p): [string, ComboboxOption] => [p.id, { value: p.id, label: p.code + ' · ' + p.name }]),
    ]),
    [copyQuery.data, quick.extraProductOptions, selectedProducts]
  );

  const fallbackParty = copyQuery.data?.customer ?? initCustQuery.data?.customer;
  const customerFallback = selectedCustomer
    ? { value: selectedCustomer.id, label: selectedCustomer.businessName, description: selectedCustomer.accountNumber }
    : fallbackParty && { value: fallbackParty.id, label: fallbackParty.name, description: fallbackParty.accountNumber };
  const settlement = settlementChoice ?? defaultSettlement({ customerId, customerName: selectedCustomer?.businessName ?? fallbackParty?.name });
  const typedReceipt = settlement === 'now' ? receiptMinor(receipts) : 0n;
  const previewQuery = useInvoicePreview({
    customerId, priceListId: toPriceListOverride(hdr.priceListId), invoiceDate: hdr.invoiceDate,
    inlineReceiptAmountMajor: typedReceipt > 0n ? minorToDecimalString(typedReceipt) : undefined, lines: buildInvoiceLines(lines),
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
  const { post, isPending } = useInvoicePost(
    {
      customerId, hdr, lines, settlement, receipts, overrideCreditLimit, draft: drafts.source, total: preview?.total ?? 0,
      expectedTotalMinor: previewQuery.status === 'ready' ? previewQuery.data.totalMinor : undefined,
      partyName: selectedCustomer?.businessName ?? customerFallback?.label ?? '', phone: selectedCustomer?.phone ?? '',
    },
    idemKeyRef,
    { onSaveAndNew: () => resetForm(true), onPosted: setPosted }
  );

  const { formProps } = usePostingForm(() => !drafts.open && post('sheet'));

  if (regQuery.isError && !regQuery.data) {
    return <QueryErrorState title={t('newInvoice.loadFailed')} error={regQuery.error} onRetry={() => void regQuery.refetch()} />;
  }

  if (regQuery.isPending || !regQuery.data) {
    return <PageSkeleton variant="form" label={t('newInvoice.loading')} />;
  }

  const data = regQuery.data;

  return (
    <>
      <form {...formProps} className="space-y-5">
        <NewSalesInvoiceHeader
          isDuplicate={Boolean(initialCopyInvoiceId)}
          fiscalMode={org?.fiscalMode ?? 'off'}
          isPosting={isPending}
          canPost={!drafts.open && previewQuery.status === 'ready'}
          onBack={() => onNavigate('sales-invoices')}
          onSaveAndNew={() => void post('new')}
        />
        <DocumentDraftPanel state={drafts} payload={{ kind: 'invoice', customerId, hdr, lines, settlement, receipts }}
          disabled={isPending || copyQuery.isFetching} onRestore={restore} />
        <SettlementToggle value={settlement} nowLabel={t('settlement.cash')} laterLabel={t('settlement.credit')} ariaLabel={t('settlement.label')} onChange={setSettlementChoice} />
        <InvoiceHeaderCard
          salespeople={data.salespeople} priceLists={data.priceLists} activeCustomerId={customerId} selectedCustomer={customerSummary}
          customerFallback={customerFallback || undefined} invoiceDate={hdr.invoiceDate} dueDate={hdr.dueDate}
          salespersonId={hdr.salespersonId} priceListId={hdr.priceListId} appliedPriceListName={preview?.priceListName} notes={hdr.notes} currencyPrefix={currencyPrefix}
          moreOpen={moreOpen} onToggleMore={() => setMoreOpen((v) => !v)} onCreateCustomer={quick.setCustomerName}
          onChangeCustomer={handleCustomerChange} onChangeDate={(invoiceDate) => setHdr((h) => ({ ...h, invoiceDate }))}
          onChangeDueDate={(dueDate) => setHdr((h) => ({ ...h, dueDate }))}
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
        <InvoicePreviewFeedback state={previewQuery} />
        {preview?.creditLimitExceeded && (
          <CreditLimitBanner projectedExposure={preview.projectedExposure} creditLimit={preview.creditLimit} currencyPrefix={currencyPrefix} override={overrideCreditLimit} onChangeOverride={setOverrideCreditLimit} />
        )}
        {settlement === 'now' && (
          <InlineReceiptRows
            rows={receipts} onChange={setReceipts} bankAccounts={data.bankAccounts ?? []}
            canSplit={Boolean(data.supportsSplitReceipts)} totalMinor={preview?.totalMinor} currencyPrefix={currencyPrefix}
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
