import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Select } from '../../components/ui/select';
import { useSessionQuery } from '../auth/auth.queries';
import type { SearchProductHit } from '../masters/masters-search.api';
import { useInvoicePreview } from '../sales/sales-preview.api';
import type { CreateCombinedInvoicePayload } from './khata.api';
import type { BusinessUnitSummary } from './khata.types';
import { SaleLineRow, type SaleDraftLine } from './sale-line-row';

export interface CombinedSaleDrawerProps {
  customerId: string;
  today: string;
  businessUnits: BusinessUnitSummary[];
  isSubmitting: boolean;
  onCancel: () => void;
  onSubmit: (payload: CreateCombinedInvoicePayload) => void;
}

interface CounterDraftLine extends SaleDraftLine {
  isManualPrice: boolean;
}

export function CombinedSaleDrawer({
  customerId, today, businessUnits, isSubmitting, onCancel, onSubmit,
}: CombinedSaleDrawerProps) {
  const { t } = useLocale();
  const sessionQuery = useSessionQuery();
  const fiscalMode = sessionQuery.data?.organization?.fiscalMode ?? 'off';
  const fiscalLabels: Record<string, string> = { live: 'FBR Fiscal Mode: LIVE', sandbox: 'FBR Fiscal Mode: SANDBOX', off: 'FBR Fiscal Mode: Off' };
  const [selectedProducts, setSelectedProducts] = useState<Map<string, SearchProductHit>>(() => new Map());
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => crypto.randomUUID());
  const [taxRatePct, setTaxRatePct] = useState('0');
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [lines, setLines] = useState<CounterDraftLine[]>([
    { key: 'line-0', productId: '', lotId: '', qty: 1, unitPriceMajor: 0, isManualPrice: false },
  ]);

  const parsedTax = Number(taxRatePct) || 0;
  const previewQuery = useInvoicePreview({
    customerId, invoiceDate: today,
    lines: lines.map((l) => ({
      productId: l.productId, lotId: l.lotId || undefined, qty: l.qty,
      unitPriceMajor: l.isManualPrice ? l.unitPriceMajor.toFixed(2) : undefined, taxRatePct: parsedTax,
    })),
  });
  const preview = previewQuery.data;
  const fallbackTotal = lines.reduce((sum, line) => sum + line.qty * line.unitPriceMajor, 0) * (1 + parsedTax / 100);
  const displayTotal = preview ? preview.total : fallbackTotal;

  function handleProductChange(lineKey: string, productId: string, hit?: SearchProductHit) {
    if (hit) {
      setSelectedProducts((prev) => new Map(prev).set(productId, hit));
    }

    const prod = hit ?? selectedProducts.get(productId);

    setIdempotencyKey(crypto.randomUUID());
    setLines((prev) =>
      prev.map((row) =>
        row.key === lineKey
          ? { ...row, productId, lotId: prod?.lots[0]?.id ?? '', qty: 1, unitPriceMajor: prod?.salePrice ?? 0, isManualPrice: false }
          : row
      )
    );
  }

  function handleUpdateLine(lineKey: string, patch: Partial<SaleDraftLine>) {
    setIdempotencyKey(crypto.randomUUID());
    setLines((prev) =>
      prev.map((row) =>
        row.key === lineKey
          ? { ...row, ...patch, isManualPrice: patch.unitPriceMajor !== undefined ? true : row.isManualPrice }
          : row
      )
    );
  }

  function handleAddLine() {
    setIdempotencyKey(crypto.randomUUID());
    setLines((prev) => [
      ...prev,
      { key: `line-${Date.now()}-${prev.length}`, productId: '', lotId: '', qty: 1, unitPriceMajor: 0, isManualPrice: false },
    ]);
  }

  function handleConfirm() {
    const valid = lines.filter((l) => l.productId && l.qty > 0);

    if (valid.length === 0) {
      return;
    }

    onSubmit({
      customerId, invoiceDate: today, overrideCreditLimit, idempotencyKey,
      lines: valid.map((line) => ({
        productId: line.productId, lotId: line.lotId || undefined, qty: line.qty,
        unitPriceMajor: line.isManualPrice ? line.unitPriceMajor.toFixed(2) : undefined, taxRatePct: parsedTax,
      })),
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge color={fiscalMode === 'off' ? 'zinc' : 'amber'}>{fiscalLabels[fiscalMode] ?? 'FBR Fiscal Mode: Off'}</Badge>
        <div className="w-40">
          <Select
            value={taxRatePct}
            options={[{ value: '0', label: 'Tax: 0% Exempt' }, { value: '18', label: 'GST: 18%' }, { value: '5', label: 'Tax: 5%' }]}
            onChange={setTaxRatePct}
          />
        </div>
      </div>

      <div className="space-y-2.5">
        {lines.map((line, idx) => {
          const validOrdinal = lines.slice(0, idx).filter((r) => r.productId && r.qty > 0).length;
          const prevLine = line.productId && line.qty > 0 ? preview?.lines[validOrdinal] : undefined;
          const displayLine = !line.isManualPrice && prevLine ? { ...line, unitPriceMajor: prevLine.unitPrice } : line;

          return (
            <div key={line.key} className="space-y-1">
              <SaleLineRow
                line={displayLine}
                today={today}
                selectedProduct={selectedProducts.get(line.productId)}
                businessUnits={businessUnits}
                onProductChange={handleProductChange}
                onUpdateLine={handleUpdateLine}
              />
              {!line.isManualPrice && prevLine?.priceSource === 'price_list' && (
                <p className="px-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  Wholesale Price List rate applied ({formatCurrency(prevLine.unitPrice, t.currencyPrefix)})
                </p>
              )}
            </div>
          );
        })}
      </div>

      {preview?.creditLimitExceeded && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="size-3.5 shrink-0" />
            Credit limit ({formatCurrency(preview.creditLimit, t.currencyPrefix)}) exceeded
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
            <input type="checkbox" checked={overrideCreditLimit} onChange={(e) => setOverrideCreditLimit(e.target.checked)} className="size-3.5" />
            <span>Manager Override</span>
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <button type="button" onClick={handleAddLine} className="cursor-pointer text-sm font-semibold text-emerald-600 hover:underline dark:text-emerald-400">
          + Add Another Division Item
        </button>

        <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:items-center">
          <span className="font-mono-num text-center text-base font-semibold text-zinc-950 sm:me-2 sm:text-sm dark:text-white">
            Total: {formatCurrency(displayTotal, t.currencyPrefix)}
          </span>
          <Button variant="outline" onClick={onCancel}>Cancel</Button>
          <Button variant="primary" disabled={isSubmitting || !lines.some((l) => l.productId)} onClick={handleConfirm}>
            {isSubmitting ? 'Posting...' : 'Post Combined Invoice'}
          </Button>
        </div>
      </div>
    </div>
  );
}
