import { useEffect, useState } from 'react';
import { ArrowRight, FilePlus2, Truck } from 'lucide-react';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { todayPktIsoDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import type { NavActionValue } from '../../app/nav-items';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SectionHeader } from '../../components/ui/section-header';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { StatusBadge } from '../../components/ui/status-badge';
import { QuoteOrderDrawer } from './quote-order-drawer';
import { useSalesPipelineMutations, useSalesPipelineOverview } from './sales.queries';

export interface SalesPipelinePageProps {
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

export function SalesPipelinePage({ initialAction, actionSeq, onConsumeAction }: SalesPipelinePageProps) {
  const { t } = useLocale();
  const query = useSalesPipelineOverview();
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (initialAction === 'new') {
      setDrawerOpen(true);
      onConsumeAction?.();
    }
  }, [initialAction, actionSeq, onConsumeAction]);

  const muts = useSalesPipelineMutations(
    (msg) => {
      toast.success(msg);
      setDrawerOpen(false);
    },
    (msg) => toast.error(msg)
  );

  if (query.isPending && !query.data) {
    return <div className="py-10 text-center text-sm text-zinc-500">Loading sales pipeline...</div>;
  }

  if (query.isError || !query.data) {
    return (
      <QueryErrorState
        title="Failed to load sales pipeline"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const data = query.data;
  const todayIso = todayPktIsoDate();

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Sales Pipeline — Quotes (SQ), Orders (SO), Dispatch (GDN) & Invoices"
        subtitle="Quote-to-cash workflow with 3-way Ordered / Dispatched / Invoiced quantities and customer discount precedence."
        actions={
          <Button size="xs" variant="primary" onClick={() => setDrawerOpen(true)}>
            <FilePlus2 className="size-3.5" /> New Quote / Order
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Sales Quotations (SQ)</h3>
            <Badge color="zinc">{data.quotes.length}</Badge>
          </div>
          <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
            {data.quotes.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-500">No quotations yet. Create one to test SQ → SO → GDN → SI.</p>
            ) : (
              data.quotes.map((q) => (
                <div key={q.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <div>
                    <p className="font-semibold text-zinc-950 dark:text-white">{q.docNumber} · {q.customerName}</p>
                    <p className="text-zinc-500"><DateText value={q.docDate} /> · {q.lines.length} line(s)</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num font-semibold">{formatCurrency(q.total, t.currencyPrefix)}</span>
                    <StatusBadge status={q.status} />
                    {q.status !== 'ordered' && (
                      <Button size="xs" variant="primary" onClick={() => muts.convertQuote.mutate(q.id)}>
                        To SO <ArrowRight className="size-3 rtl:rotate-180" />
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Sales Orders (SO) — 3-Way Tracking</h3>
            <Badge color="zinc">{data.orders.length}</Badge>
          </div>
          <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
            {data.orders.length === 0 ? (
              <p className="py-6 text-center text-xs text-zinc-500">No sales orders yet.</p>
            ) : (
              data.orders.map((o) => {
                const ordQty = o.lines.reduce((a, l) => a + l.qtyOrdered, 0);
                const dispQty = o.lines.reduce((a, l) => a + l.qtyDispatched, 0);
                const invQty = o.lines.reduce((a, l) => a + l.qtyInvoiced, 0);

                return (
                  <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                    <div>
                      <p className="font-semibold text-zinc-950 dark:text-white">{o.docNumber} · {o.customerName}</p>
                      <p className="font-mono-num text-zinc-500">
                        Ord {ordQty} / Disp {dispQty} / Inv {invQty}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono-num font-semibold">{formatCurrency(o.total, t.currencyPrefix)}</span>
                      <Badge color={o.status === 'completed' ? 'emerald' : 'amber'}>{o.status}</Badge>
                      {o.status !== 'completed' && dispQty < ordQty && (
                        <Button size="xs" variant="outline" onClick={() => muts.dispatchOrder.mutate({ orderId: o.id, docDate: todayIso })}>
                          <Truck className="size-3" /> GDN
                        </Button>
                      )}
                      {o.status !== 'completed' && (
                        <Button size="xs" variant="primary" onClick={() => muts.invoiceOrder.mutate({ orderId: o.id, invoiceDate: todayIso })}>
                          Invoice
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Goods Dispatch Notes (GDN)</h3>
          <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
            {data.dispatches.length === 0 ? (
              <p className="py-4 text-center text-xs text-zinc-500">No GDN dispatch notes issued yet.</p>
            ) : (
              data.dispatches.map((g) => (
                <div key={g.id} className="flex items-center justify-between py-2 text-xs">
                  <span><strong>{g.docNumber}</strong> · {g.customerName} ({g.docDate})</span>
                  <Badge color={g.status === 'invoiced' ? 'emerald' : 'sky'}>{g.status}</Badge>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
          <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Recent Invoices (SI) &amp; Credits (SC)</h3>
          <div className="mt-3 divide-y divide-zinc-950/5 dark:divide-white/5">
            {data.invoices.slice(0, 8).map((inv) => (
              <div key={inv.id} className="flex items-center justify-between py-2 text-xs">
                <span><strong>{inv.invoiceNumber}</strong> ({inv.docType}) · {inv.customerName}</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono-num font-semibold">{formatCurrency(inv.total, t.currencyPrefix)}</span>
                  <Badge color={inv.balanceDue === 0 ? 'emerald' : 'amber'}>{inv.status}</Badge>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <SheetDialog isOpen={drawerOpen} onClose={() => setDrawerOpen(false)} title="Create Sales Quotation / Order">
        <QuoteOrderDrawer
          data={data}
          defaultDate={todayIso}
          isSubmitting={muts.createDoc.isPending}
          onSubmit={(payload) => muts.createDoc.mutate(payload)}
        />
      </SheetDialog>
    </div>
  );
}
