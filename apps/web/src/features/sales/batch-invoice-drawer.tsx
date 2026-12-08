import { useRef, useState, type FormEvent } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { todayPktIsoDate } from '../../app/format-date';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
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
  const firstCust = data.customers[0]?.id ?? '';
  const firstProd = data.products[0];
  const [invoiceDate, setInvoiceDate] = useState(() => todayPktIsoDate());
  const [rows, setRows] = useState<BatchRow[]>([
    { key: 'b-1', customerId: firstCust, productId: firstProd?.id ?? '', qty: '1', unitPrice: '' },
    { key: 'b-2', customerId: data.customers[1]?.id ?? firstCust, productId: firstProd?.id ?? '', qty: '1', unitPrice: '' },
  ]);
  const batchMut = useBatchInvoicesMutation();
  const idemKeyRef = useRef(crypto.randomUUID());

  function addRow() {
    setRows((prev) => [
      ...prev,
      { key: `b-${Date.now()}-${prev.length}`, customerId: firstCust, productId: firstProd?.id ?? '', qty: '1', unitPrice: '' },
    ]);
  }

  function updateRow(idx: number, patch: Partial<BatchRow>) {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const valid = rows.filter((r) => r.customerId && r.productId && Number(r.qty) > 0);

    if (valid.length === 0) {
      toast.error(t('batch.toast.addRow'));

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

  return (
    <SheetDialog
      isOpen={isOpen}
      title={t('invoices.menu.batchInvoices')}
      subtitle={t('batch.subtitle')}
      size="lg"
      onClose={onClose}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="w-48">
            <Input type="date" label={t('header.invoiceDate')} value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} required />
          </div>
          <Button type="button" size="xs" variant="outline" onClick={addRow}>
            <Plus className="size-3.5" /> {t('batch.addRow')}
          </Button>
        </div>

        <div className="space-y-2.5">
          {rows.map((row, idx) => (
            <div key={row.key} className="grid grid-cols-1 gap-2 rounded-lg border border-zinc-950/10 bg-zinc-50/70 p-2.5 sm:grid-cols-12 dark:border-white/10 dark:bg-white/[3%]">
              <div className="sm:col-span-4">
                <Select
                  searchable
                  label={idx === 0 ? t('common:fields.customer') : undefined}
                  placeholder={t('header.customerPlaceholder')}
                  value={row.customerId}
                  onChange={(val) => updateRow(idx, { customerId: val })}
                  options={data.customers.map((c) => ({ value: c.id, label: c.name }))}
                />
              </div>
              <div className="sm:col-span-4">
                <Select
                  searchable
                  label={idx === 0 ? t('common:fields.product') : undefined}
                  placeholder={t('lines.productPlaceholder')}
                  value={row.productId}
                  onChange={(val) => updateRow(idx, { productId: val })}
                  options={data.products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))}
                />
              </div>
              <div className="sm:col-span-1">
                <Input label={idx === 0 ? t('lines.columns.qty') : undefined} type="number" min="0.01" step="0.01" value={row.qty} onChange={(e) => updateRow(idx, { qty: e.target.value })} isMono required />
              </div>
              <div className="sm:col-span-2">
                <Input label={idx === 0 ? t('common:fields.rate') : undefined} value={row.unitPrice} onChange={(e) => updateRow(idx, { unitPrice: e.target.value })} placeholder={t('lines.auto')} isMono />
              </div>
              <div className="flex items-end justify-end sm:col-span-1">
                {rows.length > 1 && (
                  <Button type="button" size="xs" variant="ghost" aria-label={t('batch.removeRow')} onClick={() => setRows((p) => p.filter((_, i) => i !== idx))}>
                    <Trash2 className="size-3.5 text-rose-500" />
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button type="submit" disabled={batchMut.isPending}>
            {batchMut.isPending ? t('common:states.posting') : t('batch.postInvoices', { count: rows.length })}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
