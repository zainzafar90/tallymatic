import { useState } from 'react';
import { FileText, Table2 } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { PdfDocumentViewer } from '../../components/ui/pdf-document-viewer';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useCustomerStatement } from './sales-register.queries';

export interface CustomerStatementModalProps {
  customerId: string | null;
  onClose: () => void;
}

function CustomerStatementBody({ customerId }: { customerId: string }) {
  const { t } = useLocale();
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [viewMode, setViewMode] = useState<'table' | 'pdf'>('table');
  const query = useCustomerStatement(customerId, fromDate || undefined, toDate || undefined);
  const data = query.data;

  const qs = new URLSearchParams();

  if (fromDate) {
    qs.set('fromDate', fromDate);
  }

  if (toDate) {
    qs.set('toDate', toDate);
  }

  const pdfUrl = `/api/sales/customers/${encodeURIComponent(customerId)}/statement/pdf${qs.toString() ? `?${qs.toString()}` : ''}`;
  const shareSummary = data
    ? `Customer Statement — ${data.customer.name} (${data.customer.accountNumber})\nClosing Balance: ${formatCurrency(data.closingBalance, t.currencyPrefix)}`
    : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <Input type="date" label="From Date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <Input type="date" label="To Date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          {(fromDate || toDate) && (
            <Button size="xs" variant="outline" onClick={() => {
 setFromDate(''); setToDate(''); 
}}>
              Clear
            </Button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <Button size="xs" variant={viewMode === 'table' ? 'dark' : 'outline'} onClick={() => setViewMode('table')}>
            <Table2 className="size-3.5" /> Ledger Table
          </Button>
          <Button size="xs" variant={viewMode === 'pdf' ? 'primary' : 'outline'} onClick={() => setViewMode('pdf')}>
            <FileText className="size-3.5" /> Vector PDF
          </Button>
        </div>
      </div>

      {viewMode === 'pdf' ? (
        <PdfDocumentViewer
          pdfUrl={pdfUrl}
          filename={`${data?.customer.accountNumber ?? 'customer'}-statement`}
          sharePhone={data?.customer.phone}
          shareSummary={shareSummary}
        />
      ) : (
        <>
          {query.isError && (
            <div className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
              <span>Failed to load statement: {(query.error as Error).message}</span>
              <Button size="xs" variant="outline" onClick={() => void query.refetch()}>Retry</Button>
            </div>
          )}
          {query.isPending && <div className="py-10 text-center text-sm text-zinc-500 dark:text-zinc-400">Loading customer activity...</div>}
          {data && (
            <div className="rounded-xl border border-zinc-950/10 bg-white p-5 text-xs text-zinc-950 dark:border-white/10 dark:bg-zinc-950/60 dark:text-zinc-100">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-zinc-950/10 pb-3 dark:border-white/10">
                <div>
                  <h3 className="text-base font-semibold">{data.customer.name}</h3>
                  <p className="text-zinc-500 dark:text-zinc-400">A/C #{data.customer.accountNumber} {data.customer.phone ? `· ${data.customer.phone}` : ''}</p>
                </div>
                <div className="text-end">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500 dark:text-zinc-400">Closing Balance</p>
                  <p className="font-mono-num text-base font-bold text-emerald-700 dark:text-emerald-400">
                    {formatCurrency(data.closingBalance, t.currencyPrefix)}
                  </p>
                </div>
              </div>

              {data.openByUnit.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {data.openByUnit.map((u) => (
                    <Badge key={u.unitId} color="zinc" className="font-mono-num text-[11px]">
                      {u.unitName}: {formatCurrency(u.remaining, t.currencyPrefix)}
                    </Badge>
                  ))}
                </div>
              )}

              <div className="mt-4 overflow-x-auto">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-y border-zinc-950/15 bg-zinc-50 text-[11px] font-semibold uppercase text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
                      <th className="py-2 pe-2">Date</th>
                      <th className="py-2 px-2">Details</th>
                      <th className="py-2 px-2">Voucher #</th>
                      <th className="py-2 px-2 text-end">Debit</th>
                      <th className="py-2 px-2 text-end">Credit</th>
                      <th className="py-2 ps-2 text-end">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
                    <tr>
                      <td className="py-2 pe-2 text-zinc-500">—</td>
                      <td colSpan={4} className="py-2 px-2 font-medium text-zinc-600 dark:text-zinc-400">Brought Forward</td>
                      <td className="font-mono-num py-2 ps-2 text-end font-semibold">{formatCurrency(data.broughtForward, '')}</td>
                    </tr>
                    {data.rows.map((r, idx) => (
                      <tr key={`${r.voucherNo}-${idx}`}>
                        <td className="py-2 pe-2 text-zinc-600 dark:text-zinc-400">{r.date}</td>
                        <td className="py-2 px-2 font-medium">{r.details}</td>
                        <td className="font-mono-num py-2 px-2 text-emerald-700 dark:text-emerald-400">{r.voucherNo}</td>
                        <td className="font-mono-num py-2 px-2 text-end">{r.debit > 0 ? formatCurrency(r.debit, '') : ''}</td>
                        <td className="font-mono-num py-2 px-2 text-end">{r.credit > 0 ? formatCurrency(r.credit, '') : ''}</td>
                        <td className="font-mono-num py-2 ps-2 text-end font-semibold">{formatCurrency(r.balance, '')}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-zinc-950/20 font-bold dark:border-white/20">
                      <td colSpan={3} className="py-2.5">Period Totals</td>
                      <td className="font-mono-num py-2.5 px-2 text-end">{formatCurrency(data.totalDebit, '')}</td>
                      <td className="font-mono-num py-2.5 px-2 text-end">{formatCurrency(data.totalCredit, '')}</td>
                      <td className="font-mono-num py-2.5 ps-2 text-end">{formatCurrency(data.closingBalance, t.currencyPrefix)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function CustomerStatementModal({ customerId, onClose }: CustomerStatementModalProps) {
  return (
    <SheetDialog isOpen={Boolean(customerId)} onClose={onClose} title="Customer Statement" size="lg">
      {customerId && <CustomerStatementBody key={customerId} customerId={customerId} />}
    </SheetDialog>
  );
}
