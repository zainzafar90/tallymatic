import { useRef, useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { todayPktIsoDate } from '../../app/format-date';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { SalesRegisterResponse } from './sales-register.api';
import { useBatchInvoicesMutation } from './sales-register.queries';

interface BatchRow {
  key: string;
  customerId: string;
  productId: string;
  qty: string;
  unitPrice: string;
}

export interface BatchInvoiceDrawerProps {
  isOpen: boolean;
  data: SalesRegisterResponse;
  onClose: () => void;
}

export function BatchInvoiceDrawer({ isOpen, data, onClose }: BatchInvoiceDrawerProps) {
  const firstCust = data.customers[0]?.id ?? '';
  const firstProd = data.products[0];
  const [invoiceDate, setInvoiceDate] = useState(() => todayPktIsoDate());
  const [rows, setRows] = useState<BatchRow[]>([
    { key: 'b-1', customerId: firstCust, productId: firstProd?.id ?? '', qty: '1', unitPrice: '' },
    { key: 'b-2', customerId: data.customers[1]?.id ?? firstCust, productId: firstProd?.id ?? '', qty: '1', unitPrice: '' },
  ]);
  const batchMut = useBatchInvoicesMutation();
  const idemKeyRef = useRef(crypto.randomUUID());

  function addRow() {
    setRows((prev) => [
      ...prev,
      { key: `b-${Date.now()}-${prev.length}`, customerId: firstCust, productId: firstProd?.id ?? '', qty: '1', unitPrice: '' },
    ]);
  }

  function updateRow(idx: number, patch: Partial<BatchRow>) {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const valid = rows.filter((r) => r.customerId && r.productId && Number(r.qty) > 0);

    if (valid.length === 0) {
      toast.error('Add at least one valid invoice row');

      return;
    }

    try {
      const res = await batchMut.mutateAsync({
        idempotencyKey: idemKeyRef.current,
        invoices: valid.map((r) => ({
          customerId: r.customerId,
          invoiceDate,
          lines: [
            {
              productId: r.productId,
              qty: Number(r.qty),
              unitPriceMajor: r.unitPrice.trim() || undefined,
              taxRatePct: 0,
            },
          ],
        })),
      });

      idemKeyRef.current = crypto.randomUUID();
      toast.success(`Posted ${res.count} batch sales invoice(s)`);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    }
  }

  return (
    <SheetDialog
      isOpen={isOpen}
      title="Batch Sales Invoices"
      subtitle="Post multiple customer invoices in one click — all succeed or roll back together."
      size="lg"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="w-48">
            <Input type="date" label="Invoice Date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required />
          </div>
          <Button type="button" size="xs" variant="outline" onClick={addRow}>
            <Plus className="size-3.5" /> Add Invoice Row
          </Button>
        </div>

        <div className="space-y-2.5">
          {rows.map((row, idx) => (
            <div key={row.key} className="grid grid-cols-1 gap-2 rounded-lg border border-zinc-950/10 bg-zinc-50/70 p-2.5 sm:grid-cols-12 dark:border-white/10 dark:bg-white/[3%]">
              <div className="sm:col-span-4">
                <Select
                  searchable
                  label={idx === 0 ? 'Customer' : undefined}
                  placeholder="Search customer..."
                  value={row.customerId}
                  onChange={(val) => updateRow(idx, { customerId: val })}
                  options={data.customers.map((c) => ({ value: c.id, label: c.name }))}
                />
              </div>
              <div className="sm:col-span-4">
                <Select
                  searchable
                  label={idx === 0 ? 'Product' : undefined}
                  placeholder="Search SKU or product..."
                  value={row.productId}
                  onChange={(val) => updateRow(idx, { productId: val })}
                  options={data.products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
                />
              </div>
              <div className="sm:col-span-1">
                <Input label={idx === 0 ? 'Qty' : undefined} type="number" min="0.01" step="0.01" value={row.qty} onChange={(e) => updateRow(idx, { qty: e.target.value })} isMono required />
              </div>
              <div className="sm:col-span-2">
                <Input label={idx === 0 ? 'Rate' : undefined} value={row.unitPrice} onChange={(e) => updateRow(idx, { unitPrice: e.target.value })} placeholder="Auto" isMono />
              </div>
              <div className="flex items-end justify-end sm:col-span-1">
                {rows.length > 1 && (
                  <Button type="button" size="xs" variant="ghost" aria-label="Remove row" onClick={() => setRows((p) => p.filter((_, i) => i !== idx))}>
                    <Trash2 className="size-3.5 text-rose-500" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={batchMut.isPending}>
            {batchMut.isPending ? 'Posting...' : `Post ${rows.length} Invoice(s)`}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
