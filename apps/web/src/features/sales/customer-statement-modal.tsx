import { useState } from 'react';
import { FileText, ListTree, Table2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatCurrency } from '../../app/format-currency';
import { currentMonthPeriod, isoYearMonth, monthDateRange } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PdfDocumentViewer } from '../../components/ui/pdf-document-viewer';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { CustomerStatementLedger } from './customer-statement-ledger';
import { useCustomerStatement } from './sales-register.queries';
import { apiErrorMessage } from '../../app/api-error-message';

export interface CustomerStatementModalProps {
  customerId: string | null;
  onClose: () => void;
}

function CustomerStatementBody({ customerId }: { customerId: string }) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['sales', 'common']);
  const [initialPeriod] = useState(currentMonthPeriod);
  const [monthValue, setMonthValue] = useState(initialPeriod.month);
  const [fromDate, setFromDate] = useState(initialPeriod.from);
  const [toDate, setToDate] = useState(initialPeriod.to);
  const [detailed, setDetailed] = useState(true);
  const [viewMode, setViewMode] = useState<'table' | 'pdf'>('table');
  const query = useCustomerStatement(customerId, fromDate || undefined, toDate || undefined, detailed);
  const data = query.data;
  const thisMonth = isoYearMonth(0);
  const lastMonth = isoYearMonth(-1);

  function applyMonth(ym: string) {
    setMonthValue(ym);

    if (!ym) {
      setFromDate('');
      setToDate('');

      return;
    }

    const r = monthDateRange(ym);

    setFromDate(r.from);
    setToDate(r.to);
  }

  const qs = new URLSearchParams();

  if (fromDate) {
    qs.set('fromDate', fromDate);
  }

  if (toDate) {
    qs.set('toDate', toDate);
  }

  if (detailed) {
    qs.set('detailed', '1');
  }

  const pdfUrl = `/api/sales/customers/${encodeURIComponent(customerId)}/statement/pdf${qs.toString() ? `?${qs.toString()}` : ''}`;
  const shareSummary = data
    ? t('statement.shareSummary', { name: data.customer.name, account: data.customer.accountNumber, balance: formatCurrency(data.closingBalance, currencyPrefix) })
    : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-end gap-2">
          <Input
            type="month"
            label={t('statement.monthLabel')}
            value={monthValue}
            onChange={(e) => applyMonth(e.target.value)}
            className="w-40"
          />
          <Input
            type="date"
            label={t('common:fields.from')}
            value={fromDate}
            onChange={(e) => {
              setMonthValue('');
              setFromDate(e.target.value);
            }}
            className="w-36"
          />
          <Input
            type="date"
            label={t('common:fields.to')}
            value={toDate}
            onChange={(e) => {
              setMonthValue('');
              setToDate(e.target.value);
            }}
            className="w-36"
          />
          <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
            <Button size="xs" variant={monthValue === thisMonth ? 'dark' : 'outline'} onClick={() => applyMonth(thisMonth)}>
              {t('statement.thisMonth')}
            </Button>
            <Button size="xs" variant={monthValue === lastMonth ? 'dark' : 'outline'} onClick={() => applyMonth(lastMonth)}>
              {t('statement.lastMonth')}
            </Button>
            <Button size="xs" variant={!fromDate && !toDate ? 'dark' : 'outline'} onClick={() => applyMonth('')}>
              {t('statement.allTime')}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
          <Button size="xs" variant={detailed ? 'primary' : 'outline'} onClick={() => setDetailed((v) => !v)}>
            <ListTree className="size-3.5" /> {t('statement.detailedItems')}
          </Button>
          <Button size="xs" variant={viewMode === 'table' ? 'dark' : 'outline'} onClick={() => setViewMode('table')}>
            <Table2 className="size-3.5" /> {t('statement.ledgerTable')}
          </Button>
          <Button size="xs" variant={viewMode === 'pdf' ? 'primary' : 'outline'} onClick={() => setViewMode('pdf')}>
            <FileText className="size-3.5" /> {t('statement.vectorPdf')}
          </Button>
        </div>
      </div>

      {viewMode === 'pdf' ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <PdfDocumentViewer
            pdfUrl={pdfUrl}
            filename={`${data?.customer.accountNumber ?? 'customer'}-statement`}
            sharePhone={data?.customer.phone}
            shareSummary={shareSummary}
          />
        </div>
      ) : (
        <>
          {query.isError && (
            <div className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
              <span>{t('statement.loadFailed', { message: apiErrorMessage(query.error) })}</span>
              <Button size="xs" variant="outline" onClick={() => void query.refetch()}>{t('common:actions.retry')}</Button>
            </div>
          )}
          {query.isPending && <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">{t('statement.loading')}</div>}
          {data && <CustomerStatementLedger data={data} currencyPrefix={currencyPrefix} />}
        </>
      )}
    </div>
  );
}

export function CustomerStatementModal({ customerId, onClose }: CustomerStatementModalProps) {
  const { t } = useTranslation('sales');

  return (
    <SheetDialog isOpen={Boolean(customerId)} onClose={onClose} title={t('statement.title')} size="2xl" layout="fill">
      {customerId && <CustomerStatementBody key={customerId} customerId={customerId} />}
    </SheetDialog>
  );
}
