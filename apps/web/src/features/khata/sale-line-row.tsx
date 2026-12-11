import { useCallback, useState } from 'react';
import type { TFunction } from 'i18next';
import { AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayDate, type DisplayDateFormat } from '../../app/format-date';
import { AsyncEntityCombobox } from '../../components/ui/async-entity-combobox';
import type { ComboboxOption } from '../../components/ui/combobox';
import { useDateFormat } from '../../components/ui/date-text';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { SearchProductHit } from '../masters/masters-search.api';
import type { BusinessUnitSummary } from './khata.types';

export interface SaleDraftLine {
  key: string;
  productId: string;
  lotId: string;
  qty: number;
  unitPriceMajor: number;
}

export interface SaleLineRowProps {
  line: SaleDraftLine;
  today: string;
  selectedProduct?: SearchProductHit;
  businessUnits: BusinessUnitSummary[];
  onProductChange: (lineKey: string, productId: string, hit?: SearchProductHit) => void;
  onUpdateLine: (lineKey: string, patch: Partial<SaleDraftLine>) => void;
}

type SearchLot = SearchProductHit['lots'][number];
type LedgerT = TFunction<'ledger'>;

function daysUntil(targetIso: string | null, todayIso: string): number | null {
  if (!targetIso) {
    return null;
  }

  return Math.round((Date.parse(`${targetIso}T00:00:00Z`) - Date.parse(`${todayIso}T00:00:00Z`)) / 86_400_000);
}

function formatLotHint(lot: SearchLot, today: string, t: LedgerT): string {
  const days = daysUntil(lot.supplierWarrantyUntil, today);

  if (days === null) {
    return t('line.hint.noWarranty', { qty: lot.qtyRemaining });
  }

  if (days < 0) {
    return t('line.hint.expired', { qty: lot.qtyRemaining });
  }

  return t('line.hint.daysLeft', { qty: lot.qtyRemaining, days });
}

function buildLotWarning(lot: SearchLot | undefined, today: string, t: LedgerT, dateFormat: DisplayDateFormat): string | null {
  if (!lot) {
    return null;
  }

  const days = daysUntil(lot.supplierWarrantyUntil, today);
  const formattedDate = formatDisplayDate(lot.supplierWarrantyUntil, dateFormat);

  if (days !== null && days < 0) {
    return t('line.warning.expired', { lot: lot.lotCode, date: formattedDate });
  }

  if (days !== null && days <= 7) {
    return t('line.warning.expiring', { lot: lot.lotCode, days, date: formattedDate });
  }

  return null;
}

const mapProductOption = (item: SearchProductHit, t: LedgerT): ComboboxOption => ({
  value: item.id,
  label: item.name,
  description: t('line.stockUnits', { qty: item.stockOnHand }),
  keywords: `${item.code} ${item.name}`,
});

export function SaleLineRow({
  line, today, selectedProduct, businessUnits, onProductChange, onUpdateLine,
}: SaleLineRowProps) {
  const { t } = useTranslation('ledger');
  const dateFormat = useDateFormat();
  const mapOption = useCallback((item: SearchProductHit) => mapProductOption(item, t), [t]);
  /* Local text drafts let operators backspace to empty before typing */
  const [qtyDraft, setQtyDraft] = useState<string | null>(null);
  const [rateDraft, setRateDraft] = useState<string | null>(null);

  const lot = selectedProduct?.lots.find((item) => item.id === line.lotId);
  const unit = businessUnits.find((item) => item.id === selectedProduct?.defaultBusinessUnitId);
  const warning = buildLotWarning(lot, today, t, dateFormat);
  const lotOptions = (selectedProduct?.lots ?? []).map((item) => ({
    value: item.id, label: item.lotCode, description: formatLotHint(item, today, t),
  }));

  return (
    <div className="rounded-xl border border-zinc-950/10 bg-zinc-50 p-3 dark:border-white/10 dark:bg-white/[4%]">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
        <div className="sm:col-span-4">
          <AsyncEntityCombobox<SearchProductHit>
            label={t('line.product', { unit: unit?.name ?? t('line.defaultUnit') })}
            entityType="products"
            value={line.productId}
            placeholder={t('line.productPlaceholder')}
            mapOption={mapOption}
            onSelect={(val, hit) => {
              setRateDraft(null);
              onProductChange(line.key, val, hit);
            }}
          />
        </div>
        <div className="sm:col-span-4">
          <Select
            searchable
            clearable
            label={t('line.lot')}
            placeholder={t('line.lotPlaceholder')}
            value={line.lotId}
            options={lotOptions}
            onChange={(val) => onUpdateLine(line.key, { lotId: val })}
          />
        </div>
        <div className="grid grid-cols-2 gap-2 sm:col-span-4">
          <Input
            label={t('line.qty')} type="number" min="1" isMono value={qtyDraft ?? String(line.qty)}
            onChange={(e) => {
              const raw = e.target.value;

              setQtyDraft(raw);
              const parsed = Number(raw);

              if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= 1) {
                onUpdateLine(line.key, { qty: parsed });
              }
            }}
            onBlur={() => {
              const parsed = Number(qtyDraft ?? line.qty);
              const clamped = Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;

              onUpdateLine(line.key, { qty: clamped });
              setQtyDraft(null);
            }}
          />
          <Input
            label={t('line.rate')} type="number" min="0" isMono value={rateDraft ?? String(line.unitPriceMajor)}
            onChange={(e) => {
              const raw = e.target.value;

              setRateDraft(raw);
              const parsed = Number(raw);

              if (raw.trim() !== '' && Number.isFinite(parsed) && parsed >= 0) {
                onUpdateLine(line.key, { unitPriceMajor: parsed });
              }
            }}
            onBlur={() => {
              const parsed = Number(rateDraft ?? line.unitPriceMajor);
              const clamped = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;

              onUpdateLine(line.key, { unitPriceMajor: clamped });
              setRateDraft(null);
            }}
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
