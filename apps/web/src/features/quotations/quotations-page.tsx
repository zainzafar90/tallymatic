import { useEffect, useState } from 'react';
import { FilePlus2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { todayPktIsoDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue, NavigateFn } from '../../app/nav-items';
import { Button } from '../../components/ui/button';
import { PageSkeleton } from '../../components/ui/page-skeleton';
import { PaginationBar } from '../../components/ui/pagination-bar';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { InvoicePrintModal, type PrintTemplateKind } from '../sales/invoice-print-modal';
import { useSmartSettings } from '../settings/smart-settings.queries';
import { QuotationPrintModal } from './quotation-print-modal';
import { QuotationsFilters } from './quotations-filters';
import { QuotationsTable } from './quotations-table';
import type { QuotationListRow } from './quotations.api';
import { useApproveQuotationMutation, useQuotationActionMutation, useQuotationsList } from './quotations.queries';
import { useQuotationFilters } from './use-quotation-filters';

export interface QuotationsPageProps {
  onNavigate: NavigateFn;
  initialAction?: NavActionValue;
  onConsumeAction?: () => void;
}

export function QuotationsPage({ onNavigate, initialAction, onConsumeAction }: QuotationsPageProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['sales', 'common']);
  const filters = useQuotationFilters();
  const [printQuoteId, setPrintQuoteId] = useState<string | null>(null);
  const [printInvoiceId, setPrintInvoiceId] = useState<string | null>(null);

  useEffect(() => {
    if (initialAction === 'new') {
      onConsumeAction?.();
      onNavigate('sales-quotation-workbench', { quoteDocType: 'SQ' });
    }
  }, [initialAction, onConsumeAction, onNavigate]);

  const listQuery = useQuotationsList(filters.params);
  const smartQuery = useSmartSettings();
  const approveMut = useApproveQuotationMutation();
  const actionMut = useQuotationActionMutation();

  async function handleQuickApprove(row: QuotationListRow) {
    try {
      const res = await approveMut.mutateAsync({
        quoteId: row.id,
        payload: {
          expectedVersion: row.version,
          invoiceDate: todayPktIsoDate(),
          idempotencyKey: `approve-${row.id}-v${row.version}`,
        },
      });

      toast.success(t('quotations.toast.approvedInvoice', { invoiceNumber: res.invoice.invoiceNumber }));
      setPrintInvoiceId(res.invoice.id);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  async function handleAction(row: QuotationListRow, action: 'reject' | 'reopen' | 'convert') {
    try {
      await actionMut.mutateAsync({ quoteId: row.id, action });

      if (action === 'reject') {
        toast.success(t('quotations.toast.reject', { docNumber: row.docNumber }));
      } else if (action === 'reopen') {
        toast.success(t('quotations.toast.reopen', { docNumber: row.docNumber }));
      } else {
        toast.success(t('quotations.toast.convert', { docNumber: row.docNumber }));
      }
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  if (listQuery.isError && !listQuery.data) {
    return <QueryErrorState title={t('quotations.loadFailed')} error={listQuery.error} onRetry={() => void listQuery.refetch()} />;
  }

  if (listQuery.isPending && !listQuery.data) {
    return <PageSkeleton variant="table" label={t('quotations.loading')} />;
  }

  const rows = listQuery.data?.quotations ?? [];
  const total = listQuery.data?.totalQuotations ?? rows.length;
  const defaultInvTpl = (smartQuery.data?.preferences.defaultInvoiceTemplate ?? 'mini') as PrintTemplateKind;
  const busy = approveMut.isPending || actionMut.isPending;

  return (
    <div className="space-y-5">
      <SectionHeader
        title={t('pipeline.quotations')}
        subtitle={t('pipeline.quotationCount', { count: total })}
        actions={(
          <Button size="sm" variant="primary" onClick={() => onNavigate('sales-quotation-workbench', { quoteDocType: 'SQ' })}>
            <FilePlus2 className="size-3.5" /> {t('pipeline.newQuotation')}
          </Button>
        )}
      />

      <QuotationsFilters filters={filters} />

      <QuotationsTable
        rows={rows}
        sortBy={filters.sortBy}
        sortDir={filters.sortDir}
        onSort={filters.handleSort}
        currencyPrefix={currencyPrefix}
        busy={busy}
        onNavigate={onNavigate}
        onApprove={(row) => void handleQuickApprove(row)}
        onAction={(row, action) => void handleAction(row, action)}
        onPrintQuote={setPrintQuoteId}
        onPrintInvoice={setPrintInvoiceId}
      />

      <PaginationBar page={filters.page} pageSize={filters.pageSize} total={total} onPageChange={filters.setPage} />
      <QuotationPrintModal quoteId={printQuoteId} onClose={() => setPrintQuoteId(null)} />
      <InvoicePrintModal invoiceId={printInvoiceId} initialTemplate={defaultInvTpl} onClose={() => setPrintInvoiceId(null)} />
    </div>
  );
}
