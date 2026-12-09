import { useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { formatDisplayCurrency } from '../../app/format-currency';
import { todayPktIsoDate } from '../../app/format-date';
import { useLocale } from '../../app/locale-context';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import type { SalesRegisterResponse } from './sales-register.api';
import { useBatchInvoicesMutation } from './sales-register.queries';
import { apiErrorMessage } from '../../app/api-error-message';

interface BatchRow {
  key: string;
  customerId: string;
  productId: string;
  qty: string;
  unitPrice: string;
}

export interface BatchInvoiceDrawerProps {
  isOpen: boolean;
  data: SalesRegisterResponse;
  onClose: () => void;
}

export function BatchInvoiceDrawer({ isOpen, data, onClose }: BatchInvoiceDrawerProps) {
  const { t } = useTranslation(['sales', 'common']);
  const { currencyPrefix } = useLocale();
  const prodById = new Map(data.products.map((p) => [p.id, p]));
  const [invoiceDate, setInvoiceDate] = useState(() => todayPktIsoDate());
  const [rows, setRows] = useState<BatchRow[]>([
    { key: 'b-1', customerId: '', productId: '', qty: '1', unitPrice: '' },
  ]);
  const batchMut = useBatchInvoicesMutation();
  const idemKeyRef = useRef(crypto.randomUUID());

  function addRow() {
    setRows((prev) => [
      ...prev,
      { key: `b-${Date.now()}-${prev.length}`, customerId: '', productId: '', qty: '1', unitPrice: '' },
    ]);
  }

  function updateRow(idx: number, patch: Partial<BatchRow>) {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  async function handlePost() {
    const touched = rows.filter((r) => r.customerId || r.productId);
    const valid = touched.filter((r) => r.customerId && r.productId && Number(r.qty) > 0);

    if (valid.length === 0 || valid.length !== touched.length) {
      toast.error(t(touched.length === 0 ? 'batch.toast.addRow' : 'batch.toast.finishRows'));

      return;
    }

    try {
      const res = await batchMut.mutateAsync({
        idempotencyKey: idemKeyRef.current,
        invoices: valid.map((r) => ({
          customerId: r.customerId,
          invoiceDate,
          lines: [
            {
              productId: r.productId,
              qty: Number(r.qty),
              unitPriceMajor: r.unitPrice.trim() || undefined,
              taxRatePct: 0,
            },
          ],
        })),
      });

      idemKeyRef.current = crypto.randomUUID();
      toast.success(t('batch.toast.posted', { count: res.count }));
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }

  const { formProps, postButtonProps } = usePostingForm(() => handlePost());

  return (
    <SheetDialog
      isOpen={isOpen}
      title={t('invoices.menu.batchInvoices')}
      subtitle={t('batch.subtitle')}
      size="2xl"
      onClose={onClose}
    >
      <form {...formProps} className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="w-48">
            <Input type="date" label={t('header.invoiceDate')} value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required />
          </div>
          <Button type="button" size="xs" variant="outline" onClick={addRow}>
            <Plus className="size-3.5" /> {t('batch.addRow')}
          </Button>
        </div>

        <div className="space-y-2.5">
          {rows.map((row, idx) => {
            const matchedProd = prodById.get(row.productId);
            const effRate = row.unitPrice.trim() ? Number(row.unitPrice) : (matchedProd?.salePrice ?? 0);
            const rowTotal = (Number(row.qty) || 0) * (Number.isFinite(effRate) ? effRate : 0);

            return (
              <div key={row.key} className="grid grid-cols-1 items-end gap-2.5 rounded-lg border border-zinc-950/10 bg-zinc-50/70 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)_4.75rem_6.5rem_2.25rem] dark:border-white/10 dark:bg-white/[3%]">
                <div>
                  <Select
                    searchable
                    clearable
                    label={idx === 0 ? t('common:fields.customer') : undefined}
                    placeholder={t('header.customerPlaceholder')}
                    value={row.customerId}
                    onChange={(val) => updateRow(idx, { customerId: val })}
                    options={data.customers.map((c) => ({ value: c.id, label: c.name }))}
                  />
                </div>
                <div>
                  <Select
                    searchable
                    clearable
                    label={idx === 0 ? t('common:fields.product') : undefined}
                    placeholder={t('lines.productPlaceholder')}
                    value={row.productId}
                    onChange={(val) => updateRow(idx, { productId: val })}
                    options={data.products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
                  />
                </div>
                <div>
                  <Input label={idx === 0 ? t('lines.columns.qty') : undefined} type="number" min="1" step="1" inputMode="numeric" value={row.qty} onChange={(e) => updateRow(idx, { qty: e.target.value })} isMono required />
                </div>
                <div>
                  <Input label={idx === 0 ? t('common:fields.rate') : undefined} value={row.unitPrice} onChange={(e) => updateRow(idx, { unitPrice: e.target.value })} placeholder={matchedProd ? String(matchedProd.salePrice) : t('lines.auto')} isMono />
                </div>
                <div className="flex items-center justify-between gap-2 pb-1.5 sm:justify-end">
                  <span className="font-mono-num text-xs font-semibold text-zinc-700 sm:hidden dark:text-zinc-200">{formatDisplayCurrency(rowTotal, currencyPrefix)}</span>
                  {rows.length > 1 && (
                    <Button type="button" size="xs" variant="ghost" aria-label={t('batch.removeRow')} onClick={() => setRows((p) => p.filter((_, i) => i !== idx))}>
                      <Trash2 className="size-3.5 text-rose-500" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button {...postButtonProps} variant="primary" disabled={batchMut.isPending}>
            {batchMut.isPending ? t('common:states.posting') : t('batch.postInvoices', { count: rows.length })}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
