import { Plus, Trash2 } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { SalesRegisterProduct } from './sales-register.api';

export interface InvoiceDraftLine {
  key: string;
  productId: string;
  lotId: string;
  businessUnitId: string;
  qty: string;
  unitPrice: string;
  discountPct: string;
  taxRatePct: string;
}

export interface NewInvoiceLinesCardProps {
  lines: InvoiceDraftLine[];
  products: SalesRegisterProduct[];
  businessUnits: Array<{ id: string; code: string; name: string }>;
  currencyPrefix: string;
  estimatedTotal: number;
  onAddLine: () => void;
  onUpdateLine: (idx: number, patch: Partial<InvoiceDraftLine>) => void;
  onRemoveLine: (idx: number) => void;
}

export function NewInvoiceLinesCard({
  lines,
  products,
  businessUnits,
  currencyPrefix,
  estimatedTotal,
  onAddLine,
  onUpdateLine,
  onRemoveLine,
}: NewInvoiceLinesCardProps) {
  const prodById = new Map(products.map((p) => [p.id, p]));

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white p-4 dark:border-white/10 dark:bg-zinc-900/60">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Invoice Items</h3>
        <Button type="button" size="xs" variant="outline" onClick={onAddLine}>
          <Plus className="size-3.5" /> Add Line
        </Button>
      </div>

      <div className="space-y-3">
        {lines.map((line, idx) => {
          const prod = prodById.get(line.productId);
          const lots = prod?.lots ?? [];

          return (
            <div key={line.key} className="grid grid-cols-1 gap-2 rounded-lg border border-zinc-950/5 bg-zinc-50/60 p-3 md:grid-cols-12 dark:border-white/5 dark:bg-white/[2%]">
              <div className="md:col-span-4">
                <Select
                  label="Product"
                  value={line.productId}
                  options={[
                    { value: '', label: 'Select item...' },
                    ...products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}`, description: formatCurrency(p.salePrice, currencyPrefix) })),
                  ]}
                  onChange={(pid) => onUpdateLine(idx, { productId: pid, lotId: '' })}
                />
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Batch / Lot"
                  value={line.lotId}
                  options={[{ value: '', label: 'Auto FIFO' }, ...lots.map((l) => ({ value: l.id, label: `${l.lotCode} (${l.qtyRemaining})` }))]}
                  onChange={(lotId) => onUpdateLine(idx, { lotId })}
                />
              </div>
              <div className="md:col-span-2">
                <Select
                  label="Division"
                  value={line.businessUnitId}
                  options={[{ value: '', label: 'Item Default' }, ...businessUnits.map((u) => ({ value: u.id, label: u.name }))]}
                  onChange={(businessUnitId) => onUpdateLine(idx, { businessUnitId })}
                />
              </div>
              <div className="md:col-span-1">
                <Input label="Qty" type="number" min={0.01} step="any" value={line.qty} onChange={(e) => onUpdateLine(idx, { qty: e.target.value })} isMono />
              </div>
              <div className="md:col-span-1">
                <Input label="Rate" placeholder="Auto" value={line.unitPrice} onChange={(e) => onUpdateLine(idx, { unitPrice: e.target.value })} isMono />
              </div>
              <div className="md:col-span-1">
                <Input label="Tax%" type="number" min={0} max={100} value={line.taxRatePct} onChange={(e) => onUpdateLine(idx, { taxRatePct: e.target.value })} isMono />
              </div>
              <div className="flex items-end justify-end md:col-span-1">
                <Button type="button" size="xs" variant="outline" disabled={lines.length === 1} onClick={() => onRemoveLine(idx)}>
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-950/10 pt-4 dark:border-white/10">
        <p className="text-xs text-zinc-500 dark:text-zinc-400">
          Double-entry: Dr Debtors · Cr Sales Revenue · Dr COGS · Cr Stock (FIFO)
        </p>
        <p className="font-mono-num text-base font-bold text-zinc-950 dark:text-white">
          Estimated Total: {formatCurrency(estimatedTotal, currencyPrefix)}
        </p>
      </div>
    </div>
  );
}
