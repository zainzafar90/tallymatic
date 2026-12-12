import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useLocale } from '../../app/locale-context';
import type { NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { StatusBadge } from '../../components/ui/status-badge';
import { useSessionQuery } from '../auth/auth.queries';
import { ReviewOption } from '../governance/document-review';
import { InlineReceiptPanel } from '../sales/inline-receipt-panel';
import { InvoicePrintModal, type PrintTemplateKind } from '../sales/invoice-print-modal';
import { createEmptySalesLine } from '../sales/sales-lines/sales-line-draft.reducer';
import { SalesLinesEditor } from '../sales/sales-lines/sales-lines-editor';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { QuotationPrintModal } from './quotation-print-modal';
import { QuotationWorkbenchActions } from './quotation-workbench-actions';
import { QuotationWorkbenchHeader } from './quotation-workbench-header';
import { useQuotationWorkbench } from './use-quotation-workbench';

export interface QuotationWorkbenchPageProps {
  onNavigate: NavigateFn;
  quoteId?: string;
  initialDocType?: 'SQ' | 'SO';
}

export function QuotationWorkbenchPage({ onNavigate, quoteId, initialDocType = 'SQ' }: QuotationWorkbenchPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation('sales');
  const sessionQuery = useSessionQuery();
  const smartQuery = useSmartSettings();
  const wb = useQuotationWorkbench(onNavigate, quoteId, initialDocType);

  if (quoteId && wb.detailQuery.isError && !wb.detailQuery.data) {
    return (
      <QueryErrorState
        title={t('quotations.loadFailed')}
        error={wb.detailQuery.error}
        onRetry={() => void wb.detailQuery.refetch()}
      />
    );
  }

  if (quoteId && wb.detailQuery.isPending && !wb.detailQuery.data) {
    return <PageSkeleton variant="form" label={t('quotations.loading')} />;
  }

  const d = wb.d;
  const fallbackSummary = d ? { creditLimit: d.customer.creditLimit, openBalance: d.customer.openBalance } : null;
  const custSummary = wb.selectedCustomer
    ? { creditLimit: wb.selectedCustomer.creditLimit ?? 0, openBalance: wb.custStmt.data?.closingBalance }
    : fallbackSummary;
  const customerFallback = d ? { value: d.customer.id, label: d.customer.name, description: d.customer.accountNumber } : undefined;
  const backSection = wb.docType === 'SO' ? 'sales-orders' : 'sales-quotations';
  const newTitle = wb.docType === 'SO' ? t('pipeline.newOrder') : t('pipeline.newQuotation');

  return (
    <div className="space-y-5">
      <SectionHeader
        title={d ? d.quotation.docNumber : newTitle}
        subtitle={t('quotations.workbenchSubtitle')}
        badge={d ? <StatusBadge status={d.quotation.status} /> : undefined}
        actions={(
          <Button type="button" size="xs" variant="outline" onClick={() => onNavigate(backSection)}>
            <ArrowLeft className="size-3.5 rtl:rotate-180" /> {t('pipeline.quotations')}
          </Button>
        )}
      />

      <QuotationWorkbenchHeader
        docType={wb.docType} isNew={wb.isNew} isEditable={wb.isEditable} customerId={wb.customerId}
        customerFallback={customerFallback} selectedCustomerSummary={custSummary}
        docDate={wb.docDate} dueDate={wb.dueDate} reference={wb.reference}
        salespersonId={wb.salespersonId} notes={wb.notes}
        salespeople={wb.regQuery.data?.salespeople ?? []} currencyPrefix={currencyPrefix}
        onChangeDocType={wb.setDocType}
        onSelectCustomer={(id, hit) => {
          wb.setCustomerId(id);
          wb.setSelectedCustomer(hit ?? null);
        }}
        onChangeDocDate={wb.setDocDate} onChangeDueDate={wb.setDueDate}
        onChangeReference={wb.setReference} onChangeSalesperson={wb.setSalespersonId} onChangeNotes={wb.setNotes}
      />

      <SalesLinesEditor
        kind="quotation" lines={wb.lines} selectedProducts={wb.selectedProducts}
        fallbackProductOptions={wb.fallbackProducts} businessUnits={wb.regQuery.data?.businessUnits}
        currencyPrefix={currencyPrefix} defaultCustomerDiscountPct={wb.defaultDisc}
        roundOffSales={Boolean(smartQuery.data?.preferences.roundOffSales)}
        canViewCost={Boolean(sessionQuery.data?.canViewCost)}
        onAddLine={() => wb.setLines((p) => [...p, createEmptySalesLine(`ql-${Date.now()}-${p.length}`)])}
        onSelectProduct={(idx, productId, hit) => {
          if (hit) {
            wb.setSelectedProducts((prev) => new Map(prev).set(productId, hit));
          }

          wb.setLines((p) => p.map((r, i) => (i === idx ? { ...r, productId, lotId: '' } : r)));
        }}
        onUpdateLine={(idx, patch) => wb.setLines((p) => p.map((r, i) => (i === idx ? { ...r, ...patch } : r)))}
        onRemoveLine={(idx) => wb.setLines((p) => p.filter((_, i) => i !== idx))}
      />

      {wb.isNew && <ReviewOption checked={wb.requestApproval} onChange={wb.setRequestApproval} />}
      {wb.docType === 'SQ' && !wb.requestApproval && wb.isEditable && (
        <InlineReceiptPanel
          isOpen={wb.rcp.open} onToggle={() => wb.setRcp((r) => ({ ...r, open: !r.open }))}
          bankAccounts={wb.regQuery.data?.bankAccounts ?? []} activeBank={wb.activeBank}
          mode={wb.rcp.mode} amount={wb.rcp.amount} estimatedTotal={wb.totals.estimatedTotal} currencyPrefix={currencyPrefix}
          onChangeBank={(bank) => wb.setRcp((r) => ({ ...r, bank }))}
          onChangeMode={(mode) => wb.setRcp((r) => ({ ...r, mode }))}
          onChangeAmount={(amount) => wb.setRcp((r) => ({ ...r, amount }))}
        />
      )}

      <QuotationWorkbenchActions
        requestApproval={wb.requestApproval} docType={wb.docType} isEditable={wb.isEditable} isBusy={wb.isBusy} quoteId={wb.activeQuoteId}
        convertedInvoiceId={d?.quotation.convertedInvoiceId} status={d?.quotation.status}
        onCancel={() => onNavigate(backSection)}
        onSaveAndClose={() => void wb.handleSaveAndClose()}
        onSaveAndPrint={() => void wb.handleSaveAndPrint()}
        onApproveAndPost={() => void wb.handleApproveAndPost()}
        onReopen={wb.activeQuoteId ? () => void wb.actionMut.mutateAsync({ quoteId: wb.activeQuoteId ?? '', action: 'reopen' }) : undefined}
        onViewConvertedInvoice={(invId) => wb.setPostedInvoiceId(invId)}
      />

      <QuotationPrintModal quoteId={wb.printQuoteId} onClose={() => wb.setPrintQuoteId(null)} />
      <InvoicePrintModal
        invoiceId={wb.postedInvoiceId}
        initialTemplate={(smartQuery.data?.preferences.defaultInvoiceTemplate ?? 'mini') as PrintTemplateKind}
        onClose={() => {
          wb.setPostedInvoiceId(null);
          onNavigate('sales-quotations');
        }}
      />
    </div>
  );
}
