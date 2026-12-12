import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { todayPktIsoDate } from '../../app/format-date';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Select } from '../../components/ui/select';
import { SheetDialog } from '../../components/ui/sheet-dialog';
import { DocumentDraftPanel } from '../drafts/document-draft-panel';
import { useDocumentDraft } from '../drafts/use-document-draft';
import type { SalesOrderRegister } from './sales.api';
import type { useSalesPipelineMutations } from './sales.queries';

interface Props {
  order: SalesOrderRegister['orders'][number];
  warehouses: SalesOrderRegister['warehouses'];
  mutation: ReturnType<typeof useSalesPipelineMutations>['dispatchOrder'];
  onClose: () => void;
}

export function DispatchDialog({ order, warehouses, mutation, onClose }: Props) {
  const { t } = useTranslation(['sales', 'common']);
  const [docDate, setDocDate] = useState(todayPktIsoDate);
  const [notes, setNotes] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const drafts = useDocumentDraft();
  const available = warehouses.filter(row => !row.branchId || row.branchId === order.branchId);

  function issue() {
    mutation.mutate({
      orderId: order.id, expectedVersion: order.version, idempotencyKey, docDate, warehouseId: warehouseId || undefined,
      notes: notes.trim() || undefined, draft: drafts.source,
    }, { onSuccess: onClose });
  }

  return (
    <SheetDialog isOpen title={t('pipeline.issue')} subtitle={order.docNumber + ' · ' + order.customerName}
      onClose={() => !mutation.isPending && onClose()}>
      <fieldset className="min-w-0 space-y-4" disabled={mutation.isPending}>
        <DocumentDraftPanel
          state={drafts} disabled={mutation.isPending}
          payload={{
            kind: 'dispatch', orderId: order.id, orderNumber: order.docNumber, expectedVersion: order.version,
            docDate, warehouseId, notes,
          }}
          onRestore={({ payload }) => {
            if (payload.kind !== 'dispatch' || payload.orderId !== order.id) {
              throw new Error(t('pipeline.openOrder', { number: payload.kind === 'dispatch' ? payload.orderNumber : '' }));
            }

            if (payload.expectedVersion !== order.version) {
              throw new Error(t('pipeline.outdatedDraft'));
            }

            setDocDate(payload.docDate);
            setWarehouseId(payload.warehouseId);
            setNotes(payload.notes);
          }}
        />
        <p className="text-sm">{t('pipeline.dispatchInfo')}</p>
        <ul className="max-h-56 divide-y divide-zinc-950/10 overflow-auto dark:divide-white/10">
          {order.items.map(item => (
            <li key={item.id} className="flex justify-between gap-2 py-2 text-sm">
              <span className="wrap-anywhere">{item.code} · {item.name}</span>
              <strong className="font-mono-num">{item.qty}</strong>
            </li>
          ))}
        </ul>
        <div className="grid gap-3 sm:grid-cols-2">
          <Input type="date" label={t('pipeline.dispatchDate')} value={docDate} min={order.docDate} onChange={event => setDocDate(event.target.value)} />
          <Select label={t('common:fields.warehouse')} value={warehouseId} onChange={setWarehouseId} options={[
            { value: '', label: t('pipeline.defaultWarehouse') },
            ...available.map(row => ({ value: row.id, label: row.name })),
          ]} />
        </div>
        <Input label={t('common:fields.notes')} maxLength={400} value={notes} onChange={event => setNotes(event.target.value)} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button size="sm" onClick={onClose}>{t('common:actions.cancel')}</Button>
          <Button size="sm" variant="primary" disabled={drafts.open || !docDate || docDate < order.docDate} onClick={issue}>
            {t('pipeline.confirmDispatch')}
          </Button>
        </div>
      </fieldset>
    </SheetDialog>
  );
}
