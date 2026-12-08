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
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { StatusBadge } from '../../components/ui/status-badge';
import { QuoteOrderDrawer } from './quote-order-drawer';
import { useSalesPipelineMutations, useSalesPipelineOverview } from './sales.queries';

export type SalesPipelineTab = 'quotations' | 'orders';

export interface SalesPipelinePageProps {
  initialTab?: SalesPipelineTab;
  initialAction?: NavActionValue;
  actionSeq?: number;
  onConsumeAction?: () => void;
}

export function SalesPipelinePage({
  initialTab = 'quotations',
  initialAction,
  actionSeq,
  onConsumeAction,
}: SalesPipelinePageProps) {
  const { t } = useLocale();
  const query = useSalesPipelineOverview();
  const [tab, setTab] = useState<SalesPipelineTab>(initialTab);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, actionSeq]);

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
    return <div className="py-10 text-center text-sm text-zinc-500">Loading {tab}...</div>;
  }

  if (query.isError || !query.data) {
    return (
      <QueryErrorState
        title="Failed to load sales quotes and orders"
        error={query.error}
        onRetry={() => void query.refetch()}
      />
    );
  }

  const data = query.data;
  const todayIso = todayPktIsoDate();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-zinc-950 dark:text-white">
            {tab === 'quotations' ? 'Quotations' : 'Sales Orders'}
          </h1>
          <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
            {tab === 'quotations'
              ? `${data.quotes.length} quotation(s)`
              : `${data.orders.length} order(s) · ${data.dispatches.length} dispatch note(s)`}
          </p>
        </div>

        <Button size="sm" variant="primary" onClick={() => setDrawerOpen(true)}>
          <FilePlus2 className="size-3.5" /> {tab === 'quotations' ? 'New Quotation' : 'New Order'}
        </Button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        <Button size="xs" variant={tab === 'quotations' ? 'dark' : 'outline'} onClick={() => setTab('quotations')}>
          Quotations ({data.quotes.length})
        </Button>
        <Button size="xs" variant={tab === 'orders' ? 'dark' : 'outline'} onClick={() => setTab('orders')}>
          Sales Orders ({data.orders.length})
        </Button>
      </div>

      {tab === 'quotations' ? (
        <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
          <div className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {data.quotes.length === 0 ? (
              <p className="py-8 text-center text-xs text-zinc-500">No quotations yet.</p>
            ) : (
              data.quotes.map((q) => (
                <div key={q.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
                  <div>
                    <p className="font-semibold text-zinc-950 dark:text-white">{q.docNumber} · {q.customerName}</p>
                    <p className="text-zinc-500"><DateText value={q.docDate} /> · {q.lines.length} line(s)</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-num font-semibold">{formatCurrency(q.total, t.currencyPrefix)}</span>
                    <StatusBadge status={q.status} />
                    {q.status !== 'ordered' && (
                      <Button size="xs" variant="primary" onClick={() => muts.convertQuote.mutate(q.id)}>
                        Convert to Order <ArrowRight className="size-3 rtl:rotate-180" />
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
            <div className="divide-y divide-zinc-950/5 dark:divide-white/5">
              {data.orders.length === 0 ? (
                <p className="py-8 text-center text-xs text-zinc-500">No sales orders yet.</p>
              ) : (
                data.orders.map((o) => {
                  const ordQty = o.lines.reduce((a, l) => a + l.qtyOrdered, 0);
                  const dispQty = o.lines.reduce((a, l) => a + l.qtyDispatched, 0);
                  const invQty = o.lines.reduce((a, l) => a + l.qtyInvoiced, 0);

                  return (
                    <div key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs">
                      <div>
                        <p className="font-semibold text-zinc-950 dark:text-white">{o.docNumber} · {o.customerName}</p>
                        <p className="font-mono-num text-zinc-500">
                          Ordered {ordQty} · Dispatched {dispQty} · Invoiced {invQty}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-num font-semibold">{formatCurrency(o.total, t.currencyPrefix)}</span>
                        <Badge color={o.status === 'completed' ? 'emerald' : 'amber'}>{o.status}</Badge>
                        {o.status !== 'completed' && dispQty < ordQty && (
                          <Button size="xs" variant="outline" onClick={() => muts.dispatchOrder.mutate({ orderId: o.id, docDate: todayIso })}>
                            <Truck className="size-3" /> Dispatch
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

          {data.dispatches.length > 0 && (
            <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Goods Dispatch Notes</h3>
              <div className="mt-2 divide-y divide-zinc-950/5 dark:divide-white/5">
                {data.dispatches.map((g) => (
                  <div key={g.id} className="flex items-center justify-between py-2 text-xs">
                    <span><strong>{g.docNumber}</strong> · {g.customerName} ({g.docDate})</span>
                    <Badge color={g.status === 'invoiced' ? 'emerald' : 'sky'}>{g.status}</Badge>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <SheetDialog isOpen={drawerOpen} onClose={() => setDrawerOpen(false)} title="Create Quotation or Sales Order">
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
