import { useState } from 'react';
import { Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { Button } from '../../components/ui/button';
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
  const [showAdvancedCols, setShowAdvancedCols] = useState(false);
  const prodById = new Map(products.map((p) => [p.id, p]));

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-white dark:border-white/10 dark:bg-zinc-900/60">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-950/10 px-4 py-3 dark:border-white/10">
        <h3 className="text-sm font-semibold text-zinc-950 dark:text-white">Products & Services</h3>
        <div className="flex items-center gap-2">
          <Button type="button" size="xs" variant="outline" onClick={() => setShowAdvancedCols((v) => !v)}>
            <SlidersHorizontal className="size-3.5" /> {showAdvancedCols ? 'Hide Batch / Division' : 'Batch & Division'}
          </Button>
          <Button type="button" size="xs" variant="outline" onClick={onAddLine}>
            <Plus className="size-3.5" /> Add Line
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-950/10 bg-zinc-50/70 text-[11px] font-semibold uppercase text-zinc-500 dark:border-white/10 dark:bg-white/[3%] dark:text-zinc-400">
              <th className="min-w-[230px] px-3 py-2.5">Product</th>
              {showAdvancedCols && <th className="min-w-[130px] px-2 py-2.5">Batch / Lot</th>}
              {showAdvancedCols && <th className="min-w-[120px] px-2 py-2.5">Division</th>}
              <th className="w-20 px-2 py-2.5 text-end">Qty</th>
              <th className="w-28 px-2 py-2.5 text-end">Rate</th>
              <th className="w-20 px-2 py-2.5 text-end">Disc %</th>
              <th className="w-20 px-2 py-2.5 text-end">Tax %</th>
              <th className="w-28 px-3 py-2.5 text-end">Net</th>
              <th className="w-10 px-2 py-2.5" />
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-950/5 dark:divide-white/5">
            {lines.map((line, idx) => {
              const prod = prodById.get(line.productId);
              const lots = prod?.lots ?? [];
              const rate = line.unitPrice.trim() ? Number(line.unitPrice) : (prod?.salePrice ?? 0);
              const gross = (Number(line.qty) || 0) * rate;
              const net = gross * (1 - (Number(line.discountPct) || 0) / 100);
              const lineTotal = Math.max(0, net + net * ((Number(line.taxRatePct) || 0) / 100));
              const cellInput = 'font-mono-num h-8 w-full rounded-md border border-zinc-950/10 bg-white px-2 text-end text-xs outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-zinc-950';

              return (
                <tr key={line.key} className="hover:bg-zinc-950/[1.5%] dark:hover:bg-white/[1.5%]">
                  <td className="px-3 py-2">
                    <select
                      aria-label={`Product line ${idx + 1}`}
                      value={line.productId}
                      onChange={(e) => onUpdateLine(idx, { productId: e.target.value, lotId: '' })}
                      className="h-8 w-full rounded-md border border-zinc-950/10 bg-white px-2 text-xs text-zinc-900 outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-zinc-950 dark:text-zinc-100"
                    >
                      <option value="">Select product...</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} · {p.name} (Q: {p.stockOnHand})
                        </option>
                      ))}
                    </select>
                  </td>
                  {showAdvancedCols && (
                    <td className="px-2 py-2">
                      <select
                        value={line.lotId}
                        onChange={(e) => onUpdateLine(idx, { lotId: e.target.value })}
                        className="h-8 w-full rounded-md border border-zinc-950/10 bg-white px-2 text-xs dark:border-white/10 dark:bg-zinc-950"
                      >
                        <option value="">Auto FIFO</option>
                        {lots.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.lotCode} ({l.qtyRemaining})
                          </option>
                        ))}
                      </select>
                    </td>
                  )}
                  {showAdvancedCols && (
                    <td className="px-2 py-2">
                      <select
                        value={line.businessUnitId}
                        onChange={(e) => onUpdateLine(idx, { businessUnitId: e.target.value })}
                        className="h-8 w-full rounded-md border border-zinc-950/10 bg-white px-2 text-xs dark:border-white/10 dark:bg-zinc-950"
                      >
                        <option value="">Default</option>
                        {businessUnits.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    </td>
                  )}
                  <td className="px-2 py-2">
                    <input type="number" min={0.01} step="any" value={line.qty} onChange={(e) => onUpdateLine(idx, { qty: e.target.value })} className={cellInput} />
                  </td>
                  <td className="px-2 py-2">
                    <input type="text" placeholder="Auto" value={line.unitPrice} onChange={(e) => onUpdateLine(idx, { unitPrice: e.target.value })} className={cellInput} />
                  </td>
                  <td className="px-2 py-2">
                    <input type="number" min={0} max={100} step="any" placeholder="0" value={line.discountPct} onChange={(e) => onUpdateLine(idx, { discountPct: e.target.value })} className={cellInput} />
                  </td>
                  <td className="px-2 py-2">
                    <input type="number" min={0} max={100} step="any" value={line.taxRatePct} onChange={(e) => onUpdateLine(idx, { taxRatePct: e.target.value })} className={cellInput} />
                  </td>
                  <td className="font-mono-num px-3 py-2 text-end font-semibold text-zinc-950 dark:text-white">
                    {formatCurrency(lineTotal, '')}
                  </td>
                  <td className="px-2 py-2 text-end">
                    <button
                      type="button"
                      disabled={lines.length === 1}
                      onClick={() => onRemoveLine(idx)}
                      aria-label="Remove line"
                      className="cursor-pointer rounded p-1 text-zinc-400 hover:bg-zinc-100 hover:text-rose-600 disabled:opacity-30 dark:hover:bg-white/10"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-950/10 px-4 py-3 dark:border-white/10">
        <span className="text-xs text-zinc-500">Leave Rate blank to apply Wholesale Price List automatically.</span>
        <span className="font-mono-num text-sm font-bold text-zinc-950 dark:text-white">
          Total: {formatCurrency(estimatedTotal, currencyPrefix)}
        </span>
      </div>
    </div>
  );
}
