import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { requestJson } from '../../app/http-client';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { Combobox } from '../../components/ui/combobox';
import { Input } from '../../components/ui/input';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { ReviewOption } from '../governance/document-review';
import type { PurchasesOverviewDto } from './purchases.types';
import { apiErrorMessage } from '../../app/api-error-message';

interface PoLineDraft {
  key: string;
  productId: string;
  qty: string;
  unitCostMajor: string;
}

export interface PurchaseOrderDrawerProps {
  isOpen: boolean;
  data: PurchasesOverviewDto;
  onClose: () => void;
}

export function PurchaseOrderDrawer({ isOpen, data, onClose }: PurchaseOrderDrawerProps) {
  const { t } = useTranslation(['purchases', 'common']);
  const qc = useQueryClient();
  const [requestApproval, setRequestApproval] = useState(false);
  const [supplierId, setSupplierId] = useState('');
  const [orderDate, setOrderDate] = useState(data.today);
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<PoLineDraft[]>([
    { key: 'po-1', productId: '', qty: '1', unitCostMajor: '' },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const idemKeyRef = useRef(crypto.randomUUID());

  async function handlePost() {
    if (submitting) {
      return;
    }

    const touched = lines.filter((l) => l.productId || l.unitCostMajor.trim());
    const validLines = touched
      .filter((l) => l.productId && Number(l.qty) > 0 && Number(l.unitCostMajor) > 0)
      .map((l) => ({ productId: l.productId, qty: Number(l.qty), unitCostMajor: l.unitCostMajor.trim() }));

    if (!supplierId || validLines.length === 0 || validLines.length !== touched.length) {
      toast.error(t('order.validation'));

      return;
    }

    setSubmitting(true);

    try {
      const res = await requestJson<{ purchaseOrder: { poNumber: string } }>('/api/purchases/orders', {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKeyRef.current },
        body: JSON.stringify({
          supplierId, requestApproval,
          orderDate,
          expectedDate: expectedDate || undefined,
          notes: notes.trim() || undefined,
          lines: validLines,
        }),
      });

      idemKeyRef.current = crypto.randomUUID();
      await invalidateLedgerQueries(qc);
      toast.success(t('order.created', { number: res.purchaseOrder.poNumber }));
      onClose();
    } catch (err) {
      toast.error(apiErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  const { formProps, postButtonProps } = usePostingForm(() => handlePost());

  return (
    <SheetDialog isOpen={isOpen} onClose={onClose} size="2xl" title={t('order.title')} subtitle={t('order.subtitle')}>
      <form {...formProps} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-3">
            <Combobox
              label={t('common:fields.supplier')}
              value={supplierId}
              options={data.suppliers.map((s) => ({ value: s.id, label: s.businessName, description: s.accountNumber }))}
              onChange={setSupplierId}
            />
          </div>
          <Input type="date" label={t('order.orderDate')} value={orderDate} onChange={(e) => setOrderDate(e.target.value)} required />
          <Input type="date" label={t('order.expectedDelivery')} value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
          <Input label={t('common:fields.notes')} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t('order.memoPlaceholder')} />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">{t('order.orderLines')}</span>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setLines((prev) => [...prev, { key: `po-${Date.now()}`, productId: '', qty: '1', unitCostMajor: '' }])}
            >
              <Plus className="size-3" /> {t('actions.addLine')}
            </Button>
          </div>
          {lines.map((line, idx) => (
            <div key={line.key} className="grid grid-cols-12 items-end gap-2">
              <div className="col-span-6">
                <Combobox
                  ariaLabel={t('order.productAria', { number: idx + 1 })}
                  value={line.productId}
                  options={data.products.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}`, description: String(p.purchaseCost) }))}
                  onChange={(productId) => {
                    const p = data.products.find((item) => item.id === productId);

                    setLines((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, productId, unitCostMajor: p?.purchaseCost ? String(p.purchaseCost) : row.unitCostMajor } : row))
                    );
                  }}
                />
              </div>
              <div className="col-span-2">
                <Input type="number" min="1" step="1" inputMode="numeric" value={line.qty} onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r)))} isMono />
              </div>
              <div className="col-span-3">
                <Input placeholder={t('order.unitCost')} value={line.unitCostMajor} onChange={(e) => setLines((prev) => prev.map((r, i) => (i === idx ? { ...r, unitCostMajor: e.target.value } : r)))} isMono />
              </div>
              <div className="col-span-1 text-end">
                <Button type="button" size="xs" variant="ghost" disabled={lines.length === 1} onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}>
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>

        <ReviewOption checked={requestApproval} onChange={setRequestApproval} />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" size="sm" variant="outline" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button {...postButtonProps} size="sm" variant="primary" disabled={submitting}>
            {submitting ? t('actions.creatingPo') : t('actions.createPurchaseOrder')}
          </Button>
        </div>
      </form>
    </SheetDialog>
  );
}
