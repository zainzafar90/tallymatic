import { useState } from 'react';
import type { ParseKeys } from 'i18next';
import { AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { useSessionQuery } from '../auth/auth.queries';
import type { SearchProductHit } from '../masters/masters-search.api';
import { useMastersOverview } from '../masters/masters.queries';
import { toPriceListOverride, useInvoicePreview } from '../sales/sales-preview.api';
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

const FISCAL_KEYS: Record<string, ParseKeys<'ledger'>> = {
  live: 'sale.fiscal.live',
  sandbox: 'sale.fiscal.sandbox',
  off: 'sale.fiscal.off',
};

interface CounterDraftLine extends SaleDraftLine {
  isManualPrice: boolean;
}

export function CombinedSaleDrawer({
  customerId, today, businessUnits, isSubmitting, onCancel, onSubmit,
}: CombinedSaleDrawerProps) {
  const { t } = useTranslation(['ledger', 'common']);
  const { currencyPrefix } = useLocale();
  const sessionQuery = useSessionQuery();
  const priceListsQuery = useMastersOverview({ limit: 1, entity: 'customers' });
  const activePriceLists = priceListsQuery.data?.priceLists ?? [];
  const fiscalMode = sessionQuery.data?.organization?.fiscalMode ?? 'off';
  const [selectedProducts, setSelectedProducts] = useState<Map<string, SearchProductHit>>(() => new Map());
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => crypto.randomUUID());
  const [priceListChoice, setPriceListChoice] = useState('');
  const [taxRatePct, setTaxRatePct] = useState('0');
  const [notes, setNotes] = useState('');
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [lines, setLines] = useState<CounterDraftLine[]>([
    { key: 'line-0', productId: '', lotId: '', qty: 1, unitPriceMajor: 0, isManualPrice: false },
  ]);

  const parsedTax = Number(taxRatePct) || 0;
  const priceListOverride = toPriceListOverride(priceListChoice);
  const previewQuery = useInvoicePreview({
    customerId, priceListId: priceListOverride, invoiceDate: today,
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
      customerId, priceListId: priceListOverride, invoiceDate: today, notes: notes.trim() || undefined,
      overrideCreditLimit, idempotencyKey,
      lines: valid.map((line) => ({
        productId: line.productId, lotId: line.lotId || undefined, qty: line.qty,
        unitPriceMajor: line.isManualPrice ? line.unitPriceMajor.toFixed(2) : undefined, taxRatePct: parsedTax,
      })),
    });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge color={fiscalMode === 'off' ? 'zinc' : 'amber'}>{t(FISCAL_KEYS[fiscalMode] ?? 'sale.fiscal.off')}</Badge>
        <div className="flex flex-wrap items-center gap-2">
          {activePriceLists.length > 0 && (
            <div className="w-44">
              <Select
                aria-label={t('sale.priceTier')}
                value={priceListChoice}
                options={[
                  { value: '', label: t('sale.priceTierAuto') },
                  { value: 'standard', label: t('sale.priceTierStandard') },
                  ...activePriceLists.map((pl) => ({ value: pl.id, label: pl.name })),
                ]}
                onChange={(val) => {
                  setPriceListChoice(val);
                  setIdempotencyKey(crypto.randomUUID());
                }}
              />
            </div>
          )}
          <div className="w-40">
            <Select value={taxRatePct} options={[{ value: '0', label: t('sale.tax.exempt') }, { value: '18', label: t('sale.tax.gst18') }, { value: '5', label: t('sale.tax.tax5') }]} onChange={setTaxRatePct} />
          </div>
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
                  {t('sale.priceListApplied', { rate: formatDisplayCurrency(prevLine.unitPrice, currencyPrefix) })}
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
            {t('sale.creditLimitExceeded', { limit: formatDisplayCurrency(preview.creditLimit, currencyPrefix) })}
          </span>
          <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
            <input type="checkbox" checked={overrideCreditLimit} onChange={(e) => setOverrideCreditLimit(e.target.checked)} className="size-3.5" />
            <span>{t('sale.managerOverride')}</span>
          </label>
        </div>
      )}

      <Input
        label={t('receive.notes')}
        placeholder={t('sale.notesPlaceholder')}
        value={notes}
        onChange={(e) => {
          setNotes(e.target.value);
          setIdempotencyKey(crypto.randomUUID());
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <button type="button" onClick={handleAddLine} className="cursor-pointer text-sm font-semibold text-emerald-600 hover:underline dark:text-emerald-400">
          {t('sale.addItem')}
        </button>

        <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row sm:items-center">
          <span className="font-mono-num text-center text-base font-semibold text-zinc-950 sm:me-2 sm:text-sm dark:text-white">
            {t('sale.total', { amount: formatDisplayCurrency(displayTotal, currencyPrefix) })}
          </span>
          <Button variant="outline" onClick={onCancel}>{t('common:actions.cancel')}</Button>
          <Button variant="primary" disabled={isSubmitting || !lines.some((l) => l.productId)} onClick={handleConfirm}>
            {isSubmitting ? t('common:states.posting') : t('sale.post')}
          </Button>
        </div>
      </div>
    </div>
  );
}
