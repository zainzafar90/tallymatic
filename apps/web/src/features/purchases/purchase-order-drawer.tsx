import { useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { requestJson } from '../../app/http-client';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { Combobox } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { PurchasesOverviewDto } from './purchases.types';

interface PoLineDraft {
  key: string;
  productId: string;
  qty: string;
  unitCostMajor: string;
}

export interface PurchaseOrderDrawerProps {
  isOpen: boolean;
  data: PurchasesOverviewDto;
  onClose: () => void;
}

export function PurchaseOrderDrawer({ isOpen, data, onClose }: PurchaseOrderDrawerProps) {
  const qc = useQueryClient();
  const [supplierId, setSupplierId] = useState(data.suppliers[0]?.id ?? '');
  const [orderDate, setOrderDate] = useState(data.today);
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<PoLineDraft[]>([
    { key: 'po-1', productId: data.products[0]?.id ?? '', qty: '10', unitCostMajor: String(data.products[0]?.purchaseCost || '') },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (submitting) {
      return;
    }

    const validLines = lines
      .filter((l) => l.productId && Number(l.qty) > 0 && Number(l.unitCostMajor) > 0)
      .map((l) => ({ productId: l.productId, qty: Number(l.qty), unitCostMajor: l.unitCostMajor.trim() }));

    if (!supplierId || validLines.length === 0) {
      toast.error('Select a supplier and at least one product line with positive qty & cost');

      return;
    }

    setSubmitting(true);

    try {
      const res = await requestJson<{ purchaseOrder: { poNumber: string } }>('/api/purchases/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKeyRef.current },
        body: JSON.stringify({
          supplierId,
          orderDate,
          expectedDate: expectedDate || undefined,
          notes: notes.trim() || undefined,
          lines: validLines,
        }),
      });

      idemKeyRef.current = crypto.randomUUID();
      await invalidateLedgerQueries(qc);
      toast.success(`Created Purchase Order ${res.purchaseOrder.poNumber}`);
      onClose();
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SheetDialog isOpen={isOpen} onClose={onClose} size="lg" title="New Purchase Order (PO)" subtitle="Create an approved PO for 3-way Ordered / Received / Billed tracking.">
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-3">
            <Combobox
              label="Supplier"
              value={supplierId}
              options={data.suppliers.map((s) => ({ value: s.id, label: s.businessName, description: s.accountNumber }))}
              onChange={setSupplierId}
            />
          </div>
          <Input type="date" label="Order Date" value={orderDate} onChange={(e) => setOrderDate(e.target.value)} required />
          <Input type="date" label="Expected Delivery" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
          <Input label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional memo..." />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">Order Lines</span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setLines((prev) => [...prev, { key: `po-${Date.now()}`, productId: '', qty: '1', unitCostMajor: '' }])}
            >
              <Plus className="size-3" /> Add Line
            </Button>
          </div>
          {lines.map((line, idx) => (
            <div key={line.key} className="grid grid-cols-12 items-end gap-2">
              <div className="col-span-6">
                <Combobox
                  ariaLabel={`PO Product ${idx + 1}`}
                  value={line.productId}
                  compact
                  options={data.products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}`, description: String(p.purchaseCost) }))}
                  onChange={(productId) => {
                    const p = data.products.find((item) => item.id === productId);

                    setLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, productId, unitCostMajor: p?.purchaseCost ? String(p.purchaseCost) : row.unitCostMajor } : row))
                    );
                  }}
                />
              </div>
              <div className="col-span-2">
                <Input type="number" min="0.01" step="any" value={line.qty} onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r)))} isMono />
              </div>
              <div className="col-span-3">
                <Input placeholder="Unit Cost" value={line.unitCostMajor} onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, unitCostMajor: e.target.value } : r)))} isMono />
              </div>
              <div className="col-span-1 text-end">
                <Button type="button" size="xs" variant="ghost" disabled={lines.length === 1} onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}>
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" size="sm" variant="outline" onClick={onClose}>Cancel</Button>
          <Button type="submit" size="sm" variant="primary" disabled={submitting}>
            {submitting ? 'Creating PO...' : 'Create Purchase Order'}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
