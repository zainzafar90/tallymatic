import { useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDisplayCurrency } from '../../app/format-currency';
import { useLocale } from '../../app/locale-context';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import type { SalesPipelineOverview } from './sales.api';

interface QuoteDraftLine {
  key: string;
  productId: string;
  qty: string;
  unitPrice: string;
  itemDiscountPct: string;
  taxPct: string;
}

export interface QuoteOrderDrawerProps {
  data: SalesPipelineOverview;
  defaultDate: string;
  isSubmitting: boolean;
  onSubmit: (payload: Record<string, unknown>) => void;
}

export function QuoteOrderDrawer({ data, defaultDate, isSubmitting, onSubmit }: QuoteOrderDrawerProps) {
  const { currencyPrefix } = useLocale();
  const { t } = useTranslation(['sales', 'common']);
  const firstProd = data.products[0];
  const [docType, setDocType] = useState<'SQ' | 'SO'>('SQ');
  const [customerId, setCustomerId] = useState(data.customers[0]?.id ?? '');
  const [docDate, setDocDate] = useState(defaultDate);
  const [dueDate, setDueDate] = useState(defaultDate);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<QuoteDraftLine[]>([
    {
      key: 'ql-1',
      productId: firstProd?.id ?? '',
      qty: '1',
      unitPrice: firstProd ? String(firstProd.salePrice) : '',
      itemDiscountPct: '0',
      taxPct: '0',
    },
  ]);

  const selectedCust = data.customers.find((c) => c.id === customerId);
  const prodById = new Map(data.products.map((p) => [p.id, p]));

  const estimatedTotal = lines.reduce((sum, line) => {
    const prod = prodById.get(line.productId);
    const rate = line.unitPrice.trim() ? Number(line.unitPrice) : (prod?.salePrice ?? 0);
    const gross = (Number(line.qty) || 0) * rate;
    const discPct = selectedCust && selectedCust.discountPct > 0 ? selectedCust.discountPct : Number(line.itemDiscountPct || 0);
    const net = gross * (1 - discPct / 100);

    return sum + Math.max(0, net + net * (Number(line.taxPct || 0) / 100));
  }, 0);

  function addLine() {
    setLines((prev) => [
      ...prev,
      {
        key: `ql-${Date.now()}-${prev.length}`,
        productId: firstProd?.id ?? '',
        qty: '1',
        unitPrice: firstProd ? String(firstProd.salePrice) : '',
        itemDiscountPct: '0',
        taxPct: '0',
      },
    ]);
  }

  function updateLine(idx: number, patch: Partial<QuoteDraftLine>) {
    setLines((prev) => prev.map((row, i) => (i === idx ? { ...row, ...patch } : row)));
  }

  function handleSave(e: FormEvent) {
    e.preventDefault();
    const valid = lines.filter((l) => l.productId && Number(l.qty) > 0);

    if (valid.length === 0) {
      return;
    }

    onSubmit({
      docType,
      customerId,
      docDate,
      dueDate: dueDate || docDate,
      notes: notes || undefined,
      lines: valid.map((line) => {
        const prod = prodById.get(line.productId);
        const unitPriceMajor = line.unitPrice.trim() ? Number(line.unitPrice) : prod?.salePrice;

        return {
          productId: line.productId,
          qty: Number(line.qty),
          unitPriceMajor,
          itemDiscountPct: Number(line.itemDiscountPct || 0),
          taxPct: Number(line.taxPct || 0),
        };
      }),
    });
  }

  const idleSubmitLabel = docType === 'SO' ? t('quote.saveOrder') : t('quote.saveQuotation');

  return (
    <form onSubmit={handleSave} className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Select
          label={t('quote.documentType')}
          value={docType}
          onChange={(val) => setDocType(val === 'SO' ? 'SO' : 'SQ')}
          options={[
            { value: 'SQ', label: t('quote.types.SQ') },
            { value: 'SO', label: t('quote.types.SO') },
          ]}
        />
        <Input type="date" label={t('quote.documentDate')} value={docDate} onChange={(e) => setDocDate(e.target.value)} required />
        <Input type="date" label={t('quote.validDeliveryDate')} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
      </div>

      <div>
        <Select
          searchable
          label={t('common:fields.customer')}
          placeholder={t('quote.searchCustomer')}
          value={customerId}
          onChange={setCustomerId}
          options={data.customers.map((c) => ({
            value: c.id,
            label: c.discountPct > 0 ? t('quote.customerWithDiscount', { name: c.name, pct: c.discountPct }) : c.name,
          }))}
        />
        {selectedCust && selectedCust.discountPct > 0 && (
          <p className="mt-1 text-[11px] text-emerald-600 dark:text-emerald-400">
            {t('quote.customerDiscountNote', { pct: selectedCust.discountPct })}
          </p>
        )}
      </div>

      <div className="space-y-2.5 rounded-xl border border-zinc-950/10 bg-zinc-50/70 p-3 dark:border-white/10 dark:bg-white/[3%]">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-900 dark:text-white">{t('quote.lineItems', { n: lines.length })}</span>
          <Button type="button" size="xs" variant="outline" onClick={addLine}>
            <Plus className="size-3.5" /> {t('lines.addLine')}
          </Button>
        </div>

        {lines.map((line, idx) => (
          <div key={line.key} className="space-y-2 rounded-lg border border-zinc-950/10 bg-white p-2.5 dark:border-white/10 dark:bg-zinc-900">
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Select
                  searchable
                  label={idx === 0 ? t('common:fields.product') : undefined}
                  placeholder={t('quote.searchProduct')}
                  value={line.productId}
                  onChange={(pid) => {
                    const p = prodById.get(pid);

                    updateLine(idx, { productId: pid, unitPrice: p ? String(p.salePrice) : '' });
                  }}
                  options={data.products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
                />
              </div>
              {lines.length > 1 && (
                <Button type="button" size="xs" variant="ghost" aria-label={t('lines.removeLine')} onClick={() => setLines((p) => p.filter((_, i) => i !== idx))}>
                  <Trash2 className="size-3.5 text-rose-500" />
                </Button>
              )}
            </div>
            <div className="grid grid-cols-4 gap-2">
              <Input label={t('lines.columns.qty')} type="number" step="0.01" min="0.01" value={line.qty} onChange={(e) => updateLine(idx, { qty: e.target.value })} isMono required />
              <Input label={t('common:fields.rate')} type="number" step="0.01" min="0" value={line.unitPrice} onChange={(e) => updateLine(idx, { unitPrice: e.target.value })} isMono />
              <Input label={t('lines.columns.discPct')} type="number" step="0.1" min="0" max="100" value={line.itemDiscountPct} onChange={(e) => updateLine(idx, { itemDiscountPct: e.target.value })} isMono />
              <Input label={t('lines.columns.taxPct')} type="number" step="0.1" min="0" max="100" value={line.taxPct} onChange={(e) => updateLine(idx, { taxPct: e.target.value })} isMono />
            </div>
          </div>
        ))}

        <div className="flex items-center justify-between pt-1 text-xs font-semibold text-zinc-900 dark:text-white">
          <span>{t('quote.estimatedTotal')}</span>
          <span className="font-mono-num">{formatDisplayCurrency(estimatedTotal, currencyPrefix)}</span>
        </div>
      </div>

      <Input label={t('quote.notesTerms')} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('quote.notesPlaceholder')} />

      <Button type="submit" variant="primary" disabled={isSubmitting} className="w-full">
        {isSubmitting ? t('common:states.saving') : idleSubmitLabel}
      </Button>
    </form>
  );
}
