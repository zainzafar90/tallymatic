import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { todayPktIsoDate } from '../../app/format-date';
import { requestJson } from '../../app/http-client';
import { queryKeys } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { DateText } from '../../components/ui/date-text';
import { QueryErrorState } from '../../components/ui/query-error-state';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { StatusBadge } from '../../components/ui/status-badge';
import { VoidDocumentDialog, type VoidDocumentTarget } from '../../components/ui/void-document-dialog';
import { VoucherPdfModal } from '../../components/ui/voucher-pdf-modal';
import { GoodsReceiptForm } from './goods-receipt-form';
import type { GoodsForm, GoodsReceipt } from './goods-receipt-rows';
import type { PurchaseOrderDto } from './purchases.types';

interface Props {
  order: PurchaseOrderDto;
  canReceive: boolean;
  canBill: boolean;
  canVoid: boolean;
  canPrint: boolean;
  onClose: () => void;
}

export function GoodsReceiptDrawer({ order, canReceive, canBill, canVoid, canPrint, onClose }: Props) {
  const { t } = useTranslation(['purchases', 'common']);
  const [form, setForm] = useState<GoodsForm | null>(() => canReceive && order.lines.every(l => l.qtyReceived === 0) ? { kind: 'receive' } : null);
  const [voidTarget, setVoidTarget] = useState<VoidDocumentTarget | null>(null);
  const [pdf, setPdf] = useState<GoodsReceipt | null>(null);
  const receipts = useQuery({
    queryKey: [...queryKeys.purchases, 'goods-receipts', order.id],
    queryFn: ({ signal }) => requestJson<{ notes: GoodsReceipt[] }>(`/api/purchases/orders/${order.id}/goods-receipts`, { signal }),
  });

  const lines = order.lines.filter(l => l.isStock);
  const pending = Number(lines.reduce((sum, line) => sum + Math.max(0, line.qtyOrdered - line.qtyReceived), 0).toFixed(4));
  const unbilled = Number(lines.reduce((sum, line) => sum + line.qtyReceived - line.qtyBilled, 0).toFixed(4));

  if (pdf && canPrint) {
    return <VoucherPdfModal isOpen title={pdf.number} basePdfUrl={`/api/purchases/goods-receipts/${pdf.id}/pdf`}
      filename={pdf.number + '.pdf'} documentType="GRNPO" supportsThermal={false} onClose={() => setPdf(null)} />;
  }

  if (voidTarget) {
    return <VoidDocumentDialog target={voidTarget} onClose={() => setVoidTarget(null)} />;
  }

  return (
    <SheetDialog isOpen title={t('goods.title')} subtitle={order.poNumber + ' · ' + order.supplierName} size="xl" onClose={onClose}>
      <div className="space-y-4 text-sm text-zinc-950 dark:text-zinc-100">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2 font-medium">
            <span className="rounded-md bg-zinc-100 px-3 py-2 dark:bg-white/5">{t('goods.pending', { qty: pending })}</span>
            <span className="rounded-md bg-emerald-50 px-3 py-2 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300">
              {t('goods.unbilled', { qty: unbilled })}
            </span>
          </div>
          {!form && pending > 0 && canReceive && (
            <Button size="sm" variant="primary" onClick={() => setForm({ kind: 'receive' })}>{t('goods.receive')}</Button>
          )}
        </div>
        {form && <GoodsReceiptForm order={order} form={form} onClose={() => setForm(null)} />}
        {receipts.isError && <QueryErrorState title={t('page.loadFailed')} error={receipts.error} onRetry={() => void receipts.refetch()} />}
        {receipts.isPending && <p role="status">{t('page.loading')}</p>}
        {!form && receipts.data?.notes.length === 0 && <p>{t('goods.empty')}</p>}
        {!form && receipts.data?.notes.map(note => (
          <section key={note.id} className="space-y-3 rounded-lg border border-zinc-950/10 p-4 dark:border-white/10">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="font-mono-num">{note.number}</strong>
                <DateText value={note.date} />
                <StatusBadge status={note.status} />
              </div>
              <div className="flex flex-wrap gap-2">
                {canPrint && <Button size="sm" onClick={() => setPdf(note)}>{t('actions.pdf')}</Button>}
                {canVoid && note.allowed.includes('VOID') && (
                  <Button size="sm" variant="dangerOutline" onClick={() => setVoidTarget({
                    title: t('goods.void'), voucherNo: note.number, defaultDate: todayPktIsoDate(),
                    endpoint: `/api/purchases/goods-receipts/${note.id}/void`,
                  })}>{t('goods.void')}</Button>
                )}
                {canBill && note.allowed.includes('BILL') && (
                  <Button size="sm" variant="primary" onClick={() => setForm({ kind: 'bill', note })}>{t('goods.bill')}</Button>
                )}
              </div>
            </div>
            {note.notes && <p className="break-words text-zinc-500 dark:text-zinc-400">{note.notes}</p>}
            {note.lines.map(line => (
              <div key={line.id} className="space-y-1 border-t border-zinc-950/10 pt-3 dark:border-white/10">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="break-all">{order.lines.find(l => l.id === line.orderLineId)?.productName} · {line.lotCode} {line.serialNumber}</span>
                  <strong className="font-mono-num">{t('goods.progress', { received: line.qty, billed: line.qtyBilled })}</strong>
                </div>
                {line.bills.map(b => <p key={b.number} className="text-xs text-zinc-500 dark:text-zinc-400">
                  {b.number} · {b.qty} <StatusBadge status={b.status} />
                </p>)}
              </div>
            ))}
          </section>
        ))}
      </div>
    </SheetDialog>
  );
}
