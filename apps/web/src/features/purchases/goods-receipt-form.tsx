import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CURRENCY_BY_CODE, formatMinor, type CreateGoodsReceiptInput, type SavedDocumentDraft } from '@tezaccount/shared';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { apiErrorMessage } from '../../app/api-error-message';
import { todayPktIsoDate } from '../../app/format-date';
import { requestJson } from '../../app/http-client';
import { invalidateLedgerQueries } from '../../app/query-keys';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { usePostingForm } from '../../components/ui/use-posting-form';
import { useSessionQuery } from '../auth/auth.queries';
import { DocumentDraftPanel } from '../drafts/document-draft-panel';
import { useDocumentDraft } from '../drafts/use-document-draft';
import { resumeReceiptFields, saveReceiptFields } from './goods-receipt-drafts';
import { hasPurchaseTaxId } from './supplier-bill-rows';
import { goodsDraft, receiptDraftTotal, type GoodsForm, type ReceiptDraft } from './goods-receipt-rows';
import { postSupplierBill } from './purchases.api';
import type { PurchaseOrderDto } from './purchases.types';

interface Props {
  order: PurchaseOrderDto;
  form: GoodsForm;
  onClose: () => void;
}

export function GoodsReceiptForm({ order, form, onClose }: Props) {
  const { t } = useTranslation(['purchases', 'common']);
  const client = useQueryClient();
  const draft = useDocumentDraft();
  const requestKey = useRef(crypto.randomUUID());
  const [rows, setRows] = useState(() => goodsDraft(order, form));
  const [date, setDate] = useState(todayPktIsoDate);
  const [notes, setNotes] = useState('');
  const [reference, setReference] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [pending, setPending] = useState(false);
  const { formProps, postButtonProps } = usePostingForm(post);

  const session = useSessionQuery();
  const isBill = form.kind === 'bill';
  const showTax = hasPurchaseTaxId(session.data?.organization);
  const total = receiptDraftTotal(rows);
  const digits = CURRENCY_BY_CODE.get(order.currencyCode)?.minorDigits ?? 2;

  const payload = saveReceiptFields(order, form, { rows, date, dueDate, notes, reference });

  function restore({ payload: saved }: SavedDocumentDraft) {
    const values = resumeReceiptFields(order, form, saved);

    if (!values) {
      throw new Error(t('goods.draftSource'));
    }

    setDate(values.date);
    setDueDate(values.dueDate);
    setReference(values.reference);
    setNotes(values.notes);
    setRows(values.rows);
    requestKey.current = crypto.randomUUID();
  }

  function update(index: number, changes: Partial<ReceiptDraft>) {
    setRows(current => current.map((row, i) => i === index ? { ...row, ...changes } : row));
  }

  async function post() {
    if (!total || pending || !date) {
      return;
    }

    const selected = rows.filter(r => Number(r.qty) > 0);
    const base = { supplierId: order.supplierId, sourcePoId: order.id, notes: notes.trim() || undefined };

    setPending(true);

    try {
      if (form.kind === 'receive') {
        const body: CreateGoodsReceiptInput = {
          ...base, receiptDate: date,
          lines: selected.map(r => ({
            orderLineId: r.source.id, expectedReceived: r.source.qtyReceived, qty: Number(r.qty),
            serialNumber: r.serialNumber.trim() || undefined, lotCode: r.lotCode.trim() || undefined,
            shelfExpiryDate: r.expiry || undefined, supplierWarrantyUntil: r.warrantyUntil || undefined,
          })),
        };
        const result = await requestJson<{ receipt: { number: string } }>('/api/purchases/goods-receipts', {
          method: 'POST', headers: { 'Idempotency-Key': requestKey.current }, body: JSON.stringify({ ...body, draft: draft.source }),
        });

        toast.success(t('goods.posted', { number: result.receipt.number }));
      } else {
        const result = await postSupplierBill({
          ...base, draft: draft.source, idempotencyKey: requestKey.current, billDate: date, sourceReceiptId: form.note.id,
          currencyCode: order.currencyCode, exchangeRate: order.exchangeRate, allowOverbilling: false, expenseLines: [],
          dueDate: dueDate || undefined, reference: reference.trim() || undefined,
          lines: selected.map(r => ({
            productId: r.source.productId, receiptLineId: r.received?.id, expectedBilled: r.received?.qtyBilled,
            qty: Number(r.qty), serialNumber: r.received?.serialNumber ?? undefined,
            unitCostMinor: r.source.unitCostMinor, taxRatePct: Number(r.tax),
          })),
        });

        toast.success(t('newBill.posted', { number: result.bill.billNumber }));
      }

      await invalidateLedgerQueries(client);
      onClose();
    } catch (error) {
      toast.error(apiErrorMessage(error));
      await invalidateLedgerQueries(client);
    } finally {
      setPending(false);
    }
  }

  return (
    <form {...formProps} className="space-y-4">
      <div>
        <h3 className="font-semibold">{form.kind === 'bill' ? t('goods.billFor', { number: form.note.number }) : t('goods.receive')}</h3>
        <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{isBill ? t('goods.billHint') : t('goods.receiveHint')}</p>
      </div>
      <DocumentDraftPanel state={draft} payload={payload} onRestore={restore} disabled={pending} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input type="date" label={isBill ? t('newBill.billDate') : t('goods.date')} value={date}
          min={form.kind === 'bill' ? form.note.date : order.orderDate} onChange={e => setDate(e.target.value)} required />
        <Input label={t('common:fields.notes')} maxLength={1000} value={notes} onChange={e => setNotes(e.target.value)} />
        {isBill && <>
          <Input label={t('newBill.supplierInvoice')} maxLength={120} value={reference} onChange={e => setReference(e.target.value)} />
          <Input type="date" label={t('newBill.dueDate')} min={date} value={dueDate} onChange={e => setDueDate(e.target.value)} />
        </>}
      </div>
      {rows.map((row, i) => (
        <div key={row.received?.id ?? row.source.id} className="grid grid-cols-2 items-end gap-3 rounded-lg bg-zinc-50 p-3 sm:grid-cols-4 dark:bg-white/5">
          <div className="col-span-2 min-w-0">
            <div className="truncate text-sm font-semibold">{row.source.productName}</div>
            <div className="break-words text-xs text-zinc-500 dark:text-zinc-400">
              {row.max} × {formatMinor(BigInt(row.source.unitCostMinor), order.currencyCode, digits)}
              {row.received && <span> · {row.received.lotCode} {row.received.serialNumber}</span>}
            </div>
          </div>
          <Input label={isBill ? t('goods.billQty') : t('goods.receiveQty')} type="number" min={0} max={row.max}
            step="0.0001" value={row.qty} onChange={e => update(i, { qty: e.target.value })} isMono />
          {isBill && showTax && (
            <Input label={t('lines.taxPct')} type="number" min={0} max={100} step="0.01" value={row.tax} onChange={e => update(i, { tax: e.target.value })} />
          )}
          {!isBill && <>
            <Input label={t('lines.batch')} maxLength={80} value={row.lotCode} placeholder={t('lines.auto')} onChange={e => update(i, { lotCode: e.target.value })} />
            <div className="col-span-2">
              <Input label={t('goods.serial')} maxLength={120} value={row.serialNumber} onChange={e => update(i, { serialNumber: e.target.value })} />
            </div>
            <Input label={t('goods.expiry')} type="date" value={row.expiry} onChange={e => update(i, { expiry: e.target.value })} />
            <Input label={t('goods.warranty')} type="date" value={row.warrantyUntil} onChange={e => update(i, { warrantyUntil: e.target.value })} />
          </>}
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {total === null ? <p role="alert" className="text-sm text-rose-600">{t('goods.invalid')}</p>
          : <strong className="font-mono-num text-sm">{t('common:fields.total')} · {formatMinor(total, order.currencyCode, digits)}</strong>}
        <div className="flex gap-2">
          <Button size="sm" disabled={pending} onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button size="sm" variant="primary" {...postButtonProps} disabled={!date || pending || !total}>
            {isBill ? t('actions.postBill') : t('goods.post')}
          </Button>
        </div>
      </div>
    </form>
  );
}
