import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { formatCurrency } from '../../app/format-currency';
import { todayPktIsoDate } from '../../app/format-date';
import { requestJson } from '../../app/http-client';
import { useLocale } from '../../app/locale-context';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { useSalesInvoiceDetail } from './sales-register.queries';

export interface SalesCreditDrawerProps {
  invoiceId: string | null;
  onClose: () => void;
  onPosted?: (creditId: string) => void;
}

export function SalesCreditDrawer({ invoiceId, onClose, onPosted }: SalesCreditDrawerProps) {
  const { t } = useLocale();
  const qc = useQueryClient();
  const detailQuery = useSalesInvoiceDetail(invoiceId);
  const [creditDate, setCreditDate] = useState(() => todayPktIsoDate());
  const [restockType, setRestockType] = useState<'good_stock' | 'quarantine_claim'>('good_stock');
  const [notes, setNotes] = useState('');
  const [qtyByLine, setQtyByLine] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  if (!invoiceId) {
    return null;
  }

  const detail = detailQuery.data;
  const returnableLines = (detail?.lines ?? []).filter((l) => l.qty - l.creditedQty > 0);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (submitting || !detail) {
      return;
    }

    const lines = returnableLines
      .map((l) => ({
        invoiceLineId: l.id,
        productId: l.productId,
        qty: Number(qtyByLine[l.id] ?? '0'),
      }))
      .filter((l) => Number.isFinite(l.qty) && l.qty > 0);

    if (lines.length === 0) {
      toast.error('Enter a return quantity for at least one line');

      return;
    }

    setSubmitting(true);

    try {
      const res = await requestJson<{ credit: { id: string; creditNumber: string } }>('/api/sales/credits', {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKeyRef.current },
        body: JSON.stringify({
          invoiceId: detail.invoice.id,
          creditDate,
          restockType,
          notes: notes.trim() || undefined,
          lines,
        }),
      });

      idemKeyRef.current = crypto.randomUUID();
      await invalidateLedgerQueries(qc);
      toast.success(`Posted Sales Credit Note ${res.credit.creditNumber}`);
      onClose();
      onPosted?.(res.credit.id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SheetDialog
      isOpen={Boolean(invoiceId)}
      onClose={onClose}
      size="lg"
      title={detail ? `Sales Credit Note (SC) — ${detail.invoice.invoiceNumber}` : 'Issue Sales Credit Note (SC)'}
      subtitle="Return goods to sellable stock or quarantine and credit the customer's 230201 ledger."
    >
      {detailQuery.isError && (
        <QueryErrorState title="Could not load invoice lines" error={detailQuery.error} onRetry={() => void detailQuery.refetch()} />
      )}
      {detailQuery.isPending && !detail && (
        <div className="py-8 text-center text-sm text-zinc-500">Loading invoice lines...</div>
      )}
      {detail && (
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input type="date" label="Credit Date" value={creditDate} onChange={(e) => setCreditDate(e.target.value)} required />
            <Select
              label="Restock Destination"
              value={restockType}
              options={[
                { value: 'good_stock', label: 'Good Sellable Stock (Main Warehouse)' },
                { value: 'quarantine_claim', label: 'Damaged / Warranty Quarantine' },
              ]}
              onChange={(v) => setRestockType(v as 'good_stock' | 'quarantine_claim')}
            />
          </div>

          <div className="divide-y divide-zinc-950/10 rounded-xl border border-zinc-950/10 dark:divide-white/10 dark:border-white/10">
            {returnableLines.length === 0 ? (
              <p className="p-4 text-center text-xs text-zinc-500">All lines on this invoice have already been credited.</p>
            ) : (
              returnableLines.map((line) => {
                const maxQty = Math.max(0, line.qty - line.creditedQty);

                return (
                  <div key={line.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-zinc-950 dark:text-white">{line.productCode} · {line.productName}</p>
                      <p className="text-zinc-500">
                        Billed {line.qty} · Credited {line.creditedQty} · Rate {formatCurrency(line.unitPrice, t.currencyPrefix)}
                      </p>
                    </div>
                    <div className="w-28">
                      <Input
                        type="number"
                        min={0}
                        max={maxQty}
                        step="any"
                        label={`Return (max ${maxQty})`}
                        value={qtyByLine[line.id] ?? ''}
                        placeholder="0"
                        onChange={(e) => setQtyByLine((prev) => ({ ...prev, [line.id]: e.target.value }))}
                        isMono
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <Input label="Reason / Notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Customer returned unopened display" />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" size="sm" variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" size="sm" variant="primary" disabled={submitting || returnableLines.length === 0}>
              {submitting ? 'Posting SC...' : 'Post Credit Note (SC)'}
            </Button>
          </div>
        </form>
      )}
    </SheetDialog>
  );
}
