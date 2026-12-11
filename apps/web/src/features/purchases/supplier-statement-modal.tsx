import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, MessageCircle, Table2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatCurrency, formatDisplayCurrency, isolateLtr } from '../../app/format-currency';
import { currentMonthPeriod, isoYearMonth, monthDateRange } from '../../app/format-date';
import { requestJson } from '../../app/http-client';
import { useLocale } from '../../app/locale-context';
import { buildWhatsAppShareUrl } from '../../app/whatsapp-share';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { PdfDocumentViewer } from '../../components/ui/pdf-document-viewer';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { TableContainer } from '../../components/ui/table-container';

interface SupplierStatementDto {
  supplier: { id: string; accountNumber: string; name: string; phone: string; currencyCode?: string };
  broughtForward: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  openByCurrency?: Array<{ currencyCode: string; remainingTxn: number; remainingBase: number }>;
  rows: Array<{ date: string; docType: string; details: string; voucherNo: string; reference: string; debit: number; credit: number; balance: number }>;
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

        {data?.openByCurrency && data.openByCurrency.some((b) => b.currencyCode !== 'PKR') && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-sky-500/20 bg-sky-500/5 px-3.5 py-2 text-xs">
            <span className="font-semibold text-zinc-700 dark:text-zinc-200">Open by Currency:</span>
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
          <TableContainer stickyHeader>
            <table className="w-full text-start text-xs">
              <thead className="text-[11px] font-semibold uppercase text-zinc-500 dark:text-zinc-400">
                <tr>
                  <th className="whitespace-nowrap px-3 py-2.5 text-start">{t('common:fields.date')}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-start">{t('statement.columns.voucher')}</th>
                  <th className="px-3 py-2.5 text-start">{t('statement.columns.details')}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-end">{t('statement.columns.debit')}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-end">{t('statement.columns.credit')}</th>
                  <th className="whitespace-nowrap px-3 py-2.5 text-end">{t('common:fields.balance')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                {stmtQuery.isPending && !data && (
                  <tr><td colSpan={6} className="px-3 py-6 text-center text-zinc-500">{t('statement.loadingLines')}</td></tr>
                )}
                {data && (fromDate || data.broughtForward !== 0) && (
                  <tr className="bg-zinc-50/50 font-medium dark:bg-white/[2%]">
                    <td className="font-mono-num whitespace-nowrap px-3 py-2 text-zinc-500">{fromDate ? <DateText value={fromDate} /> : '—'}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-zinc-500">{t('statement.bf')}</td>
                    <td className="px-3 py-2 text-zinc-600 dark:text-zinc-300">{t('statement.broughtForward')}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-end text-zinc-400">—</td>
                    <td className="whitespace-nowrap px-3 py-2 text-end text-zinc-400">—</td>
                    <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end font-semibold">
                      {formatDisplayCurrency(data.broughtForward, currencyPrefix)}
                    </td>
                  </tr>
                )}
                {(!stmtQuery.isPending || data) && (data?.rows ?? []).length === 0 && (
                  <tr><td colSpan={6} className="px-3 py-6 text-center text-zinc-500">{t('statement.empty')}</td></tr>
                )}
                {(data?.rows ?? []).map((row, idx) => (
                  <tr key={`${row.voucherNo}-${idx}`}>
                    <td className="font-mono-num whitespace-nowrap px-3 py-2 text-zinc-500"><DateText value={row.date} /></td>
                    <td className="font-mono-num whitespace-nowrap px-3 py-2 font-semibold">
                      <Badge color="zinc" className="me-1.5 px-1 py-0 text-[10px]">{row.docType}</Badge>
                      {row.voucherNo}
                    </td>
                    <td className="px-3 py-2 text-zinc-500">{row.details || row.reference || '—'}</td>
                    <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end text-emerald-700 dark:text-emerald-400">
                      {row.debit > 0 ? formatCurrency(row.debit, '') : '—'}
                    </td>
                    <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end text-rose-600 dark:text-rose-400">
                      {row.credit > 0 ? formatCurrency(row.credit, '') : '—'}
                    </td>
                    <td className="font-mono-num whitespace-nowrap px-3 py-2 text-end font-semibold">
                      {formatDisplayCurrency(row.balance, currencyPrefix)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableContainer>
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
