import { toMinor } from '@tezaccount/shared';
import { useRef, useState } from 'react';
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
  const sending = useRef(false);
  const items = order.items.filter(item => item.remaining !== '0');
  const defaults = () => Object.fromEntries(items.map(item => [item.id, item.remaining]));
  const [amounts, setAmounts] = useState<Record<string, string>>(defaults);
  const quantities = items.map(item => ({ orderLineId: item.id, value: amounts[item.id] ?? '' }));
  const invalid = items.some(item => {
    const raw = amounts[item.id] ?? '';

    return !/^\d{1,12}(\.\d{1,4})?$/.test(raw) || toMinor(raw, 4) > toMinor(item.remaining, 4)
      || toMinor(raw, 4) !== toMinor(Number(raw), 4);
  });
  const lines = quantities.filter(item => Number(item.value) > 0)
    .map(item => ({ orderLineId: item.orderLineId, qty: Number(item.value) }));
  const available = warehouses.filter(row => !row.branchId || row.branchId === order.branchId);

  function issue() {
    if (sending.current || invalid || !lines.length) {
      return;
    }

    sending.current = true;
    mutation.mutate({
      orderId: order.id, expectedVersion: order.version, idempotencyKey, docDate, warehouseId: warehouseId || undefined,
      lines, notes: notes.trim() || undefined, draft: drafts.source,
    }, {
      onSuccess: onClose,
      onError: () => {
        sending.current = false;
      },
    });
  }

  return (
    <SheetDialog isOpen title={t('pipeline.issue')} subtitle={order.docNumber + ' · ' + order.customerName}
      onClose={() => !mutation.isPending && onClose()}>
      <fieldset className="min-w-0 space-y-4" disabled={mutation.isPending}>
        <DocumentDraftPanel
          state={drafts} disabled={mutation.isPending}
          payload={{
            kind: 'dispatch', orderId: order.id, orderNumber: order.docNumber, expectedVersion: order.version,
            docDate, warehouseId, notes, quantities,
          }}
          onRestore={({ payload }) => {
            if (payload.kind !== 'dispatch' || payload.orderId !== order.id) {
              throw new Error(t('pipeline.openOrder', { number: payload.kind === 'dispatch' ? payload.orderNumber : '' }));
            }

            if (payload.expectedVersion !== order.version) {
              throw new Error(t('pipeline.outdatedDraft'));
            }

            setAmounts(payload.quantities ? Object.fromEntries(payload.quantities.map(row => [row.orderLineId, row.value])) : defaults());
            setDocDate(payload.docDate);
            setWarehouseId(payload.warehouseId);
            setNotes(payload.notes);
          }}
        />
        <p className="text-sm">{t('pipeline.dispatchInfo')}</p>
        <ul className="max-h-56 divide-y divide-zinc-950/10 overflow-auto dark:divide-white/10">
          {items.map((item, index) => (
            <li key={item.id} className="grid grid-cols-[1fr_7rem] items-center gap-2 py-2 text-sm">
              <div className="min-w-0 wrap-anywhere">
                <p>{index + 1}. {item.code} · {item.name}</p>
                <p className="text-xs text-zinc-600 dark:text-zinc-300">{t('pipeline.remaining', { qty: item.remaining })}</p>
              </div>
              <Input isMono inputMode="decimal" maxLength={20} aria-label={t('pipeline.sendQty', { row: index + 1, name: item.name })}
                value={amounts[item.id] ?? ''} onChange={event => setAmounts({ ...amounts, [item.id]: event.target.value })} />
            </li>
          ))}
        </ul>
        {(invalid || !lines.length) && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{t('pipeline.invalidQty')}</p>}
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
          <Button size="sm" variant="primary" disabled={drafts.open || invalid || !lines.length || !docDate || docDate < order.docDate} onClick={issue}>
            {t('pipeline.confirmDispatch')}
          </Button>
        </div>
      </fieldset>
    </SheetDialog>
  );
}
