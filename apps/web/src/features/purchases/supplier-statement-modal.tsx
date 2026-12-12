import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, MessageCircle, Table2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatCurrency, formatDisplayCurrency, isolateLtr } from '../../app/format-currency';
import { currentMonthPeriod, isoYearMonth, monthDateRange } from '../../app/format-date';
import { requestJson } from '../../app/http-client';
import { useLocale } from '../../app/locale-context';
import { buildWhatsAppShareUrl } from '../../app/whatsapp-share';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PdfDocumentViewer } from '../../components/ui/pdf-document-viewer';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { SupplierStatementTable, type SupplierStatementRowDto } from './supplier-statement-table';

interface SupplierStatementDto {
  supplier: { id: string; accountNumber: string; name: string; phone: string; currencyCode?: string };
  broughtForward: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  openByCurrency?: Array<{ currencyCode: string; remainingTxn: number; remainingBase: number }>;
  rows: SupplierStatementRowDto[];
}

export interface SupplierStatementModalProps {
  supplierId: string | null;
  onClose: () => void;
}

function SupplierStatementContent({ supplierId, onClose }: { supplierId: string; onClose: () => void }) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['purchases', 'sales', 'common']);
  const [viewMode, setViewMode] = useState<'table' | 'pdf'>('table');
  const [initialPeriod] = useState(currentMonthPeriod);
  const [monthValue, setMonthValue] = useState(initialPeriod.month);
  const [fromDate, setFromDate] = useState(initialPeriod.from);
  const [toDate, setToDate] = useState(initialPeriod.to);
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

  function setBound(setter: (val: string) => void, val: string) {
    setMonthValue('');
    setter(val);
  }

  const qs = new URLSearchParams();

  if (fromDate) {
    qs.set('fromDate', fromDate);
  }

  if (toDate) {
    qs.set('toDate', toDate);
  }

  const querySuffix = qs.toString() ? `?${qs.toString()}` : '';
  const stmtQuery = useQuery({
    queryKey: ['supplier-statement', supplierId, fromDate, toDate],
    queryFn: () =>
      requestJson<SupplierStatementDto>(`/api/purchases/suppliers/${encodeURIComponent(supplierId)}/statement${querySuffix}`),
  });

  const data = stmtQuery.data;
  const pdfUrl = `/api/purchases/suppliers/${encodeURIComponent(supplierId)}/statement/pdf${querySuffix}`;
  const waUrl = data?.supplier.phone
    ? buildWhatsAppShareUrl(
        data.supplier.phone,
        t('statement.share', {
          name: data.supplier.name,
          account: data.supplier.accountNumber,
          amount: formatCurrency(data.closingBalance, currencyPrefix),
        })
      )
    : null;

  return (
    <SheetDialog
      isOpen
      onClose={onClose}
      size="2xl"
      layout="fill"
      title={data ? t('statement.titleNamed', { name: data.supplier.name }) : t('statement.title')}
      subtitle={data ? t('statement.subtitle', { account: isolateLtr(data.supplier.accountNumber), amount: isolateLtr(formatDisplayCurrency(data.closingBalance, currencyPrefix)) }) : undefined}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4">
        <div className="flex shrink-0 flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-2">
            <Input type="month" label={t('sales:statement.monthLabel')} value={monthValue} onChange={(e) => applyMonth(e.target.value)} className="w-40" />
            <Input type="date" label={t('common:fields.from')} value={fromDate} onChange={(e) => setBound(setFromDate, e.target.value)} className="w-36" />
            <Input type="date" label={t('common:fields.to')} value={toDate} onChange={(e) => setBound(setToDate, e.target.value)} className="w-36" />
            <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
              <Button size="xs" variant={monthValue === thisMonth ? 'dark' : 'outline'} onClick={() => applyMonth(thisMonth)}>{t('sales:statement.thisMonth')}</Button>
              <Button size="xs" variant={monthValue === lastMonth ? 'dark' : 'outline'} onClick={() => applyMonth(lastMonth)}>{t('sales:statement.lastMonth')}</Button>
              <Button size="xs" variant={!fromDate && !toDate ? 'dark' : 'outline'} onClick={() => applyMonth('')}>{t('sales:statement.allTime')}</Button>
            </div>
          </div>
          <div className="flex items-center gap-1.5 pb-0.5">
            <Button size="xs" variant={viewMode === 'table' ? 'dark' : 'outline'} onClick={() => setViewMode('table')}>
              <Table2 className="size-3.5" /> {t('actions.table')}
            </Button>
            <Button size="xs" variant={viewMode === 'pdf' ? 'dark' : 'outline'} onClick={() => setViewMode('pdf')}>
              <FileText className="size-3.5" /> {t('actions.officialPdf')}
            </Button>
            {waUrl && (
              <a href={waUrl} target="_blank" rel="noreferrer">
                <Button size="xs" variant="outline"><MessageCircle className="size-3.5 text-emerald-600" /> {t('actions.whatsapp')}</Button>
              </a>
            )}
          </div>
        </div>

        {stmtQuery.isError && (
          <QueryErrorState title={t('statement.loadFailed')} error={stmtQuery.error} onRetry={() => void stmtQuery.refetch()} />
        )}

        {!toDate && data?.openByCurrency && data.openByCurrency.some((b) => b.currencyCode !== 'PKR') && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-sky-500/20 bg-sky-500/5 px-3.5 py-2 text-xs">
            <span className="font-semibold text-zinc-700 dark:text-zinc-200">{t('statement.currentOpenByCurrency')}</span>
            {data.openByCurrency.map((b) => (
              <span key={b.currencyCode} className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-mono-num text-[11px] font-semibold text-zinc-900 shadow-xs dark:bg-zinc-900 dark:text-zinc-100">
                <span>{formatDisplayCurrency(b.remainingTxn, b.currencyCode)}</span>
                {b.currencyCode !== 'PKR' && <span className="font-normal text-zinc-400">({formatDisplayCurrency(b.remainingBase, currencyPrefix)})</span>}
              </span>
            ))}
          </div>
        )}

        {viewMode === 'pdf' ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <PdfDocumentViewer pdfUrl={pdfUrl} filename={`${data?.supplier.accountNumber ?? 'supplier'}-statement.pdf`} sharePhone={data?.supplier.phone ?? undefined} />
          </div>
        ) : (
          <SupplierStatementTable
            fromDate={fromDate}
            broughtForward={data?.broughtForward ?? 0}
            rows={data?.rows ?? []}
            hasData={Boolean(data)}
            isPending={stmtQuery.isPending}
            currencyPrefix={currencyPrefix}
          />
        )}
      </div>
    </SheetDialog>
  );
}

export function SupplierStatementModal({ supplierId, onClose }: SupplierStatementModalProps) {
  if (!supplierId) {
    return null;
  }

  return <SupplierStatementContent key={supplierId} supplierId={supplierId} onClose={onClose} />;
}
