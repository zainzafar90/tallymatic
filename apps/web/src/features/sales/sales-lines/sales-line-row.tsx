import { stockLotLabel } from '../stock-lot-label';
import type { KeyboardEvent } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatCurrency } from '../../../app/format-currency';
import { AsyncEntityCombobox } from '../../../components/ui/async-entity-combobox';
import type { ComboboxOption } from '../../../components/ui/combobox';
import { Select } from '../../../components/ui/select';
import type { SearchProductHit } from '../../masters/masters-search.api';
import type { InvoicePreviewResponse } from '../sales-preview.api';
import { InvoiceLineContext } from './invoice-line-context';
import { InvoicePriceWarnings } from './invoice-price-warnings';
import { ProductCostInsightPopover } from './product-cost-insight-popover';
import type { SalesDraftLine } from './sales-line-draft.reducer';

export interface SalesLineRowProps {
  index: number;
  kind: 'quotation' | 'invoice';
  line: SalesDraftLine;
  product?: SearchProductHit;
  fallbackOption?: ComboboxOption;
  businessUnits: Array<{ id: string; code: string; name: string }>;
  currencyPrefix: string;
  previewLine?: InvoicePreviewResponse['lines'][number];
  fallbackTotal?: number;
  showAdvancedCols: boolean;
  warnOnOversale: boolean;
  canViewCost: boolean;
  canRemove: boolean;
  customerId?: string;
  showDiscount?: boolean;
  showTax?: boolean;
  onCreateProduct?: (idx: number, query: string) => void;
  onSelectProduct: (idx: number, productId: string, hit?: SearchProductHit) => void;
  onUpdateLine: (idx: number, patch: Partial<SalesDraftLine>) => void;
  onRemoveLine: (idx: number) => void;
}

const cellInputCls =
  'font-mono-num h-8 w-full rounded-md border border-zinc-950/10 bg-white px-2 text-end text-xs outline-none focus:border-emerald-500 dark:border-white/10 dark:bg-zinc-950';

function blockEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Enter') {
    e.preventDefault();
  }
}

export function SalesLineRow({
  index, kind, line, product, fallbackOption, businessUnits, currencyPrefix,
  previewLine, fallbackTotal, showAdvancedCols, warnOnOversale, canViewCost, canRemove,
  customerId = '', showDiscount = true, showTax = true, onCreateProduct,
  onSelectProduct, onUpdateLine, onRemoveLine,
}: SalesLineRowProps) {
  const { t } = useTranslation('sales');
  const lots = product?.lots ?? [];
  const qtyNum = Number(line.qty) || 0;
  const isOversold = kind === 'invoice' && warnOnOversale && product !== undefined && qtyNum > product.stockOnHand;
  const lineTotal = previewLine ? previewLine.lineTotal : fallbackTotal;

  return (
    <tr className="hover:bg-zinc-950/[1.5%] dark:hover:bg-white/[1.5%]">
      <td className="px-3 py-2">
        <AsyncEntityCombobox<SearchProductHit>
          ariaLabel={t('lines.productAria', { n: index + 1 })}
          entityType="products"
          value={line.productId}
          fallbackOption={fallbackOption}
          placeholder={t('lines.productPlaceholder')}
          compact
          createLabel={onCreateProduct ? t('lines.addProductInline') : undefined}
          onCreate={onCreateProduct ? (q) => onCreateProduct(index, q) : undefined}
          mapOption={(p) => ({
            value: p.id,
            label: `${p.code} · ${p.name}`,
            description: t('lines.stockQty', { qty: p.stockOnHand }),
            keywords: `${p.code} ${p.name}`,
          })}
          onSelect={(prodId, hit) => onSelectProduct(index, prodId, hit)}
        />
        {kind === 'invoice' && line.productId && (
          <InvoiceLineContext productId={line.productId} customerId={customerId} onUseLastRate={(unitPrice) => onUpdateLine(index, { unitPrice })} />
        )}
        {previewLine?.priceSource === 'price_list' && (
          <p className="mt-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
            {t('lines.priceListApplied', { price: previewLine.unitPrice })}
          </p>
        )}
        {kind === 'invoice' && <InvoicePriceWarnings line={previewLine} canViewCost={canViewCost} />}
        {isOversold && (
          <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
            <AlertTriangle className="size-3 shrink-0" /> {t('lines.oversold', { stock: product.stockOnHand })}
          </p>
        )}
      </td>

      {kind === 'invoice' && showAdvancedCols && (
        <td className="px-2 py-2">
          <Select
            ariaLabel={t('lines.lotAria', { n: index + 1 })}
            compact
            value={line.lotId}
            options={[
              { value: '', label: t('lines.autoFifo') },
              ...lots.map((lot) => ({ value: lot.id, label: `${stockLotLabel(lot)} (${lot.qtyRemaining})` })),
            ]}
            onChange={(val) => onUpdateLine(index, { lotId: val })}
          />
        </td>
      )}

      {kind === 'invoice' && showAdvancedCols && (
        <td className="px-2 py-2">
          <Select
            ariaLabel={t('lines.divisionAria', { n: index + 1 })}
            compact
            value={line.businessUnitId}
            options={[
              { value: '', label: t('lines.defaultDivision') },
              ...businessUnits.map((u) => ({ value: u.id, label: u.name })),
            ]}
            onChange={(val) => onUpdateLine(index, { businessUnitId: val })}
          />
        </td>
      )}

      <td className="px-2 py-2">
        <input type="number" step="1" min="1" inputMode="numeric" value={line.qty} onKeyDown={blockEnter}
          onChange={(e) => onUpdateLine(index, { qty: e.target.value })} className={cellInputCls} />
      </td>
      <td className="px-2 py-2">
        <input value={line.unitPrice} onKeyDown={blockEnter}
          aria-invalid={previewLine?.requiredUnitPriceMinor !== undefined}
          onChange={(e) => onUpdateLine(index, { unitPrice: e.target.value })}
          placeholder={t('lines.auto')} className={cellInputCls} />
      </td>
      {showDiscount && (
        <td className="px-2 py-2">
          <input type="number" min="0" max="100" value={line.discountPct} onKeyDown={blockEnter}
            onChange={(e) => onUpdateLine(index, { discountPct: e.target.value })}
            placeholder="0" className={cellInputCls} />
        </td>
      )}
      {showTax && (
        <td className="px-2 py-2">
          <input type="number" min="0" max="100" value={line.taxRatePct} onKeyDown={blockEnter}
            onChange={(e) => onUpdateLine(index, { taxRatePct: e.target.value })} className={cellInputCls} />
        </td>
      )}
      <td className="font-mono-num px-3 py-2 text-end font-semibold text-zinc-950 dark:text-white">
        {lineTotal === undefined ? '—' : formatCurrency(lineTotal, '')}
      </td>
      <td className="px-2 py-2 text-end">
        <div className="inline-flex items-center gap-0.5">
          {canViewCost && line.productId && (
            <ProductCostInsightPopover productId={line.productId} currencyPrefix={currencyPrefix} />
          )}
          <button type="button" onClick={() => onRemoveLine(index)} disabled={!canRemove}
            title={t('lines.removeLine')}
            className="rounded p-1 text-zinc-400 hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-30">
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </td>
    </tr>
  );
}
