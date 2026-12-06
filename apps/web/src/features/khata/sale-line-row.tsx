import { AlertTriangle } from 'lucide-react';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { BusinessUnitSummary, ProductLotOption, ProductOption } from './khata.types';

export interface SaleDraftLine {
  key: string;
  productId: string;
  lotId: string;
  qty: number;
  unitPriceMajor: number;
}

export interface SaleLineRowProps {
  line: SaleDraftLine;
  products: ProductOption[];
  businessUnits: BusinessUnitSummary[];
  onProductChange: (lineKey: string, productId: string) => void;
  onUpdateLine: (lineKey: string, patch: Partial<SaleDraftLine>) => void;
}

function formatLotHint(lot: ProductLotOption): string {
  if (!lot.supplierWarrantyUntil) {
    return `${lot.qtyRemaining}u · No warranty`;
  }

  if (lot.severity === 'expired') {
    return `${lot.qtyRemaining}u · EXPIRED`;
  }

  return `${lot.qtyRemaining}u · ${lot.daysRemaining}d left`;
}

function buildLotWarning(lot: ProductLotOption | undefined): string | null {
  if (!lot) {
    return null;
  }

  if (lot.severity === 'expired') {
    return `Lot ${lot.lotCode} sat past its supplier shelf-warranty (${lot.supplierWarrantyUntil}). Line will stamp as NO-CLAIM clearance.`;
  }

  if (lot.severity === 'critical_7d') {
    return `Lot ${lot.lotCode} has only ${lot.daysRemaining}d supplier shelf-warranty left (${lot.supplierWarrantyUntil}). Customer claim window will auto-cap.`;
  }

  return null;
}

export function SaleLineRow({
  line,
  products,
  businessUnits,
  onProductChange,
  onUpdateLine,
}: SaleLineRowProps) {
  const product = products.find((item) => item.id === line.productId);
  const lot = product?.lots.find((item) => item.id === line.lotId);
  const unit = businessUnits.find((item) => item.id === product?.businessUnitId);
  const warning = buildLotWarning(lot);

  const productOptions = products.map((item) => ({
    value: item.id,
    label: item.name,
    description: `${item.stockOnHand}u`,
  }));

  const lotOptions = (product?.lots ?? []).map((item) => ({
    value: item.id,
    label: item.lotCode,
    description: formatLotHint(item),
  }));

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-zinc-50 p-3 dark:border-white/10 dark:bg-white/[4%]">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div className="sm:col-span-4">
          <Select
            label={`Product (${unit?.name ?? 'Division'})`}
            value={line.productId}
            options={productOptions}
            onChange={(val) => onProductChange(line.key, val)}
          />
        </div>

        <div className="sm:col-span-4">
          <Select
            label="Lot / Shelf-Warranty"
            value={line.lotId}
            options={lotOptions}
            onChange={(val) => onUpdateLine(line.key, { lotId: val })}
          />
        </div>

        <div className="grid grid-cols-2 gap-2 sm:col-span-4">
          <Input
            label="Qty"
            type="number"
            min="1"
            isMono
            value={line.qty}
            onChange={(e) => onUpdateLine(line.key, { qty: Math.max(1, Number(e.target.value)) })}
          />
          <Input
            label="Rate"
            type="number"
            min="0"
            isMono
            value={line.unitPriceMajor}
            onChange={(e) => onUpdateLine(line.key, { unitPriceMajor: Number(e.target.value) })}
          />
        </div>
      </div>

      {warning && (
        <div className="mt-2.5 flex items-center gap-2 rounded-lg bg-rose-500/12 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
          <AlertTriangle className="size-4 shrink-0" />
          <span>{warning}</span>
        </div>
      )}
    </div>
  );
}
