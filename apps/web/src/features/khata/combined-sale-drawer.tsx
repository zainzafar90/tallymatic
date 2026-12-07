import { useState } from 'react';
import { formatCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { useSessionQuery } from '../auth/auth.queries';
import type { CreateCombinedInvoicePayload } from './khata.api';
import type { BusinessUnitSummary, ProductOption } from './khata.types';
import { SaleLineRow, type SaleDraftLine } from './sale-line-row';

export interface CombinedSaleDrawerProps {
  customerId: string;
  today: string;
  products: ProductOption[];
  businessUnits: BusinessUnitSummary[];
  isSubmitting: boolean;
  onCancel: () => void;
  onSubmit: (payload: CreateCombinedInvoicePayload) => void;
}

export function CombinedSaleDrawer({
  customerId,
  today,
  products,
  businessUnits,
  isSubmitting,
  onCancel,
  onSubmit,
}: CombinedSaleDrawerProps) {
  const { t } = useLocale();
  const sessionQuery = useSessionQuery();
  const fiscalMode = sessionQuery.data?.organization?.fiscalMode ?? 'off';
  const fiscalLabels: Record<string, string> = {
    live: 'FBR Fiscal Mode: LIVE',
    sandbox: 'FBR Fiscal Mode: SANDBOX',
    off: 'FBR Fiscal Mode: Off',
  };
  const firstProduct = products[0];
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => crypto.randomUUID());
  const [lines, setLines] = useState<SaleDraftLine[]>([
    {
      key: 'line-0',
      productId: firstProduct?.id ?? '',
      lotId: firstProduct?.lots[0]?.id ?? '',
      qty: 1,
      unitPriceMajor: firstProduct?.salePrice ?? 0,
    },
  ]);

  const draftTotal = lines.reduce((sum, line) => sum + line.qty * line.unitPriceMajor, 0);

  function handleProductChange(lineKey: string, productId: string) {
    const nextProduct = products.find((item) => item.id === productId);

    setIdempotencyKey(crypto.randomUUID());
    setLines((prev) =>
      prev.map((row) =>
        row.key === lineKey
          ? {
              ...row,
              productId,
              lotId: nextProduct?.lots[0]?.id ?? '',
              qty: 1,
              unitPriceMajor: nextProduct?.salePrice ?? 0,
            }
          : row
      )
    );
  }

  function handleUpdateLine(lineKey: string, patch: Partial<SaleDraftLine>) {
    setIdempotencyKey(crypto.randomUUID());
    setLines((prev) => prev.map((row) => (row.key === lineKey ? { ...row, ...patch } : row)));
  }

  function handleAddLine() {
    const nextProduct = products[lines.length % products.length];

    if (!nextProduct) {
      return;
    }

    setIdempotencyKey(crypto.randomUUID());
    setLines((prev) => [
      ...prev,
      {
        key: `line-${Date.now()}-${prev.length}`,
        productId: nextProduct.id,
        lotId: nextProduct.lots[0]?.id ?? '',
        qty: 1,
        unitPriceMajor: nextProduct.salePrice,
      },
    ]);
  }

  function handleConfirm() {
    onSubmit({
      customerId,
      invoiceDate: today,
      idempotencyKey,
      lines: lines.map((line) => ({
        productId: line.productId,
        lotId: line.lotId || undefined,
        qty: line.qty,
        unitPriceMajor: line.unitPriceMajor.toFixed(2),
        taxRatePct: 0,
      })),
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Badge color={fiscalMode === 'off' ? 'zinc' : 'amber'}>{fiscalLabels[fiscalMode] ?? 'FBR Fiscal Mode: Off'}</Badge>
      </div>

      <div className="space-y-2.5">
        {lines.map((line) => (
          <SaleLineRow
            key={line.key}
            line={line}
            products={products}
            businessUnits={businessUnits}
            onProductChange={handleProductChange}
            onUpdateLine={handleUpdateLine}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <button
          type="button"
          onClick={handleAddLine}
          className="cursor-pointer text-sm font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
        >
          + Add Another Division Item
        </button>

        <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:items-center">
          <span className="font-mono-num text-center text-base font-semibold text-zinc-950 sm:me-2 sm:text-sm dark:text-white">
            Total: {formatCurrency(draftTotal, t.currencyPrefix)}
          </span>
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant="dark" disabled={isSubmitting} onClick={handleConfirm}>
            {isSubmitting ? 'Posting...' : 'Post Combined Invoice'}
          </Button>
        </div>
      </div>
    </div>
  );
}
