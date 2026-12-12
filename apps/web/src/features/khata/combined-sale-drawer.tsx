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
import { usePriceListOptions } from '../inventory/price-lists.queries';
import { toPriceListOverride, useInvoicePreview } from '../sales/sales-preview.api';
import { InvoicePreviewFeedback } from '../sales/invoice-preview-feedback';
import { InvoicePriceWarnings } from '../sales/sales-lines/invoice-price-warnings';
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

export function CombinedSaleDrawer({
  customerId, today, businessUnits, isSubmitting, onCancel, onSubmit,
}: CombinedSaleDrawerProps) {
  const { t } = useTranslation(['ledger', 'common']);
  const { currencyPrefix } = useLocale();
  const sessionQuery = useSessionQuery();
  const priceListsQuery = usePriceListOptions();
  const activePriceLists = priceListsQuery.data?.priceLists ?? [];
  const fiscalMode = sessionQuery.data?.organization?.fiscalMode ?? 'off';
  const [selectedProducts, setSelectedProducts] = useState<Map<string, SearchProductHit>>(() => new Map());
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => crypto.randomUUID());
  const [priceListChoice, setPriceListChoice] = useState('');
  const [taxRatePct, setTaxRatePct] = useState('0');
  const [notes, setNotes] = useState('');
  const [overrideCreditLimit, setOverrideCreditLimit] = useState(false);
  const [lines, setLines] = useState<SaleDraftLine[]>([
    { key: 'line-0', productId: '', lotId: '', qty: 1 },
  ]);

  const parsedTax = Number(taxRatePct) || 0;
  const validLines = lines.filter(line => line.productId && line.qty > 0);
  const payload = {
    customerId, priceListId: toPriceListOverride(priceListChoice), invoiceDate: today,
    lines: validLines.map(line => ({
      productId: line.productId, lotId: line.lotId || undefined, qty: line.qty,
      unitPriceMajor: line.unitPriceMajor || undefined, taxRatePct: parsedTax,
    })),
  };
  const previewQuery = useInvoicePreview(payload);
  const preview = previewQuery.data;
  const previewByLine = new Map(validLines.map((line, index) => [line.key, preview?.lines[index]]));
  const canSubmit = previewQuery.status === 'ready' && !isSubmitting;

  function handleProductChange(lineKey: string, productId: string, hit?: SearchProductHit) {
    if (hit) {
      setSelectedProducts((prev) => new Map(prev).set(productId, hit));
    }

    const prod = hit ?? selectedProducts.get(productId);

    setIdempotencyKey(crypto.randomUUID());
    setLines((prev) =>
      prev.map((row) =>
        row.key === lineKey
          ? { ...row, productId, lotId: prod?.lots[0]?.id ?? '', qty: 1, unitPriceMajor: undefined }
          : row
      )
    );
  }

  function handleUpdateLine(lineKey: string, patch: Partial<SaleDraftLine>) {
    setIdempotencyKey(crypto.randomUUID());
    setLines((prev) => prev.map((row) => row.key === lineKey ? { ...row, ...patch } : row));
  }

  function handleAddLine() {
    setIdempotencyKey(crypto.randomUUID());
    setLines((prev) => [
      ...prev,
      { key: `line-${Date.now()}-${prev.length}`, productId: '', lotId: '', qty: 1 },
    ]);
  }

  function handleConfirm() {
    if (!canSubmit || !preview) {
      return;
    }

    onSubmit({
      ...payload, expectedTotalMinor: preview.totalMinor,
      notes: notes.trim() || undefined, overrideCreditLimit, idempotencyKey,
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
                ariaLabel={t('sale.priceTier')}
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
        {lines.map((line) => {
          const prevLine = previewByLine.get(line.key);

          return (
            <div key={line.key} className="space-y-1">
              <SaleLineRow
                line={line}
                automaticRate={prevLine?.unitPrice}
                today={today}
                selectedProduct={selectedProducts.get(line.productId)}
                businessUnits={businessUnits}
                onProductChange={handleProductChange}
                onUpdateLine={handleUpdateLine}
              />
              <InvoicePriceWarnings line={prevLine} canViewCost={Boolean(sessionQuery.data?.canViewCost)} />
              {!line.unitPriceMajor && prevLine?.priceSource === 'price_list' && (
                <p className="px-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                  {t('sale.priceListApplied', { rate: formatDisplayCurrency(prevLine.unitPrice, currencyPrefix) })}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <InvoicePreviewFeedback state={previewQuery} />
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
            {t('sale.total', { amount: preview ? formatDisplayCurrency(preview.total, currencyPrefix) : '—' })}
          </span>
          <Button variant="outline" onClick={onCancel}>{t('common:actions.cancel')}</Button>
          <Button variant="primary" disabled={!canSubmit} onClick={handleConfirm}>
            {isSubmitting ? t('common:states.posting') : t('sale.post')}
          </Button>
        </div>
      </div>
    </div>
  );
}
